import {
  applyGenericDecisions,
  buildContextKeepQuestions,
  buildGenericQuestions,
  buildRouteModelQuestions,
  buildSafetyQuestions,
  buildShouldContinueQuestions,
  contextKeep,
  DEFAULT_THRESHOLDS,
  routeModel,
  safetyGate,
  shouldContinue,
  type ContextItem,
  type ContextKeepResult,
  type GenericResult,
  type RouteModelResult,
  type SafetyFacts,
  type SafetyGateResult,
  type ShouldContinueResult,
} from "./policies.ts";
import type { DecideInput } from "./tool-schema.ts";
import type { AnswerSet, AskOptions, JevClient, QuestionSet } from "./types.ts";

export type DecisionValue = {
  readonly [key: string]: unknown;
};

export type PolicyDecision = {
  readonly policy: Exclude<DecideInput["policy"], "none">;
  readonly applied: boolean;
  readonly reason: string;
  readonly value: DecisionValue;
  readonly audit: unknown;
};

export type DecideError = {
  readonly reason: string;
  readonly message: string;
  readonly status?: number;
};

export type DecideResponse = {
  readonly ok: boolean;
  readonly failOpen: boolean;
  readonly policy: DecideInput["policy"];
  readonly answers: AnswerSet;
  readonly model?: string;
  readonly decision?: PolicyDecision;
  readonly error?: DecideError;
  readonly redactions?: number;
  readonly latencyMs?: number;
};

type QuestionPlan = { readonly questions: QuestionSet } | { readonly error: string };

function planQuestions(input: DecideInput): QuestionPlan {
  switch (input.policy) {
    case "generic": {
      const decisions = input.facts?.decisions;
      if (!decisions || decisions.length === 0) return { error: "generic requires facts.decisions" };
      const ids = new Set<string>();
      for (const decision of decisions) {
        if (ids.has(decision.id)) return { error: `generic decision id ${decision.id} is duplicated` };
        ids.add(decision.id);
      }
      return { questions: buildGenericQuestions(decisions) };
    }
    case "contextKeep": {
      const items = input.facts?.items;
      if (!items || items.length === 0) return { error: "contextKeep requires facts.items" };
      return { questions: buildContextKeepQuestions(items) };
    }
    case "routeModel":
      return {
        questions: buildRouteModelQuestions(input.facts?.profiles, input.facts?.profileHints),
      };
    case "safetyGate": {
      if (!input.facts?.action) return { error: "safetyGate requires facts.action" };
      return { questions: buildSafetyQuestions(input.facts as SafetyFacts) };
    }
    case "shouldContinue": {
      if (!input.facts?.lastTurn) return { error: "shouldContinue requires facts.lastTurn" };
      return { questions: buildShouldContinueQuestions(input.facts.lastTurn) };
    }
    default:
      return input.questions && Object.keys(input.questions).length > 0
        ? { questions: input.questions }
        : { error: "policy none requires at least one question" };
  }
}

function genericPolicyDecision(result: GenericResult): PolicyDecision {
  const total = result.decisions.length;
  const appliedCount = result.decisions.filter((decision) => decision.applied).length;
  return {
    policy: "generic",
    applied: total > 0 && appliedCount === total,
    reason:
      total === 0
        ? "no_decisions"
        : appliedCount === total
          ? "all_applied"
          : appliedCount === 0
            ? "all_fallback"
            : "partial_fallback",
    value: result.values,
    audit: result.decisions,
  };
}

function contextDecision(result: ContextKeepResult): PolicyDecision {
  return {
    policy: "contextKeep",
    applied: result.dropped.length > 0 || result.truncated.length > 0,
    reason: result.dropped.length > 0 ? "dropped_unneeded_items" : result.truncated.length > 0 ? "truncated_items" : "kept_all",
    value: { kept: result.kept, truncated: result.truncated, dropped: result.dropped },
    audit: result.actions,
  };
}

function routeDecision(result: RouteModelResult): PolicyDecision {
  return {
    policy: "routeModel",
    applied: result.applied,
    reason: result.reason,
    value: { profile: result.profile },
    audit: {
      choice: result.choice,
      confidence: result.confidence,
      probabilities: result.probabilities,
      threshold: result.threshold,
    },
  };
}

function safetyDecision(result: SafetyGateResult): PolicyDecision {
  return {
    policy: "safetyGate",
    applied: result.effect !== "ask",
    reason: result.reason,
    value: { effect: result.effect },
    audit: {
      confidence: result.confidence,
      risks: result.risks,
      thresholds: result.thresholds,
    },
  };
}

function continueDecision(result: ShouldContinueResult): PolicyDecision {
  return {
    policy: "shouldContinue",
    applied: result.applied,
    reason: result.reason,
    value: { action: result.action },
    audit: {
      choice: result.choice,
      confidence: result.confidence,
      probabilities: result.probabilities,
      threshold: result.threshold,
    },
  };
}

function interpret(input: DecideInput, answers: AnswerSet): PolicyDecision | undefined {
  switch (input.policy) {
    case "generic":
      return genericPolicyDecision(
        applyGenericDecisions({
          decisions: input.facts?.decisions ?? [],
          answers,
        }),
      );
    case "contextKeep":
      return contextDecision(contextKeep({ items: input.facts?.items ?? [], answers }));
    case "routeModel":
      return routeDecision(
        routeModel({
          answers,
          ...(input.facts?.profiles ? { profiles: input.facts.profiles } : {}),
          ...(input.facts?.defaultProfile ? { defaultProfile: input.facts.defaultProfile } : {}),
        }),
      );
    case "safetyGate":
      return safetyDecision(
        safetyGate(
          {
            action: input.facts?.action ?? "unknown",
            reversible: input.facts?.reversible ?? false,
            ...(input.facts?.destructive === undefined ? {} : { destructive: input.facts.destructive }),
          },
          answers,
          DEFAULT_THRESHOLDS,
        ),
      );
    case "shouldContinue":
      return continueDecision(
        shouldContinue({
          answers,
          ...(input.facts?.lastTurn ? { lastTurn: input.facts.lastTurn } : {}),
        }),
      );
    default:
      return undefined;
  }
}

function failOpenResponse(input: DecideInput, error: DecideError, answers: AnswerSet = {}): DecideResponse {
  const decision = interpret(input, answers);
  return {
    ok: false,
    failOpen: true,
    policy: input.policy,
    answers,
    ...(decision ? { decision } : {}),
    error,
  };
}

export async function decide(
  input: DecideInput,
  client: Pick<JevClient, "ask">,
  options: AskOptions = {},
): Promise<DecideResponse> {
  const plan = planQuestions(input);
  if ("error" in plan) {
    return failOpenResponse(input, { reason: "invalid_request", message: plan.error });
  }

  if (Object.keys(plan.questions).length === 0) {
    const decision = interpret(input, {});
    return {
      ok: true,
      failOpen: false,
      policy: input.policy,
      answers: {},
      ...(decision ? { decision } : {}),
      latencyMs: 0,
    };
  }

  const result = await client.ask(input.state, plan.questions, options);
  if (!result.ok) {
    return failOpenResponse(
      input,
      {
        reason: result.reason,
        message: result.message,
        ...(result.status === undefined ? {} : { status: result.status }),
      },
    );
  }

  const decision = interpret(input, result.answers);
  return {
    ok: true,
    failOpen: false,
    policy: input.policy,
    answers: result.answers,
    model: result.model,
    ...(decision ? { decision } : {}),
    redactions: result.redactions,
    latencyMs: result.latencyMs,
  };
}
