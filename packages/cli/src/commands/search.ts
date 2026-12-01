import type { Vault } from "@nubstack/core";
import { executeMcpTool, makeVaultStoreMcpLayer } from "@nubstack/mcp";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, splitCsv, withVaultStore } from "../vault-context.ts";

export const searchCommand = defineCommand({
  name: "search",
  summary: "Search unified local memory, files, messages, and coding sessions via FTS5 + Policy firewall",
  usage: "nubstack search <query> [--space <csv>] [--source <csv>] [--kind <csv>] [--person <id>] [--grant <id>] [--limit <n>] [--human-confirmed] [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    space: { kind: "string", description: "Filter spaces CSV (PersonalComms,Dev,Files,Notes,Restricted)" },
    source: { kind: "string", description: "Filter source IDs CSV" },
    kind: { kind: "string", description: "Filter item kinds CSV" },
    person: { kind: "string", description: "Filter by author personId" },
    grant: { kind: "string", short: "g", description: "Evaluate query through Policy grantId" },
    limit: { kind: "string", short: "l", description: "Maximum number of results (default 20)" },
    "human-confirmed": { kind: "boolean", description: "Human confirmation for Paranoid personal comms reads" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const query = positionals.join(" ").trim();
    if (query.length === 0) {
      return { ok: false, message: "Provide a search query: nubstack search <query>", exitCode: 2 };
    }
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const limit = flags.limit ? Math.max(1, Math.min(100, Number.parseInt(flags.limit, 10) || 20)) : 20;
    const spaces = splitCsv(flags.space) as readonly Vault.VaultSpace[];
    const sources = splitCsv(flags.source);
    const kinds = splitCsv(flags.kind) as readonly Vault.ItemKind[];

    const data = await withVaultStore(dataDir, async (store) => {
      if (flags.grant) {
        const layer = makeVaultStoreMcpLayer(store);
        return Effect.runPromise(
          Effect.provide(
            executeMcpTool(
              {
                grantId: flags.grant,
                actorId: "cli-search",
                humanConfirmed: flags["human-confirmed"],
              },
              "vault_search",
              {
                query,
                ...(spaces.length > 0 ? { spaces } : {}),
                ...(sources.length > 0 ? { sources } : {}),
                ...(kinds.length > 0 ? { kinds } : {}),
                ...(flags.person ? { personId: flags.person } : {}),
                limit,
              },
            ),
            layer,
          ),
        );
      }

      const hits = await Effect.runPromise(
        store.search({
          query,
          ...(spaces.length > 0 ? { spaces } : {}),
          ...(sources.length > 0 ? { sources } : {}),
          ...(kinds.length > 0 ? { kinds } : {}),
          ...(flags.person ? { authorPersonId: flags.person } : {}),
          limit,
        }),
      );
      await Effect.runPromise(
        store.appendAudit({
          category: "search",
          actorId: "local-cli",
          action: "vault_search",
          detail: { query, hitCount: hits.length },
        }),
      );
      const policy = await Effect.runPromise(store.policyMachine.get());
      return {
        posture: policy.posture,
        totalReturned: hits.length,
        items: hits.map((hit) => ({
          itemId: hit.item.itemId,
          threadId: hit.item.threadId,
          space: hit.item.space,
          kind: hit.item.kind,
          sourceId: hit.item.sourceId,
          authorPersonId: hit.item.authorPersonId,
          title: hit.item.title,
          snippet: hit.snippet,
          score: hit.score,
          path: hit.item.logicalPath,
        })),
      };
    });

    const record = data as { readonly items?: readonly { readonly title?: string; readonly space?: string; readonly sourceId?: string }[] };
    const items = record.items ?? [];
    return {
      ok: true,
      data,
      lines: [
        `Found ${String(items.length)} result(s) for "${query}":`,
        ...items.map((item) => `  [${item.space ?? "Vault"}/${item.sourceId ?? "local"}] ${item.title ?? "Untitled"}`),
      ],
    };
  },
});
