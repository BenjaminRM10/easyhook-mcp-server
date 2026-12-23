import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../dist/config.js";
import { createServer } from "../dist/server.js";

const origin = "https://shop.example.org";
const from = "12025550100";
const to = "12025550123";
const fixture = async (t, env, fetch) => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-test-"));
  const file = join(dir, "session.json");
  t.mock.method(globalThis, "fetch", fetch);
  const server = createServer(loadConfig({
    EASYHOOK_API_KEY: "synthetic", EASYHOOK_BASE_URL: "http://127.0.0.1:1",
    EASYHOOK_FROM: from, EASYHOOK_CONTACT_ACCESS: "organization",
    EASYHOOK_CHAT_PUBLIC_KEY: "widget", EASYHOOK_CHAT_ORIGIN: origin, EASYHOOK_ONBOARDING_FILE: file,
    EASYHOOK_DOWNLOAD_DIR: dir, ...env,
  }));
  const client = new Client({ name: "catalog", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  t.after(async () => { await client.close(); await server.close(); await rm(dir, { recursive: true, force: true }); });
  const call = async (name, args = {}, error = false) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(result.isError), error, name + " " + (result.isError ? result.content[0].text : "unexpected success"));
    return JSON.parse(result.content[0].text);
  };
  return { call, file, tools: (await client.listTools()).tools };
};

// Independent expectations for method, concrete path and required fields, including defaults and transformed inputs.
const routes = `
get_account_info GET /me
list_contacts LOCAL -
list_senders GET /senders
get_sender_health GET /senders/12025550100/health
upsert_contact PUT /contacts from contact preferred_name target
list_conversations GET /conversations from limit
get_recent_messages GET /conversations/12025550123/messages from limit
wait_for_message GET /conversations/12025550123/messages/wait from after_id timeout_seconds limit
send_text POST /messages/text from to body
send_media POST /messages/media from to type media_name
send_channel_file POST /messages/channel/media/upload from to type file_name file_type file_base64
send_template POST /messages/template from to template parameters
send_quick_replies POST /messages/quick-replies from to body quick_replies
send_interactive POST /messages/interactive from to body buttons
reply_to_message POST /messages/reply from to body message_id
react_to_message POST /messages/reaction from to message_id emoji
mark_message_read POST /messages/read from to message_id
show_typing POST /messages/typing from to message_id
get_scheduled_message GET /scheduled-messages/schedule-1
cancel_scheduled_message DELETE /scheduled-messages/schedule-1
list_media GET /media
upload_media POST /media name type file_type file_base64 file_name
download_media GET /media/asset-1/download
delete_media DELETE /media/asset-1
list_templates GET /templates from
sync_templates POST /templates/sync from
check_template_category POST /templates/classify category components
create_template POST /templates from name language category components parameter_format
upload_template_media POST /templates/media from source_url
delete_template POST /templates/delete from template_id
list_flows GET /flows from
sync_flows POST /flows/sync from
create_flow POST /flows from name categories
publish_flow POST /flows/flow-1/publish from
delete_flow DELETE /flows/flow-1 from
send_flow POST /messages/flow from to flow_name body cta
list_flow_submissions GET /flows/flow-1/submissions from
get_consent_status GET /consent/status from contact
send_consent_flow POST /consent from to mode
record_consent POST /consent from to scope status source
get_consent_config GET /consent/config from
update_consent_config PATCH /consent/config from custom_keywords
enable_consent POST /consent/enable from copy
list_webhooks GET /webhooks
get_webhook GET /webhooks/hook-1
get_webhook_options GET /webhooks/options provider scope_type
create_webhook POST /webhooks name url providers events auth_type
update_webhook_events PATCH /webhooks/hook-1 events
pause_webhook POST /webhooks/hook-1/pause
resume_webhook POST /webhooks/hook-1/resume
delete_webhook DELETE /webhooks/hook-1
replay_webhook_deliveries POST /webhooks/hook-1/replay limit
start_webhook_history_replay POST /webhooks/hook-1/history-replays phone_id replay_type
get_webhook_history_replay GET /webhooks/hook-1/history-replays/replay-1
send_email POST /messages/email from to subject body
forward_email POST /messages/email/forward from to message_id
email_action POST /email/actions from message_id action
save_email_draft POST /email/drafts from to subject body
send_email_draft POST /email/drafts/draft-1/send from
get_telecom_capabilities GET /telecom/capabilities
list_telecom_numbers GET /telecom/numbers
search_available_numbers GET /telecom/numbers/available country_code area_code number_type limit
get_call_routing GET /call-routing phone_id channel
update_call_routing PATCH /call-routing strategy ring_timeout_seconds
get_whatsapp_calling_settings GET /whatsapp/calling/settings from
update_whatsapp_calling_settings PATCH /whatsapp/calling/settings from status
get_whatsapp_calling_permissions GET /whatsapp/calling/permissions from to
request_whatsapp_calling_permission POST /whatsapp/calling/permissions from to body
start_call POST /calls from to channel endpoint_id max_duration_seconds
get_call GET /calls/call-1
get_call_signaling GET /calls/call-1/signaling
control_call POST /calls/call-1/actions/claim endpoint_id
register_call_endpoint POST /call-endpoints endpoint_key kind external_agent_id status
issue_call_endpoint_token POST /call-endpoints/endpoint-1/token
create_onboarding_url POST /onboarding/sessions provider language
send_onboarding_link POST /onboarding/sessions/send from to provider language signup_mode
get_onboarding_session GET /onboarding/sessions/onb_demo
start_onboarding_oauth POST /onboarding/sessions/onb_demo/oauth/start
connect_onboarding_channel POST /onboarding/sessions/onb_demo/connect bot_token
complete_whatsapp_signup POST /onboarding/sessions/onb_demo/complete code redirect_uri
create_live_chat_identity_token POST /live-chat/identity-tokens widget_id external_user_id
create_live_chat_conversation POST /live-chat/app/conversations widget_id from kind members
start_live_chat_session POST /live-chat/sessions public_key display_name
refresh_live_chat_session POST /live-chat/sessions/refresh refresh_token
list_live_chat_conversations GET /live-chat/sessions/current/conversations
get_live_chat_messages GET /live-chat/sessions/current/messages limit
get_live_chat_state GET /live-chat/sessions/current/state
send_live_chat_message POST /live-chat/sessions/current/messages body client_message_id type
update_live_chat_message POST /live-chat/sessions/current/actions action client_action_id
download_live_chat_media GET /live-chat/sessions/current/media/asset-1
`.trim().split("\n").map(line => line.split(" "));

