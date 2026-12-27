import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import {
  createCommandRunnerExecutor,
  makeVaultStoreMcpLayer,
  mapDispatchKindToAlias,
  pollAndExecuteOnce,
  startHttpMcpServer,
  type HttpResponseSpec,
  type LocalRunnerConfig,
  type RawHttpRequest,
} from "@nubstack/mcp";
import { createBlindRelayHandler, type DeltaOperation } from "@nubstack/sync";
import { Effect, Fiber } from "effect";
import { createLiveConsoleApiHandler } from "../console-api.ts";
import { probeRemoteAccess } from "../remote-probe.ts";
import { defineCommand, type CliIo } from "../runner.ts";
import type { RemoteAccessReadiness } from "@nubstack/core";
import {
  generateSelfSignedLanCert,
  loadTlsKeypair,
  resolveTlsPaths,
  type TlsKeypair,
} from "../tls-helper.ts";
import {
  ensureNodeIdentity,
  resolveDataDir,
  splitCsv,
  waitForShutdownSignal,
  withVaultStore,
} from "../vault-context.ts";
import { expandIngestSources, runIngestPass } from "./ingest.ts";
import { parseTrustedRootDids, RELAY_REQUIRED_CAPABILITY, runSyncPass } from "./sync.ts";

async function smokeGet(
  url: string,
  headers?: Readonly<Record<string, string>>,
  caPem?: string,
): Promise<{ readonly ok: boolean; readonly status: number; readonly text: string }> {
  if (caPem === undefined) {
    const res = await fetch(url, headers ? { headers } : undefined);
    return { ok: res.ok, status: res.status, text: await res.text() };
  }
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "GET",
        headers: headers ? { ...headers } : undefined,
        ca: caPem,
        rejectUnauthorized: true,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function contentTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".avif":
      return "image/avif";
    case ".ico":
      return "image/x-icon";
    case ".woff":
      return "font/woff";
    case ".woff2":
      return "font/woff2";
    case ".ttf":
      return "font/ttf";
    case ".pdf":
      return "application/pdf";
    case ".wasm":
      return "application/wasm";
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".json":
      return "application/json; charset=utf-8";
    case ".md":
      return "text/markdown; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".mp4",
  ".webm",
  ".woff",
  ".woff2",
  ".ttf",
  ".pdf",
  ".wasm",
]);

function isBinaryAsset(filePath: string): boolean {
  return BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function tryServeStatic(consoleDir: string | undefined, request: RawHttpRequest): HttpResponseSpec | undefined {
  if (!consoleDir || !fs.existsSync(consoleDir)) {
    return undefined;
  }
  if (request.pathname === "/api" || request.pathname.startsWith("/api/")) {
    return undefined;
  }
  const rel = request.pathname === "/" ? "index.html" : request.pathname.replace(/^\/+/, "");
  const resolvedRoot = path.resolve(consoleDir);
  const candidate = path.resolve(resolvedRoot, rel);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    return undefined;
  }
  const candidateIsFile = fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  if (!candidateIsFile && path.extname(rel) !== "") {
    return undefined;
  }
  const target = candidateIsFile ? candidate : path.join(resolvedRoot, "index.html");
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return undefined;
  }
  const contentType = contentTypeForPath(target);
  if (isBinaryAsset(target)) {
    const stat = fs.statSync(target);
    const rangeHeader = request.headers.range;
    if (rangeHeader && /^bytes=\d+-\d*$/.test(rangeHeader)) {
      const [startStr, endStr] = rangeHeader.replace("bytes=", "").split("-");
      const start = Number.parseInt(startStr ?? "0", 10);
      const end = endStr ? Math.min(Number.parseInt(endStr, 10), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) {
        const chunkLen = end - start + 1;
        const buf = Buffer.alloc(chunkLen);
        const fd = fs.openSync(target, "r");
        try {
          fs.readSync(fd, buf, 0, chunkLen, start);
        } finally {
          fs.closeSync(fd);
        }
        request.response.writeHead(206, {
          "content-type": contentType,
          "content-range": `bytes ${String(start)}-${String(end)}/${String(stat.size)}`,
          "accept-ranges": "bytes",
          "content-length": String(chunkLen),
        });
        request.response.end(buf);
        return { status: 206, handled: true };
      }
    }
    const bytes = fs.readFileSync(target);
    request.response.writeHead(200, {
      "content-type": contentType,
      "accept-ranges": "bytes",
      "content-length": String(bytes.byteLength),
    });
    request.response.end(bytes);
    return { status: 200, handled: true };
  }
  return {
    status: 200,
    headers: { "content-type": contentType },
    body: fs.readFileSync(target, "utf8"),
  };
}

