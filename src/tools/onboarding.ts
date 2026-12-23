import { readFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { requireAllowedRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import { compact, execute, isRecord, WRITE_ANNOTATIONS } from "../helpers.js";
import { contactInputSchema, onboardingProviderSchema, senderOverrideSchema } from "../schemas.js";

const fields = {
  provider: onboardingProviderSchema,
  signup_mode: z.enum(["cloud_api", "coexistence"]).optional().describe("WhatsApp only, defaults to coexistence."),
  language: z.enum(["es", "en", "pt-BR"]).default("es"),
  return_url: z.string().url().optional().describe("Where to redirect after successful connection."),
  expires_in_seconds: z.number().int().min(300).max(3600).optional(),
  customer_name: z.string().trim().min(1).optional(),
  customer_email: z.string().email().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().describe("Non-sensitive customer metadata visible on the hosted session."),
};
const session_id = z.string().min(1).describe("Use session.id from create_onboarding_url or send_onboarding_link in this process.");
const credentials = {
  telegram: z.object({ bot_token: z.string().min(1) }),
  imap_smtp: z.object({ email: z.string().email(), imap: z.record(z.string(), z.unknown()), smtp: z.record(z.string(), z.unknown()) }),
  messenger: z.object({ code: z.string().min(1), redirect_uri: z.string().min(1) }),
  instagram: z.object({ code: z.string().min(1), redirect_uri: z.string().min(1) }),
  whatsapp: z.object({
    code: z.string().min(1), redirect_uri: z.string().min(1), waba_id: z.string().optional(),
    business_id: z.string().optional(), phone_number_id: z.string().optional(), event: z.string().optional(),
  }),
};

export function registerOnboardingTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  const sessions = new Map<string, { path: string; provider: string; selection?: string }>();
  async function create(input: z.infer<z.ZodObject<typeof fields>>, send?: { from: string; to: string }) {
    const result = await client.post("/v1/onboarding/sessions" + (send ? "/send" : ""), compact({
      ...input, ...send, signup_mode: input.provider === "whatsapp" ? input.signup_mode ?? "coexistence" : undefined,
    }));
    if (isRecord(result) && isRecord(result.session) && typeof result.session.id === "string") {
      const match = String(result.session.url ?? result.url).match(/\/connect\/onboarding\/(onb_[A-Za-z0-9_-]+)$/);
      if (match) {
        if (sessions.size >= 100) sessions.delete(sessions.keys().next().value!);
        sessions.set(result.session.id, { path: "/v1/onboarding/sessions/" + match[1], provider: input.provider });
      }
    }
    return result;
  }
  function lookup(id: string) {
    const session = sessions.get(id);
    if (!session) throw new Error("unknown_session: Use session.id from a session created by this MCP process.");
    return session;
  }

  server.registerTool("create_onboarding_url", {
    title: "Create hosted channel onboarding URL",
    description: "Create a one-time link for the channel owner to connect a provider. Does not send the link. Billable.",
    inputSchema: z.object(fields).meta({ examples: [{ provider: "gmail", language: "es" }] }),
    annotations: WRITE_ANNOTATIONS,
  }, async input => execute(() => create(input)));

  server.registerTool("send_onboarding_link", {
    title: "Create and send hosted onboarding link via WhatsApp",
    description: "Create a session and send its localized link via WhatsApp inside an open service window. Billable.",
    inputSchema: z.object({ ...fields, to: contactInputSchema, from: senderOverrideSchema })
      .meta({ examples: [{ provider: "whatsapp", to: "12025550123" }] }),
    annotations: WRITE_ANNOTATIONS,
  }, async ({ from, to, ...input }) => execute(() => create(input, {
    from: resolveSender(config, from), to: requireAllowedRecipient(config, to),
  })));

  server.registerTool("get_onboarding_session", {
    title: "Open or check a hosted onboarding session",
    description: "Check provider, expiration and completion. Opening a pending link marks it opened.",
    inputSchema: z.object({ session_id }).meta({ examples: [{ session_id: "session-1" }] }),
    annotations: WRITE_ANNOTATIONS,
  }, async ({ session_id }) => execute(() => client.session(lookup(session_id).path, {})));

  server.registerTool("start_onboarding_oauth", {
    title: "Start provider authorization for a hosted session",
    description: "Get the owner's authorization URL for Gmail, Outlook, TikTok or Mercado Libre. Only the owner can grant access.",
    inputSchema: z.object({ session_id, site_id: z.string().min(1).optional().describe("Mercado Libre site, e.g. MLM.") })
      .meta({ examples: [{ session_id: "session-1" }] }),
    annotations: WRITE_ANNOTATIONS,
  }, async ({ session_id, site_id }) => execute(async () => {
    const session = lookup(session_id);
    if (session.provider === "mercadolibre" && !site_id) throw new Error("missing_site_id: Supply site_id, e.g. MLM for Mexico.");
    return client.session(session.path + "/oauth/start", { body: compact({ site_id }) });
  }));

  if (!config.onboardingFile) return;
  const file = config.onboardingFile;
  for (const action of ["complete", "connect"] as const) {
    const whatsapp = action === "complete";
    server.registerTool(whatsapp ? "complete_whatsapp_signup" : "connect_onboarding_channel", {
      title: whatsapp ? "Complete WhatsApp Embedded Signup" : "Connect a channel after hosted signup",
      description: whatsapp
        ? "Finish an owner-approved WhatsApp session using the local signup file. Never request credentials in chat."
        : "Connect Telegram, IMAP/SMTP, Messenger or Instagram using the owner's local signup file. If prompted, repeat with the selected page_id.",
      inputSchema: z.object({ session_id, page_id: z.string().min(1).optional().describe("Only when page selection is required.") })
        .meta({ examples: [{ session_id: "session-1" }] }),
      annotations: WRITE_ANNOTATIONS,
    }, async ({ session_id, page_id }) => execute(async () => {
      const session = lookup(session_id);
      const provider = session.provider;
      if ((provider === "whatsapp") !== whatsapp || !(provider in credentials)) {
        throw new Error("wrong_provider: Check get_onboarding_session. Use the hosted link for this provider.");
      }
      let data: unknown;
      try { data = JSON.parse(await readFile(file, "utf8")); } catch {
        throw new Error("missing_signup_file: Have the owner provision EASYHOOK_ONBOARDING_FILE for this session.");
      }
      if (!isRecord(data) || data.session_id !== session_id || data.provider !== provider) {
        throw new Error("signup_mismatch: The owner's file must match session_id and provider.");
      }
      const parsed = credentials[provider as keyof typeof credentials].safeParse(data);
      if (!parsed.success) throw new Error("invalid_signup_file: Check the provider fields in EASYHOOK_ONBOARDING_FILE.");
      if (session.selection && !page_id) throw new Error("missing_page_id: Choose a page from the previous response.");
      const body = session.selection ? { selection_token: session.selection, page_id } : { ...parsed.data, page_id };
      const result = await client.session(session.path + "/" + action, { body });
      if (isRecord(result) && typeof result.selection_token === "string") {
        const { selection_token, ...choices } = result;
        session.selection = selection_token;
        return choices;
      }
      return result;
    }));
  }
}
