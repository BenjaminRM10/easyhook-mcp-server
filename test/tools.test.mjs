import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../dist/config.js";
import { createServer } from "../dist/server.js";

async function withTestClient(envOverrides, fetchHandler, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchHandler;
  const server = createServer(loadConfig({
    EASYHOOK_API_KEY: "eh_live_test",
    EASYHOOK_FROM: "5218661479075",
    EASYHOOK_CONTACT_ACCESS: "organization",
    ...envOverrides,
  }));
  const [left, right] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "easyhook-tools-test", version: "1.0.0" });
  await server.connect(right);
  try {
    await client.connect(left);
    return await fn(client);
  } finally {
    await client.close();
    await server.close();
    globalThis.fetch = originalFetch;
  }
}

test("flows lifecycle: list (compact/verbose), create, publish, delete, sync", async () => {
  const calls = [];
  await withTestClient({}, async (input, init) => {
    const url = new URL(String(input));
    calls.push({ method: init?.method ?? "GET", path: url.pathname, query: url.search, body: init?.body ? JSON.parse(init.body) : null });
    if (url.pathname === "/v1/flows" && (init?.method ?? "GET") === "GET") {
      return Response.json({
        flows: [
          { id: "f1", name: "lead_form", status: "PUBLISHED", flow_json: { version: "7.1", screens: [{ id: "A" }] } },
          { id: "f2", name: "survey_draft", status: "DRAFT", flow_json: { version: "7.1", screens: [] } },
        ],
      });
    }
    if (url.pathname === "/v1/flows" && init?.method === "POST") {
      return Response.json({ ok: true, flow: { id: "f3", name: "booking_flow", status: "DRAFT" } }, { status: 201 });
    }
    if (url.pathname === "/v1/flows/f3/publish") return Response.json({ ok: true, status: "PUBLISHED" });
    if (url.pathname === "/v1/flows/f3" && init?.method === "DELETE") return Response.json({ ok: true });
    if (url.pathname === "/v1/flows/sync") return Response.json({ ok: true, count: 2 });
    return Response.json({ error: "not_found" }, { status: 404 });
  }, async (client) => {
    const compactList = await client.callTool({ name: "list_flows", arguments: { status: "PUBLISHED" } });
    const compactData = JSON.parse(compactList.content[0].text);
    assert.equal(compactData.flows.length, 1);
    assert.equal(compactData.flows[0].has_flow_json, true);
    assert.deepEqual(compactData.flows[0].screen_ids, ["A"]);
    assert.equal(compactData.flows[0].flow_json, undefined);
    assert.equal(compactData.pagination.total, 1);

    const verboseList = await client.callTool({ name: "list_flows", arguments: { verbose: true, limit: 1, offset: 1 } });
    const verboseData = JSON.parse(verboseList.content[0].text);
    assert.equal(verboseData.flows.length, 1);
    assert.equal(verboseData.flows[0].id, "f2");
    assert.ok(verboseData.flows[0].flow_json);

    const created = await client.callTool({
      name: "create_flow",
      arguments: {
        name: "booking_flow",
        categories: ["APPOINTMENT_BOOKING"],
        flow_json: { version: "7.1", screens: [{ id: "START", terminal: true }] },
      },
    });
    assert.equal(created.isError, undefined);
    assert.equal(JSON.parse(created.content[0].text).flow.id, "f3");

    const published = await client.callTool({ name: "publish_flow", arguments: { flow_id: "f3" } });
    assert.equal(JSON.parse(published.content[0].text).status, "PUBLISHED");

    const synced = await client.callTool({ name: "sync_flows", arguments: {} });
    assert.equal(JSON.parse(synced.content[0].text).count, 2);

    const deleted = await client.callTool({ name: "delete_flow", arguments: { flow_id: "f3" } });
    assert.equal(JSON.parse(deleted.content[0].text).ok, true);
  });

  assert.equal(calls.find((c) => c.method === "POST" && c.path === "/v1/flows").body.name, "booking_flow");
  assert.equal(calls.find((c) => c.method === "DELETE" && c.path === "/v1/flows/f3").query, "?from=5218661479075");
});

