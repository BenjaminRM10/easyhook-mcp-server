import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import { compact, execute, WRITE_ANNOTATIONS } from "../helpers.js";

const liveChatUserIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9._~-]+$/, "Use only letters, numbers, '.', '_', '~', or '-'.");

export function registerLiveChatTools(server: McpServer, client: EasyhookClient): void {
  server.registerTool(
    "create_live_chat_identity_token",
    {
      title: "Create signed Easyhook Live Chat identity token",
      description: "Mint a 5-minute signed identity_token for a signed-in app user to bootstrap a Live Chat browser session (POST /v1/live-chat/identity-tokens).",
      inputSchema: z.object({
        widget_id: z.string().min(1).max(256).describe("Active Live Chat widget UUID."),
        external_user_id: liveChatUserIdSchema.describe("Your application's stable user ID."),
        display_name: z.string().min(1).max(120).optional(),
        email: z.string().email().optional(),
        roles: z.array(z.string().min(1).max(64).regex(/^[A-Za-z0-9._~-]+$/)).max(20).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }).meta({ examples: [{ widget_id: "00000000-0000-4000-8000-000000000001", external_user_id: "user_42" }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ widget_id, external_user_id, display_name, email, roles, metadata }) => execute(async () =>
      client.post("/v1/live-chat/identity-tokens", compact({
        widget_id,
        external_user_id,
        display_name,
        email,
        roles,
        metadata,
      })),
    ),
  );

  server.registerTool(
    "create_live_chat_conversation",
    {
      title: "Create Easyhook Live Chat app conversation",
      description: "Create an application-owned direct or group Live Chat conversation (POST /v1/live-chat/app/conversations).",
      inputSchema: z.object({
        widget_id: z.string().min(1).max(256).describe("Active Live Chat widget UUID."),
        from: liveChatUserIdSchema.describe("Creator's external_user_id."),
        kind: z.enum(["direct", "group"]),
        members: z.array(liveChatUserIdSchema).min(1).max(100).describe("Participant external_user_id values."),
        title: z.string().min(1).max(100).optional().describe("Required when kind='group' (<=100 chars)."),
      }).meta({ examples: [{ widget_id: "00000000-0000-4000-8000-000000000001", from: "user_42", kind: "direct", members: ["user_43"] }] }),
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ widget_id, from, kind, members, title }) => execute(async () => {
      if (kind === "group" && !title) {
        throw new Error("missing_group_title: 'title' is required when kind='group'.");
      }
      return client.post("/v1/live-chat/app/conversations", compact({
        widget_id,
        from,
        kind,
        members,
        title,
      }));
    }),
  );
}
