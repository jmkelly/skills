import { Plugin } from "@opencode/plugin";
import { decide, type DecideResponse } from "./decide.ts";
import { createJevClient, parseConfig } from "./jev.ts";
import { RISKY_ACTION_PATTERN } from "./policies.ts";
import { decideInputJsonSchema, decideInputSchema, TOOL_DESCRIPTION, type DecideInput } from "./tool-schema.ts";
import type { SafetyGateMode } from "./types.ts";

export type PermissionEffect = "allow" | "ask" | "deny";

export type PermissionEventLike = {
  readonly action: string;
  readonly resources: readonly string[];
  readonly metadata?: Record<string, unknown>;
  effect: PermissionEffect;
  message?: string;
};

export type DecideFn = (input: DecideInput) => Promise<DecideResponse>;

const PLUGIN_ID = "jev-decisions";

function permissionFacts(event: PermissionEventLike): DecideInput["facts"] {
  const metadata = event.metadata ?? {};
  const action = event.resources.length > 0 ? `${event.action} ${event.resources.join(" ")}` : event.action;
  return {
    action,
    reversible: metadata.reversible === true,
    destructive: metadata.destructive === true,
  };
}

function permissionState(event: PermissionEventLike): string {
  return JSON.stringify({
    action: event.action,
    resources: event.resources,
    metadata: event.metadata ?? {},
  });
}

export function shouldEvaluatePermission(
  event: PermissionEventLike,
  mode: SafetyGateMode = "ask",
): boolean {
  if (mode === "off") return false;
  if (/jev[-_]decide/i.test(event.action)) return false;
  if (event.metadata?.destructive === true) return true;
  if (event.effect === "ask") return true;
  return RISKY_ACTION_PATTERN.test(`${event.action} ${event.resources.join(" ")}`);
}

export async function evaluatePermission(
  event: PermissionEventLike,
  decideFn: DecideFn,
  mode: SafetyGateMode = "ask",
): Promise<PermissionEventLike> {
  if (!shouldEvaluatePermission(event, mode)) return event;
  try {
    const response = await decideFn({
      state: permissionState(event),
      policy: "safetyGate",
      facts: permissionFacts(event),
    });
    if (!response.ok || !response.decision) return event;

    const effect = (response.decision.value as { effect?: PermissionEffect }).effect;
    if (!effect) return event;

    if (effect === "deny") {
      event.effect = "deny";
      event.message = `Jev safety gate denied this action (${response.decision.reason}).`;
      return event;
    }
    if (mode === "deny") return event;
    if (effect === "ask") {
      event.effect = "ask";
      event.message = `Jev safety gate is not confident enough to decide (${response.decision.reason}).`;
      return event;
    }
    if (event.metadata?.destructive === true) {
      event.effect = "ask";
      event.message = "Jev safety gate will not auto-allow a declared destructive action.";
      return event;
    }
    event.effect = "allow";
    return event;
  } catch {
    return event;
  }
}

export function createPermissionHook(decideFn: DecideFn, mode: SafetyGateMode = "ask") {
  return async (event: PermissionEventLike): Promise<void> => {
    await evaluatePermission(event, decideFn, mode);
  };
}

export const plugin = Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const client = createJevClient(parseConfig());

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "jev_decide",
        description: TOOL_DESCRIPTION,
        input: decideInputJsonSchema,
        execute: async (input, context) => {
          const parsed = decideInputSchema.safeParse(input);
          if (!parsed.success) {
            return {
              content: JSON.stringify({
                ok: false,
                failOpen: true,
                policy: "none",
                answers: {},
                error: { reason: "invalid_request", message: parsed.error.message },
              }),
            };
          }
          const response = await decide(parsed.data, client, { signal: context.signal });
          return { content: JSON.stringify(response), metadata: { ok: response.ok, policy: response.policy } };
        },
      });
    });

    const mode = client.config.safetyGate ?? "off";
    if (mode !== "off") {
      await ctx.permission.hook("evaluate", async (event) => {
        await evaluatePermission(event, (input) => decide(input, client), mode);
      });
    }
  },
});

export default plugin;
