import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../dist/config.js";
import { createServer } from "../dist/server.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("negotiates MCP, reports exact package version, instructions, annotations, and excludes forbidden tools", async () => {
  const server = createServer(loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_ALLOWED_TO: "5215660069997",
  }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "easyhook-mcp-test", version: "1.0.0" });

  await server.connect(serverTransport);
  try {
    await client.connect(clientTransport);
    assert.equal(client.getServerVersion()?.version, pkg.version);
    assert.match(client.getInstructions() ?? "", /ALWAYS use these MCP tools/);

    const response = await client.listTools();
    const names = response.tools.map((tool) => tool.name);

    // Core tools present
    for (const required of [
      "get_account_info",
      "list_contacts",
      "list_conversations",
      "get_recent_messages",
      "wait_for_message",
      "send_text",
      "send_media",
      "send_interactive",
      "send_quick_replies",
      "reply_to_message",
      "react_to_message",
      "mark_message_read",
      "show_typing",
      "send_template",
      "get_scheduled_message",
      "cancel_scheduled_message",
      "list_media",
      "download_media",
      "upload_media",
      "delete_media",
      "list_flows",
      "create_flow",
      "publish_flow",
      "delete_flow",
      "sync_flows",
      "send_flow",
      "list_flow_submissions",
      "list_templates",
      "sync_templates",
      "check_template_category",
      "create_template",
      "upload_template_media",
      "delete_template",
      "list_webhooks",
      "get_webhook",
      "get_webhook_options",
      "create_webhook",
      "update_webhook_events",
      "delete_webhook",
      "replay_webhook_deliveries",
      "start_webhook_history_replay",
      "get_webhook_history_replay",
      "get_consent_status",
      "record_consent",
      "send_consent_flow",
      "get_consent_config",
      "update_consent_config",
      "enable_consent",
      "upsert_contact",
      "send_email",
      "forward_email",
      "email_action",
      "save_email_draft",
      "send_email_draft",
      "create_onboarding_url",
      "send_onboarding_link",
      "get_telecom_capabilities",
      "list_telecom_numbers",
      "search_available_numbers",
      "start_call",
      "get_call",
      "control_call",
      "create_live_chat_identity_token",
      "create_live_chat_conversation",
    ]) {
      assert.ok(names.includes(required), `Missing expected tool: ${required}`);
    }

    // list_senders is organization-mode only
    assert.ok(!names.includes("list_senders"));

    // Forbidden destructive/unreleased tools must never exist
    for (const forbidden of [
      "disconnect_sender",
      "delete_sender",
      "create_api_key",
      "revoke_api_key",
      "purchase_number",
      "list_reviews",
      "list_comments",
      "http_request",
    ]) {
      assert.ok(!names.includes(forbidden), `Forbidden tool exposed: ${forbidden}`);
    }

    // Every tool has valid schema, description, title, and annotations
    for (const tool of response.tools) {
      assert.ok(tool.description && tool.description.length > 10, `Weak description on ${tool.name}`);
      assert.equal(tool.inputSchema?.type, "object", `Non-object schema on ${tool.name}`);
      assert.ok(tool.annotations, `Missing annotations on ${tool.name}`);
    }

    // Allowlist blocks unlisted recipient with actionable hint
    const denied = await client.callTool({
      name: "send_text",
      arguments: { to: "528442461514", body: "blocked" },
    });
    assert.equal(denied.isError, true);
    const deniedJson = JSON.parse(denied.content[0].text);
    assert.match(deniedJson.error, /recipient_not_allowed/);
    assert.equal(deniedJson.next_tool, "list_contacts");

    // Allowlist locks sender
    const lockedSender = await client.callTool({
      name: "send_text",
      arguments: { from: "5219999999999", to: "5215660069997", body: "blocked" },
    });
    assert.equal(lockedSender.isError, true);
    assert.match(lockedSender.content[0].text, /sender_locked/);
  } finally {
    await client.close();
    await server.close();
  }
});

