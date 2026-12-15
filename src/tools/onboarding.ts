import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { requireAllowedRecipient, resolveSender, type EasyhookConfig } from "../config.js";
import { compact, execute, WRITE_ANNOTATIONS } from "../helpers.js";
import { contactInputSchema, onboardingProviderSchema, senderOverrideSchema } from "../schemas.js";

export function registerOnboardingTools(server: McpServer, client: EasyhookClient, config: EasyhookConfig): void {
  server.registerTool(
    "create_onboarding_url",
    {
      title: "Create hosted channel onboarding URL",
      description: "Create a one-time hosted URL for connecting a channel (WhatsApp, Messenger, Instagram, Telegram, Gmail, Outlook, IMAP/SMTP, Mercado Libre, or TikTok) to the organization (POST /v1/onboarding/sessions).",
      inputSchema: z.object({
        provider: onboardingProviderSchema,
        signup_mode: z.enum(["cloud_api", "coexistence"]).optional().describe("WhatsApp only (defaults to 'coexistence')."),
        language: z.enum(["es", "en", "pt-BR"]).default("es"),
        return_url: z.string().url().optional().describe("Optional URL to redirect the user after onboarding completes."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ provider, signup_mode, language, return_url }) => execute(async () =>
      client.post("/v1/onboarding/sessions", compact({
        provider,
        signup_mode: provider === "whatsapp" ? signup_mode ?? "coexistence" : undefined,
        language,
        return_url,
      })),
    ),
  );

  server.registerTool(
    "send_onboarding_link",
    {
      title: "Create and send hosted onboarding link via WhatsApp",
      description: "Create a hosted onboarding session URL and send it via WhatsApp to a permitted contact (POST /v1/onboarding/sessions/send). Can debit wallet.",
      inputSchema: z.object({
        to: contactInputSchema,
        provider: onboardingProviderSchema,
        signup_mode: z.enum(["cloud_api", "coexistence"]).optional().describe("WhatsApp only (defaults to 'coexistence')."),
        language: z.enum(["es", "en", "pt-BR"]).default("es"),
        return_url: z.string().url().optional(),
        from: senderOverrideSchema,
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ to, provider, signup_mode, language, return_url, from }) => execute(async () => {
      const sender = resolveSender(config, from);
      const recipient = requireAllowedRecipient(config, to);
      return client.post("/v1/onboarding/sessions/send", compact({
        from: sender,
        to: recipient,
        provider,
        signup_mode: provider === "whatsapp" ? signup_mode ?? "coexistence" : undefined,
        language,
        return_url,
      }));
    }),
  );
}
