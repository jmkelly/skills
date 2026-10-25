# Agent Instructions

This directory is the `jev-decisions` package inside the `skills` repository: the agent-facing skill
(`SKILL.md`, `POLICIES.md`), the `jev_decide` MCP server and harness plugins (`src/`,
`paseo-plugin/`, `opencode.plugin.ts`), and the skill eval (`scripts/eval-skill.ts`, `evals/`).

## Commands

```bash
npm install
npm test
npm run typecheck
npm run verify
npm run eval:skill
```

`npm test`, `npm run typecheck`, and `npm run verify` run offline against a deterministic fake Jev
server. `npm run eval:skill` uses the installed OpenCode CLI and makes live model calls; it is not
part of `npm test`.

## Layout

- `src/jev.ts` owns config parsing, redaction, transport, timeout, response validation, and fail-open.
- `src/policies.ts` owns pure question builders and threshold logic.
- `src/decide.ts` joins the boundary and the policies.
- `src/mcp.ts` exposes `jev_decide` over MCP stdio.
- `src/opencode.ts` registers the OpenCode V2 tool and permission hook.
- `SKILL.md` and `POLICIES.md` are the agent skill and its policy reference.
- `paseo-plugin/` injects the MCP server and environment into Paseo-launched agents.
- `evals/cases.json` holds the skill eval cases.
- `scripts/eval-skill.ts` runs the actor and judge models over those cases.

## Boundaries

- Network validation and fail-open behavior stay in `src/jev.ts`.
- Decision policies stay pure in `src/policies.ts`.
- `paseo-plugin/server/core/` is a copy of `src/`. Run `scripts/sync-paseo-core.sh` after changing
  `src/`; a test fails if the copies drift.
- The agent owns the bounds and the artifact; Jev returns typed choices. Do not ask Jev to write
  text, code, plans, reviews, or summaries.

## Non-Interactive Shell Commands

**ALWAYS use non-interactive flags** with file operations to avoid hanging on confirmation prompts.

Shell commands like `cp`, `mv`, and `rm` may be aliased to include `-i` (interactive) mode on some
systems, causing the agent to hang indefinitely waiting for y/n input.

**Use these forms instead:**

```bash
# Force overwrite without prompting
cp -f source dest           # NOT: cp source dest
mv -f source dest           # NOT: mv source dest
rm -f file                  # NOT: rm file

# For recursive operations
rm -rf directory            # NOT: rm -r directory
cp -rf source dest          # NOT: cp -r source dest
```

**Other commands that may prompt:**

- `scp` - use `-o BatchMode=yes` for non-interactive
- `ssh` - use `-o BatchMode=yes` to fail instead of prompting
- `apt-get` - use `-y` flag
- `brew` - use `HOMEBREW_NO_AUTO_UPDATE=1` env var

## Commits

Do not commit or push unless the user asks.