test("every advertised tool has an executable schema example and a checked request contract", async t => {
  const requests = [];
  const { tools, call, file } = await fixture(t, {}, async (url, init) => {
    const headers = new Headers(init.headers);
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ url, method: init.method, body, headers });
    if (url.pathname === "/v1/onboarding/sessions") return Response.json({ session: { id: "session-1", url: "https://example.org/connect/onboarding/onb_demo" } });
    if (url.pathname === "/v1/live-chat/sessions") return Response.json({ access_token: "first", refresh_token: "rotate", expires_in: 900 });
    if (url.pathname.endsWith("/refresh")) return Response.json({ access_token: "second", refresh_token: "rotated", expires_in: 900 });
    if (url.pathname.endsWith("/download") || url.pathname.endsWith("/media/asset-1")) return new Response("demo", { headers: { "Content-Type": "application/pdf" } });
    return Response.json({ ok: true });
  });
  assert.deepEqual(tools.map(t => t.name).sort(), routes.map(([name]) => name).sort());
  for (const [name, method, path, ...fields] of routes) {
    await t.test(name, async () => {
      const tool = tools.find(t => t.name === name);
      assert.ok(tool.inputSchema.examples?.length && tool.annotations && tool.title && tool.description);
      const input = tool.inputSchema.examples[0];
      if (name === "complete_whatsapp_signup" || name === "connect_onboarding_channel") {
        const provider = name === "complete_whatsapp_signup" ? "whatsapp" : "telegram";
        await call("create_onboarding_url", { provider });
        await writeFile(file, JSON.stringify({ session_id: "session-1", provider, code: "demo", redirect_uri: "https://example.org", bot_token: "demo" }));
      }
      requests.length = 0;
      const result = await call(name, input);
      assert.equal(requests.length, method === "LOCAL" ? 0 : 1);
      if (method === "LOCAL") return assert.equal(result.from, from);
      const request = requests[0];
      assert.equal(request.method, method);
      assert.equal(request.url.pathname, "/v1" + path);
      const values = request.body ?? Object.fromEntries(request.url.searchParams);
      for (const field of fields) {
        assert.ok(Object.hasOwn(values, field), field);
        if (field in input && !(name === "start_call" && field === "to")) {
          assert.deepEqual(values[field], request.body ? input[field] : String(input[field]), field);
        }
      }
      assert.equal(values.tenant_id, undefined);
      if (path.startsWith("/live-chat/sessions")) {
        assert.equal(request.headers.get("origin"), origin);
        assert.equal(request.headers.get("authorization"), path.includes("/current/") ? "Bearer second" : null);
        assert.equal(result.access_token, undefined);
        assert.equal(result.refresh_token, undefined);
        if (path.endsWith("/refresh")) assert.equal(values.refresh_token, "rotate");
      } else if (path.includes("/onb_demo")) {
        assert.equal(request.headers.get("authorization"), null);
      } else assert.equal(request.headers.get("authorization"), "Bearer synthetic");
      if (name === "send_template") assert.deepEqual(values.template, { name: "pedido", language: "es_MX" });
      if (name === "send_text") assert.equal(request.headers.get("idempotency-key"), input.idempotency_key);
      if (name === "start_call") { assert.equal(values.to, "+" + to); assert.equal(values.from, "+" + from); }
      if (name === "update_call_routing") assert.equal(request.url.searchParams.get("phone_id"), input.phone_id);
      if (name.startsWith("download_")) assert.equal(await readFile(result.saved_to, "utf8"), "demo");
    });
  }

  for (const action of ["pre-accept", "accept", "decline", "hangup"]) {
    await call("control_call", { action, call_id: "cid", endpoint_id: "e", sdp: "answer" });
    assert.equal(requests.at(-1).url.pathname, "/v1/calls/cid/actions/" + action);
  }
  await call("send_text", { to, body: "Test", delivery: "humanized" });
  assert.equal(requests.at(-1).url.pathname, "/v1/messages/humanized-text");
  for (const [name, endpoint] of [["get_live_chat_state", "state"], ["get_live_chat_messages", "messages"],
    ["send_live_chat_message", "messages"], ["update_live_chat_message", "actions"]]) {
    const example = tools.find(t => t.name === name).inputSchema.examples[0];
    await call(name, { ...example, conversation_id: "ehconv_demo" });
    assert.equal(requests.at(-1).url.pathname, "/v1/live-chat/sessions/current/conversations/ehconv_demo/" + endpoint);
  }
});

