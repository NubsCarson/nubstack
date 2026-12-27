import fs from "node:fs";
import path from "node:path";
import {
  buildRemoteSetupPlan,
  formatRemoteSetupLines,
  formatRemoteStatusLines,
  probeRemoteAccess,
} from "../remote-probe.ts";
import { defineCommand } from "../runner.ts";
import { inspectTlsCertificate, resolveTlsPaths } from "../tls-helper.ts";
import { resolveDataDir } from "../vault-context.ts";

interface RemoteDoctorCheck {
  readonly id: string;
  readonly ok: boolean;
  readonly severity: "ok" | "warn" | "error";
  readonly summary: string;
  readonly fix?: string;
}

function parsePortFlag(raw: string | undefined): { readonly ok: true; readonly port: number } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) {
    return { ok: true, port: 4180 };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, message: `--port must be an integer between 1 and 65535 (got "${raw}").` };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return { ok: false, message: `--port must be an integer between 1 and 65535 (got "${raw}").` };
  }
  return { ok: true, port: parsed };
}

function rejectControlChars(flagName: string, value: string | undefined): string | undefined {
  if (value !== undefined && /[\r\n\0]/.test(value)) {
    return `--${flagName} must not contain CR/LF or NUL characters.`;
  }
  return undefined;
}

