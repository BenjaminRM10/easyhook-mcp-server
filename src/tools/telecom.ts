import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient, QueryParams } from "../client.js";
import { requireAllowedRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import {
  compact,
  compactStrings,
  execute,
  IDEMPOTENT_WRITE_ANNOTATIONS,
  idempotencyHeaders,
  isRecord,
  paginateArray,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from "../helpers.js";
import {
  contactInputSchema,
  idempotencyKeySchema,
  paginationLimitSchema,
  paginationOffsetSchema,
  senderOverrideSchema,
} from "../schemas.js";

const telecomCapabilitySchema = z.enum([
  "sms.outbound",
  "sms.inbound",
  "mms.outbound",
  "mms.inbound",
  "voice.outbound",
  "voice.inbound",
  "voice.webrtc",
]);

const callRouteDestinationSchema = z.object({
  kind: z.enum(["web", "mobile", "external_phone"]),
  label: z.string().min(1).max(80).optional(),
  phone_number: z.string().min(7).max(24).optional().describe("E.164 phone number (required when kind='external_phone'; unsupported on WhatsApp)."),
  priority: z.number().int().min(1).max(1000).default(100),
  enabled: z.boolean().default(true),
});

export function registerTelecomTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "get_telecom_capabilities",
    {
      title: "Get telecom and calling capabilities",
      description: "Inspect configured telephony providers (Telnyx, WhatsApp Calling), routing defaults, and contract versions (GET /v1/telecom/capabilities).",
      inputSchema: z.object({}).meta({ examples: [{}] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => execute(async () => client.get("/v1/telecom/capabilities")),
  );

  server.registerTool(
    "list_telecom_numbers",
    {
      title: "List organization telecom numbers",
      description: "List purchased/connected Telefonía numbers owned by the organization with capabilities and billing status (GET /v1/telecom/numbers). Supports pagination.",
      inputSchema: z.object({
        limit: paginationLimitSchema(25),
        offset: paginationOffsetSchema,
      }).meta({ examples: [{ limit: 5 }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ limit, offset }) => execute(async () => {
      const response = await client.get("/v1/telecom/numbers");
      if (!isRecord(response) || !Array.isArray(response.numbers)) return response;
      const page = paginateArray(response.numbers, limit, offset);
      return { numbers: page.items, pagination: page.pagination };
    }),
  );

  server.registerTool(
    "search_available_numbers",
    {
      title: "Search available phone numbers to buy",
      description: "Search purchasable phone number inventory with pricing quotes (activation, prorated initial period, monthly, due_today) without purchasing (GET /v1/telecom/numbers/available).",
      inputSchema: z.object({
        country_code: z.string().length(2).describe("Two-letter ISO country code (e.g. US, CA, MX)."),
        area_code: z.string().min(1).max(10).optional().describe("Optional area/region code (e.g. 81, 312)."),
        contains: z.string().min(1).max(15).optional().describe("Optional digits/pattern the number should contain."),
        number_type: z.enum(["local", "toll_free", "mobile", "national", "shared_cost", "landline"]).default("local"),
        capabilities: z.array(telecomCapabilitySchema).optional().describe("Optional required capabilities filter."),
        limit: z.number().int().min(1).max(50).default(20),
      }).meta({ examples: [{ country_code: "MX", area_code: "81", limit: 5 }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ country_code, area_code, contains, number_type, capabilities, limit }) => execute(async () => {
      const query: QueryParams = {
        ...compactStrings({
          country_code: country_code.toUpperCase(),
          area_code,
          contains,
          number_type,
          limit: String(limit),
        }),
        ...(capabilities && capabilities.length > 0 ? { capabilities } : {}),
      };
      return client.get("/v1/telecom/numbers/available", query);
    }),
  );

  server.registerTool(
    "get_call_routing",
    {
      title: "Get inbound call routing policy",
      description: "Read inbound call distribution policy for a Telnyx or WhatsApp number (GET /v1/call-routing).",
      inputSchema: z.object({
        phone_id: z.string().min(1).max(256).optional().describe("Telecom number ID or WhatsApp phone_id."),
        channel: z.enum(["phone", "whatsapp"]).optional().describe("Set 'whatsapp' when querying a WhatsApp phone_id."),
      }).meta({ examples: [{ phone_id: "phone-1", channel: "whatsapp" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ phone_id, channel }) => execute(async () =>
      client.get("/v1/call-routing", compactStrings({ phone_id, channel })),
    ),
  );

  server.registerTool(
    "update_call_routing",
    {
      title: "Update inbound call routing policy",
      description: "Configure inbound call routing strategy, ring timeout (8-30s), max attempts (1-20), and ordered destinations (PATCH /v1/call-routing).",
      inputSchema: z.object({
        phone_id: z.string().min(1).max(256).optional().describe("Telecom number ID or WhatsApp phone_id."),
        channel: z.enum(["phone", "whatsapp"]).optional(),
        strategy: z.enum(["assigned_then_round_robin", "round_robin", "api_only"]).optional(),
        ring_timeout_seconds: z.number().int().min(8).max(30).optional(),
        max_attempts: z.number().int().min(1).max(20).optional(),
        owner_admin_fallback: z.boolean().optional(),
        external_phone_strategy: z.enum(["round_robin", "random"]).optional(),
        destinations: z.array(callRouteDestinationSchema).max(20).optional(),
      }).meta({ examples: [{ phone_id: "phone-1", strategy: "round_robin", ring_timeout_seconds: 20 }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ phone_id, channel, strategy, ring_timeout_seconds, max_attempts, owner_admin_fallback, external_phone_strategy, destinations }) =>
      execute(async () =>
        client.patch(
          "/v1/call-routing",
          compact({
            strategy,
            ring_timeout_seconds,
            max_attempts,
            owner_admin_fallback,
            external_phone_strategy,
            destinations,
          }),
          { query: compactStrings({ phone_id, channel }) },
        ),
      ),
  );

  server.registerTool(
    "get_whatsapp_calling_settings",
    {
      title: "Get WhatsApp Calling settings",
      description: "Read Meta WhatsApp Calling configuration for a WhatsApp number (GET /v1/whatsapp/calling/settings).",
      inputSchema: z.object({
        from: senderOverrideSchema,
        phone_id: z.string().min(1).max(256).optional(),
      }).meta({ examples: [{ from: "12025550100" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ from, phone_id }) => execute(async () => {
      if (phone_id && config.lockSender) throw new Error("sender_locked: Omit phone_id and use the configured sender.");
      const sender = phone_id ? undefined : resolveSender(config, from);
      return client.get("/v1/whatsapp/calling/settings", compactStrings({ from: sender, phone_id }));
    }),
  );

  server.registerTool(
    "update_whatsapp_calling_settings",
    {
      title: "Update WhatsApp Calling settings",
      description: "Enable/disable WhatsApp Calling, call icon visibility, or callback permission status on a WhatsApp number (PATCH /v1/whatsapp/calling/settings).",
      inputSchema: z.object({
        status: z.enum(["ENABLED", "DISABLED"]).default("ENABLED"),
        call_icon_visibility: z.enum(["DEFAULT", "DISABLE_ALL"]).default("DEFAULT"),
        callback_permission_status: z.enum(["ENABLED", "DISABLED"]).default("ENABLED"),
        from: senderOverrideSchema,
        phone_id: z.string().min(1).max(256).optional(),
      }).meta({ examples: [{ status: "DISABLED" }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ status, call_icon_visibility, callback_permission_status, from, phone_id }) => execute(async () => {
      if (phone_id && config.lockSender) throw new Error("sender_locked: Omit phone_id and use the configured sender.");
      const sender = phone_id ? undefined : resolveSender(config, from);
      return client.patch(
        "/v1/whatsapp/calling/settings",
        compact({ from: sender, phone_id, status, call_icon_visibility, callback_permission_status }),
      );
    }),
  );

  server.registerTool(
    "get_whatsapp_calling_permissions",
    {
      title: "Check WhatsApp calling permission for a contact",
      description: "Check whether business-initiated WhatsApp calls or permission requests are currently allowed by Meta for a contact (GET /v1/whatsapp/calling/permissions).",
      inputSchema: z.object({
        to: contactInputSchema,
        from: senderOverrideSchema,
        phone_id: z.string().min(1).max(256).optional(),
      }).meta({ examples: [{ to: "12025550123" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ to, from, phone_id }) => execute(async () => {
      if (phone_id && config.lockSender) throw new Error("sender_locked: Omit phone_id and use the configured sender.");
      const sender = phone_id ? undefined : resolveSender(config, from);
      const recipient = requireAllowedRecipient(config, to);
      return client.get("/v1/whatsapp/calling/permissions", compactStrings({ from: sender, phone_id, to: recipient }));
    }),
  );

  server.registerTool(
    "request_whatsapp_calling_permission",
    {
      title: "Request WhatsApp calling permission",
      description: "Send Meta's explicit business-initiated WhatsApp call permission request to a contact (POST /v1/whatsapp/calling/permissions). Places a refundable wallet hold; charged only if Meta accepts.",
      inputSchema: z.object({
        to: contactInputSchema,
        body: z.string().min(1).max(1024).describe("Permission request message shown to the contact."),
        from: senderOverrideSchema,
        phone_id: z.string().min(1).max(256).optional(),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", body: "May we call?" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, body, from, phone_id, idempotency_key }) => execute(async () => {
      if (phone_id && config.lockSender) throw new Error("sender_locked: Omit phone_id and use the configured sender.");
      const sender = phone_id ? undefined : resolveSender(config, from);
      const recipient = requireAllowedRecipient(config, to);
      return client.post(
        "/v1/whatsapp/calling/permissions",
        compact({ from: sender, phone_id, to: recipient, body }),
        { headers: idempotencyHeaders(idempotency_key) },
      );
    }),
  );

  server.registerTool(
    "start_call",
    {
      title: "Start a Telnyx PSTN, AI voice, or WhatsApp call",
      description: "Initiate an outbound call with server-enforced max_duration_seconds (30-14400) (POST /v1/calls). Use handler='ai' for consented outbound ElevenLabs voice AI calls on a Telnyx number. Reserves wallet balance for PSTN calls.",
      inputSchema: z.object({
        to: contactInputSchema.describe("Destination E.164 phone number (for PSTN) or WhatsApp recipient."),
        max_duration_seconds: z.number().int().min(30).max(14400).describe("Required max call duration (30-14400 seconds); determines wallet reservation."),
        channel: z.enum(["phone", "whatsapp"]).optional().describe("Required only when 'from' belongs to both PSTN and WhatsApp."),
        handler: z.enum(["human", "ai"]).default("human").describe("Use 'ai' for outbound ElevenLabs voice agent on Telnyx (requires voice opt-in)."),
        endpoint_id: z.string().min(1).max(256).optional().describe("Registered WebRTC call endpoint ID (required for human Telnyx calls)."),
        session: z.object({
          sdp_type: z.literal("offer"),
          sdp: z.string().min(1),
        }).optional().describe("WebRTC SDP offer (required for WhatsApp outbound calls)."),
        context: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe("Scalar key/value context forwarded as X-Easyhook-* SIP headers for AI calls."),
        from: senderOverrideSchema,
        phone_id: z.string().min(1).max(256).optional(),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ to: "12025550123", channel: "phone", endpoint_id: "endpoint-1", max_duration_seconds: 120 }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, max_duration_seconds, channel, handler, endpoint_id, session, context, from, phone_id, idempotency_key }) =>
      execute(async () => {
        if (phone_id && config.lockSender) throw new Error("sender_locked: Omit phone_id and use the configured sender.");
        const sender = resolveSender(config, from);
        const recipient = requireAllowedRecipient(config, to);
        // The shared resolver normalizes phones to digits. PSTN lookup requires the leading plus.
        const pstn = channel === "phone" || (!channel && (handler === "ai" || Boolean(endpoint_id)));
        const formattedTo = pstn && /^\d+$/.test(recipient) ? `+${recipient}` : recipient;
        const formattedFrom = channel !== "whatsapp" && /^\d+$/.test(sender) ? `+${sender}` : sender;
        return client.post(
          "/v1/calls",
          compact({
            from: formattedFrom,
            phone_id,
            to: formattedTo,
            channel,
            handler,
            endpoint_id,
            max_duration_seconds,
            session,
            context,
          }),
          { headers: idempotencyHeaders(idempotency_key) },
        );
      }),
  );

  server.registerTool(
    "get_call",
    {
      title: "Get call state and details",
      description: "Read normalized call state, duration, assignment, and failure diagnostics by call_id (GET /v1/calls/{id}).",
      inputSchema: z.object({
        call_id: z.string().min(1).max(256).describe("Call ID returned by start_call or call webhooks."),
      }).meta({ examples: [{ call_id: "call-1" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ call_id }) => execute(async () =>
      client.get(`/v1/calls/${encodeURIComponent(call_id)}`),
    ),
  );

  server.registerTool(
    "get_call_signaling",
    {
      title: "Get outbound WhatsApp call SDP answer",
      description: "Poll for the remote SDP answer on an outbound WhatsApp call (GET /v1/calls/{id}/signaling).",
      inputSchema: z.object({
        call_id: z.string().min(1).max(256).describe("Outbound WhatsApp call ID."),
      }).meta({ examples: [{ call_id: "call-1" }] }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ call_id }) => execute(async () =>
      client.get(`/v1/calls/${encodeURIComponent(call_id)}/signaling`),
    ),
  );

  server.registerTool(
    "control_call",
    {
      title: "Claim, answer, decline or hang up a call",
      description: "Claim an offered call with endpoint_id. For WhatsApp, pre-accept then accept with the same SDP answer. Decline routes to the next agent. Hangup ends the call.",
      inputSchema: z.object({
        call_id: z.string().min(1).max(256),
        action: z.enum(["claim", "pre-accept", "accept", "decline", "hangup"]),
        endpoint_id: z.string().min(1).max(256).optional().describe("Required for claim, pre-accept, accept, and decline."),
        sdp: z.string().min(1).optional().describe("SDP answer string (required for WhatsApp pre-accept and accept)."),
        idempotency_key: idempotencyKeySchema,
      }).meta({ examples: [{ call_id: "call-1", action: "claim", endpoint_id: "endpoint-1" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ call_id, action, endpoint_id, sdp, idempotency_key }) => execute(async () => {
      if (action !== "hangup" && !endpoint_id) {
        throw new Error(`missing_endpoint_id: endpoint_id is required for call action '${action}'.`);
      }
      if ((action === "pre-accept" || action === "accept") && !sdp) {
        throw new Error(`missing_sdp: sdp answer is required for call action '${action}'.`);
      }
      return client.post(
        `/v1/calls/${encodeURIComponent(call_id)}/actions/${action}`,
        compact({ endpoint_id, sdp }),
        { headers: idempotencyHeaders(idempotency_key) },
      );
    }),
  );

  server.registerTool(
    "register_call_endpoint",
    {
      title: "Register or heartbeat a call answering endpoint",
      description: "Register or heartbeat a web, android, ios, api, or sip answering endpoint (POST /v1/call-endpoints). Endpoints remain routable while available and heartbeated within 90s.",
      inputSchema: z.object({
        endpoint_key: z.string().min(1).max(160).describe("Stable installation or worker identifier."),
        kind: z.enum(["web", "android", "ios", "api", "sip"]),
        user_id: z.string().min(1).max(256).optional().describe("Organization member user_id (provide exactly one of user_id or external_agent_id)."),
        external_agent_id: z.string().min(1).max(256).optional().describe("External agent identifier (for api/sip endpoints)."),
        status: z.enum(["available", "busy", "offline", "away"]).default("available"),
        provider_credential_id: z.string().trim().min(1).max(256).optional().describe("Existing provider credential identifier for this endpoint."),
        provider_address: z.string().min(1).max(256).optional().describe("Validated SIP URI (e.g. sip:agent@example.com) for sip/Telnyx api endpoints."),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }).meta({ examples: [{ kind: "api", endpoint_key: "desk-1", external_agent_id: "agent-1" }] }),
      annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
    },
    async ({ endpoint_key, kind, user_id, external_agent_id, status, provider_credential_id, provider_address, metadata }) => execute(async () => {
      if (Boolean(user_id) === Boolean(external_agent_id)) {
        throw new Error("invalid_endpoint_identity: Provide exactly one of user_id or external_agent_id.");
      }
      return client.post("/v1/call-endpoints", compact({
        endpoint_key,
        kind,
        user_id,
        external_agent_id,
        status,
        provider_credential_id,
        provider_address,
        metadata,
      }));
    }),
  );

  server.registerTool(
    "issue_call_endpoint_token",
    {
      title: "Issue short-lived WebRTC JWT for call endpoint",
      description: "Mint or refresh a short-lived Telnyx WebRTC JWT for an existing call endpoint (POST /v1/call-endpoints/{id}/token).",
      inputSchema: z.object({
        endpoint_id: z.string().min(1).max(256).describe("Endpoint ID returned by register_call_endpoint."),
      }).meta({ examples: [{ endpoint_id: "endpoint-1" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ endpoint_id }) => execute(async () =>
      client.post(`/v1/call-endpoints/${encodeURIComponent(endpoint_id)}/token`, {}),
    ),
  );
}
