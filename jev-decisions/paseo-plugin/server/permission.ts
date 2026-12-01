import type { AgentPermissionRequest, AgentPermissionResponse } from "@getpaseo/protocol/agent-types";
import type { DecideResponse } from "./core/decide.ts";
import { RISKY_ACTION_PATTERN } from "./core/policies.ts";
import type { DecideInput } from "./core/tool-schema.ts";
import type { SafetyGateMode } from "./core/types.ts";

export type GateDecide = (input: DecideInput) => Promise<DecideResponse>;

export function permissionAction(request: AgentPermissionRequest): string {
  const input = request.input ? JSON.stringify(request.input) : "";
  return [`${request.name} ${request.title ?? ""}`.trim(), request.description ?? "", input].filter(Boolean).join(" ");
}

export function isRiskyToolRequest(request: AgentPermissionRequest): boolean {
  if (request.kind !== "tool") return false;
  if (request.metadata?.destructive === true) return true;
  return RISKY_ACTION_PATTERN.test(permissionAction(request));
}

export async function gatePermission(
  request: AgentPermissionRequest,
  decideFn: GateDecide,
  mode: SafetyGateMode = "ask",
): Promise<AgentPermissionResponse | undefined> {
  if (mode === "off" || !isRiskyToolRequest(request)) return undefined;
  try {
    const action = permissionAction(request);
    const response = await decideFn({
      state: action,
      policy: "safetyGate",
      facts: { action, reversible: request.metadata?.reversible === true },
    });
    if (!response.ok || !response.decision) return undefined;
    const effect = (response.decision.value as { effect?: string }).effect;
    if (effect !== "deny") return undefined;
    return {
      behavior: "deny",
      message: `Jev safety gate denied this action (${response.decision.reason}).`,
    };
  } catch {
    return undefined;
  }
}
