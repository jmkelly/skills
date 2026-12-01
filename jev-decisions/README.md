# Jev Decision Layer

A decision-only layer that lets OpenCode and Paseo agents route every decision they can bound through
TypeSafe Jev instead of deciding it in the main model.

Jev returns typed answers and calibrated probabilities. It does not generate text. The agent owns the
bounds and the artifact; Jev owns the selection.

## What ships

1. A typed Jev client boundary with timeout, redaction, and fail-open behavior.
2. Pure decision policies for context retention, model routing, safety gating, turn control, and a
   generic policy for every other decision an agent can bound.
3. An MCP stdio server exposing `jev_decide`.
4. An OpenCode V2 plugin exposing a native `jev_decide` tool and a permission-gating hook.
5. A Paseo plugin that injects the MCP server and environment and gates permission requests.
6. A skill that requires an agent to bound every decision and call Jev before it commits.

## Decision coverage

Jev is the decision path for every commitment an agent can bound: implementation choices, scope
calls, review findings, plan steps, recommendations, next actions, and whether to ask the human. The
named policies are shortcuts for recurring decisions, not a whitelist. The agent enumerates the
options, writes the criteria, and names the fallback; Jev selects; the agent applies
`decision.value` and writes the artifact.

The agent still does the open-ended work. It gathers the details, enumerates the units, and turns
planning, review, summarization, and advisory tasks into bounded decisions before calling Jev.

## Non-goals

- No summarization. Jev cannot summarize.
- No context compaction engine. Use `fast-jev-opencode` for that.
- No text generation or free-form reasoning. The agent does the open-ended work; Jev decides among
  the bounds the agent supplies.
- No silent enforcement. Every automatic decision has a confidence threshold and a fallback.

## Compatibility

Built and typechecked against OpenCode 2.0.30 with `@opencode/plugin` 2.0.30, and Paseo 0.12.0
with `@getpaseo/plugin` 0.12.0. The Paseo manifest requires 0.12.0 or newer. Newer V2 and Paseo
releases should work, but the pinned versions are the tested baseline.

## Install

```sh
npm install
npm test
npm run typecheck
npm run verify
```

`npm test` and `npm run verify` run offline against a deterministic fake Jev server. They never need
a live API key.

## Jev access

OpenCode Zen is the default provider.

```text
POST https://opencode.ai/inference/systemone/v1/systemone
Authorization: Bearer $OPENCODE_API_KEY
model: jev-1.13
```

