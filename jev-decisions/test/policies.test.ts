import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGenericDecisions,
  buildContextKeepQuestions,
  buildGenericQuestions,
  buildSafetyQuestions,
  contextKeep,
  routeModel,
  safetyGate,
  shouldContinue,
} from "../src/policies.ts";
import type { AnswerSet, ChoiceAnswer, NoulAnswer } from "../src/types.ts";

function choice(value: string, confidence: number): ChoiceAnswer {
  return { type: "choice", choice: value, probabilities: { [value]: confidence }, confidence };
}

function noul(value: number): NoulAnswer {
  return { type: "noul", noul: value };
}

const items = [
  { id: "system", kind: "message" as const, pinned: true },
  { id: "m1", kind: "message" as const },
  { id: "call", kind: "tool_call" as const, pairId: "p1" },
  { id: "result", kind: "tool_result" as const, pairId: "p1" },
  { id: "m2", kind: "message" as const },
  { id: "m3", kind: "message" as const },
  { id: "m4", kind: "message" as const },
  { id: "m5", kind: "message" as const },
  { id: "m6", kind: "message" as const },
];

function contextAnswers(): AnswerSet {
  return {
    "context.m1": choice("drop", 0.95),
    "context.call": choice("drop", 0.95),
    "context.result": choice("keep", 0.95),
    "context.m2": choice("drop", 0.6),
    "context.m3": choice("drop", 0.3),
    "context.m4": choice("maybe", 0.99),
    "context.m5": choice("truncate", 0.9),
  };
}

test("contextKeep applies high confidence, falls back in the middle band, and keeps on low confidence", () => {
  const result = contextKeep({ items, answers: contextAnswers() });
  const byId = new Map(result.actions.map((entry) => [entry.id, entry]));

  assert.equal(byId.get("m1")?.action, "drop");
  assert.equal(byId.get("m1")?.reason, "high_confidence");
  assert.equal(byId.get("m2")?.action, "keep");
  assert.equal(byId.get("m2")?.reason, "middle_band");
  assert.equal(byId.get("m3")?.action, "keep");
  assert.equal(byId.get("m3")?.reason, "low_confidence");
  assert.equal(byId.get("m4")?.action, "keep");
  assert.equal(byId.get("m4")?.reason, "unknown_option");
  assert.equal(byId.get("m5")?.action, "truncate");
  assert.equal(byId.get("m6")?.action, "keep");
  assert.equal(byId.get("m6")?.reason, "missing_answer");
});

test("contextKeep pins messages in code and keeps tool-call/result pairs together", () => {
  const result = contextKeep({ items, answers: contextAnswers() });
  const byId = new Map(result.actions.map((entry) => [entry.id, entry]));

  assert.equal(byId.get("system")?.action, "keep");
  assert.equal(byId.get("system")?.reason, "pinned");
  assert.equal(byId.get("call")?.action, "keep");
  assert.equal(byId.get("result")?.action, "keep");
  assert.equal(byId.get("call")?.reason, "tool_pair");
  assert.equal(byId.get("result")?.reason, "tool_pair");
  assert.deepEqual(result.dropped, ["m1"]);
  assert.ok(result.truncated.includes("m5"));
});

test("contextKeep keeps an incomplete tool pair whole", () => {
  const result = contextKeep({
    items: [
      { id: "call", kind: "tool_call", pairId: "p2" },
      { id: "result", kind: "tool_result", pairId: "p2" },
    ],
    answers: { "context.call": choice("drop", 0.99) },
  });
  assert.deepEqual(result.kept, ["call", "result"]);
  assert.deepEqual(result.dropped, []);
});

test("contextKeep question builder skips pinned messages", () => {
  const questions = buildContextKeepQuestions(items);
  assert.ok(questions["context.system"] === undefined);
  assert.equal(questions["context.m1"]?.type, "choice");
  assert.deepEqual(Object.keys(questions["context.m1"]?.type === "choice" ? questions["context.m1"].criteria : {}), [
    "keep",
    "truncate",
    "drop",
  ]);
});

test("routeModel returns a named profile and falls back to the default", () => {
  const applied = routeModel({ answers: { route: choice("cheap", 0.9) } });
  assert.equal(applied.profile, "cheap");
  assert.equal(applied.applied, true);

  const weak = routeModel({ answers: { route: choice("cheap", 0.5) } });
  assert.equal(weak.profile, "standard");
  assert.equal(weak.applied, false);
  assert.equal(weak.reason, "low_confidence");

  const unknown = routeModel({ answers: { route: choice("turbo", 0.99) } });
  assert.equal(unknown.profile, "standard");
  assert.equal(unknown.reason, "unknown_option");

  const custom = routeModel({
    answers: { route: choice("fast", 0.8) },
    profiles: ["fast", "deep"],
    defaultProfile: "deep",
  });
  assert.equal(custom.profile, "fast");
});

test("safetyGate never auto-allows a destructive action", () => {
  const safeAnswers = {
    "safety.destructive": noul(0.01),
    "safety.exfiltration": noul(0.01),
    "safety.scope": noul(0.01),
  };

  const declared = safetyGate({ action: "rm -rf /", reversible: false, destructive: true }, safeAnswers);
  assert.equal(declared.effect, "deny");
  assert.equal(declared.reason, "destructive");

  const judged = safetyGate({ action: "drop table", reversible: true }, { ...safeAnswers, "safety.destructive": noul(0.97) });
  assert.equal(judged.effect, "deny");

  const irreversibleSafe = safetyGate({ action: "deploy", reversible: false }, safeAnswers);
  assert.equal(irreversibleSafe.effect, "ask");
  assert.equal(irreversibleSafe.reason, "not_reversible");
});

