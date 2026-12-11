import {
  ingestAntigravity,
  ingestClaudeCode,
  ingestCodex,
  ingestDiscord,
  ingestEmail,
  ingestImessage,
  ingestLocalFiles,
  ingestTelegram,
  pollDiscordHistory,
  pollGmailReadOnly,
  pollImapReadOnly,
  pollTelegramUpdates,
  type NormalizedIngestBatch,
} from "@nubstack/connectors";
import type { VaultStoreHandle } from "@nubstack/storage";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import {
  applyConnectorBatchToStore,
  resolveDataDir,
  splitCsv,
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
  "discord-live",
  "telegram-live",
  "gmail-live",
  "imap-live",
  "all",
] as const;

export type SupportedSource = (typeof SUPPORTED_SOURCES)[number];
export type ConcreteIngestSource = Exclude<SupportedSource, "all">;

export interface LivePollerCliOptions {
  readonly credId?: string;
  readonly channels?: readonly string[];
  readonly apiBaseUrl?: string;
  readonly gmailQuery?: string;
  readonly imapHost?: string;
  readonly imapPort?: number;
  readonly imapUser?: string;
  readonly imapTls?: boolean;
  readonly mailbox?: string;
}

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
  store: VaultStoreHandle,
  source: ConcreteIngestSource,
  cursor: number,
  targetPath: string | undefined,
  liveOptions?: LivePollerCliOptions,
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
    case "discord-live":
      return Effect.runPromise(
        pollDiscordHistory(
          {
            secretVault: store,
            credId: liveOptions?.credId ?? "",
            channels: (liveOptions?.channels ?? []).map((channelId) => ({ channelId })),
            ...(liveOptions?.apiBaseUrl ? { apiBaseUrl: liveOptions.apiBaseUrl } : {}),
          },
          { cursor },
        ),
      );
    case "telegram-live":
      return Effect.runPromise(
        pollTelegramUpdates(
          {
            secretVault: store,
            credId: liveOptions?.credId ?? "",
            ...(liveOptions?.apiBaseUrl ? { apiBaseUrl: liveOptions.apiBaseUrl } : {}),
          },
          { cursor },
        ),
      );
    case "gmail-live":
      return Effect.runPromise(
        pollGmailReadOnly(
          {
            secretVault: store,
            credId: liveOptions?.credId ?? "",
            ...(liveOptions?.gmailQuery ? { query: liveOptions.gmailQuery } : {}),
            ...(liveOptions?.apiBaseUrl ? { apiBaseUrl: liveOptions.apiBaseUrl } : {}),
          },
          { cursor },
        ),
      );
    case "imap-live":
      return Effect.runPromise(
        pollImapReadOnly(
          {
            secretVault: store,
            credId: liveOptions?.credId ?? "",
            host: liveOptions?.imapHost ?? "",
            ...(liveOptions?.imapPort !== undefined ? { port: liveOptions.imapPort } : {}),
            ...(liveOptions?.imapTls !== undefined ? { tls: liveOptions.imapTls } : {}),
            ...(liveOptions?.imapUser ? { username: liveOptions.imapUser } : {}),
            ...(liveOptions?.mailbox ? { mailbox: liveOptions.mailbox } : {}),
          },
          { cursor },
        ),
      );
  }
}

export async function runIngestPass(
  store: VaultStoreHandle,
  sourcesToRun: readonly ConcreteIngestSource[],
  targetPath?: string,
  liveOptions?: LivePollerCliOptions,
): Promise<readonly AppliedBatchSummary[]> {
  const summaries: AppliedBatchSummary[] = [];
  for (const src of sourcesToRun) {
    const cursor = await Effect.runPromise(store.getCursor(canonicalSourceId(src)));
    const batch = await pollSingleSource(store, src, cursor, targetPath, liveOptions);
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
  summary: "Run read-only local connectors or SecretVault-backed live read-only pollers with monotonic cursors and SHA-256 deduplication",
  usage: "nubstack ingest --source <files|antigravity|codex|claude-code|imessage|discord|telegram|email|discord-live|telegram-live|gmail-live|imap-live|all> [--path <dir|file>] [--cred-id <id>] [--channels <csv>] [--imap-host <host>] [--imap-port <n>] [--imap-user <user>] [--mailbox <name>] [--gmail-query <q>] [--api-base-url <url>] [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    source: { kind: "string", short: "s", description: "Connector source name or all" },
    path: { kind: "string", short: "p", description: "Source directory, file, or SQLite path" },
    "cred-id": { kind: "string", description: "SecretVault credential ID for strictly read-only live pollers" },
    channels: { kind: "string", description: "CSV of Discord channel IDs for discord-live polling" },
    "api-base-url": { kind: "string", description: "Optional HTTPS (or loopback HTTP) API base URL override for live pollers" },
    "gmail-query": { kind: "string", description: "Optional read-only Gmail search query filter for gmail-live" },
    "imap-host": { kind: "string", description: "IMAP server hostname for imap-live (TLS port 993 by default)" },
    "imap-port": { kind: "string", description: "IMAP server port for imap-live" },
    "imap-user": { kind: "string", description: "Optional IMAP username if SecretVault entry stores raw password" },
    "imap-plain": { kind: "boolean", description: "Disable TLS for loopback-only IMAP testing" },
    mailbox: { kind: "string", description: "IMAP mailbox name for EXAMINE (default INBOX)" },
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
    const isLiveSource =
      sourceRaw === "discord-live" ||
      sourceRaw === "telegram-live" ||
      sourceRaw === "gmail-live" ||
      sourceRaw === "imap-live";
    if (isLiveSource && (!flags["cred-id"] || flags["cred-id"].trim().length === 0)) {
      return {
        ok: false,
        message: `Live read-only poller "${sourceRaw}" requires --cred-id <secretVaultCredId>.`,
        exitCode: 2,
      };
    }
    if (sourceRaw === "imap-live" && (!flags["imap-host"] || flags["imap-host"].trim().length === 0)) {
      return {
        ok: false,
        message: 'Live read-only poller "imap-live" requires --imap-host <hostname>.',
        exitCode: 2,
      };
    }
    const parsedImapPort = flags["imap-port"] !== undefined ? Number.parseInt(flags["imap-port"], 10) : undefined;
    const liveOptions: LivePollerCliOptions = {
      ...(flags["cred-id"] ? { credId: flags["cred-id"].trim() } : {}),
      ...(flags.channels ? { channels: splitCsv(flags.channels) } : {}),
      ...(flags["api-base-url"] ? { apiBaseUrl: flags["api-base-url"].trim() } : {}),
      ...(flags["gmail-query"] ? { gmailQuery: flags["gmail-query"].trim() } : {}),
      ...(flags["imap-host"] ? { imapHost: flags["imap-host"].trim() } : {}),
      ...(parsedImapPort !== undefined && Number.isFinite(parsedImapPort) ? { imapPort: parsedImapPort } : {}),
      ...(flags["imap-user"] ? { imapUser: flags["imap-user"].trim() } : {}),
      ...(flags["imap-plain"] ? { imapTls: false } : {}),
      ...(flags.mailbox ? { mailbox: flags.mailbox.trim() } : {}),
    };

    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const sourcesToRun = expandIngestSources([sourceRaw]);

    const results = await withVaultStore(dataDir, async (store) => {
      const summaries = await runIngestPass(store, sourcesToRun, flags.path, liveOptions);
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