test("webhooks lifecycle: options, list, get, create, update events, replay, history replay, delete", async () => {
  await withTestClient({}, async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (url.pathname === "/v1/webhooks/options") {
      return Response.json({ providers: [{ value: "whatsapp" }], events: [{ value: "message.*" }], scope_types: ["organization", "phone"], scope_identifiers: ["5218661479075"] });
    }
    if (url.pathname === "/v1/webhooks" && method === "GET") {
      return Response.json({
        webhooks: [
          { id: "wh-1", name: "CRM", url: "https://crm.example.com/hook", providers: ["whatsapp"], events: ["message.*"], status: "active" },
          { id: "wh-2", name: "Mail", url: "https://mail.example.com/hook", providers: ["gmail"], events: ["message.*"], status: "paused" },
        ],
      });
    }
    if (url.pathname === "/v1/webhooks/wh-1" && method === "GET") {
      return Response.json({ webhook: { id: "wh-1", name: "CRM", events: ["message.*"], status: "active" } });
    }
    if (url.pathname === "/v1/webhooks" && method === "POST") {
      return Response.json({ webhook: { id: "wh-3", status: "active" }, secret: "whsec_once" }, { status: 201 });
    }
    if (url.pathname === "/v1/webhooks/wh-1" && method === "PATCH") {
      const body = JSON.parse(init.body);
      return Response.json({ webhook: { id: "wh-1", events: body.events } });
    }
    if (url.pathname === "/v1/webhooks/wh-1/replay") return Response.json({ replayed: 3, outbox_ids: ["o1", "o2", "o3"] }, { status: 202 });
    if (url.pathname === "/v1/webhooks/wh-1/history-replays" && method === "POST") {
      return Response.json({ replay: { id: "rep-1", status: "queued" } }, { status: 202 });
    }
    if (url.pathname === "/v1/webhooks/wh-1/history-replays/rep-1") {
      return Response.json({ replay: { id: "rep-1", status: "completed", event_count: 42 } });
    }
    if (url.pathname === "/v1/webhooks/wh-3" && method === "DELETE") return Response.json({ ok: true });
    return Response.json({ error: "not_found" }, { status: 404 });
  }, async (client) => {
    const opts = await client.callTool({ name: "get_webhook_options", arguments: { provider: "whatsapp", scope_type: "phone" } });
    assert.match(opts.content[0].text, /5218661479075/);

    const list = await client.callTool({ name: "list_webhooks", arguments: { provider: "whatsapp", status: "active" } });
    const listData = JSON.parse(list.content[0].text);
    assert.equal(listData.webhooks.length, 1);
    assert.equal(listData.webhooks[0].id, "wh-1");

    const one = await client.callTool({ name: "get_webhook", arguments: { webhook_id: "wh-1" } });
    assert.equal(JSON.parse(one.content[0].text).webhook.id, "wh-1");

    const badHttp = await client.callTool({
      name: "create_webhook",
      arguments: { name: "Insecure", url: "http://example.com/hook", providers: ["whatsapp"], events: ["message.*"] },
    });
    assert.equal(badHttp.isError, true);
    assert.match(badHttp.content[0].text, /HTTPS/);

    const created = await client.callTool({
      name: "create_webhook",
      arguments: { name: "App", url: "https://app.example.com/hook", providers: ["whatsapp"], events: ["message.*", "status.*"] },
    });
    assert.equal(JSON.parse(created.content[0].text).secret, "whsec_once");

    const patched = await client.callTool({
      name: "update_webhook_events",
      arguments: { webhook_id: "wh-1", events: ["message.*", "status.*", "consent.updated"] },
    });
    assert.equal(JSON.parse(patched.content[0].text).webhook.events.length, 3);

    const replayed = await client.callTool({ name: "replay_webhook_deliveries", arguments: { webhook_id: "wh-1", limit: 10 } });
    assert.equal(JSON.parse(replayed.content[0].text).replayed, 3);

    const hStart = await client.callTool({ name: "start_webhook_history_replay", arguments: { webhook_id: "wh-1", phone_id: "phone-uuid" } });
    assert.equal(JSON.parse(hStart.content[0].text).replay.id, "rep-1");

    const hGet = await client.callTool({ name: "get_webhook_history_replay", arguments: { webhook_id: "wh-1", replay_id: "rep-1" } });
    assert.equal(JSON.parse(hGet.content[0].text).replay.status, "completed");

    const deleted = await client.callTool({ name: "delete_webhook", arguments: { webhook_id: "wh-3" } });
    assert.equal(JSON.parse(deleted.content[0].text).ok, true);
  });
});

