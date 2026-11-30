import type { Dispatch } from "@nubstack/core";
import {
  createCommandRunnerExecutor,
  makeVaultStoreMcpLayer,
  pollAndExecuteOnce,
  registerLocalRunner,
  runRunnerDaemonLoop,
  type LocalRunnerConfig,
  type LocalRunnerKindAlias,
  type RunnerTaskExecutor,
} from "@nubstack/mcp";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import {
  ensureNodeIdentity,
  resolveDataDir,
  splitCsv,
  withVaultStore,
} from "../vault-context.ts";

function parseRunnerKind(raw: string | undefined): LocalRunnerKindAlias {
  switch ((raw ?? "claude-code").toLowerCase()) {
    case "codex":
      return "codex";
    case "eliza":
      return "eliza";
    case "openclaw":
      return "openclaw";
    case "hermes":
      return "hermes";
    case "custom":
      return "custom";
    default:
      return "claude-code";
  }
}

function mapDispatchKindToAlias(kind: Dispatch.RunnerKind): LocalRunnerKindAlias {
  switch (kind) {
    case "RunnerClaudeCode":
      return "claude-code";
    case "RunnerCodex":
      return "codex";
    case "RunnerEliza":
      return "eliza";
    case "RunnerOpenClaw":
      return "openclaw";
    case "RunnerHermes":
      return "hermes";
  }
}

export const runnerCommand = defineCommand({
  name: "runner",
  summary: "Register and operate local cross-device runners (claude-code, codex, eliza, custom)",
  usage: "pnpm cli runner <list|register|enable|disable|run-once|start> [options] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    id: { kind: "string", description: "Runner ID (e.g. claude-mac)" },
    kind: { kind: "string", description: "Runner kind: claude-code, codex, eliza, openclaw, hermes, custom" },
    workspaces: { kind: "string", short: "w", description: "Allowed workspace paths CSV" },
    command: { kind: "string", description: "Custom command binary for execution" },
    interval: { kind: "string", description: "Daemon poll interval in ms (default 1000)" },
    "max-ticks": { kind: "string", description: "Max poll iterations for start loop (default 1)" },
    "echo-output": { kind: "string", description: "Optional deterministic executor output for smoke/test runs" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "list").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const meta = await ensureNodeIdentity(dataDir);

    return withVaultStore(dataDir, async (store) => {
      const layer = makeVaultStoreMcpLayer(store);
      switch (action) {
        case "list": {
          const state = await Effect.runPromise(store.dispatchMachine.get());
          return {
            ok: true,
            data: { runners: state.runners },
            lines: state.runners.map(
              (r) => `  ${r.runnerId}  kind:${r.kind}  enabled:${String(r.enabled)}  workspaces:${r.allowedWorkspaces.join(",")}`,
            ),
          };
        }
        case "register": {
          const runnerId = flags.id ?? positionals[1];
          const workspaces = splitCsv(flags.workspaces);
          if (!runnerId || workspaces.length === 0) {
            return {
              ok: false,
              message: "Provide --id <runnerId> --workspaces <csv>",
              exitCode: 2,
            };
          }
          const config: LocalRunnerConfig = {
            runnerId,
            deviceDid: meta.identity.did,
            kind: parseRunnerKind(flags.kind),
            allowedWorkspaces: workspaces,
            ...(flags.command ? { command: flags.command } : {}),
          };
          const runner = await Effect.runPromise(Effect.provide(registerLocalRunner(config), layer));
          return {
            ok: true,
            data: { runner },
            lines: [`Registered runner ${runner.runnerId} (${runner.kind}) on ${runner.deviceDid}`],
          };
        }
        case "enable":
        case "disable": {
          const runnerId = flags.id ?? positionals[1];
          if (!runnerId) {
            return { ok: false, message: "Provide --id <runnerId>", exitCode: 2 };
          }
          const isEnabled = action === "enable";
          const next = await Effect.runPromise(store.dispatchMachine.send({ type: "setRunnerEnabled", runnerId, isEnabled }));
          return {
            ok: true,
            data: { runnerId, enabled: isEnabled, runners: next.runners },
            lines: [`Runner ${runnerId} ${isEnabled ? "enabled" : "disabled"}`],
          };
        }
        case "run-once":
        case "start": {
          const runnerId = flags.id ?? positionals[1];
          if (!runnerId) {
            return { ok: false, message: "Provide --id <runnerId>", exitCode: 2 };
          }
          const state = await Effect.runPromise(store.dispatchMachine.get());
          const existing = state.runners.find((r) => r.runnerId === runnerId);
          if (!existing) {
            return { ok: false, message: `Runner "${runnerId}" is not registered`, exitCode: 1 };
          }
          const config: LocalRunnerConfig = {
            runnerId,
            deviceDid: existing.deviceDid,
            kind: flags.kind ? parseRunnerKind(flags.kind) : mapDispatchKindToAlias(existing.kind),
            allowedWorkspaces: existing.allowedWorkspaces,
            ...(flags.command ? { command: flags.command } : {}),
          };
          const executor: RunnerTaskExecutor = flags["echo-output"] !== undefined
            ? (execCtx) => Effect.succeed({
                ok: true,
                output: `${flags["echo-output"]} [workspace=${execCtx.workspace} prompt=${execCtx.prompt}]`,
              })
            : createCommandRunnerExecutor(config);

          if (action === "run-once") {
            const outcome = await Effect.runPromise(Effect.provide(pollAndExecuteOnce(config, executor), layer));
            await Effect.runPromise(store.syncMarkdownMirror());
            return {
              ok: true,
              data: outcome,
              lines: [
                outcome.claimed
                  ? `Runner ${runnerId} processed ${outcome.taskId ?? ""} -> ${outcome.status ?? ""}`
                  : `Runner ${runnerId} found no claimable tasks`,
              ],
            };
          }

          const intervalMs = flags.interval ? Number.parseInt(flags.interval, 10) || 1000 : 1000;
          const maxIterations = flags["max-ticks"] ? Number.parseInt(flags["max-ticks"], 10) || 1 : 1;
          const outcomes = await Effect.runPromise(
            Effect.provide(runRunnerDaemonLoop(config, executor, { pollIntervalMs: intervalMs, maxIterations }), layer),
          );
          await Effect.runPromise(store.syncMarkdownMirror());
          return {
            ok: true,
            data: { runnerId, processed: outcomes.length, outcomes },
            lines: [`Runner ${runnerId} processed ${String(outcomes.length)} task(s)`],
          };
        }
        default:
          return {
            ok: false,
            message: `Unknown runner action "${action}". Use list, register, enable, disable, run-once, or start.`,
            exitCode: 2,
          };
      }
    });
  },
});
