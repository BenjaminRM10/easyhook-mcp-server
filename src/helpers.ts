import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { EasyhookConfig } from "./config.js";
import { formatToolError } from "./errors.js";

export type ToolContent = CallToolResult["content"][number];

export async function execute(operation: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const result = await operation();
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
    };
  } catch (error) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(formatToolError(error)) }],
    };
  }
}

export async function executeRaw(operation: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await operation();
  } catch (error) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(formatToolError(error)) }],
    };
  }
}

export function compact(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ""),
  );
}

export function compactStrings(input: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""),
  );
}

export function idempotencyHeaders(idempotencyKey?: string): Record<string, string> | undefined {
  const trimmed = idempotencyKey?.trim();
  return trimmed ? { "Idempotency-Key": trimmed } : undefined;
}

export interface PageResult<T> {
  items: T[];
  pagination: {
    total: number;
    returned: number;
    offset: number;
    limit: number;
    has_more: boolean;
    next_offset: number | null;
  };
}

export function paginateArray<T>(items: readonly T[], limit: number, offset = 0): PageResult<T> {
  const safeOffset = Math.max(0, offset);
  const safeLimit = Math.max(1, limit);
  const slice = items.slice(safeOffset, safeOffset + safeLimit);
  const nextOffset = safeOffset + slice.length < items.length ? safeOffset + slice.length : null;
  return {
    items: slice,
    pagination: {
      total: items.length,
      returned: slice.length,
      offset: safeOffset,
      limit: safeLimit,
      has_more: nextOffset !== null,
      next_offset: nextOffset,
    },
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractMediaAssetId(input: string, baseUrl: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("invalid_media_asset_id: Provide a media_asset_id from list_media or get_recent_messages.");
  }
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    let base: URL;
    try {
      parsed = new URL(trimmed);
      base = new URL(baseUrl);
    } catch {
      throw new Error("invalid_media_asset_id: Invalid URL format.");
    }
    if (parsed.origin !== base.origin) {
      throw new Error(
        `invalid_media_url_origin: Only Easyhook media URLs on ${base.origin} are allowed. Pass the media_asset_id directly.`,
      );
    }
    const match = /^\/v1\/media\/([^/]+)\/download\/?$/.exec(parsed.pathname);
    if (!match?.[1]) {
      throw new Error(
        "invalid_media_asset_id: URL must match /v1/media/{media_asset_id}/download. Pass the media_asset_id directly.",
      );
    }
    return decodeURIComponent(match[1]);
  }
  if (trimmed.includes("/") || trimmed.includes("..")) {
    throw new Error("invalid_media_asset_id: media_asset_id must not contain path separators.");
  }
  return trimmed;
}

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".3gp": "video/3gpp",
  ".aac": "audio/aac",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".amr": "audio/amr",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/3gpp": ".3gp",
  "audio/mpeg": ".mp3",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/aac": ".aac",
  "audio/wav": ".wav",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/json": ".json",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
};

export function inferMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export function inferExtension(mimeType: string): string {
  return EXT_BY_MIME[mimeType.toLowerCase()] ?? "";
}

export async function readLocalFileForUpload(
  filePath: string,
  maxBytes = 25 * 1024 * 1024,
): Promise<{ file_name: string; file_type: string; file_base64: string; size_bytes: number }> {
  const resolved = path.resolve(filePath);
  const info = await stat(resolved);
  if (!info.isFile()) {
    throw new Error(`invalid_file_path: '${filePath}' is not a regular file.`);
  }
  if (info.size === 0) {
    throw new Error(`empty_file: '${filePath}' is empty.`);
  }
  if (info.size > maxBytes) {
    throw new Error(`file_too_large: '${filePath}' is ${info.size} bytes (max ${maxBytes} bytes).`);
  }
  const bytes = await readFile(resolved);
  const file_name = path.basename(resolved);
  return {
    file_name,
    file_type: inferMimeType(file_name),
    file_base64: bytes.toString("base64"),
    size_bytes: bytes.byteLength,
  };
}

export async function saveDownloadedFile(
  config: EasyhookConfig,
  bytes: Buffer,
  options: { mediaAssetId: string; filename: string | null; mimeType: string; saveToPath?: string },
): Promise<string> {
  let targetPath: string;
  if (options.saveToPath?.trim()) {
    targetPath = path.resolve(options.saveToPath.trim());
  } else {
    const safeId = options.mediaAssetId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
    const rawName = options.filename ? path.basename(options.filename) : "";
    const safeName = rawName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
    const ext = safeName && path.extname(safeName) ? "" : inferExtension(options.mimeType);
    const finalName = safeName ? `${safeId}-${safeName}${ext}` : `${safeId}${ext || ".bin"}`;
    targetPath = path.join(config.downloadDir, finalName);
  }
  await mkdir(path.dirname(targetPath), { recursive: true });
  await writeFile(targetPath, bytes);
  return targetPath;
}

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

export const IDEMPOTENT_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export const DESTRUCTIVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: true,
} as const;
