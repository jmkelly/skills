#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { fileURLToPath } from "node:url";
import { decide } from "./decide.ts";
import { VERSION } from "./index.ts";
import { createJevClient, parseConfig } from "./jev.ts";
import { decideInputShape, TOOL_DESCRIPTION } from "./tool-schema.ts";

export function buildServer(): McpServer {
  const server = new McpServer({ name: "jev-decision-layer", version: VERSION });
  const client = createJevClient(parseConfig());

  server.registerTool(
    "jev_decide",
    {
      title: "Jev decision",
      description: TOOL_DESCRIPTION,
      inputSchema: decideInputShape,
    },
    async (input) => {
      const response = await decide(input, client);
      return {
        content: [{ type: "text", text: JSON.stringify(response) }],
        isError: false,
      };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = buildServer();
  await server.connect(new StdioServerTransport());
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return process.argv[1] === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  await main();
}
