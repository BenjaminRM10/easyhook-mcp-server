import { selectWaba, wabaSelector } from "../waba.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { requireAllowedRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import {
  compact,
  DESTRUCTIVE_ANNOTATIONS,
  execute,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  idempotencyHeaders,
  isRecord,
  paginateArray,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import {
  contactInputSchema,
  flowCategorySchema,
  idempotencyKeySchema,
  paginationLimitSchema,
  paginationOffsetSchema,
  senderOverrideSchema,
} from "../schemas.js";

export function registerFlowTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "list_flows",
    {
      title: "List WhatsApp Flows",
      description: "List WhatsApp Flows for the sender's WABA (GET /v1/flows). Compact by default; set verbose=true to include full flow_json definitions. Supports status/search filtering and pagination.",
      inputSchema: z.object({
        ...wabaSelector,
        status: z.string().min(1).max(64).optional().describe("Optional status filter (e.g. DRAFT, PUBLISHED, DEPRECATED)."),
        search: z.string().min(1).max(128).optional().describe("Optional case-insensitive substring filter on flow name."),
        verbose: z.boolean().default(false).describe("Include full flow_json / extra fields (default false for compact output)."),
        limit: paginationLimitSchema(25),
        offset: paginationOffsetSchema,
      }).meta({ examples: [{ status: "PUBLISHED" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ from, phone_id, waba_id, status, search, verbose, limit, offset }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      const response = await client.get("/v1/flows", selected);
      if (!isRecord(response) || !Array.isArray(response.flows)) return response;
      let flows = response.flows as unknown[];
      if (status) {
        const wanted = status.toUpperCase();
        flows = flows.filter((flow) => isRecord(flow) && String(flow.status ?? "").toUpperCase() === wanted);
      }
      if (search) {
        const needle = search.toLowerCase();
        flows = flows.filter((flow) => isRecord(flow) && String(flow.name ?? "").toLowerCase().includes(needle));
      }
      const page = paginateArray(flows, limit, offset);
      const projected = verbose ? page.items : page.items.map(summarizeFlow);
      return { flows: projected, pagination: page.pagination };
    }),
  );

  server.registerTool(
    "sync_flows",
    {
      title: "Sync WhatsApp Flows from Meta",
      description: "Synchronize WhatsApp Flows metadata and statuses from Meta into Easyhook (POST /v1/flows/sync).",
      inputSchema: z.object({
        ...wabaSelector,
      }).meta({ examples: [{ from: "12025550100" }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      const result = await client.post("/v1/flows/sync", selected);
      if (!isRecord(result) || !Array.isArray(result.flows)) return result;
      return { ...result, flows: result.flows.slice(0, 25).map(summarizeFlow), total: result.flows.length, next_tool: "list_flows" };
    }),
  );

  server.registerTool(
    "create_flow",
    {
      title: "Create a WhatsApp Flow",
      description: "Create a new WhatsApp Flow in Meta and store it in Easyhook (POST /v1/flows). Creates as DRAFT; call publish_flow before send_flow. If endpoint_uri is provided, Easyhook automatically attaches the data-exchange public key.",
      inputSchema: z.object({
        name: z.string().min(1).max(200).describe("Flow name in Meta (e.g. appointment_booking)."),
        categories: z.array(flowCategorySchema).min(1).max(5).describe("Meta Flow categories (e.g. ['SIGN_UP'], ['SURVEY'], ['LEAD_GENERATION'], ['OTHER'])."),
        flow_json: z.record(z.string(), z.unknown()).optional().describe("Optional WhatsApp Flow JSON definition (e.g. { version: '7.1', screens: [...] })."),
        endpoint_uri: z.string().url().optional().describe("Optional HTTPS data-exchange endpoint URI for dynamic Flows."),
        ...wabaSelector,
      }).meta({ examples: [{ name: "survey", categories: ["SURVEY"] }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, categories, flow_json, endpoint_uri, from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      return client.post("/v1/flows", compact({
        ...selected,
        name,
        categories,
        flow_json,
        endpoint_uri,
      }));
    }),
  );

  server.registerTool(
    "publish_flow",
    {
      title: "Publish a WhatsApp Flow",
      description: "Publish a draft WhatsApp Flow in Meta (POST /v1/flows/{flow_id}/publish) so it can be sent via send_flow. Published Meta Flows are immutable.",
      inputSchema: z.object({
        flow_id: z.string().min(1).max(256).describe("Copy the local id field from create_flow or list_flows. The flow_id field belongs to Meta."),
        ...wabaSelector,
      }).meta({ examples: [{ flow_id: "flow-1" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ flow_id, from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      return client.post(`/v1/flows/${encodeURIComponent(flow_id)}/publish`, selected);
    }),
  );

  server.registerTool(
    "delete_flow",
    {
      title: "Delete a WhatsApp Flow",
      description: "Delete a WhatsApp Flow in Meta and remove its local Easyhook record (DELETE /v1/flows/{flow_id}).",
      inputSchema: z.object({
        flow_id: z.string().min(1).max(256).describe("Copy list_flows.id (local). The flow_id field belongs to Meta."),
        ...wabaSelector,
      }).meta({ examples: [{ flow_id: "flow-1" }] }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ flow_id, from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      return client.delete(`/v1/flows/${encodeURIComponent(flow_id)}`, { query: selected });
    }),
  );

  server.registerTool(
    "send_flow",
    {
      title: "Send a published WhatsApp Flow",
      description: "Send a published WhatsApp Flow inside the 24-hour service window (POST /v1/messages/flow). Can debit wallet.",
      inputSchema: z.object({
        to: contactInputSchema,
        flow_reference: z.string().min(1).max(256).describe("Flow name, Meta flow_id, or Easyhook local_id matching flow_reference_type."),
        flow_reference_type: z.enum(["name", "meta_id", "local_id"]).default("name"),
        body: z.string().min(1).max(1024).describe("Message text shown above the Flow button."),
        cta: z.string().min(1).max(30).describe("Flow CTA button text."),
        flow_token: z.string().min(1).max(256).optional().describe("Optional correlation token (Easyhook generates one if omitted)."),
        flow_action: z.enum(["navigate", "data_exchange"]).optional().describe("Defaults to 'navigate'."),
        flow_action_payload: z.record(z.string(), z.unknown()).optional().describe("Optional initial screen/data payload."),
        header: z.record(z.string(), z.unknown()).optional().describe("Optional Meta interactive header object."),
        footer: z.string().max(60).optional().describe("Optional footer text."),
        from: senderOverrideSchema,
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", flow_reference: "survey", body: "Your visit", cta: "Rate" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, flow_reference, flow_reference_type, body, cta, flow_token, flow_action, flow_action_payload, header, footer, from, idempotency_key }) =>
      execute(async () => {
        const sender = resolveSender(config, from);
        const recipient = requireAllowedRecipient(config, to);
        const referenceKey = flow_reference_type === "meta_id"
          ? "flow_id"
          : flow_reference_type === "local_id" ? "flow_local_id" : "flow_name";
        return client.post(
          "/v1/messages/flow",
          compact({
            from: sender,
            to: recipient,
            [referenceKey]: flow_reference,
            body,
            cta,
            flow_token,
            flow_action,
            flow_action_payload,
            header,
            footer,
          }),
          { headers: idempotencyHeaders(idempotency_key) },
        );
      }),
  );

  server.registerTool(
    "list_flow_submissions",
    {
      title: "List WhatsApp Flow submissions",
      description: "List stored user submissions for a WhatsApp Flow (GET /v1/flows/{flow_id}/submissions). Filtered to allowlisted contacts in allowlist mode. Supports pagination.",
      inputSchema: z.object({
        flow_id: z.string().min(1).max(256).describe("Copy list_flows.id (local). The flow_id field belongs to Meta."),
        ...wabaSelector,
        limit: paginationLimitSchema(25),
        offset: paginationOffsetSchema,
      }).meta({ examples: [{ flow_id: "flow-1", limit: 5 }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ flow_id, from, phone_id, waba_id, limit, offset }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      const response = await client.get(`/v1/flows/${encodeURIComponent(flow_id)}/submissions`, selected);
      if (!isRecord(response) || !Array.isArray(response.submissions)) return response;
      let submissions = response.submissions as unknown[];
      if (config.contactAccess === "allowlist") {
        submissions = submissions.filter((row) => {
          if (!isRecord(row)) return false;
          const waId = typeof row.contact_wa_id === "string" ? row.contact_wa_id.replace(/\D/g, "") : "";
          return Boolean(waId && config.allowedTo.has(waId));
        });
      }
      const page = paginateArray(submissions, limit, offset);
      return { submissions: page.items, pagination: page.pagination };
    }),
  );
}

function summarizeFlow(flow: unknown): unknown {
  if (!isRecord(flow)) return flow;
  const { data, flow_json: definition, ...rest } = flow;
  const flow_json = definition ?? (isRecord(data) ? data.flow_json : undefined);
  if (!isRecord(flow_json)) {
    return {
      ...rest,
      ...(flow_json !== undefined ? { has_flow_json: true } : {}),
    };
  }
  const screenIds = Array.isArray(flow_json.screens)
    ? flow_json.screens
      .filter((screen): screen is Record<string, unknown> => isRecord(screen) && typeof screen.id === "string")
      .map((screen) => screen.id as string)
    : undefined;
  return {
    ...rest,
    has_flow_json: true,
    ...(screenIds && screenIds.length > 0 ? { screen_ids: screenIds } : {}),
  };
}
