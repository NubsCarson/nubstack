import {
  MCP_TOOL_DEFINITIONS,
  describeMcpServer,
  makeVaultStoreMcpLayer,
  startStdioMcpServer,
} from "@nubstack/mcp";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, withVaultStore } from "../vault-context.ts";

export const mcpCommand = defineCommand({
  name: "mcp",
  summary: "Start the local stdio MCP server for Codex, Claude Code, Antigravity, OpenClaw, and Hermes",
  usage: "pnpm cli mcp [--data-dir <dir>] [--grant <grantId>] [--actor <actorId>] [--human-confirmed] [--describe] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    grant: { kind: "string", short: "g", description: "Active grant ID (default grant-local-owner)" },
    actor: { kind: "string", short: "a", description: "Local client actor name (default stdio-agent)" },
    "human-confirmed": { kind: "boolean", description: "Mark local stdio session as human-confirmed" },
    describe: { kind: "boolean", description: "Print MCP server descriptor and tool catalog without starting stdio loop" },
  },
  run: async ({ flags }, ctx) => {
    if (flags.describe) {
      const descriptor = await Effect.runPromise(describeMcpServer("stdio"));
      const tools = MCP_TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description }));
      return {
        ok: true,
        data: { descriptor, toolCount: tools.length, tools },
        lines: [
          `${descriptor.serverName} (${descriptor.transport}, v${descriptor.version}) — ${String(tools.length)} tools:`,
          ...tools.map((t) => `  ${t.name}`),
        ],
      };
    }

    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const grantId = flags.grant ?? "grant-local-owner";
    const actorId = flags.actor ?? "stdio-agent";

    await withVaultStore(dataDir, async (store) => {
      const layer = makeVaultStoreMcpLayer(store);
      const closeStdio = await Effect.runPromise(
        Effect.provide(
          startStdioMcpServer({
            grantId,
            actorId,
            humanConfirmed: flags["human-confirmed"],
          }),
          layer,
        ),
      );
      await new Promise<void>((resolve) => {
        const stop = () => {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
          process.stdin.off("end", stop);
          resolve();
        };
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
        process.stdin.on("end", stop);
      });
      await closeStdio();
    });

    return { ok: true, data: { stopped: true } };
  },
});