test("only exposes conversation and flow submission data for allowlisted contacts", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/conversations") {
      return Response.json({
        from: "5218661479075",
        conversations: [
          { contact: { phone: "5215660069997", name: "Allowed" }, last_message: { text: "ok" } },
          { contact: { phone: "528442461514", name: "Private" }, last_message: { text: "hidden" } },
        ],
        pagination: { has_more: false, next_cursor: null },
      });
    }
    if (url.pathname === "/v1/conversations/5215660069997/messages") {
      return Response.json({ contact: "5215660069997", messages: [{ direction: "in", text: "reply" }] });
    }
    if (url.pathname === "/v1/conversations/5215660069997/messages/wait") {
      return Response.json({
        contact: "5215660069997",
        timed_out: false,
        messages: [{ id: "wamid.next", direction: "in", type: "text", text: "next instruction" }],
      });
    }
    if (url.pathname === "/v1/flows/flow-1/submissions") {
      return Response.json({
        submissions: [
          { id: "sub-1", contact_wa_id: "5215660069997", data: { ok: true } },
          { id: "sub-2", contact_wa_id: "528442461514", data: { secret: "nope" } },
        ],
      });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };

  const server = createServer(loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACTS: JSON.stringify([
      { phone: "5215660069997", name: "Tram", description: "QA recipient" },
    ]),
  }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "easyhook-mcp-test", version: "1.0.0" });

  await server.connect(serverTransport);
  try {
    await client.connect(clientTransport);
    const contacts = await client.callTool({ name: "list_contacts", arguments: {} });
    assert.match(contacts.content[0].text, /Tram/);
    assert.match(contacts.content[0].text, /QA recipient/);

    const conversations = await client.callTool({ name: "list_conversations", arguments: {} });
    assert.match(conversations.content[0].text, /Allowed/);
    assert.match(conversations.content[0].text, /configured_name/);
    assert.doesNotMatch(conversations.content[0].text, /Private|hidden/);

    const submissions = await client.callTool({ name: "list_flow_submissions", arguments: { flow_id: "flow-1" } });
    assert.match(submissions.content[0].text, /sub-1/);
    assert.doesNotMatch(submissions.content[0].text, /sub-2|nope/);

    const messages = await client.callTool({ name: "get_recent_messages", arguments: { contact: "Tram" } });
    assert.match(messages.content[0].text, /reply/);

    const waited = await client.callTool({
      name: "wait_for_message",
      arguments: { contact: "Tram", after_id: "wamid.previous", timeout_seconds: 30 },
    });
    assert.match(waited.content[0].text, /next instruction/);

    const denied = await client.callTool({ name: "get_recent_messages", arguments: { contact: "528442461514" } });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /recipient_not_allowed/);
  } finally {
    await client.close();
    await server.close();
    globalThis.fetch = originalFetch;
  }
});

