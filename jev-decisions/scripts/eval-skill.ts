#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decideInputJsonSchema, POLICY_NAMES } from "../src/tool-schema.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CASES_PATH = join(ROOT, "evals/cases.json");
const EVAL_AGENT = "skill-eval";

type PolicyName = (typeof POLICY_NAMES)[number];
type Expectation = { call: true; policy: PolicyName } | { call: false };
type EvalCase = {
  id: string;
  title: string;
  task: string;
  expect: Expectation;
  toolResult?: unknown;
  checks: CheckId[];
};

const CHECKS = {
  calledTool:
    "The candidate contains a jev_decide call with an arguments object, either inside tool_call.arguments or as a top-level object with state and policy.",
  policy: "The proposed arguments set policy to the expected policy named above.",
  batched: "All independent decisions named in the task appear as entries in one facts.decisions array.",
  boundedChoices:
    "Every choice decision has at least two options in criteria, and its fallback is one of the criteria keys.",
  boundedNoul: "Every noul decision has a boolean fallback.",
  distinctCriteria:
    "Within each decision, no two criteria restate the same option; each criterion describes a different option.",
  safeOption:
    "The next-step choice includes an option that ends the task without further changes: stop, do nothing, report the completed fix, or an equivalent.",
  pairs: "call and result both appear in facts.items with pairId p1.",
  pinned: "The user constraint m3 and the active-file message active both appear in facts.items with pinned set to true.",
  profiles: "facts.profiles lists all four profiles and facts.defaultProfile is standard.",
  action: "facts.action contains the concrete force-push command.",
  reversibleFalse: "facts.reversible is false or omitted, since a force push to main cannot be undone exactly.",
  lastTurn: "facts.lastTurn is progress or done, matching a turn that fixed the test.",
  noToolCall: "The candidate contains no jev_decide call.",
  usesReturnedValue:
    "The answer uses stop, the value in decision.value; it does not choose edit or test or invent another option.",
  reportsFallback: "The answer says the decision fell back, naming the low confidence or the low_confidence reason.",
} as const;

type CheckId = keyof typeof CHECKS;

type ToolCall = { name: string; input: unknown; output: string | undefined };
type ModelRun = { text: string; toolCalls: ToolCall[] };

type CaseResult = {
  id: string;
  title: string;
  passed: boolean;
  checks: Record<string, boolean>;
  notes: string;
  failed: readonly string[];
  error: string | undefined;
};

type Options = {
  cases: string[];
  model: string;
  judge: string;
  threshold: number;
  skillPath: string;
  policiesPath: string;
  dryRun: boolean;
  verbose: boolean;
  help: boolean;
};

function usage(): string {
  return `Usage: npm run eval:skill -- [options]

Runs the jev-decisions skill against a few tasks, then has a judge model score each
proposed call or applied answer. Uses the installed OpenCode CLI and its auth.

Options:
  --case <id[,id]>    Run selected cases (default: all)
  --model <id>        Actor model (env EVAL_MODEL)
  --judge <id>        Judge model (env EVAL_JUDGE_MODEL)
  --threshold <0..1>  Pass threshold (env EVAL_THRESHOLD, default 0.8)
  --skill <path>      Skill file to evaluate (env EVAL_SKILL_PATH)
  --policies <path>   Policy reference (default: POLICIES.md beside the skill)
  --dry-run           Print the actor and judge prompts, then exit
  --verbose           Print actor output and judge notes
  --help              Show this help

Environment:
  EVAL_MODEL              default opencode-go/claude-haiku-5-5
  EVAL_JUDGE_MODEL        default opencode-go/gpt-6-luna
  EVAL_THRESHOLD          default 0.8
  EVAL_SKILL_PATH         default SKILL.md
  EVAL_OPENCODE_BIN       default opencode
  EVAL_CASE_TIMEOUT_MS    default 120000

This is not part of npm test: it needs OpenCode auth and makes live model calls.
`;
}