function writeServeBanner(
  io: CliIo,
  url: string,
  port: number,
  tlsKeypair: TlsKeypair | undefined,
  remoteAccess: RemoteAccessReadiness,
  relayEnabled: boolean,
): void {
  io.writeOut(`nubstack server listening on ${url}\n`);
  if (tlsKeypair) {
    io.writeOut(`  TLS cert:      ${tlsKeypair.certPath} (key mode ${tlsKeypair.keyModeOctal})\n`);
    for (const warning of tlsKeypair.warnings) {
      io.writeOut(`  TLS warning:   ${warning}\n`);
    }
  }
  io.writeOut(`  Local Console: ${url}/console (loopback airgap)\n`);
  io.writeOut(`  MCP endpoint:  ${url}/mcp (OAuth 2.1 PKCE S256)\n`);
  io.writeOut(`  Phone MCP URL: ${remoteAccess.urls.recommendedMcpUrl} [${remoteAccess.urls.tier}] (${remoteAccess.readiness})\n`);
  if (!remoteAccess.phoneReachable) {
    io.writeOut(`  Remote setup:  run \`nubstack remote setup --port ${String(port)}\` for Tailscale HTTPS from anywhere\n`);
  }
  if (remoteAccess.sleep.status === "sleep-risk") {
    io.writeOut(`  Sleep guard:   ${remoteAccess.sleep.hint}\n`);
  }
  io.writeOut(`  Console API:   ${url}/api/console/snapshot\n`);
  io.writeOut(`  Agent skill:   ${url}/SKILL.md\n`);
  if (relayEnabled) {
    io.writeOut(`  Blind relay:  ${url}/capsules\n`);
  }
}