async function probeLoopbackDaemonHealth(host: string, port: number, tlsEnabled: boolean): Promise<boolean> {
  if (tlsEnabled) {
    return false;
  }
  const targetHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  try {
    const res = await fetch(`http://${targetHost}:${String(port)}/health`, {
      signal: AbortSignal.timeout(1_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export const remoteCommand = defineCommand({
  name: "remote",
  summary: "Inspect Tailscale & macOS always-on Phone-to-Mac readiness and print safe setup commands (read-only)",
  usage: "nubstack remote <status|setup|doctor> [--port <n>] [--host <host>] [--data-dir <dir>] [--tls] [--issuer <url>] [--tailscale-bin <path>] [--json]",
  flags: {
    port: { kind: "string", short: "p", description: "Local nubstack HTTP/HTTPS port (default 4180)" },
    host: { kind: "string", description: "Local bind address (default 127.0.0.1)" },
    "data-dir": { kind: "string", short: "d", description: "Vault data directory for doctor checks (default ~/.nubstack)" },
    tls: { kind: "boolean", description: "Indicate local nubstack server is running with --tls HTTPS" },
    issuer: { kind: "string", description: "Optional explicit public OAuth issuer URL" },
    "tailscale-bin": { kind: "string", description: "Optional tailscale binary path override" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "status").toLowerCase();
    const portResult = parsePortFlag(flags.port);
    if (!portResult.ok) {
      return { ok: false, exitCode: 2, message: portResult.message };
    }
    const controlErr =
      rejectControlChars("host", flags.host) ??
      rejectControlChars("issuer", flags.issuer) ??
      rejectControlChars("tailscale-bin", flags["tailscale-bin"]);
    if (controlErr !== undefined) {
      return { ok: false, exitCode: 2, message: controlErr };
    }

    const host = flags.host?.trim() || "127.0.0.1";
    const tlsEnabled = Boolean(flags.tls);
    const report = await probeRemoteAccess({
      port: portResult.port,
      host,
      tlsEnabled,
      ...(flags.issuer ? { explicitIssuer: flags.issuer.trim() } : {}),
      ...(flags["tailscale-bin"] ? { tailscaleBin: flags["tailscale-bin"].trim() } : {}),
    });

    switch (action) {
      case "status": {
        return {
          ok: true,
          data: report,
          lines: formatRemoteStatusLines(report),
        };
      }
      case "setup": {
        const plan = buildRemoteSetupPlan(report);
        return {
          ok: true,
          data: plan,
          lines: formatRemoteSetupLines(plan),
        };
      }
      case "doctor": {
        const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
        const vaultInitialized = fs.existsSync(path.join(dataDir, "nubstack.db"));
        const tlsPaths = resolveTlsPaths(dataDir);
        const tlsInfo = inspectTlsCertificate(tlsPaths.certPath, tlsPaths.keyPath, "status");
        const daemonHealthy = await probeLoopbackDaemonHealth(host, portResult.port, tlsEnabled);

        const checks: RemoteDoctorCheck[] = [
          {
            id: "tailscale-installed",
            ok: report.tailscale.installed,
            severity: report.tailscale.installed ? "ok" : "warn",
            summary: report.tailscale.installed
              ? `Tailscale CLI detected (${report.tailscale.binary}${report.tailscale.version ? ` v${report.tailscale.version}` : ""})`
              : "Tailscale CLI not found on this host",
            ...(!report.tailscale.installed ? { fix: report.commands.installTailscale } : {}),
          },
          {
            id: "tailscale-connected",
            ok: report.tailscale.connected,
            severity: report.tailscale.connected ? "ok" : "warn",
            summary: report.tailscale.connected
              ? `Tailnet connected (${report.tailscale.dnsName ?? report.tailscale.ipv4 ?? "online"})`
              : `Tailscale backend state is ${report.tailscale.backendState}`,
            ...(!report.tailscale.connected ? { fix: report.commands.tailscaleUp } : {}),
          },
          {
            id: "tailscale-serve",
            ok: report.tailscale.serveTargetsPort,
            severity: report.tailscale.serveTargetsPort ? "ok" : "warn",
            summary: report.tailscale.serveTargetsPort
              ? `Tailscale Serve routes ${report.tailscale.serveHttpsUrl ?? report.urls.recommendedBaseUrl} -> ${report.tailscale.serveProxyTarget ?? `127.0.0.1:${String(portResult.port)}`}`
              : `Tailscale Serve is not forwarding HTTPS to local port ${String(portResult.port)}`,
            ...(!report.tailscale.serveTargetsPort ? { fix: report.commands.tailscaleServe } : {}),
          },
          {
            id: "macos-sleep-guard",
            ok: report.sleep.status === "ready" || report.sleep.status === "not-applicable",
            severity: report.sleep.status === "sleep-risk" ? "warn" : report.sleep.status === "unknown" ? "warn" : "ok",
            summary: report.sleep.hint,
            ...(report.sleep.status === "sleep-risk"
              ? { fix: `${report.commands.keepAwakeSession} (or ${report.commands.keepAwakeSystem})` }
              : {}),
          },
          {
            id: "local-vault",
            ok: vaultInitialized,
            severity: vaultInitialized ? "ok" : "warn",
            summary: vaultInitialized
              ? `Local SQLite vault initialized at ${dataDir}`
              : `Vault not initialized yet at ${dataDir}`,
            ...(!vaultInitialized ? { fix: `nubstack init --data-dir "${dataDir}" --posture Compartments` } : {}),
          },
          {
            id: "local-daemon",
            ok: daemonHealthy,
            severity: daemonHealthy ? "ok" : "warn",
            summary: daemonHealthy
              ? `Local nubstack daemon responded HTTP 200 on port ${String(portResult.port)}`
              : `Local nubstack daemon is not listening on HTTP port ${String(portResult.port)}`,
            ...(!daemonHealthy ? { fix: report.commands.startServer } : {}),
          },
        ];

        const doctorData = {
          readiness: report.readiness,
          phoneReachable: report.phoneReachable,
          dataDir,
          vaultInitialized,
          daemonHealthy,
          tlsCertPresent: tlsInfo.certExists && tlsInfo.keyExists,
          urls: report.urls,
          tailscale: report.tailscale,
          sleep: report.sleep,
          commands: report.commands,
          checks,
        };

        const lines = [
          `nubstack remote doctor: ${report.readiness}`,
          `  Phone MCP:    ${report.urls.recommendedMcpUrl} [${report.urls.tier}]`,
          `  Local Airgap: ${report.urls.localConsoleUrl}`,
          ...checks.map(
            (check) =>
              `  [${check.ok ? "ok" : check.severity}] ${check.id}: ${check.summary}${check.fix ? ` -> ${check.fix}` : ""}`,
          ),
        ];

        return {
          ok: true,
          data: doctorData,
          lines,
        };
      }
      default:
        return {
          ok: false,
          exitCode: 2,
          message: `Unknown remote action "${action}". Use status, setup, or doctor.`,
        };
    }
  },
});
