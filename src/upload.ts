import { z } from "zod";
import { readLocalFileForUpload } from "./helpers.js";

export const uploadFields = {
  file_path: z.string().min(1).max(1024).optional().describe("Local file to upload. Name and MIME type are inferred."),
  file_name: z.string().min(1).max(255).optional().describe("Filename, required for base64."),
  file_type: z.string().min(3).max(128).optional().describe("MIME type, required for base64."),
  file_base64: z.string().min(1).optional().describe("Raw base64 bytes instead of file_path."),
};

export async function uploadPayload(input: { type: string; file_path?: string; file_name?: string; file_type?: string; file_base64?: string }) {
  if (Boolean(input.file_path) === Boolean(input.file_base64)) {
    throw new Error("invalid_media_input: Provide exactly one of file_path or file_base64.");
  }
  const max = (["image", "sticker"].includes(input.type) ? 5 : 25) * 1024 * 1024;
  const file = input.file_path ? await readLocalFileForUpload(input.file_path, max) : undefined;
  const file_name = input.file_name ?? file?.file_name;
  const file_type = input.file_type ?? file?.file_type;
  const file_base64 = input.file_base64 ?? file?.file_base64;
  if (!file_name || !file_type || !file_base64) {
    throw new Error("missing_media_fields: Include file_name and file_type with file_base64.");
  }
  if (Buffer.byteLength(file_base64, "base64") > max) throw new Error(`file_too_large: Choose a file up to ${max} bytes.`);
  return { file_name, file_type, file_base64 };
}
