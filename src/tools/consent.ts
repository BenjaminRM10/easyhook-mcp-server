import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { requireAllowedRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import {
  compact,
  execute,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import { contactInputSchema, isoTimestampSchema, senderOverrideSchema } from "../schemas.js";

const consentCopySchema = z.object({
  language: z.enum(["es", "en", "pt-BR"]).optional(),
  business_name: z.string().min(1).max(120).optional(),
  opt_in_message_body: z.string().min(1).max(1024).optional(),
  opt_in_message_cta: z.string().min(1).max(30).optional(),
  opt_in_screen_title: z.string().min(1).max(120).optional(),
  opt_in_heading: z.string().min(1).max(120).optional(),
  opt_in_body: z.string().min(1).max(1024).optional(),
  opt_out_message_body: z.string().min(1).max(1024).optional(),
  opt_out_message_cta: z.string().min(1).max(30).optional(),
  opt_out_screen_title: z.string().min(1).max(120).optional(),
  opt_out_heading: z.string().min(1).max(120).optional(),
  opt_out_body: z.string().min(1).max(1024).optional(),
  footer: z.string().max(120).optional(),
}).passthrough();

const selector = {
  from: senderOverrideSchema,
  phone_id: z.string().trim().min(1).optional().describe("Alternative to from for an unlocked sender."),
  waba_id: z.string().trim().min(1).optional().describe("Alternative to from for an unlocked business account."),
};

function selectWaba(config: EasyhookConfig, from?: string, phone_id?: string, waba_id?: string): Record<string, string> {
  if ([from, phone_id, waba_id].filter(Boolean).length > 1) throw new Error("ambiguous_sender: Supply only one of from, phone_id or waba_id.");
  if ((phone_id || waba_id) && config.lockSender) throw new Error("sender_locked: Omit phone_id and waba_id to use the configured sender.");
  if (phone_id) return { phone_id };
  if (waba_id) return { waba_id };
  return { from: resolveSender(config, from) };
}

export function registerConsentTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "get_consent_status",
    {
      title: "Get contact consent status",
      description: "Read effective service and marketing opt-in/opt-out status for one WhatsApp contact in the sender's WABA (GET /v1/consent/status).",
      inputSchema: z.object({
        contact: contactInputSchema,
        from: senderOverrideSchema,
      }).meta({ examples: [{ contact: "12025550123" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ contact, from }) => execute(async () => {
      const sender = resolveSender(config, from);
      const allowedContact = requireAllowedRecipient(config, contact);
      return client.get("/v1/consent/status", { from: sender, contact: allowedContact });
    }),
  );

  server.registerTool(
    "send_consent_flow",
    {
      title: "Send WhatsApp consent Flow",
      description: "Send the WABA managed opt-in or opt-out WhatsApp Flow inside the 24-hour service window (POST /v1/consent with mode). Can debit wallet.",
      inputSchema: z.object({
        to: contactInputSchema,
        mode: z.enum(["opt_in", "opt_out"]),
        body: z.string().min(1).max(1024).optional().describe("Optional per-send message body override."),
        cta: z.string().min(1).max(30).optional().describe("Optional per-send button label override."),
        from: senderOverrideSchema,
      }).meta({ examples: [{ to: "12025550123", mode: "opt_in" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, mode, body, cta, from }) => execute(async () => {
      const sender = resolveSender(config, from);
      const recipient = requireAllowedRecipient(config, to);
      return client.post("/v1/consent", compact({ from: sender, to: recipient, mode, body, cta }));
    }),
  );

  server.registerTool(
    "record_consent",
    {
      title: "Record contact consent manually",
      description: "Record auditable opt-in or opt-out consent collected outside Easyhook (POST /v1/consent) for WhatsApp ('service'/'marketing') or outbound AI voice calls (channel='voice'). opt_in requires non-empty evidence.",
      inputSchema: z.object({
        to: contactInputSchema,
        channel: z.enum(["whatsapp", "voice"]).default("whatsapp").describe("Use 'whatsapp' for template consent or 'voice' for outbound AI call consent."),
        scope: z.enum(["service", "marketing"]).optional().describe("Required when channel='whatsapp'."),
        status: z.enum(["opt_in", "opt_out", "pending_opt_out"]).describe("Use opt_in or opt_out (pending_opt_out is WhatsApp-only)."),
        source: z.string().min(1).max(80).default("customer_api").describe("Source identifier such as customer_form or crm."),
        captured_at: isoTimestampSchema.optional().describe("ISO 8601 timestamp when consent was captured (required for channel='voice')."),
        evidence: z.record(z.string(), z.unknown()).optional().describe("Auditable evidence object (required for opt_in, e.g. { form_id, source_url, accepted_at })."),
        from: senderOverrideSchema,
      }).meta({ examples: [{ to: "12025550123", scope: "marketing", status: "opt_out", source: "crm" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, channel, scope, status, source, captured_at, evidence, from }) => execute(async () => {
      if (channel === "whatsapp" && !scope) {
        throw new Error("missing_consent_scope: Provide scope ('service' or 'marketing') for WhatsApp consent.");
      }
      if (channel === "voice" && !captured_at) {
        throw new Error("missing_captured_at: Provide ISO 8601 captured_at for voice consent.");
      }
      if (status === "opt_in" && (!evidence || Object.keys(evidence).length === 0)) {
        throw new Error("consent_evidence_required: Provide a non-empty evidence object explaining how and when the contact opted in.");
      }
      const sender = resolveSender(config, from);
      const recipient = requireAllowedRecipient(config, to);
      return client.post("/v1/consent", compact({
        from: sender,
        to: recipient,
        channel: channel === "voice" ? "voice" : undefined,
        scope: channel === "whatsapp" ? scope : undefined,
        status,
        source,
        captured_at,
        evidence,
      }));
    }),
  );

  server.registerTool(
    "get_consent_config",
    {
      title: "Get WABA consent configuration",
      description: "Read WABA consent configuration: enabled state, auto_opt_in_enabled, custom opt-out keywords, and Flow copy (GET /v1/consent/config).",
      inputSchema: z.object({
        ...selector,
      }).meta({ examples: [{ from: "12025550100" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      return client.get("/v1/consent/config", selected);
    }),
  );

  server.registerTool(
    "update_consent_config",
    {
      title: "Update WABA consent configuration",
      description: "Save WABA consent copy, language (es/en/pt-BR), auto_opt_in_enabled, and custom opt-out keywords (PATCH /v1/consent/config). Call enable_consent afterward to publish updated Flow copy.",
      inputSchema: z.object({
        copy: consentCopySchema.optional(),
        auto_opt_in_enabled: z.boolean().optional().describe("When true, Easyhook automatically schedules the opt-in Flow 23h after a contact's first inbound message."),
        custom_keywords: z.array(z.string().min(1).max(80)).max(50).optional().describe("Additional business-specific opt-out phrases (fixed phrases always remain active)."),
        ...selector,
      }).meta({ examples: [{ custom_keywords: ["BAJA"] }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ copy, auto_opt_in_enabled, custom_keywords, from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      return client.patch("/v1/consent/config", compact({
        ...selected,
        copy,
        auto_opt_in_enabled,
        custom_keywords,
      }));
    }),
  );

  server.registerTool(
    "enable_consent",
    {
      title: "Enable WABA managed consent Flows",
      description: "Create/publish versioned opt-in and opt-out WhatsApp Flows and activate managed consent for the sender's WABA (POST /v1/consent/enable).",
      inputSchema: z.object({
        copy: consentCopySchema.optional(),
        auto_opt_in_enabled: z.boolean().optional(),
        custom_keywords: z.array(z.string().min(1).max(80)).max(50).optional(),
        ...selector,
      }).meta({ examples: [{ copy: { language: "es" } }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ copy, auto_opt_in_enabled, custom_keywords, from, phone_id, waba_id }) => execute(async () => {
      const selected = selectWaba(config, from, phone_id, waba_id);
      return client.post("/v1/consent/enable", compact({
        ...selected,
        copy,
        auto_opt_in_enabled,
        custom_keywords,
      }));
    }),
  );
}