test("organization mode supports multiple senders, unregistered contacts, and idempotency keys", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push({ url, init });
    if (url.pathname === "/v1/me") return Response.json({ ok: true, tenant_id: "t1", scopes: ["messages:write", "messages:read"] });
    if (url.pathname === "/v1/senders") {
      return Response.json({
        senders: [
          { provider: "whatsapp", account_id: "meta-phone-id", address: "5218661479075", health: { status: "connected" } },
          { provider: "gmail", account_id: "soporte@acme.com", address: "soporte@acme.com", health: { status: "connected" } },
        ],
      });
    }
    if (url.pathname === "/v1/senders/meta-phone-id/health") return Response.json({ health: { status: "connected" } });
    if (url.pathname === "/v1/conversations") {
      assert.equal(url.searchParams.get("limit"), "15");
      return Response.json({
        conversations: [
          { contact: { phone: "5215660069997" }, last_message: { text: "First" } },
          { contact: { phone: "528442461514" }, last_message: { text: "Second" } },
        ],
        pagination: { has_more: false, next_cursor: null },
      });
    }
    if (url.pathname === "/v1/conversations/528442461514/messages") {
      return Response.json({ messages: [{ id: "wamid.test", text: "Hello" }] });
    }
    if (url.pathname === "/v1/messages/text") return Response.json({ id: "wamid.sent" });
    return Response.json({ error: "not_found" }, { status: 404 });
  };

  const server = createServer(loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACT_ACCESS: "organization",
    EASYHOOK_CONTACTS: '[{"phone":"5215660069997","name":"Tram","description":"QA"}]',
  }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "easyhook-mcp-test", version: "1.0.0" });

  await server.connect(serverTransport);
  try {
    await client.connect(clientTransport);
    const tools = await client.listTools();
    assert.ok(tools.tools.some((tool) => tool.name === "list_senders"));
    assert.ok(tools.tools.some((tool) => tool.name === "get_sender_health"));

    const me = await client.callTool({ name: "get_account_info", arguments: {} });
    const meJson = JSON.parse(me.content[0].text);
    assert.equal(meJson.tenant_id, "t1");
    assert.equal(meJson.mcp_config.contact_access, "organization");

    const senders = await client.callTool({ name: "list_senders", arguments: { provider: "whatsapp" } });
    const sendersJson = JSON.parse(senders.content[0].text);
    assert.equal(sendersJson.senders.length, 1);
    assert.equal(sendersJson.senders[0].account_id, "meta-phone-id");
    assert.equal(sendersJson.pagination.total, 1);

    const health = await client.callTool({ name: "get_sender_health", arguments: { account_id: "meta-phone-id" } });
    assert.match(health.content[0].text, /connected/);

    const conversations = await client.callTool({ name: "list_conversations", arguments: { limit: 15 } });
    assert.match(conversations.content[0].text, /First/);
    assert.match(conversations.content[0].text, /Second/);
    assert.match(conversations.content[0].text, /configured_name/);

    const messages = await client.callTool({ name: "get_recent_messages", arguments: { contact: "+52 844 246 1514" } });
    assert.match(messages.content[0].text, /wamid.test/);

    const sent = await client.callTool({
      name: "send_text",
      arguments: { to: "+52 844 246 1514", body: "Approved test", idempotency_key: "idem-123" },
    });
    assert.equal(sent.isError, undefined);
    assert.match(sent.content[0].text, /wamid.sent/);

    const sendRequest = requests.find(({ url }) => url.pathname === "/v1/messages/text");
    assert.equal(sendRequest.init.headers["Idempotency-Key"], "idem-123");
    assert.deepEqual(JSON.parse(sendRequest.init.body), {
      from: "5218661479075",
      to: "528442461514",
      body: "Approved test",
    });
    assert.ok(requests.every(({ init }) => init.headers.Authorization === "Bearer eh_live_test"));
  } finally {
    await client.close();
    await server.close();
    globalThis.fetch = originalFetch;
  }
});

test("preserves normalized Easyhook errors verbatim and adds actionable hints without retrying", async (t) => {
  const payload = { error: "sender_not_allowed", retryable: false, delivery_state: "not_sent", request_id: "qa" };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(payload, { status: 403 }));
  const server = createServer(loadConfig({ EASYHOOK_API_KEY: "eh_live_test", EASYHOOK_FROM: "14155550111", EASYHOOK_ALLOWED_TO: "14155550112" }));
  const [left, right] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "easyhook-mcp-test", version: "1.0.0" });
  await server.connect(right);
  try {
    await client.connect(left);
    const result = await client.callTool({ name: "send_text", arguments: { to: "14155550112", body: "qa" } });
    assert.equal(result.isError, true);
    const error = JSON.parse(result.content[0].text);
    assert.match(error.error, /sender_not_allowed.*EASYHOOK_FROM/);
    assert.ok(error.hint.length > 10);
    assert.equal(error.next_tool, "get_account_info");
    assert.deepEqual(error.response, payload);
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    await client.close();
    await server.close();
  }
});
