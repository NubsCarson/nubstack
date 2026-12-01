import { Dispatch } from "@nubstack/core";
import { executeMcpTool, makeVaultStoreMcpLayer } from "@nubstack/mcp";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, withVaultStore } from "../vault-context.ts";

export const dispatchCommand = defineCommand({
  name: "dispatch",
  summary: "Cross-device agent task dispatch mailbox (list, send, approve, status, cancel)",
  usage: "nubstack dispatch <list|send|approve|status|cancel> [options] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    task: { kind: "string", short: "t", description: "Task ID" },
    grant: { kind: "string", short: "g", description: "Caller grant ID (default grant-local-owner)" },
    runner: { kind: "string", short: "r", description: "Target runner ID (e.g. claude-mac)" },
    workspace: { kind: "string", short: "w", description: "Allowed workspace path" },
    prompt: { kind: "string", short: "p", description: "Prompt text to dispatch" },
    "idempotency-key": { kind: "string", description: "Unique idempotency key" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "list").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withVaultStore(dataDir, async (store) => {
      const layer = makeVaultStoreMcpLayer(store);
      const grantId = flags.grant ?? "grant-local-owner";

      switch (action) {
        case "list": {
          const state = await Effect.runPromise(store.dispatchMachine.get());
          return {
            ok: true,
            data: { posture: state.posture, tasks: state.tasks },
            lines: state.tasks.map(
              (t) => `  ${t.taskId}  runner:${t.targetRunnerId}  status:${t.status}  gen:${String(t.claimGeneration)}`,
            ),
          };
        }
        case "send": {
          const targetRunnerId = flags.runner;
          const workspace = flags.workspace;
          const prompt = flags.prompt ?? positionals.slice(1).join(" ").trim();
          const idempotencyKey = flags["idempotency-key"] ?? `cli-${String(Date.now())}`;
          if (!targetRunnerId || !workspace || prompt.length === 0) {
            return {
              ok: false,
              message: "Provide --runner <id> --workspace <path> --prompt <text>",
              exitCode: 2,
            };
          }
          const result = await Effect.runPromise(
            Effect.provide(
              executeMcpTool(
                { grantId, actorId: "local-cli", humanConfirmed: true },
                "agent_dispatch",
                {
                  ...(flags.task ? { taskId: flags.task } : {}),
                  targetRunnerId,
                  workspace,
                  prompt,
                  idempotencyKey,
                },
              ),
              layer,
            ),
          );
          const task = (result as { readonly task: Dispatch.DispatchTask }).task;
          return {
            ok: true,
            data: result,
            lines: [`Dispatched ${task.taskId} to ${task.targetRunnerId} (${task.status})`],
          };
        }
        case "approve": {
          const taskId = flags.task ?? positionals[1];
          if (!taskId) {
            return { ok: false, message: "Provide --task <taskId>", exitCode: 2 };
          }
          const next = await Effect.runPromise(store.dispatchMachine.send({ type: "approveTask", taskId }));
          const task = Dispatch.findTask(next.tasks, taskId);
          return {
            ok: true,
            data: { task },
            lines: [`Approved task ${task.taskId} (${task.status})`],
          };
        }
        case "status": {
          const taskId = flags.task ?? positionals[1];
          if (!taskId) {
            return { ok: false, message: "Provide --task <taskId>", exitCode: 2 };
          }
          const result = await Effect.runPromise(
            Effect.provide(
              executeMcpTool(
                { grantId, actorId: "local-cli", humanConfirmed: true },
                "agent_task_status",
                { taskId },
              ),
              layer,
            ),
          );
          const rec = result as { readonly task: Dispatch.DispatchTask; readonly output?: string };
          return {
            ok: true,
            data: result,
            lines: [
              `Task ${rec.task.taskId}: status=${rec.task.status} gen=${String(rec.task.claimGeneration)}`,
              ...(rec.output ? [`output: ${rec.output}`] : []),
            ],
          };
        }
        case "cancel": {
          const taskId = flags.task ?? positionals[1];
          if (!taskId) {
            return { ok: false, message: "Provide --task <taskId>", exitCode: 2 };
          }
          const result = await Effect.runPromise(
            Effect.provide(
              executeMcpTool(
                { grantId, actorId: "local-cli", humanConfirmed: true },
                "agent_cancel_task",
                { taskId },
              ),
              layer,
            ),
          );
          return { ok: true, data: result, lines: [`Cancelled task ${taskId}`] };
        }
        default:
          return {
            ok: false,
            message: `Unknown dispatch action "${action}". Use list, send, approve, status, or cancel.`,
            exitCode: 2,
          };
      }
    });
  },
});