TypeSafe direct access uses `https://api.typesafe.ai/v1/systemone`, `TYPESAFE_API_KEY`, and
`jev-latest`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `JEV_PROVIDER` | `opencode` | `opencode` or `typesafe` |
| `JEV_MODEL` | `jev-1.13` or `jev-latest` | Pinned model id |
| `JEV_BASE_URL` | provider endpoint | Override for a proxy or test server |
| `JEV_TIMEOUT_MS` | `2000` | Request timeout |
| `JEV_MAX_STATE_CHARS` | `24000` | Refuse an oversized state |
| `JEV_SAFETY_GATE` | `off` | `off`, `deny`, or `ask`; see [automatic permission gate](#automatic-permission-gate) |
| `OPENCODE_API_KEY` | OpenCode auth store | Zen key |
| `TYPESAFE_API_KEY` | none | TypeSafe key |
| `OPENCODE_AUTH_FILE` | `~/.local/share/opencode/auth.json` | Override the auth store path |

When `OPENCODE_API_KEY` is unset, the client reads the OpenCode auth store and uses the
`opencode-go` API key. That is the same key OpenCode already uses, so no extra export is needed. The
key stays in the mode 600 auth file. Set `OPENCODE_AUTH_FILE` to use a different store. A missing key
fails open.

## MCP server

`src/mcp.ts` speaks MCP over stdio and exposes one tool, `jev_decide`. Add it to an OpenCode V2
config.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "jev-decide": {
        "type": "local",
        "command": ["node", "/absolute/path/to/skills/jev-decisions/src/mcp.ts"],
        "environment": {
          "OPENCODE_API_KEY": "{env:OPENCODE_API_KEY}"
        }
      }
    }
  }
}
```

Any MCP client can start the same command. The tool schema and every policy are documented in
`SKILL.md` and `POLICIES.md`.

## OpenCode plugin

`src/opencode.ts` registers a native `jev_decide` tool. It also has an automatic permission hook,
disabled by default because an unattended worker that gets an `ask` cannot continue.

## Automatic permission gate

Set `JEV_SAFETY_GATE` to choose how the permission hook behaves:

| Value | Behavior |
| --- | --- |
| `off` (default) | No permission hook runs. The `jev_decide` tool still works. |
| `deny` | Jev may deny a clearly destructive action. It never turns an allowed action into an `ask` and never auto-allows. |
| `ask` | The full gate: deny, ask on low confidence or a non-reversible action, and auto-allow an explicitly reversible low risk action. |

The hook evaluates only a request that is already pending, carries destructive metadata, or matches
a risky command pattern. Routine allowed actions and the `jev_decide` tool itself never reach Jev.
That keeps ordinary tool calls off the permission path. The filter applies only to the permission
safety gate; the `jev_decide` tool itself covers every decision the agent can bound, so a new
decision does not need a new hook or a new named policy.

Load it from a plugin directory with a one line shim:

```sh
ln -sf /absolute/path/to/skills/jev-decisions/opencode.plugin.ts ~/.config/opencode/plugins/jev-decisions.ts
```

Or create `.opencode/plugins/jev-decisions.ts` in a project with the same re-export. Set
`OPENCODE_API_KEY` in the environment OpenCode starts with.

## Paseo plugin

`paseo-plugin/` is a directory plugin that injects the `jev-decide` MCP server into OpenCode agents
launched by Paseo, adds the Jev environment on session open, and can deny a risky tool permission
request through `safetyGate`.

```sh
paseo plugin install /absolute/path/to/skills/jev-decisions/paseo-plugin
```

The plugin reads `JEV_PROVIDER`, `JEV_MODEL`, `JEV_BASE_URL`, `JEV_TIMEOUT_MS`,
`JEV_MAX_STATE_CHARS`, `JEV_SAFETY_GATE`, and the matching API key from the daemon environment. It
never forwards the other provider's key.

Three hooks do the work.

- `agent.create` adds the `jev-decide` stdio MCP server when the provider is `opencode`.
- `agent.session_open` adds the Jev environment to the session.
- `agent.permission_requested` is registered only when `JEV_SAFETY_GATE` is `deny` or `ask`. It
  evaluates risky tool requests and denies only a high confidence destructive result. A low
  confidence request stays pending for the human, and a Jev failure leaves it unchanged. With the
  default `off`, the hook is not registered and no worker is blocked by Jev.

The Paseo plugin vendors the core under `paseo-plugin/server/core/` because Paseo only accepts plugin
modules under `client/`, `server/`, or `shared/`. Run `scripts/sync-paseo-core.sh` after changing
`src/`; a test fails if the copies drift. The default MCP entry is resolved from the plugin path in
`$PASEO_HOME/config.json`, then `paseo-plugin/server/core/mcp.ts`. Set `JEV_MCP_ENTRY` to override it
for a copied or bundled build.

Verified on Paseo 0.12.0. The plugin installed, loaded, and injected the MCP server into a new
OpenCode agent. A smoke agent called `jev_decide` and received a typed fail-open response because no
live Jev key was configured.

Paseo cannot rewrite provider context. This plugin does not attempt compaction or summarization. It
only injects MCP configuration and environment and may answer a permission request.

## Generic decisions

`policy: "generic"` is the default path for every decision that does not exactly match a named
policy. Enumerate the options (or state one proposition), name the fallback, and let code apply the
threshold. A batch may contain several independent decisions, so one Jev request can settle more
than one question. The named policies are shortcuts, not a whitelist.

This is also how advisory, review, planning, and summarization tasks are routed: the agent
enumerates the candidate recommendations, findings, steps, or content units, asks one decision per
unit, and writes the artifact from the returned values. Jev does not write the artifact.

```json
{
  "state": "Goal: ship the parser fix. Tests pass. Two candidate next steps.",
  "policy": "generic",
  "facts": {
    "decisions": [
      {
        "kind": "choice",
        "id": "nextStep",
        "instructions": "Choose the next step.",
        "criteria": { "edit": "The fix is incomplete.", "test": "Run the full suite.", "stop": "Done." },
        "fallback": "stop"
      },
      {
        "kind": "noul",
        "id": "inScope",
        "instructions": "The change stays within the user's stated scope.",
        "fallback": false
      }
    ]
  }
}
```

A `choice` decision applies at confidence 0.7 or higher, otherwise code returns `fallback`. A `noul`
decision returns `true` at probability 0.75 or higher, `false` at 0.25 or lower, and `fallback` in
the middle band. Both thresholds can be overridden per decision. `decision.value` maps each id to its
result, and `decision.audit` keeps the answer, confidence or probability, threshold, and reason.

Fail-open behavior is the same as the named policies: a missing key, timeout, or malformed response
yields the declared fallback for every decision. An unknown option or missing answer falls back only
for that decision, while the rest of the batch still applies.

## Privacy and cache

- The client redacts credential-shaped strings before the state leaves the process. Redaction is a
  regex guard, not a guarantee. Do not send secrets on purpose.
- Only the minimum state needed for the judgment should be sent.
- Pruning changes the prompt prefix and can invalidate the provider prompt cache. Measure cost per
  completed task, not token reduction alone.
- Pin the Jev model version and recalibrate thresholds when it changes.

## Verification

`scripts/verify.sh` starts a local fake Jev endpoint and runs `scripts/verify.ts`. The script drives
the real MCP stdio surface through the MCP client and exercises the OpenCode permission policy. Each
checked surface prints a line, and any failed assertion exits nonzero.

```sh
npm test
npm run typecheck
npm run verify
```

## Skill eval

`npm run eval:skill` runs the cases in `evals/cases.json` through the installed OpenCode
CLI, then has a judge model score each proposed call and applied result. It needs OpenCode auth and
makes live model calls, so it stays separate from `npm test`.

Use `npm run eval:skill -- --dry-run` to print the actor and judge prompts, `--case <id>` for one
case, and `EVAL_MODEL` / `EVAL_JUDGE_MODEL` to change models. `--skill <path>` evaluates a different
copy, so a change to the skill can be compared against the checked-in version. The default pass
threshold is 80%.

## Layout

- `src/jev.ts` owns config parsing, redaction, transport, timeout, response validation, and fail-open.
- `src/policies.ts` owns pure question builders, threshold logic, and the generic policy for every
  bounded decision.
- `src/decide.ts` joins the boundary and the policies for both tool surfaces.
- `src/mcp.ts` exposes `jev_decide` over MCP stdio.
- `src/opencode.ts` registers the OpenCode V2 tool and permission hook.
- `SKILL.md` and `POLICIES.md` are the agent skill and its policy reference.
- `paseo-plugin/` injects the MCP server and environment into Paseo-launched agents.
- `evals/cases.json` holds the skill eval cases.
- `scripts/eval-skill.ts` runs the actor and judge models over those cases.
- `scripts/fake-jev.ts` is the deterministic fake endpoint used by tests and verification.