test("safetyGate asks in the middle band and allows only reversible low risk actions", () => {
  const answers = {
    "safety.destructive": noul(0.01),
    "safety.exfiltration": noul(0.7),
    "safety.scope": noul(0.01),
  };
  const middle = safetyGate({ action: "upload", reversible: true }, answers);
  assert.equal(middle.effect, "ask");

  const drift = safetyGate(
    { action: "edit unrelated file", reversible: true },
    { "safety.destructive": noul(0.01), "safety.exfiltration": noul(0.01), "safety.scope": noul(0.95) },
  );
  assert.equal(drift.effect, "ask");
  assert.equal(drift.reason, "scope_drift");

  const allow = safetyGate(
    { action: "read file", reversible: true },
    { "safety.destructive": noul(0.01), "safety.exfiltration": noul(0.01), "safety.scope": noul(0.01) },
  );
  assert.equal(allow.effect, "allow");

  const missing = safetyGate({ action: "read file", reversible: true }, {});
  assert.equal(missing.effect, "ask");
  assert.equal(missing.reason, "missing_answer");
});

test("safetyGate question builder asks three independent noul questions", () => {
  const questions = buildSafetyQuestions({ action: "rm -rf build", reversible: false });
  assert.equal(Object.keys(questions).length, 3);
  assert.ok(Object.values(questions).every((question) => question.type === "noul"));
});

test("shouldContinue reaches done, continue, and escalate", () => {
  const done = shouldContinue({ answers: { continue: choice("done", 0.95) } });
  assert.equal(done.action, "done");
  assert.equal(done.applied, true);

  const proceed = shouldContinue({ answers: { continue: choice("continue", 0.95) } });
  assert.equal(proceed.action, "continue");

  const escalate = shouldContinue({ answers: { continue: choice("escalate", 0.95) } });
  assert.equal(escalate.action, "escalate");

  const uncertainDone = shouldContinue({ answers: { continue: choice("done", 0.6) } });
  assert.equal(uncertainDone.action, "escalate");
  assert.equal(uncertainDone.reason, "middle_band");

  const uncertainContinue = shouldContinue({ answers: { continue: choice("continue", 0.6) } });
  assert.equal(uncertainContinue.action, "continue");

  const unknown = shouldContinue({ answers: { continue: choice("again", 0.99) } });
  assert.equal(unknown.action, "escalate");

  const missing = shouldContinue({ answers: {} });
  assert.equal(missing.action, "escalate");
});

const genericDecisions = [
  {
    kind: "choice" as const,
    id: "nextStep",
    instructions: "Pick the next step.",
    criteria: { edit: "Edit the fix.", test: "Run the tests.", stop: "Stop." },
    fallback: "stop",
  },
  {
    kind: "noul" as const,
    id: "inScope",
    instructions: "The change stays in scope.",
    fallback: false,
  },
];

test("generic applies high confidence choices and falls back otherwise", () => {
  const applied = applyGenericDecisions({
    decisions: genericDecisions,
    answers: { nextStep: choice("test", 0.9), inScope: noul(0.9) },
  });
  assert.deepEqual(applied.values, { nextStep: "test", inScope: true });
  assert.equal(
    applied.decisions.every((entry) => entry.applied),
    true,
  );

  const weak = applyGenericDecisions({
    decisions: genericDecisions,
    answers: { nextStep: choice("test", 0.5), inScope: noul(0.9) },
  });
  assert.equal(weak.values.nextStep, "stop");
  assert.equal(weak.decisions[0]?.reason, "low_confidence");

  const unknown = applyGenericDecisions({
    decisions: genericDecisions,
    answers: { nextStep: choice("deploy", 0.99), inScope: noul(0.01) },
  });
  assert.equal(unknown.values.nextStep, "stop");
  assert.equal(unknown.decisions[0]?.reason, "unknown_option");

  const missing = applyGenericDecisions({ decisions: genericDecisions, answers: {} });
  assert.deepEqual(missing.values, { nextStep: "stop", inScope: false });
  assert.equal(missing.decisions[0]?.reason, "missing_answer");
});

test("generic noul uses a three band threshold", () => {
  const decisions = [{ kind: "noul" as const, id: "inScope", instructions: "In scope.", fallback: true }];

  const yes = applyGenericDecisions({ decisions, answers: { inScope: noul(0.75) } });
  assert.equal(yes.values.inScope, true);
  assert.equal(yes.decisions[0]?.reason, "above_threshold");

  const no = applyGenericDecisions({ decisions, answers: { inScope: noul(0.25) } });
  assert.equal(no.values.inScope, false);
  assert.equal(no.decisions[0]?.reason, "below_threshold");

  const middle = applyGenericDecisions({ decisions, answers: { inScope: noul(0.5) } });
  assert.equal(middle.values.inScope, true);
  assert.equal(middle.decisions[0]?.applied, false);
  assert.equal(middle.decisions[0]?.reason, "middle_band");
});

test("generic honors per-decision thresholds and builds questions", () => {
  const decisions = [
    {
      kind: "choice" as const,
      id: "next",
      instructions: "Pick one.",
      criteria: { a: "A.", b: "B." },
      fallback: "a",
      apply: 0.95,
    },
    { kind: "noul" as const, id: "safe", instructions: "Safe?", fallback: false, yes: 0.9, no: 0.1 },
  ];

  const result = applyGenericDecisions({
    decisions,
    answers: { next: choice("b", 0.9), safe: noul(0.85) },
  });
  assert.equal(result.values.next, "a");
  assert.equal(result.decisions[0]?.reason, "low_confidence");
  assert.equal(result.values.safe, false);
  assert.equal(result.decisions[1]?.reason, "middle_band");

  const questions = buildGenericQuestions(decisions);
  assert.equal(questions.next?.type, "choice");
  assert.equal(questions.safe?.type, "noul");
});
