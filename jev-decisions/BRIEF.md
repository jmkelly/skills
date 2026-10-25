# Implementation brief

## Problem

Long coding sessions waste tokens on repeated decisions: which old tool result still matters, which
model profile fits the task, whether a command is safe, whether a turn should continue, and which
implementation, finding, plan step, or recommendation to choose. An LLM can make those decisions,
but it costs a model turn and a large context read.

Jev is a System One decision model. It takes a state plus typed questions and returns typed
answers with probabilities. It is fast and cheap and cannot generate text. The agent decomposes
work into atomic judgments and owns the bounds: options, criteria, fallback, and threshold. Jev
makes each judgment. The agent applies the answer and writes the artifact. Keep the surrounding
policy deterministic.

## Product shape

The product is a decision layer, not a compressor and not a chat model.

- `src/jev.ts` owns the network boundary. It validates config, redacts secrets, calls the Jev
  endpoint, validates the response, applies a timeout, and fails open.
- `src/policies.ts` owns pure functions that build questions and interpret answers. Thresholds live
  here. The network shell stays mechanical.
- `src/mcp.ts` exposes `jev_decide` over MCP stdio. This is the portable path for Paseo, Claude Code,
  Codex, and any MCP client.
- `src/opencode.ts` registers a native OpenCode V2 tool and a permission evaluation hook. The hook
  must leave low-confidence requests pending for the human.
- `SKILL.md` requires the agent to bound every decision, call the tool, apply
  the typed answer, and write the artifact. It defines the question schemas, thresholds, and
  fallback behavior.
- `paseo-plugin/` optionally injects the MCP server and env into Paseo-launched agents and gates
  permission requests through Jev.

## Jev access

OpenCode Zen endpoint:

```text
POST https://opencode.ai/inference/systemone/v1/systemone
Authorization: Bearer $OPENCODE_API_KEY
Content-Type: application/json

{
  "model": "jev-1.13",
  "state": "...",
  "questions": {
    "keep": {
      "type": "choice",
      "instructions": "...",
      "criteria": { "keep": "...", "drop": "..." }
    }
  }
}
```

Model IDs: `jev-1.13` paid, `jev-1.13-free` limited-time free. TypeSafe direct access uses
`https://api.typesafe.ai/v1/systemone` with `TYPESAFE_API_KEY` and `jev-latest`.

Jev's output is an `answers` object keyed by question ID. Choice answers include `choice`,
`probabilities`, and `confidence`. Noul answers include `noul` in 0..1. Score answers include
`score`, `legend`, `probabilities`, and `confidence`.

## Decision policies

`contextKeep`: one three-way choice per candidate tool call or result. Options are `keep`,
`truncate`, `drop`. Keep tool-call/result pairs together. Preserve system messages, the newest
turns, active file paths, and user constraints in code, never in Jev. Default to keep when
confidence is low.

`routeModel`: one choice among named profiles such as `cheap`, `standard`, `strong`, or `plan`.
The profile table is config. Jev chooses; code switches the model or mode.

`safetyGate`: independent noul questions for destructive action, data exfiltration, and scope
drift. Auto-deny only when confidence is high. Auto-allow only for explicitly reversible actions.
Everything else stays with the human.

`shouldContinue`: one choice among `done`, `continue`, `escalate`, based on the last turn outcome
and a short tail of the transcript. Code decides whether to send a follow-up, stop, or ask the
human.

`generic`: the default for every decision the named policies do not exactly match. A `choice`
decision enumerates its options and names a fallback; a `noul` decision states one proposition and
names a fallback boolean. Batch independent decisions in one call. Code applies the thresholds and
falls back when Jev is missing, uncertain, or returns an option the caller did not enumerate. Named
policies are shortcuts, not a whitelist. This is the extension point: do not add a new named policy
for every decision, and do not exempt planning, review, advisory, or summarization work from it.

## Reliability rules

- Fail open on missing key, timeout, transport error, malformed answer, or unknown option.
- Redact credential-shaped strings before the state leaves the process.
- Use conservative thresholds. A false keep costs tokens. A false drop costs correctness.
- Measure cost per completed task, not token reduction alone.
- Pruning changes the prompt prefix. Account for prompt-cache invalidation.
- Pin the Jev model version and recalibrate thresholds when it changes.
- Never send more than the minimum state needed for the decision.
- Keep an audit record with the question, probabilities, threshold, and applied action.

## Kelso guidance

The repository follows Kelso mode. Read the base skill at
`/home/james/.config/opencode/skills/kelso-mode/SKILL.md`. The principles that matter most here:

- Build the lever. The verification script is a deliverable.
- Sequence verifiable units. One bead, one check, one commit.
- Foundational thinking. Get the Jev answer and policy types right before wiring surfaces.
- Boundary discipline. Network validation lives in `src/jev.ts`; policies stay pure.
- Guard the context window. The implementing agent reads bead summaries, not the entire history.
- Prove it works. Exercise the real MCP stdio surface, not a mock import.
- Never block on the human. Make reversible decisions and report them.

## References

- TypeSafe Jev: https://docs.typesafe.ai/introduction
- OpenCode Zen Jev: https://opencode.ai/v2/docs/console/models
- OpenCode V2 plugins: https://opencode.ai/v2/docs/build/plugins
- OpenCode skills: https://opencode.ai/v2/docs/skills
- Paseo plugin reference: https://paseo.sh/docs/plugins/reference
- fast-jev-opencode: https://github.com/roshan-shaik-ml/fast-jev-opencode
- jev-compactor: https://github.com/edwardyen724-g/jev-compactor
