import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, withVaultStore } from "../vault-context.ts";

export const auditCommand = defineCommand({
  name: "audit",
  summary: "Inspect append-only Policy, Dispatch, and Storage audit logs",
  usage: "nubstack audit [--kind <all|policy|dispatch|storage>] [--limit <n>] [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    kind: { kind: "string", short: "k", description: "Log filter: all, policy, dispatch, or storage" },
    limit: { kind: "string", short: "l", description: "Max rows per log (default 50)" },
  },
  run: async ({ flags }, ctx) => {
    const kind = (flags.kind ?? "all").toLowerCase();
    const limit = flags.limit ? Math.max(1, Number.parseInt(flags.limit, 10) || 50) : 50;
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withVaultStore(dataDir, async (store) => {
      const policyState = await Effect.runPromise(store.policyMachine.get());
      const dispatchState = await Effect.runPromise(store.dispatchMachine.get());
      const storageAudit = await Effect.runPromise(store.listAuditLog(limit));

      const policyAudit = policyState.auditLog.slice(-limit);
      const dispatchAudit = dispatchState.auditLog.slice(-limit);

      const data = {
        ...(kind === "all" || kind === "policy" ? { policyAudit } : {}),
        ...(kind === "all" || kind === "dispatch" ? { dispatchAudit } : {}),
        ...(kind === "all" || kind === "storage" ? { storageAudit } : {}),
      };
      return {
        ok: true,
        data,
        lines: [
          `Audit counts: policy=${String(policyAudit.length)} dispatch=${String(dispatchAudit.length)} storage=${String(storageAudit.length)}`,
        ],
      };
    });
  },
});
