import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { EasyhookClient } from "../client.js";
import type { EasyhookConfig } from "../config.js";
import { execute, isRecord, WRITE_ANNOTATIONS } from "../helpers.js";

const approval = z.strictObject({
  tenant_id: z.string().trim().min(1),
  api_key_id: z.string().trim().min(1),
  expires_at: z.iso.datetime({ offset: true }),
  operation: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("disconnect_sender"),
      account_id: z.string().trim().min(1).max(512).refine(id => ![".", ".."].includes(id)),
    }),
    z.strictObject({
      action: z.literal("purchase_number"),
      phone_number: z.string().regex(/^\+[1-9]\d{7,14}$/),
      country_code: z.string().regex(/^[A-Z]{2}$/),
      number_type: z.enum(["local", "mobile", "toll_free", "shared_cost", "national", "landline"]),
      messaging_profile_id: z.uuid().optional(),
      idempotency_key: z.string().trim().min(1).max(255),
      expected_currency: z.enum(["USD", "MXN"]),
      expected_monthly_amount_millicents: z.int().positive(),
      expected_activation_amount_millicents: z.int().nonnegative(),
      expected_initial_period_amount_millicents: z.int().nonnegative(),
      expected_due_today_amount_millicents: z.int().positive(),
    }),
  ]),
});

// Load the exact operation before accepting MCP input. Never read a tool-supplied path or accept a tool-supplied grant.
export function registerApprovedOperation(server: McpServer, client: EasyhookClient, config: EasyhookConfig) {
  const file = config.approvalFile;
  if (!file || config.contactAccess !== "organization" || config.lockSender) return;
  let snapshot: string;
  let grant: z.infer<typeof approval>;
  try {
    snapshot = readFileSync(file, "utf8");
    grant = approval.parse(JSON.parse(snapshot));
  } catch {
    throw new Error("Invalid EASYHOOK_APPROVAL_FILE. Check the owner-approved operation, identifiers, expiry and exact quote.");
  }
  const expires = Date.parse(grant.expires_at);
  if (expires <= Date.now()) return;
  const op = grant.operation;
  const disconnect = op.action === "disconnect_sender";
  const target = disconnect ? op.account_id : op.phone_number;
  const example = disconnect ? "12025550100" : "+12025550100";
  server.registerTool(op.action, {
    title: disconnect ? "Disconnect the owner-approved sender" : "Purchase the owner-approved number",
    description: disconnect
      ? "Destructive. Disconnect only the exact account_id pre-approved by the owner. Check list_senders first. This also disconnects associated integrations."
      : "Billable recurring purchase. Confirm the exact approved number and quote with the owner after search_available_numbers. A changed price requires new approval.",
    inputSchema: z.strictObject({
      confirm_target: z.string().min(1).describe(disconnect ? "Exact approved account_id." : "Exact approved E.164 phone_number."),
    }).meta({ examples: [{ confirm_target: example }] }),
    annotations: { ...WRITE_ANNOTATIONS, destructiveHint: true },
  }, async ({ confirm_target }) => execute(async () => {
    if (confirm_target !== target) throw new Error("approval_mismatch: Stop and check the exact target with the owner.");
    const me = await client.get("/v1/me");
    if (!isRecord(me) || me.tenant_id !== grant.tenant_id || me.api_key_id !== grant.api_key_id) {
      throw new Error("approval_mismatch: This approval belongs to another organization or key. Stop.");
    }
    if (expires <= Date.now()) throw new Error("approval_expired: Request a new local approval from the owner.");
    // Claim before dispatch, including across concurrent servers and uncertain network outcomes.
    try {
      if (await readFile(file, "utf8") !== snapshot) throw new Error("approval_changed");
      await writeFile(file + ".used", "", { flag: "wx", mode: 0o600 });
    } catch {
      throw new Error("approval_unavailable: Check whether the owner approval was already used. Reconcile the operation before any retry.");
    }
    if (op.action === "disconnect_sender") return client.delete(`/v1/senders/${encodeURIComponent(op.account_id)}`);
    const { action, idempotency_key, ...order } = op;
    return client.post("/v1/telecom/numbers/orders", order, { headers: { "Idempotency-Key": idempotency_key } });
  }));
}