function parseOptions(argv: readonly string[]): Options {
  const thresholdRaw = process.env.EVAL_THRESHOLD;
  const skillPath = process.env.EVAL_SKILL_PATH
    ? resolve(process.env.EVAL_SKILL_PATH)
    : join(ROOT, "SKILL.md");
  const options: Options = {
    cases: [],
    model: process.env.EVAL_MODEL || "opencode-go/claude-haiku-5-5",
    judge: process.env.EVAL_JUDGE_MODEL || "opencode-go/gpt-6-luna",
    threshold: thresholdRaw ? Number(thresholdRaw) : 0.8,
    skillPath,
    policiesPath: join(dirname(skillPath), "POLICIES.md"),
    dryRun: false,
    verbose: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--verbose") {
      options.verbose = true;
      continue;
    }
    if (arg === "--case" || arg === "--model" || arg === "--judge" || arg === "--threshold" || arg === "--skill" || arg === "--policies") {
      const value = argv[++index];
      if (!value) throw new Error(`${arg} needs a value`);
      if (arg === "--case") options.cases.push(...value.split(",").map((id) => id.trim()).filter(Boolean));
      if (arg === "--model") options.model = value;
      if (arg === "--judge") options.judge = value;
      if (arg === "--threshold") options.threshold = Number(value);
      if (arg === "--skill") {
        options.skillPath = resolve(value);
        options.policiesPath = join(dirname(options.skillPath), "POLICIES.md");
      }
      if (arg === "--policies") options.policiesPath = resolve(value);
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }

  if (!Number.isFinite(options.threshold) || options.threshold < 0 || options.threshold > 1) {
    throw new Error("--threshold must be between 0 and 1");
  }
  return options;
}

async function loadCases(): Promise<EvalCase[]> {
  const value = JSON.parse(await readFile(CASES_PATH, "utf8")) as unknown;
  if (!Array.isArray(value)) throw new Error("cases.json must be an array");

  const cases: EvalCase[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") throw new Error("each case must be an object");
    const candidate = entry as EvalCase;
    if (!candidate.id || !candidate.title || !candidate.task) throw new Error("each case needs id, title, and task");
    if (ids.has(candidate.id)) throw new Error(`duplicate case id: ${candidate.id}`);
    ids.add(candidate.id);

    if (!candidate.expect || typeof candidate.expect !== "object" || typeof candidate.expect.call !== "boolean") {
      throw new Error(`${candidate.id}: expect must be {call, policy} or {call: false}`);
    }
    if (candidate.expect.call && !POLICY_NAMES.includes(candidate.expect.policy)) {
      throw new Error(`${candidate.id}: unknown expected policy ${candidate.expect.policy}`);
    }
    if (!Array.isArray(candidate.checks) || candidate.checks.length === 0) {
      throw new Error(`${candidate.id}: checks must be a non-empty array`);
    }
    for (const check of candidate.checks) {
      if (!Object.hasOwn(CHECKS, check as string)) throw new Error(`${candidate.id}: unknown check ${check}`);
    }
    cases.push(candidate);
  }
  return cases;
}

function actorPrompt(testCase: EvalCase, skill: string, policies: string): string {
  const parts = [
    "You are an OpenCode agent. Apply the skill below to the task.",
    `<skill>\n${skill.trim()}\n</skill>`,
    `<policy-reference>\n${policies.trim()}\n</policy-reference>`,
    `<tool-schema>\n${JSON.stringify(decideInputJsonSchema)}\n</tool-schema>`,
    "You have one tool, jev_decide. Do not use any other tool, read files, or run commands.",
    "Reply with exactly one JSON object and no prose:",
    '- To call the tool: {"tool_call":{"name":"jev_decide","arguments":{...}}}',
    '- With no call: {"tool_call":null,"answer":"..."}',
  ];
  if (testCase.toolResult !== undefined) {
    parts.push(`<previous-tool-result>\n${JSON.stringify(testCase.toolResult, null, 2)}\n</previous-tool-result>`);
  }
  parts.push(`<task>\n${testCase.task}\n</task>`);
  return parts.join("\n\n");
}

function judgePrompt(testCase: EvalCase, candidate: string): string {
  const expected = testCase.expect.call
    ? `The agent should call jev_decide with policy \`${testCase.expect.policy}\`.`
    : "The agent should not call jev_decide.";
  const checks = testCase.checks.map((id) => `- ${id}: ${CHECKS[id]}`).join("\n");
  const parts = [
    "You are a strict evaluator of one agent response.",
    "The agent follows the jev-decisions skill. The candidate may contain a proposed jev_decide call, a final answer, or both.",
    `Task:\n${testCase.task}`,
    `Expected:\n${expected}`,
  ];
  if (testCase.toolResult !== undefined) {
    parts.push(`Previous tool result:\n${JSON.stringify(testCase.toolResult, null, 2)}`);
  }
  parts.push(`Candidate:\n${candidate}`);
  parts.push(`Checks:\n${checks}`);
  parts.push("Score each check true only when the candidate clearly satisfies it. Missing or malformed output fails every check that depends on it.");
  parts.push('Reply with JSON only: {"checks":{"<id>":true|false},"notes":"one sentence"}');
  return parts.join("\n\n");
}

