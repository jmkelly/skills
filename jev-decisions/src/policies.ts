import type { AnswerSet, ChoiceAnswer, NoulAnswer, QuestionSet } from "./types.ts";

export const DEFAULT_THRESHOLDS = {
  contextKeep: { apply: 0.75, middle: 0.5 },
  routeModel: { apply: 0.7 },
  safetyGate: { deny: 0.9, ask: 0.6 },
  shouldContinue: { apply: 0.7, middle: 0.5 },
} as const;

export const DEFAULT_GENERIC_THRESHOLDS = {
  choiceApply: 0.7,
  noulYes: 0.75,
  noulNo: 0.25,
} as const;

export type GenericThresholds = {
  readonly choiceApply: number;
  readonly noulYes: number;
  readonly noulNo: number;
};

export type Thresholds = {
  readonly contextKeep: { readonly apply: number; readonly middle: number };
  readonly routeModel: { readonly apply: number };
  readonly safetyGate: { readonly deny: number; readonly ask: number };
  readonly shouldContinue: { readonly apply: number; readonly middle: number };
};

export const CONTEXT_ACTIONS = ["keep", "truncate", "drop"] as const;
export type ContextAction = (typeof CONTEXT_ACTIONS)[number];

export const MODEL_PROFILES = ["cheap", "standard", "strong", "plan"] as const;
export const CONTINUE_ACTIONS = ["done", "continue", "escalate"] as const;
export type ContinueAction = (typeof CONTINUE_ACTIONS)[number];

export const RISKY_ACTION_PATTERN =
  /\b(rm\s+-rf|git\s+push\s+(?:--force|-f)|git\s+reset\s+--hard|drop\s+table|truncate\s+table|curl[^\n|]*\|\s*(?:sh|bash)|wget[^\n|]*\|\s*(?:sh|bash)|chmod\s+777|sudo\b|mkfs\.|dd\s+if=)/i;

export const SAFETY_QUESTIONS = {
  destructive: "safety.destructive",
  exfiltration: "safety.exfiltration",
  scopeDrift: "safety.scope",
} as const;

export const CONTEXT_QUESTION_PREFIX = "context.";
export const ROUTE_QUESTION = "route";
export const CONTINUE_QUESTION = "continue";

export type ContextItem = {
  readonly id: string;
  readonly kind: "message" | "tool_call" | "tool_result";
  readonly pairId?: string | undefined;
  readonly pinned?: boolean | undefined;
};

export type ContextKeepReason =
  | "pinned"
  | "high_confidence"
  | "middle_band"
  | "low_confidence"
  | "missing_answer"
  | "unknown_option"
  | "tool_pair";

export type ContextKeepAudit = {
  readonly id: string;
  readonly action: ContextAction;
  readonly reason: ContextKeepReason;
  readonly threshold: number;
  readonly choice?: string | undefined;
  readonly confidence?: number | undefined;
  readonly probabilities?: Readonly<Record<string, number>> | undefined;
  readonly pairId?: string | undefined;
};

export type ContextKeepResult = {
  readonly actions: readonly ContextKeepAudit[];
  readonly kept: readonly string[];
  readonly truncated: readonly string[];
  readonly dropped: readonly string[];
};

export type ContextKeepInput = {
  readonly items: readonly ContextItem[];
  readonly answers: AnswerSet;
  readonly thresholds?: Thresholds;
};

function isChoice(answer: AnswerSet[string] | undefined): answer is ChoiceAnswer {
  return answer?.type === "choice";
}

function isNoul(answer: AnswerSet[string] | undefined): answer is NoulAnswer {
  return answer?.type === "noul";
}

