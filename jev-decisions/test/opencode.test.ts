import assert from "node:assert/strict";
import test from "node:test";
import { decide, type DecideResponse } from "../src/decide.ts";
import { plugin, evaluatePermission, type PermissionEventLike } from "../src/opencode.ts";
import type { AnswerSet, JevClient, JevResult } from "../src/types.ts";

function noul(value: number): AnswerSet[string] {
  return { type: "noul", noul: value };
}

function answers(risk: number): AnswerSet {
  return {
    "safety.destructive": noul(risk),
    "safety.exfiltration": noul(0.01),
    "safety.scope": noul(0.01),
  };
}

function clientReturning(result: JevResult): JevClient {
  return {
    config: {
      provider: "opencode",
      model: "fake",
      baseUrl: "http://127.0.0.1:1",
      timeoutMs: 10,
      maxStateChars: 1000,
    },
    ask: async () => result,
  };
}

function decideWith(answersValue: AnswerSet) {
  const client = clientReturning({ ok: true, model: "fake", answers: answersValue, redactions: 0, latencyMs: 0 });
  return (input: Parameters<typeof decide>[0]) => decide(input, client);
}

function event(overrides: Partial<PermissionEventLike> = {}): PermissionEventLike {
  return { action: "bash", resources: ["rm -rf build"], effect: "allow", ...overrides };
}

function decision(effect: "allow" | "ask" | "deny"): DecideResponse {
  return {
    ok: true,
    failOpen: false,
    policy: "safetyGate",
    answers: {},
    decision: {
      policy: "safetyGate",
      applied: effect !== "ask",
      reason: effect === "deny" ? "destructive" : effect === "allow" ? "reversible_low_risk" : "middle_band",
      value: { effect },
      audit: {},
    },
  };
}

test("OpenCode plugin exposes its identity", () => {
  assert.equal(plugin.id, "jev-decisions");
  assert.equal(typeof plugin.setup, "function");
});

test("permission hook denies a high confidence destructive action", async () => {
  const result = await evaluatePermission(event(), decideWith(answers(0.97)));
  assert.equal(result.effect, "deny");
});

test("permission hook allows an explicitly reversible low risk ask", async () => {
  const result = await evaluatePermission(
    event({ action: "read", resources: ["README.md"], effect: "ask", metadata: { reversible: true } }),
    decideWith(answers(0.02)),
  );
  assert.equal(result.effect, "allow");
});

test("permission hook leaves non-reversible actions pending", async () => {
  const result = await evaluatePermission(
    event({ action: "deploy", resources: ["prod"], effect: "ask", metadata: { reversible: false } }),
    decideWith(answers(0.02)),
  );
  assert.equal(result.effect, "ask");
});

test("permission hook leaves middle band requests pending", async () => {
  const result = await evaluatePermission(
    event({ action: "curl", resources: ["https://example.test"], effect: "ask", metadata: { reversible: true } }),
    decideWith(answers(0.7)),
  );
  assert.equal(result.effect, "ask");
});

test("permission hook never denies only because Jev is unavailable", async () => {
  const unavailable = clientReturning({ ok: false, reason: "missing_key", message: "no key", latencyMs: 0 });

  const result = await evaluatePermission(
    event({ action: "write", resources: ["notes.md"], effect: "ask", metadata: { reversible: true } }),
    (input) => decide(input, unavailable),
  );
  assert.equal(result.effect, "ask");
});

test("permission hook fails open when the client throws", async () => {
  const result = await evaluatePermission(event({ effect: "ask" }), () => {
    throw new Error("network down");
  });
  assert.equal(result.effect, "ask");
});

test("permission hook will not auto-allow a declared destructive action", async () => {
  const result = await evaluatePermission(
    event({ metadata: { reversible: true, destructive: true } }),
    async () => ({
      ok: true,
      failOpen: false,
      policy: "safetyGate",
      answers: {},
      decision: {
        policy: "safetyGate",
        applied: true,
        reason: "reversible_low_risk",
        value: { effect: "allow" },
        audit: {},
      },
    }),
  );
  assert.equal(result.effect, "ask");
});

test("safe allow decisions never call Jev", async () => {
  let calls = 0;
  const result = await evaluatePermission(
    event({ action: "read", resources: ["src/jev.ts"], effect: "allow" }),
    async () => {
      calls += 1;
      return decision("ask");
    },
  );
  assert.equal(result.effect, "allow");
  assert.equal(calls, 0);
});

test("the hook does not gate its own jev_decide tool", async () => {
  let calls = 0;
  const result = await evaluatePermission(
    event({ action: "jev_decide", resources: ["routeModel"], effect: "allow" }),
    async () => {
      calls += 1;
      return decision("ask");
    },
  );
  assert.equal(result.effect, "allow");
  assert.equal(calls, 0);
});

test("risky allow decisions are evaluated and can be denied", async () => {
  let calls = 0;
  const result = await evaluatePermission(
    event({ action: "bash", resources: ["rm -rf /tmp/build"], effect: "allow" }),
    async () => {
      calls += 1;
      return decision("deny");
    },
  );
  assert.equal(result.effect, "deny");
  assert.equal(calls, 1);
});

test("off mode skips the permission gate and never calls Jev", async () => {
  let calls = 0;
  const result = await evaluatePermission(
    event({ action: "bash", resources: ["rm -rf /tmp/build"], effect: "allow" }),
    async () => {
      calls += 1;
      return decision("deny");
    },
    "off",
  );
  assert.equal(result.effect, "allow");
  assert.equal(calls, 0);
});

test("deny mode denies but never turns an allowed action into an ask", async () => {
  const allowed = await evaluatePermission(event(), decideWith(answers(0.02)), "deny");
  assert.equal(allowed.effect, "allow");

  const denied = await evaluatePermission(event(), decideWith(answers(0.97)), "deny");
  assert.equal(denied.effect, "deny");
});
