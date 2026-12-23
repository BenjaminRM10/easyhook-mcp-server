import { selectWaba, wabaSelector } from "../waba.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import type { EasyhookConfig } from "../config.js";
import {
  compact,
  DESTRUCTIVE_ANNOTATIONS,
  execute,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  idempotencyHeaders,
  isRecord,
  paginateArray,
  READ_ONLY_ANNOTATIONS,
  readLocalFileForUpload,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import {
  idempotencyKeySchema,
  paginationLimitSchema,
  paginationOffsetSchema,
  templateCategorySchema,
} from "../schemas.js";

export function registerTemplateTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "list_templates",
    {
      title: "List WhatsApp templates",
      description: "List WhatsApp templates for the WABA behind the sender (GET /v1/templates). Compact by default (omits raw components); set verbose=true to inspect full component definitions. Supports status/category/search filters and pagination.",
      inputSchema: z.object({
        from: wabaSelector.from,
        waba_id: wabaSelector.waba_id,
        status: z.string().min(1).max(64).optional().describe("Optional filter (e.g. APPROVED, PENDING, REJECTED)."),
        category: templateCategorySchema.optional(),
        search: z.string().min(1).max(128).optional().describe("Optional case-insensitive substring filter on template name."),
        verbose: z.boolean().default(false).describe("Include full Meta components array (default false for compact output)."),
        limit: paginationLimitSchema(25),
        offset: paginationOffsetSchema,
      }).meta({ examples: [{ status: "APPROVED", search: "pedido" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ from, waba_id, status, category, search, verbose, limit, offset }) => execute(async () => {
      const selected = selectWaba(config, from, undefined, waba_id);
      const response = await client.get("/v1/templates", selected);
      if (!isRecord(response) || !Array.isArray(response.templates)) return response;
      let templates = response.templates as unknown[];
      if (status) {
        const wanted = status.toUpperCase();
        templates = templates.filter((item) => isRecord(item) && String(item.status ?? "").toUpperCase() === wanted);
      }
      if (category) {
        templates = templates.filter((item) => isRecord(item) && String(item.category ?? "").toUpperCase() === category);
      }
      if (search) {
        const needle = search.toLowerCase();
        templates = templates.filter((item) => isRecord(item) && String(item.name ?? "").toLowerCase().includes(needle));
      }
      const page = paginateArray(templates, limit, offset);
      const projected = verbose ? page.items : page.items.map(summarizeTemplate);
      return {
        ...(response.meta_waba_id !== undefined ? { meta_waba_id: response.meta_waba_id } : {}),
        templates: projected,
        pagination: page.pagination,
      };
    }),
  );

  server.registerTool(
    "sync_templates",
    {
      title: "Sync WhatsApp templates from Meta",
      description: "Pull current WhatsApp template statuses, quality scores, categories, and components from Meta into Easyhook (POST /v1/templates/sync).",
      inputSchema: z.object({
        ...wabaSelector,
        verbose: z.boolean().default(false).describe("Return full template components in response (default false for compact summary)."),
      }).meta({ examples: [{ from: "12025550100" }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ from, phone_id, waba_id, verbose }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      const response = await client.post("/v1/templates/sync", selected);
      if (!verbose && isRecord(response) && Array.isArray(response.templates)) {
        return {
          ...response,
          templates: response.templates.slice(0, 25).map(summarizeTemplate),
          ...(response.templates.length > 25 ? { total: response.templates.length, next_tool: "list_templates" } : {}),
        };
      }
      return response;
    }),
  );

  server.registerTool(
    "check_template_category",
    {
      title: "Check WhatsApp template category advice",
      description: "Check whether draft template content matches its selected Meta category before submitting (POST /v1/templates/classify). Advisory only; does not submit to Meta.",
      inputSchema: z.object({
        category: templateCategorySchema,
        components: z.array(z.record(z.string(), z.unknown())).min(1).describe("Meta template component array (HEADER, BODY, FOOTER, BUTTONS)."),
      }).meta({ examples: [{ category: "UTILITY", components: [{ type: "BODY", text: "Order ready" }] }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ category, components }) => execute(async () =>
      client.post("/v1/templates/classify", { category, components }),
    ),
  );

  server.registerTool(
    "create_template",
    {
      title: "Create WhatsApp template",
      description: "Submit a new WhatsApp template to Meta for approval and store it in Easyhook (POST /v1/templates). For image/video/document headers, call upload_template_media first and use the returned handle in the HEADER example.",
      inputSchema: z.object({
        name: z.string().min(1).max(512).regex(/^[a-z0-9_]+$/, "Template names must use lowercase letters, numbers, and underscores.").describe("Lowercase alphanumeric/underscore template name."),
        language: z.string().min(2).max(32).describe("Meta language code such as es_MX or en_US."),
        category: templateCategorySchema,
        parameter_format: z.enum(["POSITIONAL", "NAMED"]).default("POSITIONAL"),
        components: z.array(z.record(z.string(), z.unknown())).min(1).describe("Meta template components array."),
        message_send_ttl_seconds: z.number().int().min(30).max(2592000).optional().describe("Optional Meta message TTL in seconds."),
        ...wabaSelector,
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ name: "ready", language: "en_US", category: "UTILITY", components: [{ type: "BODY", text: "Order ready" }] }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, language, category, parameter_format, components, message_send_ttl_seconds, from, phone_id, waba_id, idempotency_key }) =>
      execute(async () => {
        const selected = selectWaba(config, from, phone_id, waba_id);
        return client.post(
          "/v1/templates",
          compact({
            ...selected,
            name,
            language,
            category,
            parameter_format,
            components,
            message_send_ttl_seconds,
          }),
          { headers: idempotencyHeaders(idempotency_key) },
        );
      }),
  );

  server.registerTool(
    "upload_template_media",
    {
      title: "Upload WhatsApp template header media",
      description: "Upload image, video, or document header example media to Meta (POST /v1/templates/media) to obtain a handle for the HEADER example in create_template. Accepts source_url, local file_path, or file_base64.",
      inputSchema: z.object({
        source_url: z.string().url().optional().describe("Public HTTPS URL for the header media (preferred for large files)."),
        file_path: z.string().min(1).max(1024).optional().describe("Local file path to read and upload."),
        file_name: z.string().min(1).max(255).optional().describe("Filename (required with file_base64)."),
        file_type: z.string().min(3).max(128).optional().describe("MIME type (required with file_base64)."),
        file_base64: z.string().min(1).optional().describe("Base64-encoded file bytes."),
        template_name: z.string().min(1).max(512).optional().describe("Optional: store as default send asset for this template name (requires template_language and media_type)."),
        template_language: z.string().min(2).max(32).optional().describe("Optional template language code."),
        media_type: z.enum(["image", "video", "document"]).optional().describe("Optional header media type when saving as default send asset."),
        ...wabaSelector,
      }).meta({ examples: [{ source_url: "https://example.org/header.png" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ source_url, file_path, file_name, file_type, file_base64, template_name, template_language, media_type, from, phone_id, waba_id }) =>
      execute(async () => {
        const sourceCount = [source_url, file_path, file_base64].filter(Boolean).length;
        if (sourceCount !== 1) {
          throw new Error("invalid_template_media_source: Provide exactly one of source_url, file_path, or file_base64.");
        }
        const selected = selectWaba(config, from, phone_id, waba_id);
        let finalName = file_name;
        let finalType = file_type;
        let finalBase64 = file_base64;

        if (file_path) {
          const loaded = await readLocalFileForUpload(file_path, 25 * 1024 * 1024);
          finalName = finalName ?? loaded.file_name;
          finalType = finalType ?? loaded.file_type;
          finalBase64 = loaded.file_base64;
        }
        if (finalBase64 && (!finalName || !finalType)) {
          throw new Error("missing_media_fields: file_name and file_type are required when providing file_base64.");
        }
        return client.post("/v1/templates/media", compact({
          ...selected,
          source_url,
          file_name: finalName,
          file_type: finalType,
          file_base64: finalBase64,
          template_name,
          template_language,
          media_type,
        }));
      }),
  );

  server.registerTool(
    "delete_template",
    {
      title: "Delete WhatsApp template",
      description: "Delete a WhatsApp template in Meta and remove its local Easyhook record (POST /v1/templates/delete).",
      inputSchema: z.object({
        template_id: z.string().min(1).max(256).describe("Easyhook local template row id from list_templates."),
        ...wabaSelector,
      }).meta({ examples: [{ template_id: "template-1" }] }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ template_id, from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      return client.post("/v1/templates/delete", { ...selected, template_id });
    }),
  );
}

function summarizeTemplate(template: unknown): unknown {
  if (!isRecord(template)) return template;
  const { components, data, asset, ...rest } = template;
  if (isRecord(asset)) rest.asset = { media_type: asset.media_type, status: asset.status };
  if (template.lang) rest.language = template.lang;
  if (template.template_id) rest.meta_template_id = template.template_id;
  if (!Array.isArray(components)) return rest;
  let bodyText: string | undefined;
  let headerFormat: string | undefined;
  for (const component of components) {
    if (!isRecord(component)) continue;
    const type = String(component.type ?? "").toUpperCase();
    if (type === "BODY" && typeof component.text === "string") {
      bodyText = component.text.length > 240 ? `${component.text.slice(0, 237)}...` : component.text;
    } else if (type === "HEADER" && typeof component.format === "string") {
      headerFormat = component.format;
    }
  }
  return {
    ...rest,
    component_count: components.length,
    ...(headerFormat ? { header_format: headerFormat } : {}),
    ...(bodyText ? { body_text: bodyText } : {}),
  };
}
