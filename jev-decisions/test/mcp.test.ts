import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createFakeJev } from "../scripts/fake-jev.ts";

function environment(overrides: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries({ ...process.env, ...overrides }).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

async function connect(port: number, overrides: Record<string, string> = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["src/mcp.ts"],
    cwd: process.cwd(),
    env: environment({
      JEV_PROVIDER: "opencode",
      JEV_MODEL: "fake-jev",
      JEV_BASE_URL: `http://127.0.0.1:${port}`,
      OPENCODE_API_KEY: "fake-key",
      JEV_TIMEOUT_MS: "2000",
      ...overrides,
    }),
  });
  const client = new Client({ name: "mcp-test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

function payload(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  const content = result.content;
  assert.ok(Array.isArray(content) && content.length > 0);
  const first = content[0];
  assert.ok(first && first.type === "text");
  return JSON.parse(first.text) as Record<string, unknown>;
}

test("MCP stdio exposes jev_decide and returns a policy decision", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const tools = await client.listTools();
    const jevTool = tools.tools.find((tool) => tool.name === "jev_decide");
    assert.ok(jevTool);
    assert.match(jevTool.description ?? "", /any bounded choice/i);

    const result = payload(
      await client.callTool({
        name: "jev_decide",
        arguments: {
          state: "ROUTE:cheap",
          policy: "routeModel",
          facts: { profiles: ["cheap", "standard", "strong"] },
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.failOpen, false);
    const decision = result.decision as { applied: boolean; value: { profile: string } };
    assert.equal(decision.applied, true);
    assert.equal(decision.value.profile, "cheap");
  } finally {
    await client.close();
    await fake.close();
  }
});

test("MCP contextKeep applies per-item answers and pairs", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const result = payload(
      await client.callTool({
        name: "jev_decide",
        arguments: {
          state: "CHOICE:context.m1=drop",
          policy: "contextKeep",
          facts: {
            items: [
              { id: "m1", kind: "message" },
              { id: "call", kind: "tool_call", pairId: "p1" },
              { id: "result", kind: "tool_result", pairId: "p1" },
            ],
          },
        },
      }),
    );
    const decision = result.decision as { value: { dropped: string[]; kept: string[] } };
    assert.deepEqual(decision.value.dropped, ["m1"]);
    assert.deepEqual(decision.value.kept, ["call", "result"]);
  } finally {
    await client.close();
    await fake.close();
  }
});

test("MCP shouldContinue maps turn outcomes", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const result = payload(
      await client.callTool({
        name: "jev_decide",
        arguments: { state: "TURN:done", policy: "shouldContinue", facts: { lastTurn: "progress" } },
      }),
    );
    const decision = result.decision as { value: { action: string } };
    assert.equal(decision.value.action, "done");
  } finally {
    await client.close();
    await fake.close();
  }
});

test("MCP generic applies bounded choice and noul decisions", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const result = payload(
      await client.callTool({
        name: "jev_decide",
        arguments: {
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
        },
      }),
    );
    const decision = result.decision as { applied: boolean; value: Record<string, unknown> };
    assert.equal(decision.applied, true);
    assert.deepEqual(decision.value, { nextStep: "test", inScope: true });
  } finally {
    await client.close();
    await fake.close();
  }
});

test("MCP rejects duplicate generic decision ids without applying partial answers", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const result = payload(
      await client.callTool({
        name: "jev_decide",
        arguments: {
          state: "duplicate",
          policy: "generic",
          facts: {
            decisions: [
              { kind: "noul", id: "same", instructions: "First.", fallback: false },
              { kind: "noul", id: "same", instructions: "Second.", fallback: true },
            ],
          },
        },
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.failOpen, true);
    assert.equal((result.error as { reason: string }).reason, "invalid_request");
  } finally {
    await client.close();
    await fake.close();
  }
});

test("MCP safetyGate denies a destructive action", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const result = payload(
      await client.callTool({
        name: "jev_decide",
        arguments: {
          state: "DESTRUCTIVE",
          policy: "safetyGate",
          facts: { action: "rm -rf build", reversible: false },
        },
      }),
    );
    const decision = result.decision as { value: { effect: string } };
    assert.equal(decision.value.effect, "deny");
  } finally {
    await client.close();
    await fake.close();
  }
});

test("MCP fails open on missing key, timeout, and malformed responses", async () => {
  const fake = await createFakeJev();
  try {
    const missingKey = await connect(fake.port, {
      OPENCODE_API_KEY: "",
      OPENCODE_AUTH_FILE: "/nonexistent/opencode-auth.json",
    });
    const noKey = payload(
      await missingKey.callTool({
        name: "jev_decide",
        arguments: { state: "safe", policy: "safetyGate", facts: { action: "read file", reversible: true } },
      }),
    );
    assert.equal(noKey.ok, false);
    assert.equal(noKey.failOpen, true);
    assert.equal((noKey.error as { reason: string }).reason, "missing_key");
    assert.equal((noKey.decision as { value: { effect: string } }).value.effect, "ask");
    const generic = payload(
      await missingKey.callTool({
        name: "jev_decide",
        arguments: {
          state: "safe",
          policy: "generic",
          facts: {
            decisions: [{ kind: "noul", id: "inScope", instructions: "The change is in scope.", fallback: true }],
          },
        },
      }),
    );
    assert.equal(generic.failOpen, true);
    assert.deepEqual((generic.decision as { value: Record<string, unknown> }).value, { inScope: true });
    await missingKey.close();

    const fast = await connect(fake.port, { JEV_TIMEOUT_MS: "100" });
    const timedOut = payload(
      await fast.callTool({
        name: "jev_decide",
        arguments: { state: "TIMEOUT", policy: "routeModel", facts: {} },
      }),
    );
    assert.equal((timedOut.error as { reason: string }).reason, "timeout");
    await fast.close();

    const broken = await connect(fake.port);
    const malformed = payload(
      await broken.callTool({
        name: "jev_decide",
        arguments: { state: "MALFORMED", policy: "routeModel", facts: {} },
      }),
    );
    assert.equal((malformed.error as { reason: string }).reason, "malformed_response");
    await broken.close();
  } finally {
    await fake.close();
  }
});

test("MCP redacts credentials before the request leaves the process", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const secret = "sk-abcdefghijklmnopqrstuvwxyz";
    await client.callTool({
      name: "jev_decide",
      arguments: {
        state: `route this task. api_key=${secret}`,
        policy: "routeModel",
        facts: {},
      },
    });
    const sent = fake.lastRequest()?.state ?? "";
    assert.ok(!sent.includes(secret));
    assert.ok(sent.includes("[REDACTED:"));
  } finally {
    await client.close();
    await fake.close();
  }
});

test("MCP policy none returns raw typed answers", async () => {
  const fake = await createFakeJev();
  const client = await connect(fake.port);
  try {
    const result = payload(
      await client.callTool({
        name: "jev_decide",
        arguments: {
          state: "UNKNOWN_OPTION",
          policy: "none",
          questions: {
            pick: { type: "choice", instructions: "Pick one.", criteria: { a: "A.", b: "B." } },
          },
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.decision, undefined);
    const answers = result.answers as { pick: { choice: string } };
    assert.equal(answers.pick.choice, "maybe");
  } finally {
    await client.close();
    await fake.close();
  }
});