test("allowlist overflow pages preserve authorized rows and the upstream cursor without another billable request", async t => {
  let calls = 0;
  const { call, tools } = await fixture(t, { EASYHOOK_CONTACT_ACCESS: "allowlist", EASYHOOK_ALLOWED_TO: to + ",12025550124" }, async () => {
    calls++;
    return Response.json({
      conversations: [to, "12025550125", "12025550124"].map(id => ({ contact: { id }, last_message: { text: "a".repeat(2000) } })),
      pagination: { has_more: true, next_cursor: "2026-10-01T00:00:00Z" },
    });
  });
  assert.ok(!tools.some(x => ["start_live_chat_session", "connect_onboarding_channel", "complete_whatsapp_signup"].includes(x.name)));
  const first = await call("list_conversations", { limit: 1 });
  assert.equal(first.conversations[0].contact.id, to);
  assert.equal(first.conversations[0].last_message.text.length, 160);
  assert.equal(first.conversations[0].last_message.text_truncated, true);
  const second = await call("list_conversations", { limit: 1, before: first.pagination.next_cursor, verbose: true });
  assert.equal(second.conversations[0].contact.id, "12025550124");
  assert.equal(second.conversations[0].last_message.text.length, 2000);
  assert.equal(second.pagination.next_cursor, "2026-10-01T00:00:00Z");
  await call("send_channel_file", { to: "other", type: "file", file_path: "unused" }, true);
  await call("get_consent_config", { waba_id: "other" }, true);
  await call("get_whatsapp_calling_settings", { phone_id: "other" }, true);
  await call("get_onboarding_session", { session_id: "foreign" }, true);
  assert.equal(calls, 1);
});