export const serveCommand = defineCommand({
  name: "serve",
  summary: "Start the nubstack local daemon (OAuth 2.1 Streamable HTTP/HTTPS /mcp, Live Console API, /SKILL.md, optional blind E2EE relay, and --watch autopilot)",
  usage: "nubstack serve [--data-dir <dir>] [--host <host>] [--port <port>] [--issuer <url>] [--tls] [--tls-cert <path>] [--tls-key <path>] [--tls-self-signed] [--relay] [--trusted-roots <csv>] [--watch] [--watch-sources <csv>] [--watch-path <dir>] [--poll-ms <ms>] [--sync-relay <url>] [--runner <id>] [--console-dir <dir>] [--smoke] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    host: { kind: "string", description: "Bind address (default 127.0.0.1)" },
    port: { kind: "string", short: "p", description: "HTTP/HTTPS port (default 4180; 0 for ephemeral)" },
    issuer: { kind: "string", description: "Public OAuth issuer URL (e.g. Tailscale/Cloudflare Tunnel URL)" },
    tls: { kind: "boolean", description: "Serve HTTPS using TLS cert/key from <data-dir>/tls/ or --tls-cert/--tls-key" },
    "tls-cert": { kind: "string", description: "Path to PEM TLS certificate (implies --tls)" },
    "tls-key": { kind: "string", description: "Path to PEM TLS private key with 0600 permissions (implies --tls)" },
    "tls-self-signed": { kind: "boolean", description: "Auto-generate a local self-signed SAN cert in <data-dir>/tls/ if missing (implies --tls)" },
    relay: { kind: "boolean", description: "Also mount a blind E2EE capsule relay on /capsules/*" },
    "trusted-roots": { kind: "string", description: "CSV of trusted root device DIDs required for UCAN auth on --relay" },
    watch: { kind: "boolean", description: "Enable background autopilot scheduler (auto-ingest, auto-sync, and/or runner ticks)" },
    "watch-sources": { kind: "string", description: "CSV sources to auto-ingest when --watch is enabled (default codex,antigravity,claude-code,imessage)" },
    "watch-path": { kind: "string", description: "Optional directory path for files connector under --watch" },
    "poll-ms": { kind: "string", description: "Background autopilot interval in ms (default 30000, min 200)" },
    "sync-relay": { kind: "string", description: "Blind E2EE relay URL to automatically seal deltas and push/pull against" },
    runner: { kind: "string", description: "Registered dispatch runner ID to poll inside the same daemon" },
    "console-dir": { kind: "string", description: "Static directory for built apps/console/dist" },
    smoke: { kind: "boolean", description: "Start server, verify /health, /SKILL.md, OAuth, Live Console API (and one autopilot tick if --watch), then shut down cleanly" },
  },
  run: async ({ flags }, ctx) => {
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const host = flags.host ?? "127.0.0.1";
    const port = flags.port !== undefined ? Number.parseInt(flags.port, 10) : 4180;
    const monorepoSkill = path.join(ctx.rootDir, "skills/nubstack/SKILL.md");
    const packagedSkill = path.join(ctx.rootDir, "SKILL.md");
    const skillFilePath = fs.existsSync(monorepoSkill) ? monorepoSkill : packagedSkill;
    const monorepoConsole = path.join(ctx.rootDir, "apps/console/dist");
    const packagedConsole = path.join(ctx.rootDir, "console");
    const defaultConsoleDist = fs.existsSync(monorepoConsole) ? monorepoConsole : packagedConsole;
    const consoleDir = flags["console-dir"] ?? (fs.existsSync(defaultConsoleDist) ? defaultConsoleDist : undefined);
    const parsedRoots = parseTrustedRootDids(flags["trusted-roots"]);
    if (!parsedRoots.ok) {
      return { ok: false, exitCode: 2, message: parsedRoots.message };
    }
    const tlsEnabled = Boolean(flags.tls || flags["tls-cert"] || flags["tls-key"] || flags["tls-self-signed"]);
    let tlsKeypair: TlsKeypair | undefined;
    if (tlsEnabled) {
      const tlsPaths = resolveTlsPaths(dataDir, flags["tls-cert"], flags["tls-key"]);
      if (flags["tls-self-signed"] && (!fs.existsSync(tlsPaths.certPath) || !fs.existsSync(tlsPaths.keyPath))) {
        generateSelfSignedLanCert({
          dataDir,
          certPath: tlsPaths.certPath,
          keyPath: tlsPaths.keyPath,
          force: true,
        });
      }
      try {
        tlsKeypair = loadTlsKeypair(tlsPaths.certPath, tlsPaths.keyPath);
      } catch (error: unknown) {
        return {
          ok: false,
          exitCode: 2,
          message: error instanceof Error ? error.message : String(error),
        };
      }
    }
    const blindRelay = flags.relay
      ? createBlindRelayHandler({
          relayId: "nubstack-serve-relay",
          ...(parsedRoots.trustedRootDids !== undefined
            ? {
                trustedRootDids: parsedRoots.trustedRootDids,
                requiredCapability: RELAY_REQUIRED_CAPABILITY,
              }
            : {}),
        })
      : undefined;
    const watchEnabled = Boolean(flags.watch || flags["watch-sources"] || flags["sync-relay"] || flags.runner);
    const rawWatchSources = splitCsv(flags["watch-sources"]);
    const watchSources = watchEnabled
      ? expandIngestSources(
          rawWatchSources.length > 0
            ? rawWatchSources
            : flags["watch-path"]
              ? ["files", "codex", "antigravity", "claude-code", "imessage"]
              : ["codex", "antigravity", "claude-code", "imessage"],
        )
      : [];
    const parsedPollMs = flags["poll-ms"] !== undefined ? Number.parseInt(flags["poll-ms"], 10) : 30000;
    const pollMs = Number.isFinite(parsedPollMs) ? Math.max(200, parsedPollMs) : 30000;

    return withVaultStore(dataDir, async (store) => {
      const layer = makeVaultStoreMcpLayer(store);
      let activePort = Number.isNaN(port) ? 4180 : port;
      let activeIssuer = flags.issuer ?? (process.env.NUBSTACK_ISSUER?.trim() || undefined);
      const preflightRemote =
        activePort > 0
          ? await probeRemoteAccess({
              port: activePort,
              host,
              tlsEnabled,
              ...(activeIssuer ? { explicitIssuer: activeIssuer } : {}),
            })
          : undefined;
      if (
        activeIssuer === undefined &&
        preflightRemote?.tailscale.serveTargetsPort &&
        preflightRemote.tailscale.serveHttpsUrl !== undefined
      ) {
        activeIssuer = preflightRemote.tailscale.serveHttpsUrl;
      }
      const consoleApiHandler = createLiveConsoleApiHandler(store, dataDir, {
        getBinding: () => ({
          host,
          port: activePort,
          tlsEnabled,
          ...(activeIssuer ? { issuer: activeIssuer } : {}),
        }),
      });
      const nodeMeta = watchEnabled ? await ensureNodeIdentity(dataDir) : undefined;
      let tickInFlight = false;
      let lastTickSummary: {
        readonly ingestedItems: number;
        readonly syncedPushed: number;
        readonly syncedReceived: number;
        readonly runnerClaimed: boolean;
      } | undefined;

      const runAutopilotTick = async () => {
        if (tickInFlight) {
          return lastTickSummary;
        }
        tickInFlight = true;
        try {
          let ingestedItems = 0;
          if (watchSources.length > 0) {
            const summaries = await runIngestPass(store, watchSources, flags["watch-path"]);
            ingestedItems = summaries.reduce((sum, entry) => sum + entry.itemsIngested, 0);
          }
          let syncedPushed = 0;
          let syncedReceived = 0;
          if (flags["sync-relay"] && nodeMeta) {
            const deltaOps: readonly DeltaOperation[] | undefined = ingestedItems > 0
              ? [{ op: "note", key: `autopilot:${String(Date.now())}`, value: `Ingested ${String(ingestedItems)} new item(s)` }]
              : undefined;
            const synced = await runSyncPass(store, dataDir, nodeMeta, flags["sync-relay"], "autopilot-relay", deltaOps);
            syncedPushed = synced.pushed.length;
            syncedReceived = synced.received.length;
          }
          let runnerClaimed = false;
          if (flags.runner) {
            const dispatchState = await Effect.runPromise(store.dispatchMachine.get());
            const existing = dispatchState.runners.find((r) => r.runnerId === flags.runner && r.enabled);
            if (existing) {
              const runnerConfig: LocalRunnerConfig = {
                runnerId: existing.runnerId,
                deviceDid: existing.deviceDid,
                kind: mapDispatchKindToAlias(existing.kind),
                allowedWorkspaces: existing.allowedWorkspaces,
              };
              const outcome = await Effect.runPromise(
                Effect.provide(pollAndExecuteOnce(runnerConfig, createCommandRunnerExecutor(runnerConfig)), layer),
              );
              runnerClaimed = outcome.claimed;
            }
          }
          lastTickSummary = { ingestedItems, syncedPushed, syncedReceived, runnerClaimed };
          return lastTickSummary;
        } finally {
          tickInFlight = false;
        }
      };

      const running = await Effect.runPromise(
        Effect.provide(
          startHttpMcpServer({
            host,
            port: activePort,
            ...(activeIssuer ? { issuer: activeIssuer } : {}),
            ...(tlsKeypair ? { tls: { certPem: tlsKeypair.certPem, keyPem: tlsKeypair.keyPem } } : {}),
            skillFilePath,
            ...(blindRelay
              ? {
                  rawHandler: (req, res, pathname) => {
                    if (pathname.startsWith("/capsules")) {
                      blindRelay.handler(req, res);
                      return true;
                    }
                    return false;
                  },
                }
              : {}),
            extraHandler: async (request: RawHttpRequest) => {
              const apiResponse = await consoleApiHandler(request);
              if (apiResponse !== undefined) {
                return apiResponse;
              }
              return tryServeStatic(consoleDir, request);
            },
          }),
          layer,
        ),
      );
      activePort = running.port;
      const remoteAccess =
        preflightRemote !== undefined && preflightRemote.port === running.port
          ? preflightRemote
          : await probeRemoteAccess({
              port: running.port,
              host,
              tlsEnabled,
              ...(activeIssuer ? { explicitIssuer: activeIssuer } : {}),
            });

      if (flags.smoke) {
        const autopilotTick = watchEnabled ? await runAutopilotTick() : undefined;
        const smokeCa = tlsKeypair?.certPem;
        const healthRes = await smokeGet(`${running.url}/health`, undefined, smokeCa);
        const skillRes = await smokeGet(`${running.url}/SKILL.md`, undefined, smokeCa);
        const oauthRes = await smokeGet(`${running.url}/.well-known/oauth-authorization-server`, undefined, smokeCa);
        const snapshotRes = await smokeGet(
          `${running.url}/api/console/snapshot`,
          { accept: "application/json" },
          smokeCa,
        );
        const healthJson = (JSON.parse(healthRes.text) as Record<string, unknown>);
        const snapshotJson = snapshotRes.ok ? (JSON.parse(snapshotRes.text) as Record<string, unknown>) : {};
        await running.close();
        const consoleSnapshotLive = snapshotRes.ok && snapshotJson.mode === "live";
        const smokeData = {
          url: running.url,
          port: running.port,
          tlsEnabled,
          ...(activeIssuer ? { issuer: activeIssuer } : {}),
          ...(tlsKeypair ? { tlsCertPath: tlsKeypair.certPath, tlsKeyMode: tlsKeypair.keyModeOctal } : {}),
          health: healthJson,
          skillServed: skillRes.ok,
          oauthDiscoveryServed: oauthRes.ok,
          consoleSnapshotLive,
          relayEnabled: flags.relay,
          watchEnabled,
          remote: remoteAccess,
          ...(autopilotTick !== undefined ? { autopilotTick } : {}),
        };
        if (!healthRes.ok || !skillRes.ok || !oauthRes.ok || !consoleSnapshotLive) {
          return {
            ok: false,
            message: "Serve smoke check failed",
            data: smokeData,
          };
        }
        return {
          ok: true,
          data: smokeData,
          lines: [
            `Verified nubstack server at ${running.url}`,
            `  /health=${String(healthRes.status)} /SKILL.md=${String(skillRes.status)} /.well-known/oauth-authorization-server=${String(oauthRes.status)} /api/console/snapshot=${String(snapshotRes.status)}`,
          ],
        };
      }

      writeServeBanner(ctx.io, running.url, running.port, tlsKeypair, remoteAccess, flags.relay);
      const watchFiber = watchEnabled
        ? (() => {
            ctx.io.writeOut(
              `  Autopilot:    every ${String(pollMs)}ms (sources=${watchSources.join(",") || "none"}${flags["sync-relay"] ? ` relay=${flags["sync-relay"]}` : ""}${flags.runner ? ` runner=${flags.runner}` : ""})\n`,
            );
            const loop = Effect.forever(
              Effect.promise(() => runAutopilotTick().catch(() => undefined)).pipe(
                Effect.andThen(Effect.sleep(pollMs)),
              ),
            );
            return Effect.runFork(loop);
          })()
        : undefined;

      await waitForShutdownSignal();
      if (watchFiber !== undefined) {
        await Effect.runPromise(Fiber.interrupt(watchFiber));
      }
      await running.close();
      return { ok: true, data: { url: running.url, stopped: true } };
    });
  },
});