test("media lifecycle: upload from file_path, list, download PDF via 302 redirect (strips auth), download image inline, delete", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "easyhook-mcp-test-"));
  const uploadSource = path.join(tmpDir, "sample.pdf");
  const pdfBytes = Buffer.from("%PDF-1.7\nhello easyhook pdf\n%%EOF", "utf8");
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await writeFile(uploadSource, pdfBytes);

  const authHeadersSeenByStorage = [];
  try {
    await withTestClient({ EASYHOOK_DOWNLOAD_DIR: path.join(tmpDir, "downloads") }, async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (url.hostname === "storage.example.net") {
        authHeadersSeenByStorage.push(init?.headers?.Authorization ?? null);
        return new Response(pdfBytes, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'inline; filename="factura-123.pdf"',
          },
        });
      }
      if (url.pathname === "/v1/media" && method === "POST") {
        const body = JSON.parse(init.body);
        assert.equal(body.file_name, "sample.pdf");
        assert.equal(body.file_type, "application/pdf");
        assert.equal(Buffer.from(body.file_base64, "base64").toString("utf8"), pdfBytes.toString("utf8"));
        return Response.json({ ok: true, media: { id: "asset-pdf-1", name: body.name } }, { status: 201 });
      }
      if (url.pathname === "/v1/media" && method === "GET") {
        return Response.json({
          media: [
            { id: "asset-pdf-1", name: "factura", type: "document", file_name: "factura-123.pdf" },
            { id: "asset-img-1", name: "logo", type: "image", file_name: "logo.png" },
          ],
        });
      }
      if (url.pathname === "/v1/media/asset-pdf-1/download") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://storage.example.net/signed/factura-123.pdf?sig=abc" },
        });
      }
      if (url.pathname === "/v1/media/asset-img-1/download") {
        return new Response(pngBytes, {
          status: 200,
          headers: {
            "content-type": "image/png",
            "content-disposition": 'inline; filename="logo.png"',
          },
        });
      }
      if (url.pathname === "/v1/media/asset-pdf-1" && method === "DELETE") {
        return Response.json({ ok: true });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    }, async (client) => {
      const uploaded = await client.callTool({
        name: "upload_media",
        arguments: { name: "factura_test", type: "document", file_path: uploadSource },
      });
      assert.equal(uploaded.isError, undefined);
      assert.equal(JSON.parse(uploaded.content[0].text).media.id, "asset-pdf-1");

      const listed = await client.callTool({ name: "list_media", arguments: { type: "document" } });
      const listedData = JSON.parse(listed.content[0].text);
      assert.equal(listedData.media.length, 1);
      assert.equal(listedData.pagination.total, 1);

      // Download PDF by full Easyhook download URL & save to explicit path
      const savedPdfPath = path.join(tmpDir, "out", "downloaded.pdf");
      const dlPdf = await client.callTool({
        name: "download_media",
        arguments: {
          media_asset_id: "https://api.easyhook.dev/v1/media/asset-pdf-1/download",
          save_to_path: savedPdfPath,
        },
      });
      assert.equal(dlPdf.isError, undefined);
      const pdfMeta = JSON.parse(dlPdf.content[0].text);
      assert.equal(pdfMeta.ok, true);
      assert.equal(pdfMeta.media_asset_id, "asset-pdf-1");
      assert.equal(pdfMeta.mime_type, "application/pdf");
      assert.equal(pdfMeta.filename, "factura-123.pdf");
      assert.equal(pdfMeta.saved_to, savedPdfPath);
      assert.deepEqual(await readFile(savedPdfPath), pdfBytes);
      assert.deepEqual(authHeadersSeenByStorage, [null]);

      // Reject foreign URLs to prevent SSRF
      const foreign = await client.callTool({
        name: "download_media",
        arguments: { media_asset_id: "https://evil.example.com/v1/media/asset-pdf-1/download" },
      });
      assert.equal(foreign.isError, true);
      assert.match(foreign.content[0].text, /invalid_media_url_origin/);

      // Download image returns both metadata text block and MCP image block
      const dlImg = await client.callTool({
        name: "download_media",
        arguments: { media_asset_id: "asset-img-1", save_to_disk: false },
      });
      assert.equal(dlImg.isError, undefined);
      assert.equal(dlImg.content.length, 2);
      assert.equal(dlImg.content[1].type, "image");
      assert.equal(dlImg.content[1].mimeType, "image/png");
      assert.equal(dlImg.content[1].data, pngBytes.toString("base64"));

      const deleted = await client.callTool({ name: "delete_media", arguments: { media_asset_id: "asset-pdf-1" } });
      assert.equal(JSON.parse(deleted.content[0].text).ok, true);
    });
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("templates, scheduled messages, consent, contacts, email, telecom, live chat, and error hints", async () => {
  await withTestClient({}, async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (url.pathname === "/v1/templates" && method === "GET") {
      return Response.json({
        meta_waba_id: "waba-1",
        templates: [{ id: "tpl-1", name: "pedido_listo", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "Hi" }] }],
      });
    }
    if (url.pathname === "/v1/templates/sync") return Response.json({ ok: true, count: 1, templates: [{ id: "tpl-1", name: "pedido_listo", components: [{ type: "BODY" }] }] });
    if (url.pathname === "/v1/templates/media") return Response.json({ ok: true, handle: "4::handle" });
    if (url.pathname === "/v1/templates/delete") return Response.json({ ok: true });
    if (url.pathname === "/v1/scheduled-messages/sm-1" && method === "GET") return Response.json({ scheduled_message: { id: "sm-1", status: "scheduled" } });
    if (url.pathname === "/v1/scheduled-messages/sm-1" && method === "DELETE") return Response.json({ ok: true, scheduled_message: { id: "sm-1", status: "cancelled" } });
    if (url.pathname === "/v1/consent/status") return Response.json({ consent: { contact: "5215660069997", service: { status: "opt_in" } } });
    if (url.pathname === "/v1/consent" && method === "POST") return Response.json({ ok: true, consent: { status: "opt_in" } });
    if (url.pathname === "/v1/consent/config" && method === "GET") return Response.json({ config: { enabled: true } });
    if (url.pathname === "/v1/consent/config" && method === "PATCH") return Response.json({ ok: true, config: { enabled: true } });
    if (url.pathname === "/v1/consent/enable") return Response.json({ ok: true });
    if (url.pathname === "/v1/contacts" && method === "PUT") return Response.json({ ok: true, changed: true, target: "easyhook" });
    if (url.pathname === "/v1/messages/reaction") {
      assert.equal(JSON.parse(init.body).emoji, "");
      return Response.json({ ok: true });
    }
    if (url.pathname === "/v1/messages/email") return Response.json({ ok: true, provider: "gmail", message_id: "m1" });
    if (url.pathname === "/v1/email/drafts" && method === "POST") return Response.json({ ok: true, draft_id: "d1" });
    if (url.pathname === "/v1/email/drafts/d1" && method === "PUT") return Response.json({ ok: true, draft_id: "d1" });
    if (url.pathname === "/v1/email/drafts/d1/send") return Response.json({ ok: true, message_id: "m2" });
    if (url.pathname === "/v1/telecom/numbers/available") {
      assert.deepEqual(url.searchParams.getAll("capabilities"), ["sms.outbound", "voice.outbound"]);
      return Response.json({ numbers: [{ phone_number: "+528112345678" }] });
    }
    if (url.pathname === "/v1/calls" && method === "POST") {
      return Response.json({ error: "voice_ai_consent_required" }, { status: 409 });
    }
    if (url.pathname === "/v1/calls/call-1/actions/hangup") return Response.json({ call_id: "call-1", status: "hangup_requested" }, { status: 202 });
    if (url.pathname === "/v1/live-chat/identity-tokens") return Response.json({ identity_token: "tok", expires_in: 300 }, { status: 201 });
    return Response.json({ error: "not_found" }, { status: 404 });
  }, async (client) => {
    const tList = await client.callTool({ name: "list_templates", arguments: { status: "APPROVED" } });
    const tData = JSON.parse(tList.content[0].text);
    assert.equal(tData.templates[0].component_count, 1);
    assert.equal(tData.templates[0].body_text, "Hi");
    assert.equal(tData.templates[0].components, undefined);

    await client.callTool({ name: "sync_templates", arguments: {} });
    const upTpl = await client.callTool({ name: "upload_template_media", arguments: { source_url: "https://cdn.example.com/a.jpg" } });
    assert.equal(JSON.parse(upTpl.content[0].text).handle, "4::handle");
    await client.callTool({ name: "delete_template", arguments: { template_id: "tpl-1" } });

    const sm = await client.callTool({ name: "get_scheduled_message", arguments: { scheduled_message_id: "sm-1" } });
    assert.equal(JSON.parse(sm.content[0].text).scheduled_message.status, "scheduled");
    const smCancel = await client.callTool({ name: "cancel_scheduled_message", arguments: { scheduled_message_id: "sm-1" } });
    assert.equal(JSON.parse(smCancel.content[0].text).scheduled_message.status, "cancelled");

    const cs = await client.callTool({ name: "get_consent_status", arguments: { contact: "5215660069997" } });
    assert.equal(JSON.parse(cs.content[0].text).consent.service.status, "opt_in");
    const rec = await client.callTool({
      name: "record_consent",
      arguments: { to: "5215660069997", scope: "marketing", status: "opt_in", evidence: { form_id: "f1" } },
    });
    assert.equal(JSON.parse(rec.content[0].text).ok, true);
    await client.callTool({ name: "get_consent_config", arguments: {} });
    await client.callTool({ name: "update_consent_config", arguments: { auto_opt_in_enabled: true } });
    await client.callTool({ name: "enable_consent", arguments: {} });

    const contact = await client.callTool({ name: "upsert_contact", arguments: { contact: "5215660069997", preferred_name: "Ana" } });
    assert.equal(JSON.parse(contact.content[0].text).changed, true);

    // Empty emoji removes reaction
    const unreact = await client.callTool({ name: "react_to_message", arguments: { to: "5215660069997", message_id: "wamid.1", emoji: "" } });
    assert.equal(unreact.isError, undefined);

    const email = await client.callTool({
      name: "send_email",
      arguments: { from: "soporte@acme.com", to: "cliente@example.net", subject: "Hola", body: "Listo" },
    });
    assert.equal(JSON.parse(email.content[0].text).message_id, "m1");
    await client.callTool({ name: "save_email_draft", arguments: { from: "soporte@acme.com", to: "c@example.net", subject: "S", body: "B" } });
    await client.callTool({ name: "save_email_draft", arguments: { draft_id: "d1", from: "soporte@acme.com", to: "c@example.net", subject: "S2", body: "B2" } });
    await client.callTool({ name: "send_email_draft", arguments: { draft_id: "d1", from: "soporte@acme.com" } });

    const avail = await client.callTool({
      name: "search_available_numbers",
      arguments: { country_code: "mx", capabilities: ["sms.outbound", "voice.outbound"] },
    });
    assert.match(avail.content[0].text, /\+528112345678/);

    const aiCallErr = await client.callTool({
      name: "start_call",
      arguments: { to: "+528441234567", channel: "phone", handler: "ai", max_duration_seconds: 300 },
    });
    assert.equal(aiCallErr.isError, true);
    const aiErrBody = JSON.parse(aiCallErr.content[0].text);
    assert.equal(aiErrBody.response.error, "voice_ai_consent_required");
    assert.equal(aiErrBody.next_tool, "record_consent");

    const hangup = await client.callTool({ name: "control_call", arguments: { call_id: "call-1", action: "hangup" } });
    assert.equal(JSON.parse(hangup.content[0].text).status, "hangup_requested");

    const lc = await client.callTool({
      name: "create_live_chat_identity_token",
      arguments: { widget_id: "w1", external_user_id: "usr_42" },
    });
    assert.equal(JSON.parse(lc.content[0].text).identity_token, "tok");
  });
});

