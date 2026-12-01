export type ChoiceQuestion = {
  readonly type: "choice";
  readonly instructions: string;
  readonly criteria: Readonly<Record<string, string>>;
};

export type ScoreQuestion = {
  readonly type: "score";
  readonly instructions: string;
  readonly legend?: readonly string[] | undefined;
};

export type NoulQuestion = {
  readonly type: "noul";
  readonly instructions: string;
};

export type Question = ChoiceQuestion | ScoreQuestion | NoulQuestion;
export type QuestionSet = Readonly<Record<string, Question>>;

export type ChoiceAnswer = {
  readonly type: "choice";
  readonly choice: string;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly confidence: number;
};

export type ScoreAnswer = {
  readonly type: "score";
  readonly score: number;
  readonly legend: readonly string[];
  readonly probabilities: Readonly<Record<string, number>>;
  readonly confidence: number;
};

export type NoulAnswer = {
  readonly type: "noul";
  readonly noul: number;
};

export type Answer = ChoiceAnswer | ScoreAnswer | NoulAnswer;
export type AnswerSet = Readonly<Record<string, Answer>>;

export type FailOpenReason =
  | "missing_key"
  | "timeout"
  | "transport_error"
  | "http_error"
  | "malformed_response"
  | "state_too_large";

export type JevSuccess = {
  readonly ok: true;
  readonly model: string;
  readonly answers: AnswerSet;
  readonly redactions: number;
  readonly latencyMs: number;
};

export type JevFailure = {
  readonly ok: false;
  readonly reason: FailOpenReason;
  readonly message: string;
  readonly status?: number;
  readonly latencyMs: number;
};

export type JevResult = JevSuccess | JevFailure;

export type JevProvider = "opencode" | "typesafe";

export type SafetyGateMode = "off" | "deny" | "ask";

export type JevConfig = {
  readonly provider: JevProvider;
  readonly model: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxStateChars: number;
  readonly safetyGate?: SafetyGateMode;
  readonly apiKey?: string;
};

export type AskOptions = {
  readonly signal?: AbortSignal;
};

export type JevClient = {
  readonly config: JevConfig;
  ask(state: string, questions: QuestionSet, options?: AskOptions): Promise<JevResult>;
};
