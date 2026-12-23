import { z } from "zod";
import { MESSAGE_CHANNELS } from "./config.js";

export const messageChannelSchema = z.enum(MESSAGE_CHANNELS).describe(
  "Optional channel disambiguator (e.g. 'whatsapp' or 'sms' when the same number is connected to both).",
);

export const senderOverrideSchema = z.string().min(1).max(256).optional().describe(
  "Optional sender phone number, email, or canonical account_id from list_senders. Defaults to EASYHOOK_FROM. In allowlist/locked mode only EASYHOOK_FROM is permitted.",
);

export const contactInputSchema = z.string().min(1).max(256).describe(
  "Contact name from list_contacts, international phone number (e.g. 5215551234567), WhatsApp BSUID, or provider recipient ID.",
);

export const isoTimestampSchema = z.string().min(10).max(64).describe(
  "ISO 8601 date/time (e.g. 2026-07-25T10:00:00-06:00 or 2026-07-25T16:00:00Z).",
);

export const idempotencyKeySchema = z.string().min(1).max(255).optional().describe(
  "Optional stable Idempotency-Key header (<=255 chars) so retries do not duplicate sends or charges.",
);

export const clientReferenceSchema = z.string().min(1).max(200).optional().describe(
  "Optional application-owned correlation reference (<=200 chars) echoed in scheduled and status webhooks.",
);

export const paginationLimitSchema = (defaultLimit = 25) =>
  z.number().int().min(1).max(100).default(defaultLimit).describe(`Maximum items to return (1-100, default ${defaultLimit}).`);

export const paginationOffsetSchema = z.number().int().min(0).default(0).describe(
  "Copy pagination.next_offset for the next page with the same filters. Stop when null.",
);

export const mediaTypeSchema = z.enum(["image", "video", "audio", "document", "sticker", "file"]).describe(
  "Media type: image, video, audio, document, sticker (WhatsApp 512x512 WebP), or file (Messenger/Instagram).",
);

export const uploadMediaTypeSchema = z.enum(["image", "video", "audio", "document", "sticker"]).describe(
  "Reusable media type: image (<=5MB), sticker (WebP <=5MB), video/audio/document (<=25MB).",
);

export const onboardingProviderSchema = z.enum([
  "whatsapp",
  "messenger",
  "instagram",
  "telegram",
  "gmail",
  "outlook",
  "imap_smtp",
  "mercadolibre",
  "tiktok",
]);

export const templateCategorySchema = z.enum(["AUTHENTICATION", "MARKETING", "UTILITY"]);

export const webhookProviderSchema = z.enum([
  "*",
  "whatsapp",
  "messenger",
  "instagram",
  "telegram",
  "gmail",
  "outlook",
  "imap_smtp",
  "mercadolibre",
  "tiktok",
  "sms",
  "voice",
]);

export const webhookScopeTypeSchema = z.enum(["organization", "waba", "phone", "channel"]);

export const flowCategorySchema = z.enum([
  "SIGN_UP",
  "SIGN_IN",
  "APPOINTMENT_BOOKING",
  "LEAD_GENERATION",
  "CONTACT_US",
  "CUSTOMER_SUPPORT",
  "SURVEY",
  "OTHER",
]);