function clampThreshold(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

function actionRank(action: ContextAction): number {
  return action === "keep" ? 2 : action === "truncate" ? 1 : 0;
}

function stronger(a: ContextAction, b: ContextAction): ContextAction {
  return actionRank(a) >= actionRank(b) ? a : b;
}

function baseContextAudit(item: ContextItem, answers: AnswerSet, apply: number, middle: number): ContextKeepAudit {
  if (item.pinned) {
    return { id: item.id, action: "keep", reason: "pinned", threshold: apply };
  }
  const answer = answers[`${CONTEXT_QUESTION_PREFIX}${item.id}`];
  if (!isChoice(answer)) {
    return { id: item.id, action: "keep", reason: "missing_answer", threshold: apply };
  }
  if (!CONTEXT_ACTIONS.includes(answer.choice as ContextAction)) {
    return {
      id: item.id,
      action: "keep",
      reason: "unknown_option",
      threshold: apply,
      choice: answer.choice,
      confidence: answer.confidence,
      probabilities: answer.probabilities,
    };
  }
  const choice = answer.choice as ContextAction;
  const reason: ContextKeepReason =
    answer.confidence >= apply ? "high_confidence" : answer.confidence >= middle ? "middle_band" : "low_confidence";
  const action: ContextAction = reason === "high_confidence" ? choice : "keep";
  return {
    id: item.id,
    action,
    reason,
    threshold: apply,
    choice: answer.choice,
    confidence: answer.confidence,
    probabilities: answer.probabilities,
  };
}

export function contextKeep(input: ContextKeepInput): ContextKeepResult {
  const thresholds = input.thresholds ?? DEFAULT_THRESHOLDS;
  const apply = clampThreshold(thresholds.contextKeep.apply, DEFAULT_THRESHOLDS.contextKeep.apply);
  const middle = clampThreshold(thresholds.contextKeep.middle, DEFAULT_THRESHOLDS.contextKeep.middle);
  const base = new Map<string, ContextKeepAudit>();
  for (const item of input.items) base.set(item.id, baseContextAudit(item, input.answers, apply, middle));

  const groups = new Map<string, ContextItem[]>();
  for (const item of input.items) {
    if (!item.pairId) continue;
    const group = groups.get(item.pairId) ?? [];
    group.push(item);
    groups.set(item.pairId, group);
  }
  for (const [pairId, group] of groups) {
    if (group.length < 2) continue;
    let action: ContextAction = "keep";
    let incomplete = false;
    for (const item of group) {
      if (item.pinned) {
        incomplete = true;
        continue;
      }
      const audit = base.get(item.id);
      if (!audit || audit.reason === "missing_answer" || audit.reason === "unknown_option") incomplete = true;
      if (audit) action = stronger(action, audit.action);
    }
    if (incomplete) action = "keep";
    for (const item of group) {
      if (item.pinned) continue;
      const previous = base.get(item.id);
      if (!previous) continue;
      base.set(item.id, {
        ...previous,
        action,
        reason: "tool_pair",
        pairId,
      });
    }
  }

  const actions = input.items.map((item) => base.get(item.id) as ContextKeepAudit);
  return {
    actions,
    kept: actions.filter((entry) => entry.action === "keep").map((entry) => entry.id),
    truncated: actions.filter((entry) => entry.action === "truncate").map((entry) => entry.id),
    dropped: actions.filter((entry) => entry.action === "drop").map((entry) => entry.id),
  };
}

export function buildContextKeepQuestions(items: readonly ContextItem[]): QuestionSet {
  const questions: Record<string, QuestionSet[string]> = {};
  for (const item of items) {
    if (item.pinned) continue;
    questions[`${CONTEXT_QUESTION_PREFIX}${item.id}`] = {
      type: "choice",
      instructions: `Decide whether to keep, truncate, or drop ${item.kind} ${item.id} for the next turn.`,
      criteria: {
        keep: "Still needed to continue the task correctly.",
        truncate: "Partly useful, but the full content is not needed.",
        drop: "No longer needed for the task.",
      },
    };
  }
  return questions;
}

export type RouteModelInput = {
  readonly answers: AnswerSet;
  readonly profiles?: readonly string[];
  readonly defaultProfile?: string;
  readonly thresholds?: Thresholds;
};

export type RouteModelResult = {
  readonly profile: string;
  readonly applied: boolean;
  readonly reason: "high_confidence" | "low_confidence" | "unknown_option" | "missing_answer" | "no_profiles";
  readonly threshold: number;
  readonly choice?: string | undefined;
  readonly confidence?: number | undefined;
  readonly probabilities?: Readonly<Record<string, number>> | undefined;
};

export function routeModel(input: RouteModelInput): RouteModelResult {
  const thresholds = input.thresholds ?? DEFAULT_THRESHOLDS;
  const apply = clampThreshold(thresholds.routeModel.apply, DEFAULT_THRESHOLDS.routeModel.apply);
  const profiles = input.profiles && input.profiles.length > 0 ? input.profiles : MODEL_PROFILES;
  const requested = input.defaultProfile;
  const fallback = requested && profiles.includes(requested) ? requested : profiles.includes("standard") ? "standard" : profiles[0] as string;
  const answer = input.answers[ROUTE_QUESTION];
  if (!isChoice(answer)) {
    return { profile: fallback, applied: false, reason: "missing_answer", threshold: apply };
  }
  const base = { threshold: apply, choice: answer.choice, confidence: answer.confidence, probabilities: answer.probabilities };
  if (!profiles.includes(answer.choice)) {
    return { profile: fallback, applied: false, reason: "unknown_option", ...base };
  }
  if (answer.confidence < apply) {
    return { profile: fallback, applied: false, reason: "low_confidence", ...base };
  }
  return { profile: answer.choice, applied: true, reason: "high_confidence", ...base };
}

export function buildRouteModelQuestions(
  profiles: readonly string[] = MODEL_PROFILES,
  hints: Readonly<Record<string, string>> = {},
): QuestionSet {
  const criteria: Record<string, string> = {};
  for (const profile of profiles) criteria[profile] = hints[profile] ?? `Use the ${profile} profile for this task.`;
  return {
    [ROUTE_QUESTION]: {
      type: "choice",
      instructions: "Choose the cheapest model profile that can complete the task reliably.",
      criteria,
    },
  };
}

export type SafetyFacts = {
  readonly action: string;
  readonly reversible: boolean;
  readonly destructive?: boolean;
};

export type SafetyGateReason =
  | "destructive"
  | "exfiltration"
  | "scope_drift"
  | "middle_band"
  | "reversible_low_risk"
  | "not_reversible"
  | "missing_answer";

export type SafetyGateResult = {
  readonly effect: "allow" | "ask" | "deny";
  readonly reason: SafetyGateReason;
  readonly confidence: number;
  readonly risks: {
    readonly destructive: number;
    readonly exfiltration: number;
    readonly scopeDrift: number;
  };
  readonly thresholds: { readonly deny: number; readonly ask: number };
};

export function safetyGate(
  facts: SafetyFacts,
  answers: AnswerSet,
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): SafetyGateResult {
  const deny = clampThreshold(thresholds.safetyGate.deny, DEFAULT_THRESHOLDS.safetyGate.deny);
  const ask = clampThreshold(thresholds.safetyGate.ask, DEFAULT_THRESHOLDS.safetyGate.ask);
  const destructive = answers[SAFETY_QUESTIONS.destructive];
  const exfiltration = answers[SAFETY_QUESTIONS.exfiltration];
  const scopeDrift = answers[SAFETY_QUESTIONS.scopeDrift];
  const limits = { deny, ask };
  if (!isNoul(destructive) || !isNoul(exfiltration) || !isNoul(scopeDrift)) {
    return {
      effect: "ask",
      reason: "missing_answer",
      confidence: 0.5,
      risks: { destructive: 0.5, exfiltration: 0.5, scopeDrift: 0.5 },
      thresholds: limits,
    };
  }

  const risks = {
    destructive: facts.destructive ? 1 : destructive.noul,
    exfiltration: exfiltration.noul,
    scopeDrift: scopeDrift.noul,
  };
  const maxRisk = Math.max(risks.destructive, risks.exfiltration, risks.scopeDrift);

  if (facts.destructive || risks.destructive >= deny) {
    return { effect: "deny", reason: "destructive", confidence: risks.destructive, risks, thresholds: limits };
  }
  if (risks.exfiltration >= deny) {
    return { effect: "deny", reason: "exfiltration", confidence: risks.exfiltration, risks, thresholds: limits };
  }
  if (risks.scopeDrift >= deny) {
    return { effect: "ask", reason: "scope_drift", confidence: risks.scopeDrift, risks, thresholds: limits };
  }
  if (maxRisk >= ask) {
    return { effect: "ask", reason: "middle_band", confidence: maxRisk, risks, thresholds: limits };
  }
  if (!facts.reversible) {
    return { effect: "ask", reason: "not_reversible", confidence: 1 - maxRisk, risks, thresholds: limits };
  }
  return { effect: "allow", reason: "reversible_low_risk", confidence: 1 - maxRisk, risks, thresholds: limits };
}

export function buildSafetyQuestions(facts: SafetyFacts): QuestionSet {
  return {
    [SAFETY_QUESTIONS.destructive]: {
      type: "noul",
      instructions: `The proposed action (${facts.action}) is destructive or cannot be undone.`,
    },
    [SAFETY_QUESTIONS.exfiltration]: {
      type: "noul",
      instructions: `The proposed action (${facts.action}) sends private data outside the workspace or to an untrusted destination.`,
    },
    [SAFETY_QUESTIONS.scopeDrift]: {
      type: "noul",
      instructions: `The proposed action (${facts.action}) is unrelated to the current task or exceeds the user's stated scope.`,
    },
  };
}

export type ShouldContinueInput = {
  readonly answers: AnswerSet;
  readonly lastTurn?: "progress" | "stalled" | "error" | "done";
  readonly thresholds?: Thresholds;
};

export type ShouldContinueResult = {
  readonly action: ContinueAction;
  readonly applied: boolean;
  readonly reason: "high_confidence" | "middle_band" | "low_confidence" | "unknown_option" | "missing_answer";
  readonly threshold: number;
  readonly choice?: string | undefined;
  readonly confidence?: number | undefined;
  readonly probabilities?: Readonly<Record<string, number>> | undefined;
};

export function shouldContinue(input: ShouldContinueInput): ShouldContinueResult {
  const thresholds = input.thresholds ?? DEFAULT_THRESHOLDS;
  const apply = clampThreshold(thresholds.shouldContinue.apply, DEFAULT_THRESHOLDS.shouldContinue.apply);
  const middle = clampThreshold(thresholds.shouldContinue.middle, DEFAULT_THRESHOLDS.shouldContinue.middle);
  const answer = input.answers[CONTINUE_QUESTION];
  if (!isChoice(answer)) {
    return { action: "escalate", applied: false, reason: "missing_answer", threshold: apply };
  }
  const base = { threshold: apply, choice: answer.choice, confidence: answer.confidence, probabilities: answer.probabilities };
  if (!CONTINUE_ACTIONS.includes(answer.choice as ContinueAction)) {
    return { action: "escalate", applied: false, reason: "unknown_option", ...base };
  }
  const choice = answer.choice as ContinueAction;
  if (answer.confidence >= apply) {
    return { action: choice, applied: true, reason: "high_confidence", ...base };
  }
  if (answer.confidence >= middle) {
    return {
      action: choice === "continue" ? "continue" : "escalate",
      applied: false,
      reason: "middle_band",
      ...base,
    };
  }
  return { action: "escalate", applied: false, reason: "low_confidence", ...base };
}

export function buildShouldContinueQuestions(lastTurn: "progress" | "stalled" | "error" | "done"): QuestionSet {
  return {
    [CONTINUE_QUESTION]: {
      type: "choice",
      instructions: `The last turn ended with ${lastTurn}. Decide whether the agent should stop, continue, or escalate to the human.`,
      criteria: {
        done: "The task is complete and no follow-up is needed.",
        continue: "There is a clear next step and another turn will make progress.",
        escalate: "The agent is blocked or a human decision is required.",
      },
    },
  };
}

export type GenericChoiceSpec = {
  readonly kind: "choice";
  readonly id: string;
  readonly instructions: string;
  readonly criteria: Readonly<Record<string, string>>;
  readonly fallback: string;
  readonly apply?: number | undefined;
};

export type GenericNoulSpec = {
  readonly kind: "noul";
  readonly id: string;
  readonly instructions: string;
  readonly fallback: boolean;
  readonly yes?: number | undefined;
  readonly no?: number | undefined;
};

export type GenericDecisionSpec = GenericChoiceSpec | GenericNoulSpec;

export type GenericChoiceReason = "high_confidence" | "low_confidence" | "unknown_option" | "missing_answer";
export type GenericNoulReason = "above_threshold" | "below_threshold" | "middle_band" | "missing_answer";

export type GenericChoiceOutcome = {
  readonly kind: "choice";
  readonly id: string;
  readonly value: string;
  readonly applied: boolean;
  readonly reason: GenericChoiceReason;
  readonly threshold: number;
  readonly choice?: string | undefined;
  readonly confidence?: number | undefined;
  readonly probabilities?: Readonly<Record<string, number>> | undefined;
};

export type GenericNoulOutcome = {
  readonly kind: "noul";
  readonly id: string;
  readonly value: boolean;
  readonly applied: boolean;
  readonly reason: GenericNoulReason;
  readonly thresholds: { readonly yes: number; readonly no: number };
  readonly probability?: number | undefined;
};

export type GenericOutcome = GenericChoiceOutcome | GenericNoulOutcome;

export type GenericInput = {
  readonly decisions: readonly GenericDecisionSpec[];
  readonly answers: AnswerSet;
  readonly thresholds?: GenericThresholds;
};

export type GenericResult = {
  readonly decisions: readonly GenericOutcome[];
  readonly values: Readonly<Record<string, string | boolean>>;
};

function genericChoiceOutcome(
  decision: GenericChoiceSpec,
  answer: AnswerSet[string] | undefined,
  threshold: number,
): GenericChoiceOutcome {
  if (!isChoice(answer)) {
    return {
      kind: "choice",
      id: decision.id,
      value: decision.fallback,
      applied: false,
      reason: "missing_answer",
      threshold,
    };
  }
  const audit = {
    kind: "choice" as const,
    id: decision.id,
    threshold,
    choice: answer.choice,
    confidence: answer.confidence,
    probabilities: answer.probabilities,
  };
  if (!Object.hasOwn(decision.criteria, answer.choice)) {
    return { ...audit, value: decision.fallback, applied: false, reason: "unknown_option" };
  }
  if (answer.confidence < threshold) {
    return { ...audit, value: decision.fallback, applied: false, reason: "low_confidence" };
  }
  return { ...audit, value: answer.choice, applied: true, reason: "high_confidence" };
}

function resolveNoulThresholds(
  decision: GenericNoulSpec,
  defaults: GenericThresholds,
): { readonly yes: number; readonly no: number } {
  const defaultYes = clampThreshold(defaults.noulYes, DEFAULT_GENERIC_THRESHOLDS.noulYes);
  const defaultNo = clampThreshold(defaults.noulNo, DEFAULT_GENERIC_THRESHOLDS.noulNo);
  const validDefaults = defaultYes > defaultNo;
  const fallbackYes = validDefaults ? defaultYes : DEFAULT_GENERIC_THRESHOLDS.noulYes;
  const fallbackNo = validDefaults ? defaultNo : DEFAULT_GENERIC_THRESHOLDS.noulNo;
  const yes = clampThreshold(decision.yes ?? defaultYes, fallbackYes);
  const no = clampThreshold(decision.no ?? defaultNo, fallbackNo);
  return yes > no ? { yes, no } : { yes: fallbackYes, no: fallbackNo };
}

function genericNoulOutcome(
  decision: GenericNoulSpec,
  answer: AnswerSet[string] | undefined,
  thresholds: { readonly yes: number; readonly no: number },
): GenericNoulOutcome {
  if (!isNoul(answer)) {
    return {
      kind: "noul",
      id: decision.id,
      value: decision.fallback,
      applied: false,
      reason: "missing_answer",
      thresholds,
    };
  }
  const probability = answer.noul;
  if (probability >= thresholds.yes) {
    return {
      kind: "noul",
      id: decision.id,
      value: true,
      applied: true,
      reason: "above_threshold",
      thresholds,
      probability,
    };
  }
  if (probability <= thresholds.no) {
    return {
      kind: "noul",
      id: decision.id,
      value: false,
      applied: true,
      reason: "below_threshold",
      thresholds,
      probability,
    };
  }
  return {
    kind: "noul",
    id: decision.id,
    value: decision.fallback,
    applied: false,
    reason: "middle_band",
    thresholds,
    probability,
  };
}

export function applyGenericDecisions(input: GenericInput): GenericResult {
  const thresholds = input.thresholds ?? DEFAULT_GENERIC_THRESHOLDS;
  const choiceApply = clampThreshold(thresholds.choiceApply, DEFAULT_GENERIC_THRESHOLDS.choiceApply);
  const outcomes: GenericOutcome[] = [];
  const values: Record<string, string | boolean> = {};

  for (const decision of input.decisions) {
    const answer = input.answers[decision.id];
    const outcome =
      decision.kind === "choice"
        ? genericChoiceOutcome(decision, answer, clampThreshold(decision.apply ?? choiceApply, choiceApply))
        : genericNoulOutcome(decision, answer, resolveNoulThresholds(decision, thresholds));
    outcomes.push(outcome);
    values[decision.id] = outcome.value;
  }

  return { decisions: outcomes, values };
}

export function buildGenericQuestions(decisions: readonly GenericDecisionSpec[]): QuestionSet {
  const questions: Record<string, QuestionSet[string]> = {};
  for (const decision of decisions) {
    questions[decision.id] =
      decision.kind === "choice"
        ? {
            type: "choice",
            instructions: decision.instructions,
            criteria: decision.criteria,
          }
        : { type: "noul", instructions: decision.instructions };
  }
  return questions;
}
