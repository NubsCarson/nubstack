import fs from "node:fs";
import path from "node:path";
import {
  makeVaultStoreMcpLayer,
  startHttpMcpServer,
  type HttpResponseSpec,
  type RawHttpRequest,
} from "@nubstack/mcp";
import { createBlindRelayHandler } from "@nubstack/sync";
import { Effect } from "effect";
import { createLiveConsoleApiHandler } from "../console-api.ts";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, withVaultStore } from "../vault-context.ts";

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
    case ".json":
      return "application/json; charset=utf-8";
    case ".md":
      return "text/markdown; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

function tryServeStatic(consoleDir: string | undefined, pathname: string): HttpResponseSpec | undefined {
  if (!consoleDir || !fs.existsSync(consoleDir)) {
    return undefined;
  }
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolvedRoot = path.resolve(consoleDir);
  const candidate = path.resolve(resolvedRoot, rel);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    return undefined;
  }
  const target = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    ? candidate
    : path.join(resolvedRoot, "index.html");
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return undefined;
  }
  return {
    status: 200,
    headers: { "content-type": contentTypeForPath(target) },
    body: fs.readFileSync(target, "utf8"),
  };
}

export const serveCommand = defineCommand({
  name: "serve",
  summary: "Start the Nub Stack local daemon (OAuth 2.1 Streamable HTTP /mcp, Live Console API, /SKILL.md, optional blind E2EE relay)",
  usage: "pnpm cli serve [--data-dir <dir>] [--host <host>] [--port <port>] [--issuer <url>] [--relay] [--console-dir <dir>] [--smoke] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    host: { kind: "string", description: "Bind address (default 127.0.0.1)" },
    port: { kind: "string", short: "p", description: "HTTP port (default 4180; 0 for ephemeral)" },
    issuer: { kind: "string", description: "Public OAuth issuer URL (e.g. Tailscale/Cloudflare Tunnel URL)" },
    relay: { kind: "boolean", description: "Also mount a blind E2EE capsule relay on /capsules/*" },
    "console-dir": { kind: "string", description: "Static directory for built apps/console/dist" },
    smoke: { kind: "boolean", description: "Start server, verify /health, /SKILL.md, OAuth, and Live Console API, then shut down cleanly" },
  },
  run: async ({ flags }, ctx) => {
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const host = flags.host ?? "127.0.0.1";
    const port = flags.port !== undefined ? Number.parseInt(flags.port, 10) : 4180;
    const skillFilePath = path.join(ctx.rootDir, "skills/nubstack/SKILL.md");
    const defaultConsoleDist = path.join(ctx.rootDir, "apps/console/dist");
    const consoleDir = flags["console-dir"] ?? (fs.existsSync(defaultConsoleDist) ? defaultConsoleDist : undefined);
    const blindRelay = flags.relay ? createBlindRelayHandler({ relayId: "nubstack-serve-relay" }) : undefined;

    return withVaultStore(dataDir, async (store) => {
      const layer = makeVaultStoreMcpLayer(store);
      const consoleApiHandler = createLiveConsoleApiHandler(store, dataDir);
      const running = await Effect.runPromise(
        Effect.provide(
          startHttpMcpServer({
            host,
            port: Number.isNaN(port) ? 4180 : port,
            ...(flags.issuer ? { issuer: flags.issuer } : {}),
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
              return tryServeStatic(consoleDir, request.pathname);
            },
          }),
          layer,
        ),
      );

      if (flags.smoke) {
        const healthRes = await fetch(`${running.url}/health`);
        const skillRes = await fetch(`${running.url}/SKILL.md`);
        const oauthRes = await fetch(`${running.url}/.well-known/oauth-authorization-server`);
        const snapshotRes = await fetch(`${running.url}/api/console/snapshot`, {
          headers: { accept: "application/json" },
        });
        const healthJson = (await healthRes.json()) as Record<string, unknown>;
        const snapshotJson = snapshotRes.ok ? ((await snapshotRes.json()) as Record<string, unknown>) : {};
        await running.close();
        const consoleSnapshotLive = snapshotRes.ok && snapshotJson.mode === "live";
        const smokeData = {
          url: running.url,
          port: running.port,
          health: healthJson,
          skillServed: skillRes.ok,
          oauthDiscoveryServed: oauthRes.ok,
          consoleSnapshotLive,
          relayEnabled: flags.relay,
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
            `Verified Nub Stack server at ${running.url}`,
            `  /health=${String(healthRes.status)} /SKILL.md=${String(skillRes.status)} /.well-known/oauth-authorization-server=${String(oauthRes.status)} /api/console/snapshot=${String(snapshotRes.status)}`,
          ],
        };
      }

      ctx.io.writeOut(`Nub Stack server listening on ${running.url}\n`);
      ctx.io.writeOut(`  MCP endpoint: ${running.url}/mcp (OAuth 2.1 PKCE S256)\n`);
      ctx.io.writeOut(`  Console API:  ${running.url}/api/console/snapshot\n`);
      ctx.io.writeOut(`  Agent skill:  ${running.url}/SKILL.md\n`);
      if (flags.relay) {
        ctx.io.writeOut(`  Blind relay:  ${running.url}/capsules\n`);
      }

      await new Promise<void>((resolve) => {
        const stop = () => {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
          resolve();
        };
        process.on("SIGINT", stop);
        process.on("SIGTERM", stop);
      });
      await running.close();
      return { ok: true, data: { url: running.url, stopped: true } };
    });
  },
});
