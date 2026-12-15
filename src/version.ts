import { readFileSync } from "node:fs";

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback if package.json cannot be read
  }
  return "0.8.0";
}

export const SERVER_VERSION = readPackageVersion();