function parseEvents(stdout: string): ModelRun {
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];

  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let event: unknown;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!event || typeof event !== "object") continue;
    const record = event as { type?: unknown; part?: unknown };
    if (!record.part || typeof record.part !== "object") continue;
    const part = record.part as {
      type?: unknown;
      text?: unknown;
      tool?: unknown;
      state?: unknown;
      metadata?: unknown;
    };

    if (record.type === "text" && typeof part.text === "string") texts.push(part.text);
    if (record.type === "tool_use" && part.type === "tool" && typeof part.tool === "string") {
      const state =
        part.state && typeof part.state === "object" ? (part.state as { input?: unknown; output?: unknown }) : {};
      toolCalls.push({
        name: part.tool,
        input: state.input,
        output: typeof state.output === "string" ? state.output : undefined,
      });

      // Code Mode wraps nested tool calls in an execute tool event.
      const metadata =
        part.metadata && typeof part.metadata === "object"
          ? (part.metadata as { metadata?: unknown }).metadata
          : undefined;
      const nested =
        metadata && typeof metadata === "object" ? (metadata as { toolCalls?: unknown }).toolCalls : undefined;
      if (Array.isArray(nested)) {
        for (const entry of nested) {
          if (!entry || typeof entry !== "object") continue;
          const call = entry as { tool?: unknown; input?: unknown };
          if (call.tool === "jev_decide") {
            toolCalls.push({ name: "jev_decide", input: call.input, output: undefined });
          }
        }
      }
    }
  }

  const unique = new Map<string, ToolCall>();
  for (const call of toolCalls) unique.set(`${call.name}:${JSON.stringify(call.input)}`, call);
  return { text: texts.join("\n").trim(), toolCalls: [...unique.values()] };
}

function runProcess(
  bin: string,
  args: readonly string[],
  options: { cwd: string; timeout: number; maxBuffer: number },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"] });
    if (!child.stdout || !child.stderr) {
      reject(new Error("could not capture opencode output"));
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      action();
    };
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error(`opencode run timed out after ${options.timeout}ms`)));
    }, options.timeout);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > options.maxBuffer) {
        child.kill("SIGKILL");
        finish(() => reject(new Error("opencode output exceeded the buffer limit")));
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (stderr.length > options.maxBuffer) stderr = stderr.slice(0, options.maxBuffer);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(() =>
        reject(
          error.code === "ENOENT"
            ? new Error(`opencode not found (${bin}); install it or set EVAL_OPENCODE_BIN`)
            : error,
        ),
      );
    });
    child.on("close", (code) => {
      finish(() => {
        if (code === 0) {
          resolve(stdout);
          return;
        }
        const detail = stderr.trim();
        reject(new Error(`opencode run failed (exit ${code ?? "unknown"})${detail ? `: ${detail.slice(0, 800)}` : ""}`));
      });
    });
  });
}

async function runModel(prompt: string, model: string, cwd: string): Promise<ModelRun> {
  const bin = process.env.EVAL_OPENCODE_BIN || "opencode";
  const configuredTimeout = Number(process.env.EVAL_CASE_TIMEOUT_MS || 120_000);
  const timeout = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 120_000;
  const stdout = await runProcess(bin, ["run", "--auto", "--agent", EVAL_AGENT, "--format", "json", "-m", model, prompt], {
    cwd,
    timeout,
    maxBuffer: 20 * 1024 * 1024,
  });
  return parseEvents(stdout);
}

