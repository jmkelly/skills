import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { decide } from "./server/core/decide.ts";
import { createJevClient, parseConfig } from "./server/core/jev.ts";
import { injectAgentCreate, injectSessionOpen, pluginPathFromConfig } from "./server/config.ts";
import { gatePermission } from "./server/permission.ts";

const PLUGIN_ID = "jev-decisions";

function defaultMcpEntry(): string {
  const explicit = process.env.JEV_MCP_ENTRY;
  if (explicit) return explicit;
  const home = process.env.PASEO_HOME;
  if (!home) return "";
  try {
    const config = JSON.parse(readFileSync(join(home, "config.json"), "utf8")) as unknown;
    const directory = pluginPathFromConfig(config, PLUGIN_ID);
    return directory ? join(directory, "server/core/mcp.ts") : "";
  } catch {
    return "";
  }
}

export default function contribute(server: PluginServerContext) {
  const mcpEntry = defaultMcpEntry();
  const client = createJevClient(parseConfig());
  if (!mcpEntry) console.error("[jev-decisions] cannot resolve the MCP entry; set JEV_MCP_ENTRY");

  server.before("agent.create", ({ request }) =>
    injectAgentCreate(request, { mcpEntry, command: process.execPath, env: process.env }),
  );
  server.before("agent.session_open", ({ request }) => injectSessionOpen(request, { env: process.env }));

  const mode = client.config.safetyGate ?? "off";
  if (mode !== "off") {
    server.on("agent.permission_requested", async (event, context) => {
      const response = await gatePermission(event.request, (input) => decide(input, client), mode);
      if (!response) return;
      try {
        const agent = context.paseo.agents.ref(event.agent.id);
        await agent.respondToPermission({ requestId: event.request.id, response });
      } catch {
        return;
      }
    });
  }

  return () => {};
}
