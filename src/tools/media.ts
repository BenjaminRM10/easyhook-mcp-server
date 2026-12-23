import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { uploadFields, uploadPayload } from "../upload.js";
import { requireAllowedChannelRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import {
  compact,
  DESTRUCTIVE_ANNOTATIONS,
  execute,
  executeRaw,
  extractMediaAssetId,
  idempotencyHeaders,
  isRecord,
  paginateArray,
  READ_ONLY_ANNOTATIONS,
  saveDownloadedFile,
  type ToolContent,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import {
  contactInputSchema,
  idempotencyKeySchema,
  paginationLimitSchema,
  paginationOffsetSchema,
  senderOverrideSchema,
  uploadMediaTypeSchema,
} from "../schemas.js";

const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_INLINE_BASE64_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_PREVIEW_BYTES = 100 * 1024;

export function registerMediaTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "list_media",
    {
      title: "List reusable organization media",
      description: "List permanent reusable media assets owned by the organization (usable by media_name in send_media and send_template). Supports filtering by type/search and pagination.",
      inputSchema: z.object({
        type: uploadMediaTypeSchema.optional().describe("Optional filter by media type."),
        search: z.string().min(1).max(128).optional().describe("Optional case-insensitive substring filter on name or file_name."),
        limit: paginationLimitSchema(25),
        offset: paginationOffsetSchema,
        from: senderOverrideSchema,
      }).meta({ examples: [{ type: "document", limit: 5 }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ type, search, limit, offset, from }) => execute(async () => {
      const query = config.from || from ? { from: resolveSender(config, from) } : undefined;
      const response = await client.get("/v1/media", query);
      if (!isRecord(response)) return response;
      const listKey = Array.isArray(response.media)
        ? "media"
        : Array.isArray(response.items)
          ? "items"
          : null;
      if (!listKey) return response;
      let items = response[listKey] as unknown[];
      if (type) {
        items = items.filter((item) => isRecord(item) && item.type === type);
      }
      if (search) {
        const needle = search.toLowerCase();
        items = items.filter((item) =>
          isRecord(item) && (
            String(item.name ?? "").toLowerCase().includes(needle)
            || String(item.file_name ?? "").toLowerCase().includes(needle)
          ),
        );
      }
      const page = paginateArray(items, limit, offset);
      return {
        [listKey]: page.items,
        pagination: page.pagination,
      };
    }),
  );

  server.registerTool(
    "download_media",
    {
      title: "Download media or message attachment",
      description: "Download any Easyhook-hosted media asset or incoming attachment (PDF, document, image, audio, video) using its media_asset_id (from get_recent_messages, webhooks, or list_media) or Easyhook download URL. Saves to disk (at save_to_path or a temp file) and returns metadata; images <=4MB are also returned inline.",
      inputSchema: z.object({
        media_asset_id: z.string().min(1).max(1024).describe("Media asset ID (from message.media.media_asset_id, message.attachments[].media_asset_id, or list_media) or Easyhook /v1/media/{id}/download URL."),
        save_to_path: z.string().min(1).max(1024).optional().describe("Optional local file path to save the downloaded bytes. If omitted and save_to_disk is true, saves to a temp file and returns saved_to."),
        save_to_disk: z.boolean().default(true).describe("Save downloaded bytes to disk (default true)."),
        include_base64: z.boolean().default(false).describe("Include content_base64 in the JSON output (for files <=4MB). Prefer saved_to for large files/PDFs."),
      }).meta({ examples: [{ media_asset_id: "asset-1" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ media_asset_id, save_to_path, save_to_disk, include_base64 }) => executeRaw(async () => {
      const assetId = extractMediaAssetId(media_asset_id, config.baseUrl);
      const downloaded = await client.downloadBinary(`/v1/media/${encodeURIComponent(assetId)}/download`);

      let savedTo: string | undefined;
      if (save_to_disk || save_to_path) {
        savedTo = await saveDownloadedFile(config, downloaded.bytes, {
          mediaAssetId: assetId,
          filename: downloaded.filename,
          mimeType: downloaded.mimeType,
          saveToPath: save_to_path,
        });
      }

      const isText = downloaded.mimeType.startsWith("text/")
        || downloaded.mimeType === "application/json"
        || downloaded.mimeType === "application/xml";
      const textPreview = isText && downloaded.sizeBytes <= MAX_TEXT_PREVIEW_BYTES
        ? downloaded.bytes.toString("utf8")
        : undefined;

      const metadata: Record<string, unknown> = compact({
        ok: true,
        media_asset_id: assetId,
        filename: downloaded.filename ?? undefined,
        mime_type: downloaded.mimeType,
        size_bytes: downloaded.sizeBytes,
        sha256: downloaded.sha256,
        saved_to: savedTo,
        text_content: textPreview,
      });

      if (include_base64) {
        if (downloaded.sizeBytes > MAX_INLINE_BASE64_BYTES) {
          metadata.base64_omitted_reason = `File is ${downloaded.sizeBytes} bytes (> ${MAX_INLINE_BASE64_BYTES} byte inline limit); read it from saved_to instead.`;
        } else {
          metadata.content_base64 = downloaded.bytes.toString("base64");
        }
      }

      const content: ToolContent[] = [{ type: "text", text: JSON.stringify(metadata) }];
      if (INLINE_IMAGE_TYPES.has(downloaded.mimeType) && downloaded.sizeBytes <= MAX_INLINE_IMAGE_BYTES) {
        content.push({
          type: "image",
          data: downloaded.bytes.toString("base64"),
          mimeType: downloaded.mimeType,
        });
      }

      return { content };
    }),
  );

  server.registerTool(
    "upload_media",
    {
      title: "Upload reusable organization media",
      description: "Upload a permanent reusable file to the organization media library (POST /v1/media) so any connected channel can send it by media_name. Accepts either a local file_path (recommended) or file_base64.",
      inputSchema: z.object({
        name: z.string().min(1).max(128).regex(/^[a-z0-9_.-]+$/, "Use lowercase letters, numbers, '_', '.', or '-'.").describe("Unique reusable name in this organization (lowercase letters, numbers, '_', '.', '-')."),
        type: uploadMediaTypeSchema,
        ...uploadFields,
      }).meta({ examples: [{ name: "info", type: "document", file_name: "info.txt", file_type: "text/plain", file_base64: "YQ==" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (input) => execute(async () =>
      client.post("/v1/media", { name: input.name, type: input.type, ...await uploadPayload(input) }),
    ),
  );

  server.registerTool(
    "send_channel_file",
    {
      title: "Upload and send a Messenger or Instagram file",
      description: "Send a local file or base64 immediately via Messenger or Instagram with temporary storage. Billable. For reusable assets use upload_media and send_media.",
      inputSchema: z.object({
        from: senderOverrideSchema,
        to: contactInputSchema,
        type: z.enum(["image", "video", "audio", "document", "file"]),
        ...uploadFields,
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ from: "page_1", to: "user_42", type: "file", file_name: "info.txt", file_type: "text/plain", file_base64: "YQ==" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (input) => execute(async () => {
      const from = resolveSender(config, input.from);
      const to = requireAllowedChannelRecipient(config, input.to, "messenger", from);
      return client.post("/v1/messages/channel/media/upload", {
        from, to, type: input.type, ...await uploadPayload(input),
      }, { headers: idempotencyHeaders(input.idempotency_key) });
    }),
  );

  server.registerTool(
    "delete_media",
    {
      title: "Delete reusable media asset",
      description: "Delete a reusable media asset by media_asset_id (DELETE /v1/media/{id}) so its name can be reused.",
      inputSchema: z.object({
        media_asset_id: z.string().min(1).max(256).describe("Reusable media asset ID from list_media."),
      }).meta({ examples: [{ media_asset_id: "asset-1" }] }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ media_asset_id }) => execute(async () => {
      const assetId = extractMediaAssetId(media_asset_id, config.baseUrl);
      return client.delete(`/v1/media/${encodeURIComponent(assetId)}`);
    }),
  );
}