test("actionable errors preserve provider details, session isolation and no write retries", async t => {
  let calls = 0;
  const payload = { error: "missing_required_fields", required: ["phone_id"], request_id: "trace-1", retryable: false };
  const { call } = await fixture(t, {}, async () => { calls++; return Response.json(payload, { status: 400 }); });
  await call("get_live_chat_state", {}, true);
  await call("get_webhook", { webhook_id: ".." }, true);
  const failure = await call("pause_webhook", { webhook_id: "hook-1" }, true);
  assert.deepEqual(failure.response, payload);
  assert.match(failure.hint, /phone_id/);
  assert.equal(calls, 1);
});

const purchase = {
  action: "purchase_number", phone_number: "+" + from, country_code: "US", number_type: "local",
  expected_currency: "USD", expected_monthly_amount_millicents: 100000, expected_activation_amount_millicents: 0,
  expected_initial_period_amount_millicents: 50000, expected_due_today_amount_millicents: 50000, idempotency_key: "demo-order",
};
const disconnect = { action: "disconnect_sender", account_id: from };

for (const operation of [purchase, disconnect]) {
  test(operation.action + " is hidden by default and requires the exact local grant once, even across restarts", async t => {
    const dir = await mkdtemp(join(tmpdir(), "owner-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, "approval.json");
    const env = { EASYHOOK_APPROVAL_FILE: file };
    const me = { tenant_id: "demo", api_key_id: "local" };
    const grant = { ...me, operation, expires_at: new Date(Date.now() + 60000).toISOString() };
    const catalog = env => createServer(loadConfig({ EASYHOOK_API_KEY: "local", EASYHOOK_CONTACT_ACCESS: "organization", ...env }));
    const writes = [];
    let identity = { ...me, tenant_id: "other" };
    const mock = async (url, init) => {
      if (url.pathname === "/v1/me") return Response.json(identity);
      writes.push([url.pathname, init]);
      return Response.json({ ok: true });
    };
    const initial = await fixture(t, {}, mock);
    assert.ok(!initial.tools.some(x => x.name === operation.action));
    await writeFile(file, JSON.stringify(grant));
    const locked = await fixture(t, { ...env, EASYHOOK_LOCK_SENDER: "true" }, mock);
    assert.ok(!locked.tools.some(x => x.name === operation.action));
    const { tools, call } = await fixture(t, env, mock);
    const tool = tools.find(x => x.name === operation.action);
    assert.equal(tool.annotations.destructiveHint, true);
    const args = tool.inputSchema.examples[0];
    await call(tool.name, { confirm_target: "other" }, true);
    await call(tool.name, args, true);
    identity = { ...me, api_key_id: "other" };
    await call(tool.name, args, true);
    assert.equal(writes.length, 0);
    identity = me;
    await call(tool.name, args);
    await call(tool.name, args, true);
    const restarted = await fixture(t, env, mock);
    await restarted.call(tool.name, args, true);
    assert.equal(writes.length, 1);
    const [[path, init]] = writes;
    if (operation === purchase) {
      const { action, idempotency_key, ...expected } = operation;
      assert.equal(init.method, "POST");
      assert.equal(path, "/v1/telecom/numbers/orders");
      assert.equal(new Headers(init.headers).get("idempotency-key"), idempotency_key);
      assert.deepEqual(JSON.parse(init.body), expected);
    } else {
      assert.equal(init.method, "DELETE");
      assert.equal(path, "/v1/senders/" + from);
    }
    await writeFile(file, JSON.stringify({ ...grant, expires_at: "2020-01-01T00:00:00Z" }));
    assert.ok(!(await fixture(t, env, mock)).tools.some(x => x.name === tool.name));
    await writeFile(file, JSON.stringify({ ...grant, operation: { ...operation, tenant_id: "other" } }));
    assert.throws(() => catalog(env), /Invalid EASYHOOK_APPROVAL_FILE/);
  });
}

test("account selectors work without default sender and never silently override conflicting identifiers", async t => {
  const requests = [];
  const { call } = await fixture(t, { EASYHOOK_FROM: "" }, async (url, init) => {
    requests.push(init.body ? JSON.parse(init.body) : Object.fromEntries(url.searchParams));
    return Response.json({ ok: true });
  });
  await call("list_templates", { waba_id: "biz" });
  await call("list_flows", { phone_id: "ph" });
  await call("get_consent_config", { waba_id: "biz" });
  await call("sync_templates", { phone_id: "ph" });
  await call("list_flow_submissions", { flow_id: "flow", phone_id: "ph", waba_id: "biz" }, true);
  assert.deepEqual(requests, [{ waba_id: "biz" }, { phone_id: "ph" }, { waba_id: "biz" }, { phone_id: "ph" }]);
});

test("public route inventory matches catalog contracts, variants and canonical replacements", async t => {
  const inventory = (await readFile(new URL("../docs/inventario.md", import.meta.url), "utf8")).split("## Fuera del contrato")[0];
  const endpoints = [...inventory.matchAll(/^\| `([A-Z]+ \/v1\/[^\x60]+)` \|/gm)].map(m => m[1]);
  const direct = new Set();
  function cover(request) {
    const route = endpoints.find(e => e === request)
      ?? endpoints.find(e => new RegExp("^" + e.replace(/:\w+/g, "[^/]+") + "$").test(request));
    assert.ok(route, request);
    direct.add(route);
  }
  for (const [, method, path] of routes) if (method !== "LOCAL") cover(method + " /v1" + path);
  cover("DELETE /v1/senders/12025550100");
  cover("POST /v1/telecom/numbers/orders");
  const { call } = await fixture(t, {}, async (url, init) => {
    cover(init.method + " " + url.pathname);
    const body = init.body && JSON.parse(init.body);
    if (body?.channel === "sms") assert.equal(url.pathname, "/v1/messages/text");
    if (body?.channel === "messenger") {
      assert.equal(url.pathname, "/v1/messages/media");
      assert.equal(body.type, "document");
    }
    if (url.pathname.endsWith("/sessions")) return Response.json({ access_token: "demo", refresh_token: "demo2" });
    return Response.json({ ok: true });
  });
  await call("send_text", { to, body: "Test", delivery: "humanized" });
  await call("send_text", { to, body: "Test", channel: "sms" });
  await call("send_media", { to: "user_42", from: "page_1", type: "file", channel: "messenger", id: "remote" });
  await call("save_email_draft", { draft_id: "draft", from: "a@example.org", to: "b@example.org", subject: "Demo", body: "Demo" });
  for (const action of ["pre-accept", "accept", "decline", "hangup"]) {
    await call("control_call", { action, call_id: "cid", endpoint_id: "e", sdp: "answer" });
  }
  await call("start_live_chat_session");
  const conversation_id = "ehconv_example";
  await call("get_live_chat_state", { conversation_id });
  await call("get_live_chat_messages", { conversation_id });
  await call("send_live_chat_message", { conversation_id, body: "Test", client_message_id: "visitor-01" });
  await call("update_live_chat_message", { conversation_id, action: "typing", client_action_id: "visitor-02" });
  assert.deepEqual(endpoints.filter(e => !direct.has(e)).sort(), [
    "POST /v1/messages/channel/media", "POST /v1/messages/channel/text", "POST /v1/messages/send", "POST /v1/messages/sms",
  ]);
  assert.equal(direct.size, 100);
});

test("inbox and visitor previews retain attachment IDs and pagination, verbose restores full text", async t => {
  const text = "x".repeat(3000);
  const { call } = await fixture(t, {}, async url => {
    if (url.pathname.endsWith("/sessions")) return Response.json({ access_token: "access", refresh_token: "refresh" });
    if (url.pathname.includes("/current/")) return Response.json({ messages: [{ body: text }], next_after: "2030-01-01T00:00:00Z" });
    return Response.json({ messages: [{ text }, { text, media: { asset_id: "a", providerUrl: "redact" } }], pagination: { has_more: true, next_cursor: "2030-01-01T00:00:00Z" } });
  });
  const page = await call("get_recent_messages", { contact: to, attachments_only: true });
  assert.equal(page.messages.length, 1);
  assert.equal(page.pagination.next_cursor, "2030-01-01T00:00:00Z");
  assert.equal(page.messages[0].text.length, 800);
  assert.equal(page.messages[0].media.media_asset_id, "a");
  assert.equal(page.messages[0].media.providerUrl, undefined);
  assert.equal((await call("get_recent_messages", { contact: to, verbose: true })).messages[0].text, text);
  await call("start_live_chat_session");
  const visitor = await call("get_live_chat_messages");
  assert.equal(visitor.pagination.next_after, visitor.next_after);
  assert.equal(visitor.messages[0].text_truncated, true);
  assert.equal((await call("get_live_chat_messages", { verbose: true })).messages[0].body, text);
});
