import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { requireAllowedEmailRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import {
  compact,
  execute,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  idempotencyHeaders,
  readLocalFileForUpload,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import { idempotencyKeySchema, senderOverrideSchema } from "../schemas.js";

const emailAttachmentInputSchema = z.object({
  file_path: z.string().min(1).max(1024).optional().describe("Local file path to attach (filename and content_type inferred automatically)."),
  filename: z.string().min(1).max(255).optional().describe("Attachment filename (required when using content_base64)."),
  content_type: z.string().min(3).max(128).optional().describe("MIME type (required when using content_base64)."),
  content_base64: z.string().min(1).optional().describe("Base64-encoded attachment bytes."),
});

type EmailAttachmentInput = z.infer<typeof emailAttachmentInputSchema>;

export function registerEmailTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "send_email",
    {
      title: "Send or reply to an email",
      description: "Send a new email or threaded reply through a connected Gmail, Outlook, or IMAP/SMTP mailbox (POST /v1/messages/email). Supports plain text, HTML, reply_to_message_id, and up to 10 attachments (20MB total). Can debit wallet.",
      inputSchema: z.object({
        to: z.string().min(3).max(320).describe("Recipient email address (or configured contact name)."),
        subject: z.string().min(1).max(998).describe("Email subject line."),
        body: z.string().min(1).optional().describe("Plain-text body (provide body, html, or both)."),
        html: z.string().min(1).optional().describe("Optional HTML body."),
        reply_to_message_id: z.string().min(1).max(512).optional().describe("Normalized inbound message.id to reply inside its thread."),
        thread_id: z.string().min(1).max(512).optional().describe("Optional provider thread ID (advanced)."),
        in_reply_to: z.string().min(1).max(512).optional().describe("Optional RFC In-Reply-To header (advanced)."),
        references: z.string().min(1).max(2048).optional().describe("Optional RFC References header (advanced)."),
        attachments: z.array(emailAttachmentInputSchema).max(10).optional().describe("Up to 10 attachments (20MB total). Each accepts file_path or content_base64."),
        from: senderOverrideSchema.describe("Connected Gmail, Outlook, or IMAP/SMTP email address (defaults to EASYHOOK_FROM)."),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ from: "team@example.org", to: "ada@example.org", subject: "Visit", body: "Welcome" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, subject, body, html, reply_to_message_id, thread_id, in_reply_to, references, attachments, from, idempotency_key }) =>
      execute(async () => {
        if (!body && !html) {
          throw new Error("missing_email_body: Provide at least one of 'body' (plain text) or 'html'.");
        }
        const sender = resolveSender(config, from);
        const recipient = requireAllowedEmailRecipient(config, to);
        const resolvedAttachments = attachments ? await resolveEmailAttachments(attachments) : undefined;
        return client.post(
          "/v1/messages/email",
          compact({
            from: sender,
            to: recipient,
            subject,
            body,
            html,
            reply_to_message_id,
            thread_id,
            in_reply_to,
            references,
            attachments: resolvedAttachments,
          }),
          { headers: idempotencyHeaders(idempotency_key) },
        );
      }),
  );

  server.registerTool(
    "forward_email",
    {
      title: "Forward an email message",
      description: "Forward an existing email message by message_id to another address with an optional note (POST /v1/messages/email/forward). Can debit wallet.",
      inputSchema: z.object({
        to: z.string().min(3).max(320).describe("Forward destination email address."),
        message_id: z.string().min(1).max(512).describe("Provider email message_id to forward."),
        note: z.string().max(4096).optional().describe("Optional note prepended to the forwarded email."),
        from: senderOverrideSchema,
      }).meta({ examples: [{ from: "team@example.org", to: "ada@example.org", message_id: "mail-1" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, message_id, note, from }) => execute(async () => {
      const sender = resolveSender(config, from);
      const recipient = requireAllowedEmailRecipient(config, to);
      return client.post("/v1/messages/email/forward", compact({ from: sender, to: recipient, message_id, note }));
    }),
  );

  server.registerTool(
    "email_action",
    {
      title: "Update email message state",
      description: "Mark email read, unread or archived on Gmail, Outlook or IMAP/SMTP using the id from get_recent_messages. For chat receipts use mark_message_read.",
      inputSchema: z.object({
        message_id: z.string().min(1).max(512).describe("Provider email message_id."),
        action: z.enum(["mark_read", "mark_unread", "archive"]),
        from: senderOverrideSchema,
      }).meta({ examples: [{ from: "team@example.org", message_id: "mail-1", action: "archive" }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ message_id, action, from }) => execute(async () => {
      const sender = resolveSender(config, from);
      return client.post("/v1/email/actions", { from: sender, message_id, action });
    }),
  );

  server.registerTool(
    "save_email_draft",
    {
      title: "Create or update an email draft",
      description: "Create a new email draft (POST /v1/email/drafts) or replace an existing draft when draft_id is provided (PUT /v1/email/drafts/{draft_id}).",
      inputSchema: z.object({
        draft_id: z.string().min(1).max(256).optional().describe("Existing draft_id to replace; omit to create a new draft."),
        to: z.string().min(3).max(320).describe("Recipient email address."),
        subject: z.string().min(1).max(998),
        body: z.string().min(1).optional(),
        html: z.string().min(1).optional(),
        attachments: z.array(emailAttachmentInputSchema).max(10).optional(),
        from: senderOverrideSchema,
      }).meta({ examples: [{ from: "team@example.org", to: "ada@example.org", subject: "Visit", body: "Welcome" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ draft_id, to, subject, body, html, attachments, from }) => execute(async () => {
      if (!body && !html) {
        throw new Error("missing_email_body: Provide at least one of 'body' or 'html'.");
      }
      const sender = resolveSender(config, from);
      const recipient = requireAllowedEmailRecipient(config, to);
      const resolvedAttachments = attachments ? await resolveEmailAttachments(attachments) : undefined;
      const payload = compact({ from: sender, to: recipient, subject, body, html, attachments: resolvedAttachments });
      return draft_id
        ? client.put(`/v1/email/drafts/${encodeURIComponent(draft_id)}`, payload)
        : client.post("/v1/email/drafts", payload);
    }),
  );

  server.registerTool(
    "send_email_draft",
    {
      title: "Send an email draft",
      description: "Send a previously saved email draft by draft_id (POST /v1/email/drafts/{draft_id}/send). Can debit wallet.",
      inputSchema: z.object({
        draft_id: z.string().min(1).max(256).describe("Draft ID returned by save_email_draft."),
        from: senderOverrideSchema,
      }).meta({ examples: [{ from: "team@example.org", draft_id: "draft-1" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ draft_id, from }) => execute(async () => {
      const sender = resolveSender(config, from);
      return client.post(`/v1/email/drafts/${encodeURIComponent(draft_id)}/send`, { from: sender });
    }),
  );
}

async function resolveEmailAttachments(inputs: EmailAttachmentInput[]) {
  const results: Array<{ filename: string; content_type: string; content_base64: string }> = [];
  for (const item of inputs) {
    if (Boolean(item.file_path) === Boolean(item.content_base64)) {
      throw new Error("invalid_email_attachment: Provide exactly one of file_path or content_base64 for each attachment.");
    }
    if (item.file_path) {
      const loaded = await readLocalFileForUpload(item.file_path, 20 * 1024 * 1024);
      results.push({
        filename: item.filename ?? loaded.file_name,
        content_type: item.content_type ?? loaded.file_type,
        content_base64: loaded.file_base64,
      });
    } else {
      if (!item.filename || !item.content_type || !item.content_base64) {
        throw new Error("invalid_email_attachment: filename and content_type are required with content_base64.");
      }
      results.push({
        filename: item.filename,
        content_type: item.content_type,
        content_base64: item.content_base64,
      });
    }
  }
  return results;
}
