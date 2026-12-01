import {
  ingestAntigravity,
  ingestClaudeCode,
  ingestCodex,
  ingestDiscord,
  ingestEmail,
  ingestImessage,
  ingestLocalFiles,
  ingestTelegram,
  type NormalizedIngestBatch,
} from "@nubstack/connectors";
import type { VaultStoreHandle } from "@nubstack/storage";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import {
  applyConnectorBatchToStore,
  resolveDataDir,
  withVaultStore,
  type AppliedBatchSummary,
} from "../vault-context.ts";

const SUPPORTED_SOURCES = [
  "files",
  "antigravity",
  "codex",
  "claude-code",
  "imessage",
  "discord",
  "telegram",
  "email",
  "all",
] as const;

export type SupportedSource = (typeof SUPPORTED_SOURCES)[number];
export type ConcreteIngestSource = Exclude<SupportedSource, "all">;

export function isSupportedSource(value: string): value is SupportedSource {
  return (SUPPORTED_SOURCES as readonly string[]).includes(value);
}

export function expandIngestSources(rawSources: readonly string[]): readonly ConcreteIngestSource[] {
  const expanded: ConcreteIngestSource[] = [];
  for (const raw of rawSources) {
    const normalized = raw.trim().toLowerCase();
    if (!isSupportedSource(normalized)) {
      continue;
    }
    const list: readonly ConcreteIngestSource[] = normalized === "all"
      ? ["files", "antigravity", "codex", "claude-code", "imessage", "discord", "telegram", "email"]
      : [normalized];
    for (const item of list) {
      if (!expanded.includes(item)) {
        expanded.push(item);
      }
    }
  }
  return expanded;
}

function canonicalSourceId(source: ConcreteIngestSource): string {
  return source === "files" ? "local-files" : source;
}

async function pollSingleSource(
  source: ConcreteIngestSource,
  cursor: number,
  targetPath: string | undefined,
): Promise<NormalizedIngestBatch> {
  switch (source) {
    case "files":
      return Effect.runPromise(
        ingestLocalFiles(
          { roots: targetPath ? [targetPath] : [] },
          { cursor },
        ),
      );
    case "antigravity":
      return Effect.runPromise(
        ingestAntigravity(
          targetPath ? { brainDir: targetPath } : {},
          { cursor },
        ),
      );
    case "codex":
      return Effect.runPromise(
        ingestCodex(
          targetPath ? { sessionsDir: targetPath } : {},
          { cursor },
        ),
      );
    case "claude-code":
      return Effect.runPromise(
        ingestClaudeCode(
          targetPath ? { projectsDir: targetPath } : {},
          { cursor },
        ),
      );
    case "imessage":
      return Effect.runPromise(
        ingestImessage(
          targetPath ? { dbPath: targetPath } : {},
          { cursor },
        ),
      );
    case "discord":
      return Effect.runPromise(
        ingestDiscord(
          targetPath ? { exportPaths: [targetPath] } : {},
          { cursor },
        ),
      );
    case "telegram":
      return Effect.runPromise(
        ingestTelegram(
          targetPath ? { exportPaths: [targetPath] } : {},
          { cursor },
        ),
      );
    case "email":
      return Effect.runPromise(
        ingestEmail(
          targetPath ? { paths: [targetPath] } : {},
          { cursor },
        ),
      );
  }
}

export async function runIngestPass(
  store: VaultStoreHandle,
  sourcesToRun: readonly ConcreteIngestSource[],
  targetPath?: string,
): Promise<readonly AppliedBatchSummary[]> {
  const summaries: AppliedBatchSummary[] = [];
  for (const src of sourcesToRun) {
    const cursor = await Effect.runPromise(store.getCursor(canonicalSourceId(src)));
    const batch = await pollSingleSource(src, cursor, targetPath);
    const applied = await applyConnectorBatchToStore(store, batch);
    summaries.push(applied);
  }
  if (summaries.some((s) => s.itemsIngested > 0 || s.blobsStored > 0)) {
    await Effect.runPromise(store.syncMarkdownMirror());
  }
  return summaries;
}

export const ingestCommand = defineCommand({
  name: "ingest",
  summary: "Run read-only local connectors with monotonic cursors and SHA-256 deduplication",
  usage: "pnpm cli ingest --source <files|antigravity|codex|claude-code|imessage|discord|telegram|email|all> [--path <dir|file>] [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    source: { kind: "string", short: "s", description: "Connector source name or all" },
    path: { kind: "string", short: "p", description: "Source directory, file, or SQLite path" },
  },
  run: async ({ flags }, ctx) => {
    const sourceRaw = (flags.source ?? "files").toLowerCase();
    if (!isSupportedSource(sourceRaw)) {
      return {
        ok: false,
        message: `Unsupported source "${sourceRaw}". Supported: ${SUPPORTED_SOURCES.join(", ")}.`,
        exitCode: 2,
      };
    }
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const sourcesToRun = expandIngestSources([sourceRaw]);

    const results = await withVaultStore(dataDir, async (store) => {
      const summaries = await runIngestPass(store, sourcesToRun, flags.path);
      if (summaries.every((s) => s.itemsIngested === 0 && s.blobsStored === 0)) {
        await Effect.runPromise(store.syncMarkdownMirror());
      }
      return summaries;
    });

    const totalItems = results.reduce((sum, item) => sum + item.itemsIngested, 0);
    const totalBlobs = results.reduce((sum, item) => sum + item.blobsStored, 0);
    return {
      ok: true,
      data: {
        dataDir,
        totalItemsIngested: totalItems,
        totalBlobsStored: totalBlobs,
        sources: results,
      },
      lines: [
        `Ingested ${String(totalItems)} item(s) and ${String(totalBlobs)} blob(s) across ${String(results.length)} source(s):`,
        ...results.map(
          (r) => `  ${r.sourceId}: items=${String(r.itemsIngested)} blobs=${String(r.blobsStored)} cursor=${String(r.nextCursor)}`,
        ),
      ],
    };
  },
});
