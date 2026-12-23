import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import {
  compact,
  compactStrings,
  DESTRUCTIVE_ANNOTATIONS,
  execute,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  isRecord,
  paginateArray,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import {
  paginationLimitSchema,
  paginationOffsetSchema,
  webhookProviderSchema,
  webhookScopeTypeSchema,
} from "../schemas.js";

export function registerWebhookTools(server: McpServer, client: EasyhookClient): void {
  server.registerTool(
    "list_webhooks",
    {
      title: "List webhook subscriptions",
      description: "List customer webhook subscriptions owned by the organization (GET /v1/webhooks) with URL, providers, events, scope, auth type, and status. Never exposes secrets. Supports filtering and pagination.",
      inputSchema: z.object({
        provider: webhookProviderSchema.optional().describe("Optional filter by provider (e.g. whatsapp, instagram, voice)."),
        status: z.string().min(1).max(64).optional().describe("Optional filter by status (e.g. active, paused)."),
        limit: paginationLimitSchema(25),
        offset: paginationOffsetSchema,
      }).meta({ examples: [{ status: "paused" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ provider, status, limit, offset }) => execute(async () => {
      const response = await client.get("/v1/webhooks");
      if (!isRecord(response) || !Array.isArray(response.webhooks)) return response;
      let webhooks = response.webhooks as unknown[];
      if (provider) {
        webhooks = webhooks.filter((hook) =>
          isRecord(hook) && Array.isArray(hook.providers) && hook.providers.includes(provider),
        );
      }
      if (status) {
        const wanted = status.toLowerCase();
        webhooks = webhooks.filter((hook) => isRecord(hook) && String(hook.status ?? "").toLowerCase() === wanted);
      }
      const page = paginateArray(webhooks, limit, offset);
      return { webhooks: page.items, pagination: page.pagination };
    }),
  );

  server.registerTool(
    "get_webhook",
    {
      title: "Get one webhook subscription",
      description: "Read details of a single webhook subscription by webhook_id (GET /v1/webhooks/{id}) without exposing its secret.",
      inputSchema: z.object({
        webhook_id: z.string().min(1).max(256).describe("Webhook subscription ID from list_webhooks."),
      }).meta({ examples: [{ webhook_id: "hook-1" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ webhook_id }) => execute(async () =>
      client.get(`/v1/webhooks/${encodeURIComponent(webhook_id)}`),
    ),
  );

  server.registerTool(
    "get_webhook_options",
    {
      title: "Discover valid webhook providers, events, and scopes",
      description: "Discover compatible providers, event filters, scope_types, and connected scope_identifiers (numbers/aliases) for creating or updating webhooks. For email channel scopes use the mailbox address from list_senders.",
      inputSchema: z.object({
        provider: webhookProviderSchema.default("*").describe("Provider to inspect compatible events and scopes for (default '*')."),
        scope_type: webhookScopeTypeSchema.default("organization").describe("Scope level to inspect identifiers for (default 'organization')."),
      }).meta({ examples: [{ provider: "gmail", scope_type: "channel" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ provider, scope_type }) => execute(async () =>
      client.get("/v1/webhooks/options", compactStrings({ provider, scope_type })),
    ),
  );

  server.registerTool(
    "create_webhook",
    {
      title: "Create a webhook subscription",
      description: "Create a customer webhook subscription (POST /v1/webhooks). Call get_webhook_options first to confirm valid events and scope identifiers. The returned secret is shown only once.",
      inputSchema: z.object({
        name: z.string().min(1).max(160).describe("Human-readable subscription name."),
        url: z.string().url().describe("Public HTTPS destination URL (HTTP and private IPs are rejected)."),
        providers: z.array(webhookProviderSchema).min(1).describe("Providers to subscribe to (select ['*'] alone for all providers)."),
        events: z.array(z.string().min(1).max(128)).min(1).describe("Event filters from get_webhook_options (e.g. ['message.*', 'status.*'] or ['*'])."),
        scope: z.object({
          type: webhookScopeTypeSchema,
          from: z.string().min(1).max(256).optional().describe("Required for 'phone', 'waba', and 'channel' scopes (public number or channel alias from get_webhook_options)."),
        }).optional().describe("Defaults to { type: 'organization' }."),
        auth_type: z.enum(["hmac", "bearer", "custom_header", "none"]).default("hmac"),
        auth_header_name: z.string().min(1).max(128).optional().describe("Required only when auth_type='custom_header'. Cannot be Authorization or X-Easyhook-*."),
      }).meta({ examples: [{ name: "Inbox", url: "https://example.org/hooks", providers: ["whatsapp"], events: ["message.text"] }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, url, providers, events, scope, auth_type, auth_header_name }) => execute(async () => {
      if (!/^https:\/\//i.test(url)) {
        throw new Error("invalid_hook_url: Webhook URL must use HTTPS.");
      }
      if (auth_type === "custom_header" && !auth_header_name) {
        throw new Error("missing_auth_header_name: Provide auth_header_name when auth_type='custom_header'.");
      }
      if (scope && scope.type !== "organization" && !scope.from) {
        throw new Error("missing_scope_from: Provide scope.from for phone, waba, or channel scopes (use get_webhook_options to list valid identifiers).");
      }
      return client.post("/v1/webhooks", compact({
        name,
        url,
        providers,
        events,
        scope: scope ? compact(scope) : undefined,
        auth_type,
        auth_header_name,
      }));
    }),
  );

  server.registerTool(
    "update_webhook_events",
    {
      title: "Update webhook subscribed events",
      description: "Replace the subscribed events of an existing webhook (PATCH /v1/webhooks/{id}) without changing its URL, secret, auth, providers, or scope.",
      inputSchema: z.object({
        webhook_id: z.string().min(1).max(256).describe("Webhook subscription ID from list_webhooks."),
        events: z.array(z.string().min(1).max(128)).min(1).describe("Complete replacement list of event filters (e.g. ['message.*', 'status.*', 'message_echo.*'])."),
      }).meta({ examples: [{ webhook_id: "hook-1", events: ["message.*"] }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ webhook_id, events }) => execute(async () =>
      client.patch(`/v1/webhooks/${encodeURIComponent(webhook_id)}`, { events }),
    ),
  );

  for (const action of ["pause", "resume"] as const) {
    server.registerTool(
      `${action}_webhook`,
      {
        title: action === "pause" ? "Pause webhook deliveries" : "Resume webhook deliveries",
        description: action === "pause"
          ? "Temporarily stop deliveries without deleting the subscription or rotating its secret. Use resume_webhook to restart."
          : "Restart a paused webhook after fixing the receiver. Use replay_webhook_deliveries separately for failed events.",
        inputSchema: z.object({
          webhook_id: z.string().trim().min(1).max(256).describe("Subscription id from list_webhooks."),
        }).meta({ examples: [{ webhook_id: "hook-1" }] }),
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
      },
      async ({ webhook_id }) => execute(async () =>
        client.post(`/v1/webhooks/${encodeURIComponent(webhook_id)}/${action}`, {}),
      ),
    );
  }

  server.registerTool(
    "delete_webhook",
    {
      title: "Delete a webhook subscription",
      description: "Permanently remove a subscription. For a temporary stop use pause_webhook.",
      inputSchema: z.object({
        webhook_id: z.string().min(1).max(256).describe("Webhook subscription ID from list_webhooks."),
      }).meta({ examples: [{ webhook_id: "hook-1" }] }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ webhook_id }) => execute(async () =>
      client.delete(`/v1/webhooks/${encodeURIComponent(webhook_id)}`),
    ),
  );

  server.registerTool(
    "replay_webhook_deliveries",
    {
      title: "Replay failed webhook deliveries",
      description: "Requeue up to 100 failed/dead deliveries for a webhook (POST /v1/webhooks/{id}/replay) preserving original idempotency keys. For stored messages or contacts use start_webhook_history_replay.",
      inputSchema: z.object({
        webhook_id: z.string().min(1).max(256).describe("Webhook subscription ID from list_webhooks."),
        sync_id: z.string().min(1).max(256).optional().describe("Optional sync_id filter."),
        limit: z.number().int().min(1).max(100).default(100).describe("Maximum failed deliveries to requeue (1-100, default 100)."),
      }).meta({ examples: [{ webhook_id: "hook-1", limit: 10 }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ webhook_id, sync_id, limit }) => execute(async () =>
      client.post(`/v1/webhooks/${encodeURIComponent(webhook_id)}/replay`, compact({ sync_id, limit })),
    ),
  );

  server.registerTool(
    "start_webhook_history_replay",
    {
      title: "Start webhook history or contacts replay",
      description: "Re-send stored coexistence History messages or App State contacts to an active webhook (POST /v1/webhooks/{id}/history-replays).",
      inputSchema: z.object({
        webhook_id: z.string().min(1).max(256).describe("Active webhook subscription ID."),
        phone_id: z.string().min(1).max(256).describe("Easyhook phone_id whose stored history/contacts should be replayed."),
        replay_type: z.enum(["history", "contacts"]).default("history"),
        max_events: z.number().int().min(1).max(100000).optional().describe("Optional cap on events to replay (1-100000)."),
      }).meta({ examples: [{ webhook_id: "hook-1", phone_id: "phone-1", replay_type: "contacts" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ webhook_id, phone_id, replay_type, max_events }) => execute(async () =>
      client.post(
        `/v1/webhooks/${encodeURIComponent(webhook_id)}/history-replays`,
        compact({ phone_id, replay_type, max_events }),
      ),
    ),
  );

  server.registerTool(
    "get_webhook_history_replay",
    {
      title: "Get webhook history replay progress",
      description: "Check status and progress of a persistent webhook history replay (GET /v1/webhooks/{id}/history-replays/{replay_id}).",
      inputSchema: z.object({
        webhook_id: z.string().min(1).max(256).describe("Webhook subscription ID."),
        replay_id: z.string().min(1).max(256).describe("History replay ID returned by start_webhook_history_replay."),
      }).meta({ examples: [{ webhook_id: "hook-1", replay_id: "replay-1" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ webhook_id, replay_id }) => execute(async () =>
      client.get(`/v1/webhooks/${encodeURIComponent(webhook_id)}/history-replays/${encodeURIComponent(replay_id)}`),
    ),
  );
}