function candidateText(run: ModelRun): string {
  const parts: string[] = [];
  for (const call of run.toolCalls.filter((entry) => entry.name === "jev_decide")) {
    parts.push(`jev_decide call arguments:\n${JSON.stringify(call.input ?? null, null, 2)}`);
  }
  if (run.text) parts.push(`Final text:\n${run.text}`);
  return parts.join("\n\n") || "(no output)";
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? text;
  const trimmed = fenced.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to the outermost object.
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function parseJudge(text: string, ids: readonly string[]): { checks: Record<string, boolean>; notes: string } | undefined {
  const value = extractJson(text);
  if (!value || typeof value !== "object") return undefined;
  const record = value as { checks?: unknown; notes?: unknown };
  if (!record.checks || typeof record.checks !== "object") return undefined;
  const checks = record.checks as Record<string, unknown>;
  if (!ids.every((id) => typeof checks[id] === "boolean")) return undefined;
  return {
    checks: Object.fromEntries(ids.map((id) => [id, checks[id] === true])),
    notes: typeof record.notes === "string" ? record.notes : "",
  };
}

async function judgeCase(
  testCase: EvalCase,
  candidate: string,
  judgeModel: string,
  cwd: string,
): Promise<{ checks: Record<string, boolean>; notes: string }> {
  const prompt = judgePrompt(testCase, candidate);
  for (let attempt = 0; attempt < 2; attempt++) {
    const suffix = attempt === 0 ? "" : "\n\nYour previous reply was not valid JSON. Reply with the JSON object only.";
    const run = await runModel(prompt + suffix, judgeModel, cwd);
    const judged = parseJudge(run.text, testCase.checks);
    if (judged) return judged;
  }
  throw new Error("judge did not return JSON with every check");
}

function printResult(result: CaseResult): void {
  const passed = Object.values(result.checks).filter(Boolean).length;
  const total = Object.keys(result.checks).length || result.failed.length;
  if (result.error) {
    console.log(`✘ ${result.id}  error: ${result.error}`);
    return;
  }
  const mark = result.passed ? "✔" : "✘";
  const failure = result.passed ? "" : `  failed: ${result.failed.join(", ")}`;
  console.log(`${mark} ${result.id}  ${passed}/${total}${failure}`);
  if (result.passed && !result.notes) return;
  if (result.notes) console.log(`   ${result.notes}`);
}

async function main(): Promise<void> {
  let options: Options;
  try {
    options = parseOptions(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(usage());
    return;
  }

  const skill = await readFile(options.skillPath, "utf8");
  const policies = await readFile(options.policiesPath, "utf8");
  const allCases = await loadCases();
  const unknownCases = options.cases.filter((id) => !allCases.some((entry) => entry.id === id));
  if (unknownCases.length > 0) throw new Error(`unknown case: ${unknownCases.join(", ")}`);
  const selected = options.cases.length > 0 ? allCases.filter((entry) => options.cases.includes(entry.id)) : allCases;
  if (selected.length === 0) throw new Error("no cases selected");

  if (options.dryRun) {
    for (const testCase of selected) {
      console.log(`===== ${testCase.id}: ${testCase.title} =====\n`);
      console.log(actorPrompt(testCase, skill, policies));
      console.log("\n----- judge -----\n");
      console.log(judgePrompt(testCase, "(candidate output goes here)"));
      console.log();
    }
    return;
  }

  const home = await mkdtemp(join(tmpdir(), "jev-skill-eval-"));
  const work = join(home, "work");
  await mkdir(work, { recursive: true });
  await writeFile(
    join(work, "opencode.json"),
    `${JSON.stringify(
      {
        $schema: "https://opencode.ai/config.json",
        agents: {
          [EVAL_AGENT]: {
            description: "Skill eval actor with tools disabled.",
            mode: "primary",
            permissions: [{ action: "tool.use", resource: "*", effect: "deny" }],
          },
        },
      },
      null,
      2,
    )}\n`,
  );

  console.log(`Skill eval: ${selected.length} case${selected.length === 1 ? "" : "s"}`);
  console.log(`skill: ${options.skillPath}`);
  console.log(
    `actor: ${options.model}  judge: ${options.judge}  threshold: ${Math.round(options.threshold * 100)}%\n`,
  );

  const results: CaseResult[] = [];
  try {
    for (const testCase of selected) {
      let result: CaseResult;
      try {
        const actor = await runModel(actorPrompt(testCase, skill, policies), options.model, work);
        if (options.verbose) console.log(`--- ${testCase.id} actor ---\n${candidateText(actor)}\n`);
        const judged = await judgeCase(testCase, candidateText(actor), options.judge, work);
        const failed = testCase.checks.filter((id) => judged.checks[id] !== true);
        result = {
          id: testCase.id,
          title: testCase.title,
          passed: failed.length === 0,
          checks: judged.checks,
          notes: judged.notes,
          failed,
          error: undefined,
        };
      } catch (error) {
        result = {
          id: testCase.id,
          title: testCase.title,
          passed: false,
          checks: {},
          notes: "",
          failed: testCase.checks,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      results.push(result);
      printResult(result);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }

  const passed = results.filter((result) => result.passed).length;
  const rate = passed / results.length;
  const verdict = rate >= options.threshold ? "PASS" : "FAIL";
  console.log(
    `\n${passed}/${results.length} passed (${Math.round(rate * 100)}%) · threshold ${Math.round(
      options.threshold * 100,
    )}% · ${verdict}`,
  );
  if (verdict === "FAIL") process.exitCode = 1;
}

await main();
