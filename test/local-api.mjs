// Real stdio entrypoint -> loopback HTTP -> sibling Easyhook Fastify handlers.
// All storage, authentication and wallet operations are synthetic and in-memory.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildApp } from "../../easyhook/dist/app.js";
import { localClient } from "./stdio.mjs";

test("stdio through the local API finds an attachment, downloads exact bytes and pauses/resumes an owned subscription", async t => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-contract-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pdf = Buffer.from("%PDF-1.4\n% local fixture\n%%EOF\n");
  const tenantId = "demo";
  const contact = "12025550123";
  const phone = { phoneId: "ph-1", wabaId: "biz-1", displayPhone: "12025550100", metaPhoneNumberId: "12025550100" };
  const asset = { id: "attachment-1", sizeBytes: pdf.length, originalFileName: "test.pdf", mimeType: "application/pdf" };
  const hook = { id: "hook-1", tenantId, status: "active", providers: ["whatsapp"], events: ["message.text"], scopeType: "tenant", authType: "hmac" };
  const ops = [];
  const getHook = async (tenant, id) => tenant === tenantId && id === hook.id ? hook : null;
  const app = await buildApp({
    metaWebhookVerifyToken: "synthetic", phoneStatusSyncIntervalMs: 0, easyhookApiUrl: "http://127.0.0.1",
    apiKeyStore: {
      authenticateApiKey: async key => key === "synthetic-local" ? {
        keyId: "k", tenantId, explicitScopes: true,
        scopes: ["messages:read", "media:read", "webhooks:read", "webhooks:write", "templates:read"],
      } : null,
    },
    walletStore: { chargeApiOperation: async input => {
      assert.equal(input.tenantId, tenantId);
      ops.push(input.op);
      return { ok: true };
    } },
    whatsappPhoneCredentialStore: {
      getPhoneCredential: async () => null,
      getPhoneCredentialByNumber: async (tenant, number) => tenant === tenantId && number === phone.displayPhone ? phone : null,
      listWebhookScopeOptions: async tenant => tenant === tenantId ? [phone] : [],
    },
    templateStore: {
      getWabaCredential: async (tenant, id) => tenant === tenantId && id === phone.wabaId ? { wabaId: id, metaWabaId: "biz-meta" } : null,
      listTemplates: async () => [{ id: "local", name: "pedido", lang: "es_MX", status: "APPROVED", components: [{ type: "BODY", text: "Demo" }], data: { parameter_format: "NAMED" } }],
    },
    conversationStore: { listPhoneEvents: async input => {
      assert.equal(input.phoneId, phone.phoneId);
      assert.equal(input.tenantId, tenantId);
      return [{ id: "event-1", providerId: "wamid.local", kind: "message.document", receivedAt: "2026-12-01T00:00:00Z",
        data: { from: contact, profileName: "Ada", media: { asset_id: asset.id, mimeType: asset.mimeType } } }];
    } },
    mediaAssetStore: {
      getMediaAsset: async (tenant, id) => tenant === tenantId && id === asset.id ? asset : null,
      downloadMediaAsset: async (tenant, id) => tenant === tenantId && id === asset.id ? { asset, bytes: pdf } : null,
      recordMediaAccess: async ({ tenantId: tenant, bytesServed }) => { assert.equal(tenant, tenantId); assert.equal(bytesServed, pdf.length); },
    },
    customerWebhookDeliveryStore: {
      listTenantHooks: async tenant => tenant === tenantId ? [hook] : [],
      getTenantHook: getHook,
      pauseHook: async (tenant, id) => { if (!await getHook(tenant, id)) return false; hook.status = "paused"; return true; },
      resumeHook: async (tenant, id) => { if (!await getHook(tenant, id)) return null; hook.status = "active"; return hook; },
    },
  });
  t.after(() => app.close());
  await app.listen({ host: "127.0.0.1", port: 0 });
  const client = await localClient(app.server.address().port, dir);
  t.after(() => client.close());
  async function run(name, args = {}, error = false) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(result.isError), error, name + " " + (result.isError ? result.content[0].text : ""));
    return JSON.parse(result.content[0].text);
  }
  assert.equal((await run("get_account_info")).tenant_id, tenantId);
  const { account_id: from } = (await run("list_senders", { provider: "whatsapp" })).senders[0];
  const [template] = (await run("list_templates", { from, status: "APPROVED" })).templates;
  assert.equal(template.language, "es_MX");
  assert.equal(template.parameter_format, "NAMED");
  assert.equal(template.data, undefined);
  const [row] = (await run("list_conversations", { from, search: "Ada" })).conversations;
  const [message] = (await run("get_recent_messages", { from, contact: row.contact.id, attachments_only: true })).messages;
  const download = await run("download_media", { media_asset_id: message.media.media_asset_id });
  assert.deepEqual(await readFile(download.saved_to), pdf);
  const webhook_id = (await run("list_webhooks")).webhooks[0].id;
  assert.equal((await run("pause_webhook", { webhook_id })).webhook.status, "paused");
  assert.equal((await run("resume_webhook", { webhook_id })).webhook.status, "active");
  assert.equal((await run("pause_webhook", { webhook_id: "foreign" }, true)).response.error, "webhook_not_found");
  assert.deepEqual(ops, ["template.list", "conversation.list", "conversation.messages.list", "media.download"]);
});
