import os from "node:os";
import path from "node:path";

export const MESSAGE_CHANNELS = [
  "whatsapp",
  "sms",
  "messenger",
  "instagram",
  "telegram",
  "gmail",
  "outlook",
  "imap_smtp",
  "mercadolibre",
  "tiktok",
  "live_chat",
] as const;

export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export interface EasyhookContact {
  phone: string;
  name: string;
  description: string;
}

export interface EasyhookConfig {
  apiKey: string;
  from: string | null;
  channel: MessageChannel | null;
  contactAccess: "allowlist" | "organization";
  lockSender: boolean;
  allowedTo: ReadonlySet<string>;
  contacts: readonly EasyhookContact[];
  baseUrl: string;
  downloadDir: string;
  visitor?: { origin: string; publicKey: string; turnstile?: string; identity?: string };
  onboardingFile?: string;
  approvalFile?: string;
}

const PHONE_LIKE = /^\+?[\d\s().-]+$/;
const INTERNATIONAL_DIGITS = /^\d{7,15}$/;
const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WHATSAPP_BSUID = /^[A-Za-z]{2}\.[A-Za-z0-9._-]{4,120}$/;
const OPAQUE_PROVIDER_ID = /^[A-Za-z0-9._:@+-]{3,160}$/;

export function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

