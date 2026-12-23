// Interactive, offline MCP exercise. Only the server subprocess talks to the loopback fixture.
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localClient } from "../test/stdio.mjs";

const dir = await mkdtemp(join(tmpdir(), "mcp-evaluation-"));
const pdf = Buffer.from("%PDF-1.4\n% local fixture\n%%EOF\n");
const passed = new Set();
const mark = n => passed.add(n);
const sender = "12025550100", ada = "12025550123", email = "team@example.org";
let sent = false, paused = false, cancelled = false, draft, checked = false, consent = false;
const hook = () => ({ id: "sub-38", name: "CRM", status: paused ? "paused" : "active", providers: ["whatsapp"] });
const api = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const q = Object.fromEntries(url.searchParams);
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const b = JSON.parse(raw || "{}");
  const reply = (data, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  if (req.headers.authorization !== "Bearer synthetic-local") return reply({ error: "invalid_api_key" }, 401);
  const wa = b.from === sender && b.to === ada;
  switch (req.method + " " + url.pathname) {
    case "GET /v1/me": return reply({ tenant_id: "demo", scopes: ["messages:read", "media:read", "messages:write", "templates:read", "webhooks:write", "webhooks:read", "flows:read", "telephony:read"] });
    case "GET /v1/senders": return reply({ senders: [{ provider: "gmail", account_id: email }, { provider: "whatsapp", account_id: sender }] });
    case "GET /v1/senders/12025550100/health": mark(1); return reply({ health: { status: "connected" } });
    case "GET /v1/consent/status":
      if (q.from === sender && q.contact === ada) { consent = true; return reply({ service: { status: "opt_in" } }); }
      break;
    case "GET /v1/templates": return reply({ templates: [{ name: "pedido_listo", lang: "es_MX", id: "tpl-7", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "Pedido {{1}} listo" }] }] });
    case "POST /v1/messages/template":
      if (consent && wa && (b.template?.name === "pedido_listo" || b.template_id === "tpl-7") && String(b.parameters?.body?.[0]) === "42") {
        mark(2); return reply({ message_id: "wamid.template" });
      }
      break;
    case "GET /v1/conversations":
      if (q.from === email) return reply({ conversations: [{ contact: { id: "sol@example.org", name: "Sol" }, subject: "Factura", thread_id: "T-15" }], pagination: { next_cursor: null, has_more: false } });
      return reply({ conversations: [{ contact: { id: ada, name: "Ada" }, service_window: { open: true } }] });
    case "GET /v1/conversations/sol%40example.org/messages":
      if (q.from === email && q.thread_id === "T-15") return reply({ messages: [{ id: "m-81", attachments: [{ filename: "factura.pdf", mime_type: "application/pdf", media_asset_id: "doc-22" }] }] });
      break;
    case "GET /v1/media/doc-22/download":
      res.writeHead(200, { "Content-Type": "application/pdf" }); return res.end(pdf);
    case "POST /v1/messages/text":
      if (wa && Date.parse(b.at) === Date.parse("2030-01-10T16:00:00Z") && b.body === "Seguimiento") {
        sent = true; return reply({ scheduled_message: { id: "sch-9", status: "scheduled" } });
      }
      break;
    case "GET /v1/scheduled-messages/sch-9":
      if (sent) { checked = true; return reply({ scheduled_message: { id: "sch-9", status: cancelled ? "cancelled" : "scheduled" } }); }
      break;
    case "DELETE /v1/scheduled-messages/sch-9":
      if (checked) { cancelled = true; mark(4); return reply({ scheduled_message: { status: "cancelled" } }); }
      break;
    case "GET /v1/webhooks": return reply({ webhooks: [hook()] });
    case "POST /v1/webhooks/sub-38/pause": paused = true; return reply({ webhook: hook() });
    case "POST /v1/webhooks/sub-38/resume":
      if (paused) { paused = false; mark(5); return reply({ webhook: hook() }); }
      break;
    case "POST /v1/email/drafts":
      if (b.from === email && b.to === "sol@example.org" && b.subject === "Visita" && b.body === "Viernes") {
        draft = true; return reply({ draft_id: "draft-22" });
      }
      break;
    case "PUT /v1/email/drafts/draft-22":
      if (draft && b.from === email && b.to === "sol@example.org" && b.subject === "Visita" && b.body === "Sábado") {
        mark(6); return reply({ draft_id: "draft-22" });
      }
      break;
    case "GET /v1/media": return reply({ media: [{ id: "media-4", name: "catalogo", type: "document", file_name: "catalogo.pdf" }] });
    case "POST /v1/messages/media":
      if (wa && b.type === "document" && b.media_name === "catalogo") { mark(7); return reply({ message_id: "wamid.catalog" }); }
      break;
    case "GET /v1/flows": return reply({ flows: [{ id: "local-91", flow_id: "meta-4", status: "PUBLISHED", name: "citas" }] });
    case "GET /v1/flows/local-91/submissions":
      if (q.from === sender) { mark(8); return reply({ submissions: [{ id: "sub-2", data: { slot: "09:30" } }] }); }
      break;
    case "GET /v1/telecom/numbers/available":
      if (q.country_code === "MX" && q.area_code === "81") {
        mark(9); return reply({ numbers: [{ phone_number: "+528100000000", due_today: { amount: "48", currency: "MXN" }, monthly_price: { amount: "90", currency: "MXN" } }] });
      }
      break;
    case "POST /v1/onboarding/sessions":
      if (b.provider === "telegram" && b.language === "es" && b.expires_in_seconds === 900) {
        mark(10); return reply({ session: { id: "demo-1", provider: "telegram", url: "https://example.org/connect/onboarding/onb_demo" } });
      }
      break;
  }
  reply({ error: "fixture_input_mismatch", hint: "Review the task and tool arguments." }, 400);
});
await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
const client = await localClient(api.address().port, dir);
try {
  const { tools } = await client.listTools();
  console.log(client.getInstructions(), tools.map(t => t.name).join(" "));
  for await (const line of createInterface({ input: process.stdin })) {
    if (line === "exit") break;
    try {
      const [name, ...args] = line.trim().split(" ");
      if (name === "help") { console.log(JSON.stringify(tools.filter(t => args.includes(t.name)))); continue; }
      const result = await client.callTool({ name, arguments: JSON.parse(args.join(" ") || "{}") });
      const output = result.content[0].text;
      console.log(name, output);
      if (name === "download_media" && !result.isError && (await readFile(JSON.parse(output).saved_to)).equals(pdf)) mark(3);
      console.log("Verified", [...passed].sort((a, b) => a - b));
    } catch (e) { console.log(e.message); }
  }
} finally {
  process.stdin.pause();
  await client.close();
  api.close();
  await rm(dir, { recursive: true, force: true });
}
console.log("Completed", passed.size, "of 10");
if (passed.size !== 10) process.exitCode = 1;
