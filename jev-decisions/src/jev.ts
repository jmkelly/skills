import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  Answer,
  AnswerSet,
  AskOptions,
  ChoiceAnswer,
  JevClient,
  JevConfig,
  JevProvider,
  JevResult,
  NoulAnswer,
  Question,
  QuestionSet,
  SafetyGateMode,
  ScoreAnswer,
} from "./types.ts";

const PROVIDERS: Record<JevProvider, { baseUrl: string; model: string; key: string }> = {
  opencode: {
    baseUrl: "https://opencode.ai/inference/systemone/v1/systemone",
    model: "jev-1.13",
    key: "OPENCODE_API_KEY",
  },
  typesafe: {
    baseUrl: "https://api.typesafe.ai/v1/systemone",
    model: "jev-latest",
    key: "TYPESAFE_API_KEY",
  },
};

const DEFAULT_TIMEOUT_MS = 2000;
const DEFAULT_MAX_STATE_CHARS = 24_000;
const OPENCODE_AUTH_PROVIDERS = ["opencode-go", "opencode", "opencode-zen"] as const;

export type Environment = Readonly<Record<string, string | undefined>>;

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function parseSafetyGateMode(value: string | undefined): SafetyGateMode {
  switch (value?.trim().toLowerCase()) {
    case "deny":
      return "deny";
    case "ask":
    case "enforce":
    case "on":
      return "ask";
    default:
      return "off";
  }
}

export function openCodeAuthPath(env: Environment = process.env): string {
  if (env.OPENCODE_AUTH_FILE) return env.OPENCODE_AUTH_FILE;
  const dataHome = env.XDG_DATA_HOME ?? join(env.HOME ?? homedir(), ".local", "share");
  return join(dataHome, "opencode", "auth.json");
}