export function normalizeSender(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (PHONE_LIKE.test(trimmed)) {
    return normalizePhone(trimmed);
  }
  return trimmed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EasyhookConfig {
  const apiKey = required(env, "EASYHOOK_API_KEY");
  const contactAccess = optionalContactAccess(env.EASYHOOK_CONTACT_ACCESS);
  const rawFrom = env.EASYHOOK_FROM?.trim() ?? "";
  const from = rawFrom ? normalizeSender(rawFrom) : null;
  const channel = optionalChannel(env.EASYHOOK_CHANNEL);
  const lockSender = contactAccess === "allowlist" || parseBool(env.EASYHOOK_LOCK_SENDER);

  const contacts = env.EASYHOOK_CONTACTS?.trim()
    ? parseContacts(env.EASYHOOK_CONTACTS)
    : parseLegacyContacts(
      contactAccess === "allowlist"
        ? required(env, "EASYHOOK_ALLOWED_TO")
        : env.EASYHOOK_ALLOWED_TO ?? "",
    );
  const allowedTo = new Set(contacts.map((contact) => contact.phone));

  if (contactAccess === "allowlist" && !from) {
    if (!rawFrom) throw new Error("EASYHOOK_FROM is required");
    throw new Error("EASYHOOK_FROM must contain a phone number or sender identifier");
  }
  if (rawFrom && !from) {
    throw new Error("EASYHOOK_FROM must contain a phone number or sender identifier");
  }
  if (contactAccess === "allowlist" && allowedTo.size === 0) {
    throw new Error("EASYHOOK_CONTACTS or EASYHOOK_ALLOWED_TO must contain at least one phone number");
  }

  return {
    apiKey,
    ...(contactAccess === "organization" && !lockSender && env.EASYHOOK_CHAT_PUBLIC_KEY ? {
      visitor: {
        origin: required(env, "EASYHOOK_CHAT_ORIGIN"),
        publicKey: required(env, "EASYHOOK_CHAT_PUBLIC_KEY"),
        turnstile: env.EASYHOOK_CHAT_TURNSTILE_TOKEN,
        identity: env.EASYHOOK_CHAT_IDENTITY_TOKEN,
      },
    } : {}),
    onboardingFile: !lockSender ? env.EASYHOOK_ONBOARDING_FILE : undefined,
    approvalFile: env.EASYHOOK_APPROVAL_FILE,
    from,
    channel,
    contactAccess,
    lockSender,
    allowedTo,
    contacts,
    baseUrl: normalizeBaseUrl(env.EASYHOOK_BASE_URL ?? "https://api.easyhook.dev"),
    downloadDir: env.EASYHOOK_DOWNLOAD_DIR?.trim() || path.join(os.tmpdir(), "easyhook-mcp-media"),
  };
}

export function resolveSender(config: EasyhookConfig, requestedFrom?: string): string {
  const trimmed = requestedFrom?.trim();
  if (trimmed) {
    const normalized = normalizeSender(trimmed);
    if (!normalized) {
      throw new Error("invalid_sender: Provide a valid sender phone number, email address, or canonical account_id.");
    }
    if (config.lockSender && config.from && normalized.toLowerCase() !== config.from.toLowerCase()) {
      throw new Error(
        `sender_locked: This MCP server is locked to EASYHOOK_FROM (${config.from}). Omit 'from' to use the configured sender, or set EASYHOOK_CONTACT_ACCESS=organization without EASYHOOK_LOCK_SENDER.`,
      );
    }
    return normalized;
  }
  if (config.from) return config.from;
  throw new Error(
    "missing_sender: No default EASYHOOK_FROM is configured. Call list_senders to discover available senders and pass 'from', or set EASYHOOK_FROM.",
  );
}

export function resolveChannel(config: EasyhookConfig, requestedChannel?: MessageChannel): MessageChannel | undefined {
  return requestedChannel ?? config.channel ?? undefined;
}

export function requireAllowedRecipient(config: EasyhookConfig, value: string): string {
  const trimmed = value.trim();
  const phoneInput = PHONE_LIKE.test(trimmed);
  const normalized = normalizePhone(trimmed);
  if (phoneInput && normalized && config.allowedTo.has(normalized)) return normalized;
  if (config.allowedTo.has(trimmed)) return trimmed;
  const byName = config.contacts.find((contact) => contact.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  if (byName) return byName.phone;
  if (config.contactAccess === "organization") {
    if (phoneInput && INTERNATIONAL_DIGITS.test(normalized)) return normalized;
    if (WHATSAPP_BSUID.test(trimmed)) return trimmed;
    throw new Error(
      "invalid_recipient: Use an international phone number with 7-15 digits (e.g. 5215551234567), a WhatsApp BSUID, or a configured contact name from list_contacts.",
    );
  }
  throw new Error(
    "recipient_not_allowed: Use a phone or contact name configured in EASYHOOK_CONTACTS. Call list_contacts to see permitted contacts.",
  );
}

export function requireAllowedChannelRecipient(
  config: EasyhookConfig,
  value: string,
  channel?: MessageChannel | null,
  sender?: string | null,
): string {
  const trimmed = value.trim();
  const phoneInput = PHONE_LIKE.test(trimmed);
  const normalized = normalizePhone(trimmed);
  if (phoneInput && normalized && config.allowedTo.has(normalized)) return normalized;
  if (config.allowedTo.has(trimmed)) return trimmed;
  const byName = config.contacts.find((contact) => contact.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  if (byName) return byName.phone;

  if (config.contactAccess === "organization") {
    const effectiveChannel = channel ?? config.channel;
    const isNonPhoneChannel = Boolean(
      (effectiveChannel && effectiveChannel !== "whatsapp" && effectiveChannel !== "sms")
      || (sender && !PHONE_LIKE.test(sender)),
    );
    if (phoneInput && INTERNATIONAL_DIGITS.test(normalized)) return normalized;
    if (WHATSAPP_BSUID.test(trimmed)) return trimmed;
    if (isNonPhoneChannel && OPAQUE_PROVIDER_ID.test(trimmed)) return trimmed;
    throw new Error(
      "invalid_recipient: Use an international phone number (7-15 digits), a configured contact name from list_contacts, or a valid provider recipient ID for non-WhatsApp channels.",
    );
  }
  throw new Error(
    "recipient_not_allowed: Use a contact configured in EASYHOOK_CONTACTS. Call list_contacts to see permitted contacts.",
  );
}

export function requireAllowedEmailRecipient(config: EasyhookConfig, value: string): string {
  const trimmed = value.trim().toLowerCase();
  const byName = config.contacts.find((contact) => contact.name.toLocaleLowerCase() === trimmed);
  if (byName && EMAIL_LIKE.test(byName.phone)) return byName.phone.toLowerCase();
  const byExact = config.contacts.find((contact) => contact.phone.toLowerCase() === trimmed);
  if (byExact) return byExact.phone.toLowerCase();

  if (config.contactAccess === "organization") {
    if (EMAIL_LIKE.test(trimmed)) return trimmed;
    throw new Error("invalid_recipient: Provide a valid email address (e.g. customer@example.com) or a configured email contact.");
  }
  throw new Error(
    "recipient_not_allowed: Email recipient must be configured in EASYHOOK_CONTACTS or use EASYHOOK_CONTACT_ACCESS=organization.",
  );
}

function optionalContactAccess(value: string | undefined): "allowlist" | "organization" {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === "allowlist") return "allowlist";
  if (normalized === "organization") return "organization";
  throw new Error("EASYHOOK_CONTACT_ACCESS must be allowlist or organization");
}

function optionalChannel(value: string | undefined): MessageChannel | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return null;
  if ((MESSAGE_CHANNELS as readonly string[]).includes(normalized)) {
    return normalized as MessageChannel;
  }
  throw new Error(`EASYHOOK_CHANNEL must be one of: ${MESSAGE_CHANNELS.join(", ")}`);
}

function parseBool(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

function parseContacts(raw: string): EasyhookContact[] {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    throw new Error("EASYHOOK_CONTACTS must be valid JSON");
  }
  if (!Array.isArray(input)) throw new Error("EASYHOOK_CONTACTS must be a JSON array");

  const contacts = input.map((value, index) => {
    if (!isRecord(value)) throw new Error(`EASYHOOK_CONTACTS[${index}] must be an object`);
    const rawIdentifier = readString(value.phone).trim() || readString(value.id).trim();
    const phone = PHONE_LIKE.test(rawIdentifier) ? normalizePhone(rawIdentifier) : rawIdentifier;
    const name = readString(value.name).trim();
    const description = readString(value.description).trim();
    if (!phone || !name) throw new Error(`EASYHOOK_CONTACTS[${index}] requires phone (or id) and name`);
    return { phone, name, description };
  });

  const phones = new Set<string>();
  const names = new Set<string>();
  for (const contact of contacts) {
    const normalizedName = contact.name.toLocaleLowerCase();
    if (phones.has(contact.phone)) throw new Error(`Duplicate EASYHOOK_CONTACTS phone: ${contact.phone}`);
    if (names.has(normalizedName)) throw new Error(`Duplicate EASYHOOK_CONTACTS name: ${contact.name}`);
    phones.add(contact.phone);
    names.add(normalizedName);
  }
  return contacts;
}

function parseLegacyContacts(raw: string): EasyhookContact[] {
  return raw
    .split(",")
    .map(normalizePhone)
    .filter(Boolean)
    .filter((phone, index, all) => all.indexOf(phone) === index)
    .map((phone) => ({ phone, name: phone, description: "" }));
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) throw new Error("EASYHOOK_BASE_URL must be an HTTP(S) URL");
  return trimmed.replace(/\/v1$/i, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}
