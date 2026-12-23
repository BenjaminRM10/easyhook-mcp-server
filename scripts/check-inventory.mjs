// Run beside the API checkout. Compare method + path, including generic handlers and the two dynamic call actions.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const source = readFileSync(process.argv[2] ?? "../easyhook/src/app.ts", "utf8");
const routes = new Set();
for (const match of source.matchAll(/app\.(get|post|patch|put|delete)(?:<[^\n]+?>)?\(['"`](\/v1\/[^'"`]+)['"`]/g)) {
  const [, method, path] = match;
  const actions = path.includes("${action}")
    ? source.slice(0, match.index).match(/for \(const action of \[([^\]]+)\] as const\) \{\s*$/)[1].replaceAll("'", "").split(", ")
    : [""];
  for (const action of actions) routes.add(method.toUpperCase() + " " + path.replace("${action}", action));
}
const inventory = readFileSync("docs/inventario.md", "utf8");
const listed = [...inventory.matchAll(/^\| `([A-Z]+ \/v1\/[^\x60]+)` \|/gm)].map(m => m[1]);
assert.equal(listed.length, new Set(listed).size, "Duplicate method and path");
assert.deepEqual([...routes].sort(), listed.sort());
console.log(listed.length, "API routes classified");
