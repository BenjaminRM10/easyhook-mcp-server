import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import {
  requireAllowedChannelRecipient,
  requireAllowedRecipient,
  resolveChannel,
  resolveSender,
  type EasyhookConfig,
} from "../config.js";
import {
  compact,
  DESTRUCTIVE_ANNOTATIONS,
  execute,
  idempotencyHeaders,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import {
  clientReferenceSchema,
  contactInputSchema,
  idempotencyKeySchema,
  isoTimestampSchema,
  mediaTypeSchema,
  messageChannelSchema,
  senderOverrideSchema,
} from "../schemas.js";

export function registerMessageTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "send_text",
    {
      title: "Send text message",
      description: "Send free text now or schedule with at. WhatsApp needs an open window, otherwise use send_template. Humanized delivery adds presence on WhatsApp, Messenger, Instagram or Telegram only. Standard also supports SMS, Mercado Libre and TikTok. Billable, use idempotency_key.",
      inputSchema: z.object({
        to: contactInputSchema,
        body: z.string().min(1).max(4096).describe("Text message body."),
        delivery: z.enum(["standard", "humanized"]).default("standard").describe("Use 'humanized' for best-effort typing/read presence before sending (cannot be scheduled)."),
        from: senderOverrideSchema,
        channel: messageChannelSchema.optional(),
        at: isoTimestampSchema.optional().describe("Schedule send time (ISO 8601). Standard delivery only."),
        expires_at: isoTimestampSchema.optional().describe("Optional dispatch deadline strictly after 'at' (defaults to at + 15 min)."),
        client_reference: clientReferenceSchema,
        message_id: z.string().min(1).max(512).optional().describe("Optional inbound message id for humanized read/typing receipts."),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", body: "Hola", idempotency_key: "order-42" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, body, delivery, from, channel, at, expires_at, client_reference, message_id, idempotency_key }) =>
      execute(async () => {
        if (delivery === "humanized" && at) {
          throw new Error("humanized_delivery_cannot_be_scheduled: Omit 'at' or use delivery='standard'.");
        }
        const sender = resolveSender(config, from);
        const effectiveChannel = resolveChannel(config, channel);
        const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel, sender);
        const path = delivery === "humanized" ? "/v1/messages/humanized-text" : "/v1/messages/text";
        return client.post(
          path,
          compact({
            from: sender,
            to: recipient,
            body,
            at,
            expires_at,
            client_reference,
            message_id,
            channel: effectiveChannel,
          }),
          { headers: idempotencyHeaders(idempotency_key) },
        );
      }),
  );

  server.registerTool(
    "send_media",
    {
      title: "Send media message",
      description: "Send an image, video, audio, document, sticker, or file using reusable media_name (from upload_media/list_media), provider media id, or a public HTTPS link. For a local Messenger/Instagram file use send_channel_file. Schedule with at except MMS. Billable.",
      inputSchema: z.object({
        to: contactInputSchema,
        type: mediaTypeSchema,
        media_name: z.string().min(1).max(200).optional().describe("Organization reusable media name from list_media or upload_media."),
        id: z.string().min(1).max(512).optional().describe("Existing provider/Meta media id."),
        link: z.string().url().optional().describe("Credential-free public HTTPS media URL."),
        caption: z.string().max(1024).optional().describe("Optional caption (image, video, document only; not supported on audio/sticker)."),
        filename: z.string().max(255).optional().describe("Optional display filename for document/file."),
        from: senderOverrideSchema,
        channel: messageChannelSchema.optional(),
        at: isoTimestampSchema.optional().describe("Optional ISO 8601 schedule time."),
        expires_at: isoTimestampSchema.optional().describe("Optional dispatch deadline strictly after 'at'."),
        client_reference: clientReferenceSchema,
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", type: "document", media_name: "catalog" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, type, media_name, id, link, caption, filename, from, channel, at, expires_at, client_reference, idempotency_key }) =>
      execute(async () => {
        if ([media_name, id, link].filter(Boolean).length !== 1) {
          throw new Error("invalid_media_source: Provide exactly one of media_name, id, or link.");
        }
        const sender = resolveSender(config, from);
        const effectiveChannel = resolveChannel(config, channel);
        const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel, sender);
        return client.post(
          "/v1/messages/media",
          compact({
            from: sender,
            to: recipient,
            type: type === "file" ? "document" : type,
            media_name,
            id,
            link,
            caption,
            filename,
            at,
            expires_at,
            client_reference,
            channel: effectiveChannel,
          }),
          { headers: idempotencyHeaders(idempotency_key) },
        );
      }),
  );

  server.registerTool(
    "send_interactive",
    {
      title: "Send interactive buttons",
      description: "Send 1-3 reply or URL buttons on WhatsApp (up to 3 reply OR 1 URL, cannot mix), Messenger, Instagram, Telegram, or TikTok (reply only). Can debit wallet.",
      inputSchema: z.object({
        to: contactInputSchema,
        body: z.string().min(1).max(1024).describe("Prompt text shown above the buttons."),
        buttons: z.array(z.object({
          type: z.enum(["reply", "url"]),
          title: z.string().min(1).max(20).describe("Visible button label (<=20 chars)."),
          payload: z.string().min(1).max(64).optional().describe("Stable callback payload for 'reply' buttons (<=64 UTF-8 bytes)."),
          url: z.string().url().optional().describe("Public HTTPS URL for 'url' buttons."),
        })).min(1).max(3),
        from: senderOverrideSchema,
        channel: messageChannelSchema.optional(),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", body: "¿Confirmas?", buttons: [{ type: "reply", title: "Sí", payload: "yes" }] }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, body, buttons, from, channel, idempotency_key }) => execute(async () => {
      for (const button of buttons) {
        if (button.type === "reply" && !button.payload) {
          throw new Error("missing_button_payload: Each 'reply' button requires a non-empty 'payload'.");
        }
        if (button.type === "url" && !button.url) {
          throw new Error("missing_button_url: Each 'url' button requires a public HTTPS 'url'.");
        }
      }
      const sender = resolveSender(config, from);
      const effectiveChannel = resolveChannel(config, channel);
      const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel, sender);
      return client.post(
        "/v1/messages/interactive",
        compact({ from: sender, to: recipient, body, buttons, channel: effectiveChannel }),
        { headers: idempotencyHeaders(idempotency_key) },
      );
    }),
  );

  server.registerTool(
    "send_quick_replies",
    {
      title: "Send Messenger/Instagram quick replies",
      description: "Send a text prompt with 1-13 quick-reply buttons on Messenger or Instagram. Selections arrive as message.quick_reply. Can debit wallet.",
      inputSchema: z.object({
        to: contactInputSchema,
        body: z.string().min(1).max(2000).describe("Prompt text shown above the quick replies."),
        quick_replies: z.array(z.object({
          title: z.string().min(1).max(20).describe("Visible label (<=20 chars)."),
          payload: z.string().min(1).max(1000).describe("Stable application payload (<=1000 chars)."),
        })).min(1).max(13),
        from: senderOverrideSchema,
        channel: z.enum(["messenger", "instagram"]).optional(),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "user_42", from: "page_1", channel: "messenger", body: "Choose", quick_replies: [{ title: "Yes", payload: "yes" }] }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, body, quick_replies, from, channel, idempotency_key }) => execute(async () => {
      const sender = resolveSender(config, from);
      const effectiveChannel = resolveChannel(config, channel);
      const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel ?? "messenger", sender);
      return client.post(
        "/v1/messages/quick-replies",
        compact({ from: sender, to: recipient, body, quick_replies, channel: effectiveChannel }),
        { headers: idempotencyHeaders(idempotency_key) },
      );
    }),
  );

  server.registerTool(
    "reply_to_message",
    {
      title: "Reply contextually to a message",
      description: "Send a quoted contextual text reply to a specific inbound message_id on WhatsApp, Messenger, Instagram, Telegram, or TikTok. Can debit wallet.",
      inputSchema: z.object({
        to: contactInputSchema,
        message_id: z.string().min(1).max(512).describe("Provider message id (e.g. wamid) to quote."),
        body: z.string().min(1).max(4096).describe("Reply text."),
        from: senderOverrideSchema,
        channel: messageChannelSchema.optional(),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", message_id: "wamid.1", body: "Gracias" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, message_id, body, from, channel, idempotency_key }) => execute(async () => {
      const sender = resolveSender(config, from);
      const effectiveChannel = resolveChannel(config, channel);
      const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel, sender);
      return client.post(
        "/v1/messages/reply",
        compact({ from: sender, to: recipient, message_id, body, channel: effectiveChannel }),
        { headers: idempotencyHeaders(idempotency_key) },
      );
    }),
  );

  server.registerTool(
    "react_to_message",
    {
      title: "React to a message",
      description: "Add or remove an emoji reaction on a message (WhatsApp or Telegram). Pass empty string '' as emoji to remove an existing reaction.",
      inputSchema: z.object({
        to: contactInputSchema,
        message_id: z.string().min(1).max(512).describe("Target provider message id."),
        emoji: z.string().max(16).describe("Emoji character (e.g. '👍') or '' to remove reaction."),
        from: senderOverrideSchema,
        channel: messageChannelSchema.optional(),
      }).meta({ examples: [{ to: "12025550123", message_id: "wamid.1", emoji: "👍" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, message_id, emoji, from, channel }) => execute(async () => {
      const sender = resolveSender(config, from);
      const effectiveChannel = resolveChannel(config, channel);
      const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel, sender);
      return client.post(
        "/v1/messages/reaction",
        {
          ...compact({ from: sender, to: recipient, message_id, channel: effectiveChannel }),
          emoji,
        },
      );
    }),
  );

  server.registerTool(
    "mark_message_read",
    {
      title: "Mark message as read",
      description: "Send a read receipt for an inbound message on WhatsApp, Messenger, Instagram, or TikTok.",
      inputSchema: z.object({
        to: contactInputSchema,
        message_id: z.string().min(1).max(512).describe("Inbound provider message id."),
        from: senderOverrideSchema,
        channel: messageChannelSchema.optional(),
      }).meta({ examples: [{ to: "12025550123", message_id: "wamid.1" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, message_id, from, channel }) => execute(async () => {
      const sender = resolveSender(config, from);
      const effectiveChannel = resolveChannel(config, channel);
      const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel, sender);
      return client.post("/v1/messages/read", compact({ from: sender, to: recipient, message_id, channel: effectiveChannel }));
    }),
  );

  server.registerTool(
    "show_typing",
    {
      title: "Show typing indicator",
      description: "Send a best-effort typing indicator for a conversation on WhatsApp, Messenger, Instagram, Telegram, or TikTok.",
      inputSchema: z.object({
        to: contactInputSchema,
        message_id: z.string().min(1).max(512).describe("Recent inbound provider message id."),
        from: senderOverrideSchema,
        channel: messageChannelSchema.optional(),
      }).meta({ examples: [{ to: "12025550123", message_id: "wamid.1" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, message_id, from, channel }) => execute(async () => {
      const sender = resolveSender(config, from);
      const effectiveChannel = resolveChannel(config, channel);
      const recipient = requireAllowedChannelRecipient(config, to, effectiveChannel, sender);
      return client.post("/v1/messages/typing", compact({ from: sender, to: recipient, message_id, channel: effectiveChannel }));
    }),
  );

  server.registerTool(
    "send_template",
    {
      title: "Send WhatsApp template message",
      description: "Send or schedule an APPROVED WhatsApp template (works outside the 24h service window when contact has opt-in). Use list_templates first. Match parameters.body to the template's ordered array or named fields. Can debit wallet.",
      inputSchema: z.object({
        to: contactInputSchema,
        template_id: z.string().min(1).max(256).optional().describe("Copy list_templates.id (local row ID). For list_templates.template_id use meta_template_id instead."),
        template_name: z.string().min(1).max(512).optional().describe("Template name from list_templates (provide template_name or meta_template_id)."),
        language: z.string().min(2).max(32).optional().describe("Template language code such as es_MX or en_US."),
        meta_template_id: z.string().min(1).max(128).optional().describe("Optional Meta template ID instead of template_name."),
        parameters: z.record(z.string(), z.unknown()).optional().describe("Friendly variables, e.g. { body: ['Ana', '1234'] } or { body: { customer_name: 'Ana' } }."),
        media: z.object({
          link: z.string().url().optional(),
          id: z.string().min(1).optional(),
          name: z.string().min(1).optional().describe("Reusable Easyhook media name from list_media."),
          filename: z.string().max(255).optional().describe("Filename for document header."),
        }).optional().describe("Optional dynamic header media override (provide exactly one of link, id, or name)."),
        components: z.array(z.record(z.string(), z.unknown())).optional().describe("Raw Meta components (overrides parameters)."),
        from: senderOverrideSchema,
        at: isoTimestampSchema.optional().describe("Optional ISO 8601 schedule time."),
        expires_at: isoTimestampSchema.optional().describe("Optional dispatch deadline strictly after 'at'."),
        client_reference: clientReferenceSchema,
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", template_name: "pedido", language: "es_MX", parameters: { body: ["Ada", "42"] } }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, template_id, template_name, language, meta_template_id, parameters, media, components, from, at, expires_at, client_reference, idempotency_key }) =>
      execute(async () => {
        if (!template_id && !template_name && !meta_template_id) {
          throw new Error("missing_template_reference: Use template_name from list_templates.name, template_id from id or meta_template_id from template_id.");
        }
        if (template_id && (template_name || meta_template_id)) {
          throw new Error("ambiguous_template: Use template_id alone or omit it to select by name or Meta ID.");
        }
        if (media && [media.link, media.id, media.name].filter(Boolean).length !== 1) {
          throw new Error("invalid_template_media: media must include exactly one of link, id, or name.");
        }
        const sender = resolveSender(config, from);
        const recipient = requireAllowedRecipient(config, to);
        return client.post(
          "/v1/messages/template",
          compact({
            from: sender,
            to: recipient,
            template_id,
            template: template_id ? undefined : compact({ name: template_name, language, meta_template_id }),
            parameters,
            media: media ? compact(media) : undefined,
            components,
            at,
            expires_at,
            client_reference,
          }),
          { headers: idempotencyHeaders(idempotency_key) },
        );
      }),
  );

  server.registerTool(
    "get_scheduled_message",
    {
      title: "Get scheduled message status",
      description: "Reconcile a scheduled message by its scheduled_message_id: inspect status (scheduled/processing/sent/failed/cancelled), message_id (WAMID), provider_status, and retry/fallback diagnostics.",
      inputSchema: z.object({
        scheduled_message_id: z.string().min(1).max(256).describe("The scheduled_message.id returned when scheduling."),
      }).meta({ examples: [{ scheduled_message_id: "schedule-1" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ scheduled_message_id }) => execute(async () =>
      client.get(`/v1/scheduled-messages/${encodeURIComponent(scheduled_message_id)}`),
    ),
  );

  server.registerTool(
    "cancel_scheduled_message",
    {
      title: "Cancel a scheduled message",
      description: "Cancel a pending scheduled message before processing starts (DELETE /v1/scheduled-messages/{id}).",
      inputSchema: z.object({
        scheduled_message_id: z.string().min(1).max(256).describe("The scheduled_message.id to cancel."),
      }).meta({ examples: [{ scheduled_message_id: "schedule-1" }] }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ scheduled_message_id }) => execute(async () =>
      client.delete(`/v1/scheduled-messages/${encodeURIComponent(scheduled_message_id)}`),
    ),
  );
}
