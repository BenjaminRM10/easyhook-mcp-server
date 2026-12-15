import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { resolveSender, type EasyhookConfig } from "../config.js";
import {
  compact,
  DESTRUCTIVE_ANNOTATIONS,
  execute,
  executeRaw,
  extractMediaAssetId,
  isRecord,
  paginateArray,
  READ_ONLY_ANNOTATIONS,
  readLocalFileForUpload,
  saveDownloadedFile,
  type ToolContent,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import {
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
      }),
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
      }),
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
        file_path: z.string().min(1).max(1024).optional().describe("Local path to the file to upload (recommended; file_name and file_type are inferred automatically)."),
        file_name: z.string().min(1).max(255).optional().describe("Original filename (required when using file_base64; optional override with file_path)."),
        file_type: z.string().min(3).max(128).optional().describe("MIME type such as image/png or application/pdf (required when using file_base64)."),
        file_base64: z.string().min(1).optional().describe("Base64-encoded file bytes (use file_path instead when file is on disk)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, type, file_path, file_name, file_type, file_base64 }) => execute(async () => {
      if (Boolean(file_path) === Boolean(file_base64)) {
        throw new Error("invalid_media_input: Provide exactly one of file_path or file_base64.");
      }
      let finalName = file_name;
      let finalType = file_type;
      let finalBase64 = file_base64;

      if (file_path) {
        const maxBytes = type === "image" || type === "sticker" ? 5 * 1024 * 1024 : 25 * 1024 * 1024;
        const loaded = await readLocalFileForUpload(file_path, maxBytes);
        finalName = finalName ?? loaded.file_name;
        finalType = finalType ?? loaded.file_type;
        finalBase64 = loaded.file_base64;
      }

      if (!finalName || !finalType || !finalBase64) {
        throw new Error("missing_media_fields: file_name and file_type are required when providing file_base64.");
      }

      return client.post("/v1/media", {
        name,
        type,
        file_name: finalName,
        file_type: finalType,
        file_base64: finalBase64,
      });
    }),
  );

  server.registerTool(
    "delete_media",
    {
      title: "Delete reusable media asset",
      description: "Delete a reusable media asset by media_asset_id (DELETE /v1/media/{id}) so its name can be reused.",
      inputSchema: z.object({
        media_asset_id: z.string().min(1).max(256).describe("Reusable media asset ID from list_media."),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ media_asset_id }) => execute(async () => {
      const assetId = extractMediaAssetId(media_asset_id, config.baseUrl);
      return client.delete(`/v1/media/${encodeURIComponent(assetId)}`);
    }),
  );
}
