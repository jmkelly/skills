---
name: jev-decisions
description: Use before every decision. Gather the facts, bound the options or state one proposition, call jev_decide, apply the typed answer, then write the artifact. Covers implementation, scope, review, and planning.
---

# Jev decisions

Jev is a System One decision model: it returns typed answers and calibrated probabilities.
The agent owns the bounds and the artifact; Jev owns the selection.

## Run the loop

1. **Gather the facts.** The current goal, the constraints, the candidate content, and how the last
   turn ended. Send the minimum state, never the whole transcript.
2. **Bound the decision.** Enumerate every allowed option, including do nothing, ask the human, stop,
   and the safe option. Write one criterion per option. For a yes/no call, state one proposition.
   Name the fallback: the outcome you want when Jev is missing, uncertain, or returns an option you
   did not supply.
3. **Call `jev_decide`.** Do it before committing to a decision that no explicit rule already fixes.
   Use `generic` unless a named policy matches exactly. Batch every independent decision due at this
   point into one call.
4. **Apply the answer.** Read `decision.value`. Each `decision.audit` entry carries that decision's
   threshold, answer, and reason. For `generic`, `decision.applied` is true only when every decision
   cleared its threshold, so on a partial batch apply the cleared values and the declared fallback
   for the rest, and say which fallback applied and why.
5. **Write the artifact.** The code, plan, review, or explanation is yours.

Done when every decision in the batch has an applied value or a reported fallback, and the artifact
reflects them.

## Bound open-ended work

Planning, review, advice, summarization, and debugging are agent work that contains decisions. Break
the work into units, ask one decision per unit, and write the artifact from the returned values.

- **Advice:** one `choice` per candidate recommendation: `recommend`, `avoid`, `conditional`.
- **Review:** one `choice` per finding: `block`, `fix`, `nit`, `ignore`.
- **Planning:** one `choice` per candidate step: `now`, `later`, `drop`.
- **Summaries:** one `keep`/`drop` choice per content unit.
- **Debugging:** one `choice` per hypothesis: `test now`, `test later`, `discard`.

Every candidate unit gets a decision; a unit you skip is a decision you kept to yourself.

## Bounds that work

- **Distinguishable criteria.** If one criterion could describe two options, the choice is ambiguous;
  rewrite or split it.
- **Fallback first.** A `choice` fallback must be one of its criteria keys; a `noul` fallback is
  `true` or `false`.
- **Thresholds belong to code.** The client applies them and records the result in `decision.audit`.
  Override a generic decision's `apply`, `yes`, or `no` only when a wrong answer is much more costly
  in one direction.
- **Bounds before call.** If you cannot list the options, the analysis is not finished.

## Policies

| Policy | Choose it when | You get |
| --- | --- | --- |
| `generic` | The default path for every decision that does not exactly match a named policy. | one value per decision |
| `contextKeep` | Old messages or tool results may no longer matter. | `kept`, `truncated`, `dropped` |
| `routeModel` | A task could run on a cheaper or stronger profile. | one `profile` |
| `safetyGate` | A command, write, network call, or permission request may be risky. | `allow`, `ask`, or `deny` |
| `shouldContinue` | After a turn, it is unclear whether to stop, continue, or ask the human. | `done`, `continue`, or `escalate` |
| `none` | You already hold raw typed questions and want the answers unwrapped. | `answers` |

A named policy is a shortcut for a recurring decision, not a whitelist; `generic` takes every other
decision. Payload fields, thresholds, and worked examples for each policy are in
[POLICIES.md](POLICIES.md); read the section for the policy you chose.

## Tool contract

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
        "criteria": { "edit": "The fix is incomplete.", "test": "Run the full suite.", "stop": "The task is done." },
        "fallback": "stop"
      }
    ]
  }
}
```

The response carries `answers`, plus `decision.value` and a per-decision `decision.audit` (trimmed
here):

```json
{
  "ok": true,
  "failOpen": false,
  "answers": { "nextStep": { "type": "choice", "choice": "test", "confidence": 0.88 } },
  "decision": {
    "applied": true,
    "value": { "nextStep": "test" },
    "audit": [{ "id": "nextStep", "kind": "choice", "threshold": 0.7, "choice": "test", "confidence": 0.88, "value": "test", "applied": true, "reason": "high_confidence" }]
  }
}
```

`state` is the minimum the judgment needs. The client redacts credential-shaped strings before the
request leaves the process; redaction is a regex guard, not a guarantee, so keep secrets out of
`state`.

## Fail open

`failOpen: true` means the client could not get a usable answer. The response still carries the
conservative `decision`, built from the declared fallbacks. A missing key, timeout, transport error,
malformed answer, or oversized state sets it.

Use the conservative decision. When no decision is present, keep the context, use the default
profile, ask the human, or escalate. A safety-gate failure leaves the action with the human.

An unknown option or a missing answer keeps `failOpen: false` and falls back inside the policy for
that decision. Per-policy fallbacks are in [POLICIES.md](POLICIES.md).

## Privacy and cost

- Pin the Jev model version and recalibrate thresholds when it changes.
- Pruning changes the prompt prefix and can invalidate the prompt cache. Measure cost per completed
  task, not token reduction alone.

## Non-goals

- No summarization, text generation, or chat. Those are agent work.
- No unenumerated options. Every value is one you supplied.
- No state over 24,000 characters.
- No override of an explicit rule. If a rule fixes the answer, apply the rule.
