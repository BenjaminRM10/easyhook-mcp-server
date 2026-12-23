import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

export async function localClient(port, dir) {
  const client = new Client({ name: "local-check", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    env: {
      EASYHOOK_API_KEY: "synthetic-local", EASYHOOK_BASE_URL: "http://127.0.0.1:" + port,
      EASYHOOK_FROM: "12025550100", EASYHOOK_CONTACT_ACCESS: "organization", EASYHOOK_DOWNLOAD_DIR: dir,
      EASYHOOK_CONTACTS: JSON.stringify([{ name: "Ada", phone: "12025550123", description: "Demo" }]),
    },
  }));
  return client;
}
