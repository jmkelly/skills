import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("the jev-decisions skill names every policy and its fallback", async () => {
  const skill = await readFile(new URL("SKILL.md", root), "utf8");
  assert.match(skill, /^---\nname: jev-decisions\ndescription: /);
  for (const policy of ["generic", "contextKeep", "routeModel", "safetyGate", "shouldContinue"]) {
    assert.ok(skill.includes(policy), `skill documents ${policy}`);
  }
  assert.ok(skill.includes("failOpen: true"), "skill documents fail-open");
  assert.ok(skill.includes("No summarization"), "skill keeps the non-goal explicit");
});

test("the jev-decisions skill covers every bounded decision", async () => {
  const skill = await readFile(new URL("SKILL.md", root), "utf8");
  assert.match(skill, /before every decision/i);
  assert.match(skill, /agent owns the bounds/i);
  assert.match(skill, /default path for every decision/i);
  assert.doesNotMatch(skill, /Do not use Jev for summarization/i);
  assert.doesNotMatch(skill, /No open-ended coding decisions/i);
});

test("the policy reference covers every policy and its fallback", async () => {
  const policies = await readFile(new URL("POLICIES.md", root), "utf8");
  for (const policy of ["generic", "contextKeep", "routeModel", "safetyGate", "shouldContinue", "none"]) {
    assert.match(policies, new RegExp(`^## ${policy}$`, "m"), `POLICIES.md documents ${policy}`);
  }
  assert.match(policies, /^## Fallbacks$/m);
});

test("the README documents install, access, and every surface", async () => {
  const readme = await readFile(new URL("README.md", root), "utf8");
  for (const command of ["npm install", "npm test", "npm run typecheck", "npm run verify"]) {
    assert.ok(readme.includes(command), `README documents ${command}`);
  }
  for (const surface of ["OPENCODE_API_KEY", "TYPESAFE_API_KEY", "mcp", "OpenCode plugin", "Paseo plugin", "prompt cache"]) {
    assert.ok(readme.includes(surface), `README documents ${surface}`);
  }
  assert.match(readme, /## Decision coverage/);
  assert.match(readme, /not a whitelist/);
});
