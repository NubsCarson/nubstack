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
import { defineCommand } from "../runner.ts";
import {
  applyConnectorBatchToStore,
  resolveDataDir,
  runEffect,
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

type SupportedSource = (typeof SUPPORTED_SOURCES)[number];

function isSupportedSource(value: string): value is SupportedSource {
  return (SUPPORTED_SOURCES as readonly string[]).includes(value);
}

function canonicalSourceId(source: Exclude<SupportedSource, "all">): string {
  return source === "files" ? "local-files" : source;
}

async function pollSingleSource(
  source: Exclude<SupportedSource, "all">,
  cursor: number,
  targetPath: string | undefined,
): Promise<NormalizedIngestBatch> {
  switch (source) {
    case "files":
      return runEffect(
        ingestLocalFiles(
          { roots: targetPath ? [targetPath] : [] },
          { cursor },
        ),
      );
    case "antigravity":
      return runEffect(
        ingestAntigravity(
          targetPath ? { brainDir: targetPath } : {},
          { cursor },
        ),
      );
    case "codex":
      return runEffect(
        ingestCodex(
          targetPath ? { sessionsDir: targetPath } : {},
          { cursor },
        ),
      );
    case "claude-code":
      return runEffect(
        ingestClaudeCode(
          targetPath ? { projectsDir: targetPath } : {},
          { cursor },
        ),
      );
    case "imessage":
      return runEffect(
        ingestImessage(
          targetPath ? { dbPath: targetPath } : {},
          { cursor },
        ),
      );
    case "discord":
      return runEffect(
        ingestDiscord(
          targetPath ? { exportPaths: [targetPath] } : {},
          { cursor },
        ),
      );
    case "telegram":
      return runEffect(
        ingestTelegram(
          targetPath ? { exportPaths: [targetPath] } : {},
          { cursor },
        ),
      );
    case "email":
      return runEffect(
        ingestEmail(
          targetPath ? { paths: [targetPath] } : {},
          { cursor },
        ),
      );
  }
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
    const sourcesToRun: readonly Exclude<SupportedSource, "all">[] = sourceRaw === "all"
      ? ["files", "antigravity", "codex", "claude-code", "imessage", "discord", "telegram", "email"]
      : [sourceRaw];

    const results = await withVaultStore(dataDir, async (store) => {
      const summaries: AppliedBatchSummary[] = [];
      for (const src of sourcesToRun) {
        const cursor = await runEffect(store.getCursor(canonicalSourceId(src)));
        const batch = await pollSingleSource(src, cursor, flags.path);
        const applied = await applyConnectorBatchToStore(store, batch);
        summaries.push(applied);
      }
      await runEffect(store.syncMarkdownMirror());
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