test("inbound WhatsApp PDF messages normalize asset_id/mimeType and download exact PDF bytes", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "easyhook-mcp-pdf-"));
  const realPdf = Buffer.from(
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
    "utf8",
  );
  try {
    await withTestClient({ EASYHOOK_DOWNLOAD_DIR: tmpDir }, async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/conversations/5215660069997/messages") {
        // Legacy API payload shape observed on inbound WhatsApp PDFs (asset_id + mimeType, no download_url).
        return Response.json({
          from: "5218661479075",
          contact: "5215660069997",
          messages: [{
            id: "wamid.pdf.in.1",
            direction: "in",
            type: "document",
            text: "comprobante.pdf",
            media: {
              id: "meta-raw-id-999",
              asset_id: "asset-inbound-pdf-1",
              mimeType: "application/pdf",
              filename: "comprobante.pdf",
            },
            timestamp: "2026-11-23T15:41:31.000Z",
          }],
        });
      }
      if (url.pathname === "/v1/media/asset-inbound-pdf-1/download") {
        return new Response(realPdf, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'inline; filename="comprobante.pdf"',
          },
        });
      }
      return Response.json({ error: "media_asset_not_found" }, { status: 404 });
    }, async (client) => {
      const recent = await client.callTool({
        name: "get_recent_messages",
        arguments: { contact: "5215660069997", limit: 10 },
      });
      assert.equal(recent.isError, undefined);
      const parsed = JSON.parse(recent.content[0].text);
      const media = parsed.messages[0].media;
      assert.equal(media.media_asset_id, "asset-inbound-pdf-1");
      assert.equal(media.mime_type, "application/pdf");
      assert.equal(media.download_url, "https://api.easyhook.dev/v1/media/asset-inbound-pdf-1/download");

      const downloaded = await client.callTool({
        name: "download_media",
        arguments: { media_asset_id: media.media_asset_id, include_base64: true },
      });
      assert.equal(downloaded.isError, undefined);
      const meta = JSON.parse(downloaded.content[0].text);
      assert.equal(meta.ok, true);
      assert.equal(meta.mime_type, "application/pdf");
      assert.equal(meta.filename, "comprobante.pdf");
      assert.equal(meta.size_bytes, realPdf.byteLength);
      assert.equal(Buffer.from(meta.content_base64, "base64").equals(realPdf), true);
      assert.equal((await readFile(meta.saved_to)).equals(realPdf), true);
    });
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("mailbox threads preserve opaque cursors, addresses, and contact restrictions", async () => {
  const from = "inbox@example.org", contact = "user+qa@example.org", thread_id = "a/+b=";
  const before = "mail_" + "a".repeat(90);
  const calls = [];
  await withTestClient({
    EASYHOOK_FROM: from, EASYHOOK_CONTACT_ACCESS: "allowlist",
    EASYHOOK_CONTACTS: JSON.stringify([{ id: contact.toUpperCase(), name: "QA" }]),
  }, async (input) => {
    const url = new URL(input);
    calls.push(url);
    assert.equal(url.searchParams.get("from"), from);
    if (url.pathname === "/v1/conversations") {
      assert.equal(url.searchParams.get("before"), before);
      return Response.json({ conversations: [
        { contact: { id: contact }, thread_id }, { contact: { id: "hidden@example.org" } }
      ] });
    }
    assert.equal(url.pathname, "/v1/conversations/user%2Bqa%40example.org/messages");
    assert.equal(url.searchParams.get("thread_id"), thread_id);
    return Response.json({ messages: [{ subject: "QA", attachments: [{ media_asset_id: "asset" }] }] });
  }, async client => {
    const list = await client.callTool({ name: "list_conversations", arguments: { from, before } });
    const { conversations } = JSON.parse(list.content[0].text);
    assert.equal(conversations.length, 1);
    assert.equal(conversations[0].thread_id, thread_id);
    const read = (contact) => client.callTool({ name: "get_recent_messages", arguments: { from, contact, thread_id } });
    const result = await read(conversations[0].contact.id);
    assert.equal(JSON.parse(result.content[0].text).messages[0].attachments[0].media_asset_id, "asset");
    assert.equal((await read("hidden@example.org")).isError, true);
    assert.equal(calls.length, 2);
  });
});
