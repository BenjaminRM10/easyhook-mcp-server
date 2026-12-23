import { z } from "zod";
import { resolveSender, type EasyhookConfig } from "./config.js";
import { senderOverrideSchema } from "./schemas.js";

export const wabaSelector = {
  from: senderOverrideSchema,
  phone_id: z.string().trim().min(1).optional().describe("Alternative to from for an unlocked sender."),
  waba_id: z.string().trim().min(1).optional().describe("Alternative to from for an unlocked business account."),
};

export function selectWaba(config: EasyhookConfig, from?: string, phone_id?: string, waba_id?: string): Record<string, string> {
  if ([from, phone_id, waba_id].filter(Boolean).length > 1) throw new Error("ambiguous_sender: Supply only one of from, phone_id or waba_id.");
  if ((phone_id || waba_id) && config.lockSender) throw new Error("sender_locked: Omit phone_id and waba_id to use the configured sender.");
  if (phone_id) return { phone_id };
  if (waba_id) return { waba_id };
  return { from: resolveSender(config, from) };
}