export function readOpenCodeKey(env: Environment = process.env): string | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(openCodeAuthPath(env), "utf8"));
    if (!isRecord(parsed)) return undefined;
    for (const provider of OPENCODE_AUTH_PROVIDERS) {
      const entry = parsed[provider];
      if (isRecord(entry) && typeof entry.key === "string" && entry.key.length > 0) return entry.key;
    }
    for (const entry of Object.values(parsed)) {
      if (isRecord(entry) && entry.type === "api" && typeof entry.key === "string" && entry.key.length > 0) {
        return entry.key;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function parseConfig(env: Environment = process.env): JevConfig {
  const requested = env.JEV_PROVIDER?.toLowerCase();
  const provider: JevProvider = requested === "typesafe" ? "typesafe" : "opencode";
  const defaults = PROVIDERS[provider];
  const explicitKey = env[defaults.key];
  const apiKey =
    explicitKey && explicitKey.length > 0 ? explicitKey : provider === "opencode" ? readOpenCodeKey(env) : undefined;
  const baseUrl = (env.JEV_BASE_URL ?? defaults.baseUrl).replace(/\/+$/, "");
  return {
    provider,
    model: env.JEV_MODEL ?? defaults.model,
    baseUrl,
    timeoutMs: positiveInt(env.JEV_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    maxStateChars: positiveInt(env.JEV_MAX_STATE_CHARS, DEFAULT_MAX_STATE_CHARS),
    safetyGate: parseSafetyGateMode(env.JEV_SAFETY_GATE),
    ...(apiKey ? { apiKey } : {}),
  };
}

const REDACTIONS: ReadonlyArray<readonly [string, RegExp]> = [
  ["private_key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["bearer", /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi],
  ["token", /\b(?:sk|tsk|ghp|gho|ghu|ghs|ghr|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{10,}\b/g],
  ["aws_key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["google_key", /\bAIza[0-9A-Za-z_-]{30,}\b/g],
  ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g],
  [
    "secret",
    /\b(api[_-]?key|token|secret|password|passwd|authorization|access[_-]?key)\b\s*[:=]\s*["']?([^\s"',;]{8,})/gi,
  ],
];

export function redact(input: string): { text: string; count: number } {
  let text = input;
  let count = 0;
  for (const [label, pattern] of REDACTIONS) {
    text = text.replace(pattern, (match) => {
      count += 1;
      return `[REDACTED:${label}]`;
    });
  }
  return { text, count };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProbability(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function parseProbabilities(value: unknown): Record<string, number> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.length === 0) return undefined;
  const result: Record<string, number> = {};
  for (const [key, probability] of entries) {
    if (!isProbability(probability)) return undefined;
    result[key] = probability;
  }
  return result;
}

function parseAnswer(question: Question, raw: unknown): Answer | undefined {
  if (!isRecord(raw)) return undefined;
  if (question.type === "noul") {
    if (!isProbability(raw.noul)) return undefined;
    const answer: NoulAnswer = { type: "noul", noul: raw.noul };
    return answer;
  }
  if (question.type === "score") {
    if (typeof raw.score !== "number" || !Number.isFinite(raw.score)) return undefined;
    const probabilities = raw.probabilities === undefined ? {} : parseProbabilities(raw.probabilities);
    if (probabilities === undefined || !isProbability(raw.confidence)) return undefined;
    const legend = Array.isArray(raw.legend) ? raw.legend.filter((item): item is string => typeof item === "string") : [];
    const answer: ScoreAnswer = {
      type: "score",
      score: raw.score,
      legend,
      probabilities,
      confidence: raw.confidence,
    };
    return answer;
  }
  if (typeof raw.choice !== "string") return undefined;
  if (!isProbability(raw.confidence)) return undefined;
  const probabilities = raw.probabilities === undefined ? {} : parseProbabilities(raw.probabilities);
  if (probabilities === undefined) return undefined;
  const answer: ChoiceAnswer = {
    type: "choice",
    choice: raw.choice,
    probabilities,
    confidence: raw.confidence,
  };
  return answer;
}

function parseAnswerSet(questions: QuestionSet, payload: unknown): AnswerSet | string {
  if (!isRecord(payload) || !isRecord(payload.answers)) {
    return "Jev response has no answers object";
  }
  const answers: Record<string, Answer> = {};
  for (const [id, question] of Object.entries(questions)) {
    const answer = parseAnswer(question, payload.answers[id]);
    if (answer === undefined) return `Jev answer ${id} does not match question type ${question.type}`;
    answers[id] = answer;
  }
  return answers;
}

export async function askJev(
  config: JevConfig,
  state: string,
  questions: QuestionSet,
  options: AskOptions = {},
): Promise<JevResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);

  if (!config.apiKey) {
    return { ok: false, reason: "missing_key", message: `No API key for provider ${config.provider}`, latencyMs: elapsed() };
  }
  if (Object.keys(questions).length === 0) {
    return { ok: false, reason: "malformed_response", message: "No questions supplied", latencyMs: elapsed() };
  }

  const { text, count } = redact(state);
  if (text.length > config.maxStateChars) {
    return {
      ok: false,
      reason: "state_too_large",
      message: `Redacted state is ${text.length} characters, limit is ${config.maxStateChars}`,
      latencyMs: elapsed(),
    };
  }

  const body = redact(JSON.stringify({ model: config.model, state: text, questions }));
  const redactions = count + body.count;

  const timeout = AbortSignal.timeout(config.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetch(config.baseUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      body: body.text,
      signal,
    });
  } catch (error) {
    const timedOut = timeout.aborted;
    return {
      ok: false,
      reason: timedOut ? "timeout" : "transport_error",
      message: error instanceof Error ? error.message : "Jev request failed",
      latencyMs: elapsed(),
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      reason: "http_error",
      status: response.status,
      message: `Jev returned HTTP ${response.status}`,
      latencyMs: elapsed(),
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, reason: "malformed_response", message: "Jev response was not JSON", latencyMs: elapsed() };
  }

  const parsed = parseAnswerSet(questions, payload);
  if (typeof parsed === "string") {
    return { ok: false, reason: "malformed_response", message: parsed, latencyMs: elapsed() };
  }

  return { ok: true, model: config.model, answers: parsed, redactions, latencyMs: elapsed() };
}

export function createJevClient(config: JevConfig = parseConfig()): JevClient {
  return {
    config,
    ask: (state, questions, options) => askJev(config, state, questions, options),
  };
}
