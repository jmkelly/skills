import type { PluginBeforeRequests, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import type { McpServerConfig } from "@getpaseo/protocol/agent-types";

export type Environment = Readonly<Record<string, string | undefined>>;

export type InjectionOptions = {
  readonly mcpEntry: string;
  readonly command: string;
  readonly env: Environment;
};

const MCP_NAME = "jev-decide";

export function pluginPathFromConfig(config: unknown, id: string): string | undefined {
  if (!config || typeof config !== "object") return undefined;
  const plugins = (config as { plugins?: unknown }).plugins;
  if (!plugins || typeof plugins !== "object") return undefined;
  const entry = (plugins as Record<string, unknown>)[id];
  if (!entry || typeof entry !== "object") return undefined;
  const path = (entry as { path?: unknown }).path;
  return typeof path === "string" && path.length > 0 ? path : undefined;
}

export function jevEnv(env: Environment): Record<string, string> {
  const provider = env.JEV_PROVIDER?.toLowerCase() === "typesafe" ? "typesafe" : "opencode";
  const values: Record<string, string> = {
    JEV_PROVIDER: provider,
    JEV_MODEL: env.JEV_MODEL ?? (provider === "typesafe" ? "jev-latest" : "jev-1.13"),
  };
  const keyName = provider === "typesafe" ? "TYPESAFE_API_KEY" : "OPENCODE_API_KEY";
  const key = env[keyName];
  if (key) values[keyName] = key;
  for (const name of ["JEV_BASE_URL", "JEV_TIMEOUT_MS", "JEV_MAX_STATE_CHARS", "JEV_SAFETY_GATE"]) {
    const value = env[name];
    if (value) values[name] = value;
  }
  return values;
}

export function injectAgentCreate(
  request: PluginBeforeRequests["agent.create"],
  options: InjectionOptions,
): PluginBeforeRequests["agent.create"] {
  if (request.config.provider !== "opencode" || !options.mcpEntry) return request;
  const server: McpServerConfig = {
    type: "stdio",
    command: options.command,
    args: [options.mcpEntry],
    env: jevEnv(options.env),
  };
  return {
    ...request,
    config: {
      ...request.config,
      mcpServers: { ...request.config.mcpServers, [MCP_NAME]: server },
    },
  };
}

export function injectSessionOpen(
  request: PluginSessionOpenRequest,
  options: Pick<InjectionOptions, "env">,
): PluginSessionOpenRequest {
  if (request.provider !== "opencode") return request;
  return { ...request, env: { ...request.env, ...jevEnv(options.env) } };
}
