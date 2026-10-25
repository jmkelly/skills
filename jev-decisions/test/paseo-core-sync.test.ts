import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const files = ["index.ts", "types.ts", "jev.ts", "policies.ts", "decide.ts", "tool-schema.ts", "mcp.ts"];

for (const file of files) {
  test(`paseo core copy matches src/${file}`, async () => {
    const [canonical, vendored] = await Promise.all([
      readFile(new URL(`src/${file}`, root), "utf8"),
      readFile(new URL(`paseo-plugin/server/core/${file}`, root), "utf8"),
    ]);
    assert.equal(vendored, canonical, "run scripts/sync-paseo-core.sh after changing src/");
  });
}
