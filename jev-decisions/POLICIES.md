# Policy reference

Payload fields, thresholds, and fallbacks for each `jev_decide` policy. [SKILL.md](SKILL.md) owns
the loop and the bounds; this file is the detail for the policy you chose.

## generic

Supply one or more independent decisions in `facts.decisions`.

### choice

```json
{
  "kind": "choice",
  "id": "nextStep",
  "instructions": "Choose the next step.",
  "criteria": { "edit": "The fix is incomplete.", "test": "Run the full suite.", "stop": "The task is done." },
  "fallback": "stop",
  "apply": 0.7
}
```

- `criteria` keys are the options. One criterion per option, distinguishable from the rest.
- `fallback` must be one of those keys.
- `apply` defaults to 0.7. At or above it, `value` is Jev's choice; below it, the fallback.

### noul

```json
{
  "kind": "noul",
  "id": "inScope",
  "instructions": "The change stays within the user's stated scope.",
  "fallback": false,
  "yes": 0.75,
  "no": 0.25
}
```

- `value` is `true` at probability `yes` or higher, `false` at `no` or lower, and `fallback` in
  between.
- `yes` must exceed `no`. Both default as shown.

### Apply

`decision.value` maps each id to its value. A decision that cleared its threshold is `applied: true`
in `decision.audit`. A low-confidence, unknown, or missing answer falls back for that decision alone,
so the rest of the batch still applies. `decision.applied` is true only when every decision cleared.

## contextKeep

Ask one choice per candidate in `facts.items`.

```json
{
  "policy": "contextKeep",
  "facts": {
    "items": [
      { "id": "m1", "kind": "message" },
      { "id": "call", "kind": "tool_call", "pairId": "p1" },
      { "id": "result", "kind": "tool_result", "pairId": "p1" }
    ]
  }
}
```

- `kind` is `message`, `tool_call`, or `tool_result`.
- Pin system messages, the newest turns, active file paths, and user constraints in code; Jev sees
  only the rest.
- A `pairId` ties a tool call to its result. They always move together, and the most retentive action
  in the pair wins. An incomplete pair is kept.
- Apply at 0.75 or higher; below that the item is kept.

Result: `kept`, `truncated`, and `dropped` id lists, plus one audit entry per item.

## routeModel

Pass the profiles your runtime supports; the table is configuration.

```json
{
  "policy": "routeModel",
  "facts": {
    "profiles": ["cheap", "standard", "strong", "plan"],
    "defaultProfile": "standard",
    "profileHints": { "cheap": "Mechanical edit.", "plan": "Multi-step design." }
  }
}
```

- `profiles` defaults to `cheap`, `standard`, `strong`, `plan`.
- `profileHints` supplies the criterion for each profile; a missing hint gets a generic one.
- Apply at 0.7 or higher. Below that, an unknown profile, or a missing answer, the result is
  `defaultProfile`, else `standard`, else the first profile.

Result: `profile`.

## safetyGate

```json
{
  "policy": "safetyGate",
  "facts": { "action": "rm -rf build", "reversible": true }
}
```

Three independent noul questions: destructive action, data exfiltration, and scope drift.

- `reversible: true` only for an action you can undo exactly; when in doubt, leave it false.
- `destructive: true` forces `deny` regardless of the answer.

| Risk | Effect |
| --- | --- |
| Destructive or exfiltration at 0.9 or higher | `deny` |
| Scope drift at 0.9 or higher | `ask` |
| Any risk at 0.6 or higher | `ask` |
| Not reversible | `ask` |
| Reversible and every risk below 0.6 | `allow` |

Result: `effect`, plus the three risks and the thresholds in `decision.audit`.

The OpenCode and Paseo permission hooks call this policy automatically only when
`JEV_SAFETY_GATE` is `deny` or `ask`. The default is `off`, so a worker never waits on a gate it
cannot answer. Calling `jev_decide` with `policy: "safetyGate"` still uses the table above.

## shouldContinue

```json
{
  "policy": "shouldContinue",
  "facts": { "lastTurn": "progress" }
}
```

- `lastTurn` is `progress`, `stalled`, `error`, or `done`.
- Apply at 0.7 or higher.
- In the 0.5 to 0.7 band, `continue` stays `continue`; every other choice becomes `escalate`.
- Below 0.5, a missing answer, or an unknown option: `escalate`.

Result: `action` of `done`, `continue`, or `escalate`.

## none

Raw typed questions go in `questions`, keyed by question id.

```json
{
  "policy": "none",
  "questions": {
    "pick": { "type": "choice", "instructions": "Pick one.", "criteria": { "a": "First.", "b": "Second." } }
  }
}
```

- `choice` needs `instructions` and a non-empty `criteria` record.
- `noul` needs `instructions`.
- `score` takes `instructions` and an optional `legend`.

The response carries `answers` only: no `decision` wrapper and no thresholds. Read the typed answer
yourself.

## Fallbacks

| Policy | When Jev is unavailable or the answer is unusable |
| --- | --- |
| `generic` | Each decision's declared fallback |
| `contextKeep` | `keep` |
| `routeModel` | `defaultProfile`, else `standard`, else the first profile |
| `safetyGate` | `ask` |
| `shouldContinue` | `escalate` |
| `none` | No decision; act conservatively |
