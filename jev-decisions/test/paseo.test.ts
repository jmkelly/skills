import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { PluginBeforeRequests, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import type { AgentPermissionRequest } from "@getpaseo/protocol/agent-types";
import type { DecideResponse } from "../src/decide.ts";
import type { DecideInput } from "../src/tool-schema.ts";
import { injectAgentCreate, injectSessionOpen, jevEnv, pluginPathFromConfig } from "../paseo-plugin/server/config.ts";
import { gatePermission, isRiskyToolRequest } from "../paseo-plugin/server/permission.ts";

const root = new URL("../", import.meta.url);

function createRequest(provider: PluginBeforeRequests["agent.create"]["config"]["provider"]): PluginBeforeRequests["agent.create"] {
  return {
    config: {
      provider,
      cwd: "/workspace",
      mcpServers: { docs: { type: "http", url: "https://docs.example.test/mcp" } },
    },
  };
}

function sessionOpen(provider: string): PluginSessionOpenRequest {
  return {
    agentId: "agent-1",
    workspaceId: "workspace-1",
    provider,
    cwd: "/workspace",
    reason: "create",
    purpose: "interactive",
    env: { EXISTING: "kept" },
  };
}

function permissionRequest(overrides: Partial<AgentPermissionRequest> = {}): AgentPermissionRequest {
  return {
    id: "perm-1",
    provider: "opencode",
    name: "bash",
    kind: "tool",
    input: { command: "rm -rf build" },
    ...overrides,
  };
}

function decision(effect: "allow" | "ask" | "deny", ok = true): DecideResponse {
  return {
    ok,
    failOpen: !ok,
    policy: "safetyGate",
    answers: {},
    ...(ok
      ? {
          decision: {
            policy: "safetyGate",
            applied: effect !== "ask",
            reason: effect === "deny" ? "destructive" : effect === "allow" ? "reversible_low_risk" : "middle_band",
            value: { effect },
            audit: {},
          },
        }
      : { error: { reason: "missing_key", message: "no key" } }),
  };
}

test("Paseo manifest identifies the plugin", async () => {
  const manifest = JSON.parse(await readFile(new URL("paseo-plugin/paseo-plugin.json", root), "utf8")) as {
    id?: string;
    requirements?: { paseo?: string };
  };
  assert.equal(manifest.id, "jev-decisions");
  assert.equal(manifest.requirements?.paseo, ">=0.12.0");
});

test("plugin path is read from the Paseo config boundary", () => {
  assert.equal(
    pluginPathFromConfig({ plugins: { "jev-decisions": { path: "/repo/paseo-plugin" } } }, "jev-decisions"),
    "/repo/paseo-plugin",
  );
  assert.equal(pluginPathFromConfig({ plugins: {} }, "jev-decisions"), undefined);
  assert.equal(pluginPathFromConfig({ plugins: { "jev-decisions": { path: "" } } }, "jev-decisions"), undefined);
  assert.equal(pluginPathFromConfig(null, "jev-decisions"), undefined);
});

test("agent.create skips injection when the MCP entry is unresolved", () => {
  const request = createRequest("opencode");
  assert.equal(injectAgentCreate(request, { mcpEntry: "", command: "node", env: {} }), request);
});

test("agent.create injects jev-decide for OpenCode and preserves existing servers", () => {
  const injected = injectAgentCreate(createRequest("opencode"), {
    mcpEntry: "/repo/src/mcp.ts",
    command: "node",
    env: { OPENCODE_API_KEY: "zen-key", TYPESAFE_API_KEY: "ts-key" },
  });
  const servers = injected.config.mcpServers ?? {};
  assert.deepEqual(servers.docs, { type: "http", url: "https://docs.example.test/mcp" });
  assert.deepEqual(servers["jev-decide"], {
    type: "stdio",
    command: "node",
    args: ["/repo/src/mcp.ts"],
    env: { JEV_PROVIDER: "opencode", JEV_MODEL: "jev-1.13", OPENCODE_API_KEY: "zen-key" },
  });
});

test("agent.create leaves other providers untouched", () => {
  const request = createRequest("codex");
  assert.equal(injectAgentCreate(request, { mcpEntry: "/repo/src/mcp.ts", command: "node", env: {} }), request);
});

test("agent.session_open injects the matching provider environment", () => {
  const zen = injectSessionOpen(sessionOpen("opencode"), {
    env: { OPENCODE_API_KEY: "zen-key", TYPESAFE_API_KEY: "ts-key" },
  });
  assert.deepEqual(zen.env, {
    EXISTING: "kept",
    JEV_PROVIDER: "opencode",
    JEV_MODEL: "jev-1.13",
    OPENCODE_API_KEY: "zen-key",
  });

  const direct = injectSessionOpen(sessionOpen("opencode"), {
    env: { JEV_PROVIDER: "typesafe", TYPESAFE_API_KEY: "ts-key" },
  });
  assert.equal(direct.env.JEV_MODEL, "jev-latest");
  assert.equal(direct.env.TYPESAFE_API_KEY, "ts-key");
  assert.equal(direct.env.OPENCODE_API_KEY, undefined);
});

test("jevEnv copies only supported overrides", () => {
  assert.deepEqual(
    jevEnv({
      JEV_PROVIDER: "typesafe",
      JEV_MODEL: "jev-latest",
      JEV_BASE_URL: "http://127.0.0.1:43117",
      JEV_TIMEOUT_MS: "900",
      JEV_MAX_STATE_CHARS: "8000",
      JEV_SAFETY_GATE: "deny",
      UNRELATED: "ignored",
    }),
    {
      JEV_PROVIDER: "typesafe",
      JEV_MODEL: "jev-latest",
      JEV_BASE_URL: "http://127.0.0.1:43117",
      JEV_TIMEOUT_MS: "900",
      JEV_MAX_STATE_CHARS: "8000",
      JEV_SAFETY_GATE: "deny",
    },
  );
});

test("permission gate denies a risky action and leaves low confidence pending", async () => {
  const denied = await gatePermission(permissionRequest(), async () => decision("deny"));
  assert.deepEqual(denied?.behavior, "deny");

  const pending = await gatePermission(permissionRequest(), async () => decision("ask"));
  assert.equal(pending, undefined);

  const failed = await gatePermission(permissionRequest(), async () => decision("allow", false));
  assert.equal(failed, undefined);
});

test("permission gate skips safe and non-tool requests", async () => {
  let calls = 0;
  const decideFn = async (_input: DecideInput): Promise<DecideResponse> => {
    calls += 1;
    return decision("deny");
  };

  assert.equal(await gatePermission(permissionRequest({ input: { command: "git status" } }), decideFn), undefined);
  assert.equal(await gatePermission(permissionRequest({ kind: "question" }), decideFn), undefined);
  assert.equal(calls, 0);
});

test("permission gate treats declared destructive metadata as risky", async () => {
  const request = permissionRequest({ name: "write", input: { path: "notes.md" }, metadata: { destructive: true } });
  assert.equal(isRiskyToolRequest(request), true);
  const denied = await gatePermission(request, async () => decision("deny"));
  assert.equal(denied?.behavior, "deny");
});

test("permission gate fails open when the decision throws", async () => {
  const denied = await gatePermission(permissionRequest(), async () => {
    throw new Error("network down");
  });
  assert.equal(denied, undefined);
});

test("permission gate off mode skips the decision entirely", async () => {
  let calls = 0;
  const response = await gatePermission(
    permissionRequest(),
    async () => {
      calls += 1;
      return decision("deny");
    },
    "off",
  );
  assert.equal(response, undefined);
  assert.equal(calls, 0);
});
