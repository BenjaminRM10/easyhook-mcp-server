import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { requireAllowedRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import {
  compact,
  execute,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  idempotencyHeaders,
  isRecord,
  paginateArray,
  READ_ONLY_ANNOTATIONS,
} from "../helpers.js";
import {
  contactInputSchema,
  idempotencyKeySchema,
  paginationLimitSchema,
  paginationOffsetSchema,
  senderOverrideSchema,
} from "../schemas.js";

export function registerAccountTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "get_account_info",
    {
      title: "Check organization, permissions and sender restrictions",
      description: "Validate EASYHOOK_API_KEY and inspect tenant_id, granted scopes, and any sender restrictions (allowed_numbers / allowed_channel_ids). Read-only and free.",
      inputSchema: z.object({}).meta({ examples: [{}] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => execute(async () => {
      const response = await client.get("/v1/me");
      if (isRecord(response)) {
        return {
          ...response,
          mcp_config: {
            default_from: config.from,
            default_channel: config.channel,
            contact_access: config.contactAccess,
            sender_locked: config.lockSender,
          },
        };
      }
      return response;
    }),
  );

  server.registerTool(
    "list_contacts",
    {
      title: "List configured Easyhook contacts",
      description: "List contacts configured in EASYHOOK_CONTACTS with names and usage descriptions, plus active default sender and access mode. Read-only and local.",
      inputSchema: z.object({ limit: paginationLimitSchema(50), offset: paginationOffsetSchema }).meta({ examples: [{ limit: 10 }] }),
      annotations: { ...READ_ONLY_ANNOTATIONS, openWorldHint: false },
    },
    async ({ limit, offset }) => execute(async () => {
      const page = paginateArray(config.contacts, limit, offset);
      return {
        from: config.from,
        channel: config.channel,
        contact_access: config.contactAccess,
        sender_locked: config.lockSender,
        contacts: page.items,
        pagination: page.pagination,
      };
    }),
  );

  if (config.contactAccess === "organization") {
    server.registerTool(
      "list_senders",
      {
        title: "List organization senders",
        description: "List connected channels owned by the API key's organization (WhatsApp, SMS, Messenger, Instagram, Telegram, Gmail, Outlook, IMAP/SMTP, TikTok, Mercado Libre) with canonical account_id and normalized health.",
        inputSchema: z.object({
          provider: z.string().min(1).max(64).optional().describe("Optional provider filter (e.g. whatsapp, sms, gmail, instagram)."),
          limit: paginationLimitSchema(50),
          offset: paginationOffsetSchema,
        }).meta({ examples: [{ provider: "whatsapp" }] }),
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async ({ provider, limit, offset }) => execute(async () => {
        const response = await client.get("/v1/senders");
        if (!isRecord(response) || !Array.isArray(response.senders)) return response;
        const normalizedProvider = provider?.trim().toLowerCase();
        const filtered = normalizedProvider
          ? response.senders.filter((sender) => isRecord(sender) && String(sender.provider ?? "").toLowerCase() === normalizedProvider)
          : response.senders;
        const page = paginateArray(filtered, limit, offset);
        return { senders: page.items, pagination: page.pagination };
      }),
    );
  }

  server.registerTool(
    "get_sender_health",
    {
      title: "Get sender connection health",
      description: "Check normalized connection health for a sender (connected, unreachable, reauthorization_required). Pass canonical account_id from list_senders, or omit to check EASYHOOK_FROM.",
      inputSchema: z.object({
        account_id: z.string().min(1).max(512).optional().describe("Canonical account_id or address from list_senders. Defaults to EASYHOOK_FROM."),
      }).meta({ examples: [{ account_id: "12025550100" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ account_id }) => execute(async () => {
      const target = resolveSender(config, account_id);
      return client.get(`/v1/senders/${encodeURIComponent(target)}/health`);
    }),
  );

  server.registerTool(
    "upsert_contact",
    {
      title: "Update Easyhook-local WhatsApp contact metadata",
      description: "Idempotently create or update Easyhook-local full_name / preferred_name for a WhatsApp contact in the sender's WABA (PUT /v1/contacts). Does not modify the WhatsApp Business App address book.",
      inputSchema: z.object({
        contact: contactInputSchema,
        full_name: z.string().min(1).max(200).optional().describe("Full contact name (at least one of full_name or preferred_name is required)."),
        preferred_name: z.string().min(1).max(200).optional().describe("Preferred/short display name."),
        target: z.enum(["easyhook", "provider"]).default("easyhook").describe("Must be 'easyhook' for local metadata; 'provider' returns 422 provider_contact_write_unsupported."),
        from: senderOverrideSchema,
        idempotency_key: idempotencyKeySchema,
      }).refine((data) => Boolean(data.full_name || data.preferred_name), {
        message: "Provide at least one of full_name or preferred_name.",
      }).meta({ examples: [{ contact: "12025550123", preferred_name: "Ada" }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ contact, full_name, preferred_name, target, from, idempotency_key }) => execute(async () => {
      const sender = resolveSender(config, from);
      const allowedContact = requireAllowedRecipient(config, contact);
      return client.put(
        "/v1/contacts",
        compact({ from: sender, contact: allowedContact, full_name, preferred_name, target }),
        { headers: idempotencyHeaders(idempotency_key) },
      );
    }),
  );
}
