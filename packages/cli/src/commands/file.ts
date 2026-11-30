import fs from "node:fs";
import path from "node:path";
import { slugify, type Vault } from "@nubstack/core";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, withVaultStore } from "../vault-context.ts";

function guessMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".md":
      return "text/markdown";
    case ".json":
      return "application/json";
    case ".txt":
      return "text/plain";
    case ".ts":
    case ".vibe":
    case ".js":
      return "text/plain";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}

export const fileCommand = defineCommand({
  name: "file",
  summary: "Nextcloud-style SHA-256 content-addressed file drop, notes, decisions, and Markdown mirror",
  usage: "pnpm cli file <put|get|list|mirror|pin> [options] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    path: { kind: "string", short: "p", description: "Local file path to store" },
    "logical-path": { kind: "string", description: "Logical vault path" },
    mime: { kind: "string", description: "MIME type override" },
    space: { kind: "string", description: "Vault space (Files, Notes, Dev)" },
    sha256: { kind: "string", description: "SHA-256 hash for get" },
    title: { kind: "string", description: "Title for note or pinned decision" },
    decision: { kind: "string", description: "Decision body for pin" },
    rationale: { kind: "string", description: "Optional rationale for pin" },
    limit: { kind: "string", short: "l", description: "Max blobs to list" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "list").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withVaultStore(dataDir, async (store) => {
      switch (action) {
        case "put": {
          const sourcePath = flags.path ?? positionals[1];
          if (!sourcePath) {
            return { ok: false, message: "Provide a file path: pnpm cli file put <path>", exitCode: 2 };
          }
          const resolved = path.isAbsolute(sourcePath) ? sourcePath : path.resolve(ctx.cwd, sourcePath);
          if (!fs.existsSync(resolved)) {
            return { ok: false, message: `File not found: ${resolved}`, exitCode: 1 };
          }
          const rawBytes = new Uint8Array(fs.readFileSync(resolved));
          const mimeKind = flags.mime ?? guessMime(resolved);
          const logicalPath = flags["logical-path"] ?? path.basename(resolved);
          const space = (flags.space ?? "Files") as Vault.VaultSpace;
          const blob = await Effect.runPromise(store.putBlob({ bytes: rawBytes, mimeKind, logicalPath }));
          const owner = await Effect.runPromise(store.getPerson("local-owner"));
          if (!owner) {
            await Effect.runPromise(store.addPerson({ personId: "local-owner", displayName: "Owner" }));
          }
          const cursor = (await Effect.runPromise(store.getCursor("file-drop"))) + 1;
          const bodyText = mimeKind.startsWith("text/") || mimeKind === "application/json"
            ? Buffer.from(rawBytes).toString("utf8")
            : `[binary ${mimeKind} ${String(rawBytes.length)} bytes]`;
          const item = await Effect.runPromise(
            store.ingestItem({
              itemId: `file-${blob.sha256.slice(0, 16)}`,
              threadId: `files:${logicalPath}`,
              space,
              kind: space === "Notes" ? "NoteItem" : "FileItem",
              sourceId: "file-drop",
              sourceSeq: cursor,
              blobSha256: blob.sha256,
              authorPersonId: "local-owner",
              title: flags.title ?? path.basename(logicalPath),
              body: bodyText,
              logicalPath,
            }),
          );
          await Effect.runPromise(store.advanceCursor("file-drop", cursor));
          await Effect.runPromise(store.syncMarkdownMirror());
          return {
            ok: true,
            data: { blob, item },
            lines: [`Stored ${logicalPath} (sha256: ${blob.sha256}, ${String(blob.byteSize)} bytes)`],
          };
        }
        case "get": {
          const sha256 = flags.sha256 ?? positionals[1];
          if (!sha256) {
            return { ok: false, message: "Provide --sha256 <hash>", exitCode: 2 };
          }
          const payload = await Effect.runPromise(store.getBlob(sha256));
          const textPreview = payload.record.mimeKind.startsWith("text/") || payload.record.mimeKind === "application/json"
            ? Buffer.from(payload.bytes).toString("utf8")
            : undefined;
          return {
            ok: true,
            data: {
              record: payload.record,
              contentBase64: Buffer.from(payload.bytes).toString("base64"),
              ...(textPreview !== undefined ? { contentText: textPreview } : {}),
            },
            lines: [`${payload.record.logicalPath} (${payload.record.sha256}, ${String(payload.record.byteSize)} bytes)`],
          };
        }
        case "list": {
          const limit = flags.limit ? Number.parseInt(flags.limit, 10) || 50 : 50;
          const blobs = await Effect.runPromise(store.listBlobs(limit));
          return {
            ok: true,
            data: { blobs },
            lines: blobs.map((b) => `  ${b.sha256.slice(0, 12)}  ${String(b.byteSize).padStart(8)}B  ${b.mimeKind}  ${b.logicalPath}`),
          };
        }
        case "mirror": {
          const entries = await Effect.runPromise(store.syncMarkdownMirror());
          return {
            ok: true,
            data: { mirrorDir: path.join(dataDir, "mirror"), entries },
            lines: [`Synced ${String(entries.length)} Markdown mirror file(s)`],
          };
        }
        case "pin": {
          const title = flags.title ?? positionals[1];
          const decision = flags.decision ?? positionals.slice(2).join(" ");
          if (!title || !decision) {
            return { ok: false, message: "Provide --title <title> --decision <text>", exitCode: 2 };
          }
          const body = flags.rationale ? `${decision}\n\nRationale: ${flags.rationale}` : decision;
          const decisionId = `dec-${slugify(title).slice(0, 24)}-${String(Date.now())}`;
          const pinned = await Effect.runPromise(store.pinDecision({ decisionId, title, body }));
          return {
            ok: true,
            data: pinned,
            lines: [`Pinned decision "${title}" -> ${pinned.mirrorPath}`],
          };
        }
        default:
          return {
            ok: false,
            message: `Unknown file action "${action}". Use put, get, list, mirror, or pin.`,
            exitCode: 2,
          };
      }
    });
  },
});
