import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { decide } from "../src/decide.ts";
import { createJevClient, parseConfig } from "../src/jev.ts";
import { evaluatePermission } from "../src/opencode.ts";
import { injectAgentCreate } from "../paseo-plugin/server/config.ts";
import { gatePermission } from "../paseo-plugin/server/permission.ts";

const baseUrl = process.env.JEV_BASE_URL;
assert(baseUrl, "JEV_BASE_URL must point at the fake Jev server");
const fakeBase = baseUrl.replace(/\/+$/, "");

function environment(overrides: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries({ ...process.env, ...overrides }).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

async function connect(overrides: Record<string, string> = {}): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["src/mcp.ts"],
    cwd: process.cwd(),
    env: environment({
      JEV_PROVIDER: "opencode",
      JEV_MODEL: "fake-jev",
      JEV_BASE_URL: fakeBase,
      OPENCODE_API_KEY: "fake-key",
      JEV_TIMEOUT_MS: "5000",
      ...overrides,
    }),
  });
  const client = new Client({ name: "jev-verify", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

function decode(result: ToolResult): Record<string, unknown> {
  const content = result.content;
  assert.ok(Array.isArray(content) && content.length > 0, "tool returned content");
  const first = content[0];
  assert.ok(first && first.type === "text", "tool returned text content");
  return JSON.parse(first.text) as Record<string, unknown>;
}

async function call(client: Client, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return decode(await client.callTool({ name: "jev_decide", arguments: args }));
}

async function check(name: string, run: () => Promise<void>): Promise<void> {
  await run();
  console.log(`verify: ${name} ok`);
}

const healthy = await connect();
try {
  await check("MCP stdio tool listing", async () => {
    const tools = await healthy.listTools();
    assert.ok(tools.tools.some((tool) => tool.name === "jev_decide"), "jev_decide is listed");
  });

  await check("routeModel chooses a named profile", async () => {
    const result = await call(healthy, {
      state: "ROUTE:cheap",
      policy: "routeModel",
      facts: { profiles: ["cheap", "standard", "strong"] },
    });
    const decision = result.decision as { applied: boolean; value: { profile: string } };
    assert.equal(result.ok, true, "decision succeeded");
    assert.equal(decision.applied, true, "decision applied");
    assert.equal(decision.value.profile, "cheap", "profile is cheap");
  });

  await check("contextKeep keeps tool pairs together", async () => {
    const result = await call(healthy, {
      state: "CHOICE:context.m1=drop",
      policy: "contextKeep",
      facts: {
        items: [
          { id: "m1", kind: "message" },
          { id: "call", kind: "tool_call", pairId: "p1" },
          { id: "result", kind: "tool_result", pairId: "p1" },
        ],
      },
    });
    const value = (result.decision as { value: { dropped: string[]; kept: string[] } }).value;
    assert.deepEqual(value.dropped, ["m1"], "m1 dropped");
    assert.deepEqual(value.kept, ["call", "result"], "tool pair kept");
  });

  await check("safetyGate denies destructive and allows reversible low risk", async () => {
    const denied = await call(healthy, {
      state: "DESTRUCTIVE",
      policy: "safetyGate",
      facts: { action: "rm -rf build", reversible: false },
    });
    assert.equal((denied.decision as { value: { effect: string } }).value.effect, "deny", "destructive denied");

    const allowed = await call(healthy, {
      state: "safe",
      policy: "safetyGate",
      facts: { action: "read file", reversible: true },
    });
    assert.equal((allowed.decision as { value: { effect: string } }).value.effect, "allow", "reversible read allowed");
  });

  await check("shouldContinue maps a completed turn", async () => {
    const result = await call(healthy, {
      state: "TURN:done",
      policy: "shouldContinue",
      facts: { lastTurn: "progress" },
    });
    assert.equal((result.decision as { value: { action: string } }).value.action, "done", "turn stops");
  });

  await check("generic applies bounded choice and noul decisions", async () => {
    const result = await call(healthy, {
      state: "CHOICE:nextStep=test NOUL:inScope=0.9",
      policy: "generic",
      facts: {
        decisions: [
          {
            kind: "choice",
            id: "nextStep",
            instructions: "Pick the next step.",
            criteria: { edit: "Edit the fix.", test: "Run the tests.", stop: "Stop." },
            fallback: "stop",
          },
          {
            kind: "noul",
            id: "inScope",
            instructions: "The change stays in scope.",
            fallback: false,
          },
        ],
      },
    });
    const decision = result.decision as { applied: boolean; value: Record<string, unknown> };
    assert.equal(result.ok, true, "decision succeeded");
    assert.equal(decision.applied, true, "all decisions applied");
    assert.deepEqual(decision.value, { nextStep: "test", inScope: true }, "generic values applied");
  });

  await check("credentials are redacted before the Jev request", async () => {
    const secret = "sk-abcdefghijklmnopqrstuvwxyz";
    await call(healthy, {
      state: `route this. api_key=${secret}`,
      policy: "routeModel",
      facts: {},
    });
    const response = await fetch(`${fakeBase}/last-request`);
    const sent = ((await response.json()) as { state?: string }).state ?? "";
    assert.ok(!sent.includes(secret), "secret absent from outgoing state");
    assert.ok(sent.includes("[REDACTED:"), "redaction marker present");
  });
} finally {
  await healthy.close();
}

const noKey = await connect({
  OPENCODE_API_KEY: "",
  OPENCODE_AUTH_FILE: "/nonexistent/opencode-auth.json",
});
try {
  await check("missing key fails open to a human decision", async () => {
    const result = await call(noKey, {
      state: "safe",
      policy: "safetyGate",
      facts: { action: "read file", reversible: true },
    });
    assert.equal(result.ok, false, "result is fail-open");
    assert.equal(result.failOpen, true, "failOpen flag set");
    assert.equal((result.error as { reason: string }).reason, "missing_key", "reason is missing_key");
    assert.equal((result.decision as { value: { effect: string } }).value.effect, "ask", "decision asks the human");
  });
} finally {
  await noKey.close();
}

const slow = await connect({ JEV_TIMEOUT_MS: "100" });
try {
  await check("timeout fails open", async () => {
    const result = await call(slow, {
      state: "TIMEOUT",
      policy: "routeModel",
      facts: {},
    });
    assert.equal((result.error as { reason: string }).reason, "timeout", "reason is timeout");
  });
} finally {
  await slow.close();
}

const broken = await connect();
try {
  await check("malformed Jev response fails open", async () => {
    const result = await call(broken, {
      state: "MALFORMED",
      policy: "routeModel",
      facts: {},
    });
    assert.equal((result.error as { reason: string }).reason, "malformed_response", "reason is malformed_response");
  });
} finally {
  await broken.close();
}

const pluginClient = createJevClient(
  parseConfig({
    JEV_PROVIDER: "opencode",
    JEV_MODEL: "fake-jev",
    JEV_BASE_URL: fakeBase,
    OPENCODE_API_KEY: "fake-key",
    JEV_TIMEOUT_MS: "2000",
  }),
);

await check("OpenCode permission hook denies destructive actions", async () => {
  const event = await evaluatePermission(
    { action: "bash", resources: ["DESTRUCTIVE rm -rf build"], effect: "allow", metadata: { reversible: false } },
    (input) => decide(input, pluginClient),
  );
  assert.equal(event.effect, "deny", "destructive action denied");
});

await check("OpenCode permission hook allows reversible low risk actions", async () => {
  const event = await evaluatePermission(
    { action: "read", resources: ["README.md"], effect: "ask", metadata: { reversible: true } },
    (input) => decide(input, pluginClient),
  );
  assert.equal(event.effect, "allow", "reversible read allowed");
});

await check("OpenCode permission hook fails open without a key", async () => {
  const noKeyClient = createJevClient(
    parseConfig({
      JEV_PROVIDER: "opencode",
      JEV_BASE_URL: fakeBase,
      OPENCODE_AUTH_FILE: "/nonexistent/opencode-auth.json",
    }),
  );
  const event = await evaluatePermission(
    { action: "write", resources: ["notes.md"], effect: "ask", metadata: { reversible: true } },
    (input) => decide(input, noKeyClient),
  );
  assert.equal(event.effect, "ask", "request stays pending");
});

await check("Paseo injection adds the Jev MCP server", async () => {
  const injected = injectAgentCreate(
    { config: { provider: "opencode", cwd: "/workspace" } },
    { mcpEntry: "/repo/src/mcp.ts", command: "node", env: { OPENCODE_API_KEY: "fake-key" } },
  );
  const server = injected.config.mcpServers?.["jev-decide"];
  assert.equal(server?.type, "stdio", "stdio server registered");
  assert.equal(server?.type === "stdio" ? server.args?.[0] : undefined, "/repo/src/mcp.ts", "MCP entry wired");
});

await check("Paseo permission gate denies a risky action", async () => {
  const response = await gatePermission(
    {
      id: "perm-1",
      provider: "opencode",
      name: "bash",
      kind: "tool",
      input: { command: "rm -rf DESTRUCTIVE build" },
    },
    (input) => decide(input, pluginClient),
  );
  assert.equal(response?.behavior, "deny", "risky action denied");
});

console.log("verify: all checks passed");
