import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { probeRemoteAccess } from "../remote-probe.ts";
import { defineCommand } from "../runner.ts";
import { resolveDataDir } from "../vault-context.ts";

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function systemdQuote(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error("Systemd unit value must not contain CR/LF or NUL characters");
  }
  const escapedSpecifiers = value.replaceAll("%", "%%");
  if (/^[A-Za-z0-9_./:@=%-]+$/.test(escapedSpecifiers)) {
    return escapedSpecifiers;
  }
  return `"${escapedSpecifiers.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function currentUid(): string {
  return typeof process.getuid === "function" ? String(process.getuid()) : "501";
}

function buildServeArgs(
  flags: Readonly<Record<string, string | boolean | undefined>>,
  dataDir: string,
  host: string,
  port: string,
): readonly string[] {
  const args: string[] = ["serve", "--data-dir", dataDir, "--host", host, "--port", port];
  if (flags["no-relay"] !== true) {
    args.push("--relay");
  }
  if (flags["no-watch"] !== true) {
    args.push("--watch");
  }
  if (typeof flags.issuer === "string" && flags.issuer.trim() !== "") {
    args.push("--issuer", flags.issuer.trim());
  }
  if (typeof flags["watch-sources"] === "string" && flags["watch-sources"].trim() !== "") {
    args.push("--watch-sources", flags["watch-sources"].trim());
  }
  if (typeof flags["watch-path"] === "string" && flags["watch-path"].trim() !== "") {
    args.push("--watch-path", flags["watch-path"].trim());
  }
  if (typeof flags["poll-ms"] === "string" && flags["poll-ms"].trim() !== "") {
    args.push("--poll-ms", flags["poll-ms"].trim());
  }
  if (typeof flags["sync-relay"] === "string" && flags["sync-relay"].trim() !== "") {
    args.push("--sync-relay", flags["sync-relay"].trim());
  }
  if (typeof flags.runner === "string" && flags.runner.trim() !== "") {
    args.push("--runner", flags.runner.trim());
  }
  return args;
}

function renderLaunchAgentPlist(
  label: string,
  programArguments: readonly string[],
  workingDir: string,
  logDir: string,
  nodeBinDir: string,
): string {
  const argsXml = programArguments.map((arg) => `      <string>${xmlEscape(arg)}</string>`).join("\n");
  const envPath = `${nodeBinDir}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "  <dict>",
    "    <key>Label</key>",
    `    <string>${xmlEscape(label)}</string>`,
    "    <key>ProgramArguments</key>",
    "    <array>",
    argsXml,
    "    </array>",
    "    <key>WorkingDirectory</key>",
    `    <string>${xmlEscape(workingDir)}</string>`,
    "    <key>EnvironmentVariables</key>",
    "    <dict>",
    "      <key>PATH</key>",
    `      <string>${xmlEscape(envPath)}</string>`,
    "    </dict>",
    "    <key>RunAtLoad</key>",
    "    <true/>",
    "    <key>KeepAlive</key>",
    "    <true/>",
    "    <key>StandardOutPath</key>",
    `    <string>${xmlEscape(path.join(logDir, "daemon.out.log"))}</string>`,
    "    <key>StandardErrorPath</key>",
    `    <string>${xmlEscape(path.join(logDir, "daemon.err.log"))}</string>`,
    "  </dict>",
    "</plist>",
    "",
  ].join("\n");
}

function renderSystemdUnit(
  programArguments: readonly string[],
  workingDir: string,
  nodeBinDir: string,
): string {
  const execStart = programArguments.map(systemdQuote).join(" ");
  const envPath = `${nodeBinDir}:/usr/local/bin:/usr/bin:/bin`;
  return [
    "[Unit]",
    "Description=nubstack Local Vault, OAuth 2.1 MCP & Autopilot Daemon",
    "After=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${systemdQuote(workingDir)}`,
    `Environment=${systemdQuote(`PATH=${envPath}`)}`,
    `ExecStart=${execStart}`,
    "NoNewPrivileges=yes",
    "UMask=0077",
    "Restart=on-failure",
    "RestartSec=5",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

function resolveTargetPlatform(flagPlatform: string | undefined): "darwin" | "linux" | null {
  const raw = (flagPlatform ?? process.platform).toLowerCase();
  if (raw === "darwin" || raw === "macos") return "darwin";
  if (raw === "linux") return "linux";
  return null;
}

function resolveServicePath(platform: "darwin" | "linux", label: string, outDir: string | undefined): string {
  if (platform === "darwin") {
    const dir = outDir ? path.resolve(outDir) : path.join(os.homedir(), "Library/LaunchAgents");
    return path.join(dir, `${label}.plist`);
  }
  const dir = outDir ? path.resolve(outDir) : path.join(os.homedir(), ".config/systemd/user");
  const unitName = label.endsWith(".service") ? label : `${label}.service`;
  return path.join(dir, unitName);
}

function resolveCliEntrypoint(rootDir: string): string {
  const argvScript = process.argv[1];
  if (argvScript && fs.existsSync(argvScript) && (argvScript.endsWith(".mjs") || argvScript.endsWith(".js") || argvScript.endsWith(".ts"))) {
    return path.resolve(argvScript);
  }
  const packaged = path.join(rootDir, "dist/cli.mjs");
  if (fs.existsSync(packaged)) {
    return packaged;
  }
  return path.join(rootDir, "packages/cli/src/main.ts");
}

function tryExec(cmd: string, args: readonly string[]): { readonly ok: boolean; readonly error?: string } {
  try {
    execFileSync(cmd, [...args], { stdio: "pipe" });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export const daemonCommand = defineCommand({
  name: "daemon",
  summary: "Install, uninstall, or inspect the OS auto-start background daemon (macOS LaunchAgent / Linux systemd --user)",
  usage: "nubstack daemon <install|uninstall|status> [--data-dir <dir>] [--host <host>] [--port <port>] [--issuer <url>] [--watch-sources <csv>] [--watch-path <dir>] [--poll-ms <ms>] [--sync-relay <url>] [--runner <id>] [--no-relay] [--no-watch] [--label <name>] [--platform <darwin|linux>] [--out-dir <dir>] [--dry-run] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    host: { kind: "string", description: "Bind address (default 127.0.0.1)" },
    port: { kind: "string", short: "p", description: "HTTP port (default 4180)" },
    issuer: { kind: "string", description: "Public OAuth issuer URL (e.g. Tailscale/Cloudflare Tunnel URL)" },
    "watch-sources": { kind: "string", description: "CSV sources to auto-ingest" },
    "watch-path": { kind: "string", description: "Optional directory path for files connector" },
    "poll-ms": { kind: "string", description: "Background autopilot interval in ms" },
    "sync-relay": { kind: "string", description: "Blind E2EE relay URL for automatic sync" },
    runner: { kind: "string", description: "Registered dispatch runner ID to poll" },
    "no-relay": { kind: "boolean", description: "Disable embedded blind E2EE relay" },
    "no-watch": { kind: "boolean", description: "Disable background autopilot ingest/sync loop" },
    label: { kind: "string", description: "Service label (default dev.nubstack.daemon on macOS, nubstack on Linux)" },
    platform: { kind: "string", description: "Target OS override (darwin | linux)" },
    "out-dir": { kind: "string", description: "Write unit/plist into a custom directory without calling launchctl/systemctl" },
    "dry-run": { kind: "boolean", description: "Preview generated service config without writing or activating" },
  },
  run: async ({ positionals, flags }, ctx) => {
    const action = (positionals[0] ?? "status").toLowerCase();
    const platform = resolveTargetPlatform(flags.platform);
    if (platform === null) {
      return {
        ok: false,
        message: `Unsupported daemon platform "${flags.platform ?? process.platform}". Supported: darwin (macOS LaunchAgent), linux (systemd --user).`,
      };
    }

    const defaultLabel = platform === "darwin" ? "dev.nubstack.daemon" : "nubstack";
    const label = flags.label && flags.label.trim() !== "" ? flags.label.trim() : defaultLabel;
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const servicePath = resolveServicePath(platform, label, flags["out-dir"]);
    const host = flags.host && flags.host.trim() !== "" ? flags.host.trim() : "127.0.0.1";
    const port = flags.port && flags.port.trim() !== "" ? flags.port.trim() : "4180";

    if (action === "install") {
      const nodeExec = process.execPath;
      const cliScript = resolveCliEntrypoint(ctx.rootDir);
      const serveArgs = buildServeArgs(flags, dataDir, host, port);
      const programArguments = [nodeExec, cliScript, ...serveArgs];
      const logDir = path.join(dataDir, "logs");
      const content =
        platform === "darwin"
          ? renderLaunchAgentPlist(label, programArguments, ctx.rootDir, logDir, path.dirname(nodeExec))
          : renderSystemdUnit(programArguments, ctx.rootDir, path.dirname(nodeExec));

      const dryRun = Boolean(flags["dry-run"]);
      const customOut = Boolean(flags["out-dir"]);
      let activated = false;
      let activationNote = dryRun ? "dry-run" : customOut ? "written to custom out-dir" : "pending";

      if (!dryRun) {
        fs.mkdirSync(path.dirname(servicePath), { recursive: true });
        if (platform === "darwin") {
          fs.mkdirSync(logDir, { recursive: true });
        }
        fs.writeFileSync(servicePath, content, { encoding: "utf8", mode: 0o644 });

        if (!customOut) {
          if (platform === "darwin") {
            const uid = currentUid();
            tryExec("launchctl", ["bootout", `gui/${uid}/${label}`]);
            const boot = tryExec("launchctl", ["bootstrap", `gui/${uid}`, servicePath]);
            activated = boot.ok;
            activationNote = boot.ok ? `launchctl bootstrap gui/${uid} ok` : (boot.error ?? "launchctl failed");
          } else {
            const unitName = path.basename(servicePath);
            tryExec("systemctl", ["--user", "daemon-reload"]);
            const enable = tryExec("systemctl", ["--user", "enable", "--now", unitName]);
            activated = enable.ok;
            activationNote = enable.ok ? `systemctl --user enable --now ${unitName} ok` : (enable.error ?? "systemctl failed");
          }
        }
      }

      const parsedPort = Number.parseInt(port, 10);
      const numericPort = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 4180;
      const remote = await probeRemoteAccess({
        host,
        port: numericPort,
        ...(flags.issuer ? { explicitIssuer: flags.issuer.trim() } : {}),
      });

      return {
        ok: true,
        data: {
          action: "install",
          platform,
          label,
          servicePath,
          dataDir,
          consoleUrl: `http://${host}:${port}/console`,
          phoneMcpUrl: remote.urls.recommendedMcpUrl,
          urlTier: remote.urls.tier,
          remoteReadiness: remote.readiness,
          programArguments,
          dryRun,
          activated,
          activationNote,
          content,
        },
        lines: [
          `${dryRun ? "Previewed" : "Installed"} nubstack daemon (${platform})`,
          `  service:   ${servicePath}`,
          `  console:   http://${host}:${port}/console`,
          `  phone MCP: ${remote.urls.recommendedMcpUrl} [${remote.urls.tier}]`,
          `  status:    ${activationNote}`,
        ],
      };
    }

    if (action === "uninstall") {
      const dryRun = Boolean(flags["dry-run"]);
      const customOut = Boolean(flags["out-dir"]);
      const existed = fs.existsSync(servicePath);
      let unloaded = false;

      if (!dryRun) {
        if (!customOut) {
          if (platform === "darwin") {
            const uid = currentUid();
            unloaded = tryExec("launchctl", ["bootout", `gui/${uid}/${label}`]).ok;
          } else {
            const unitName = path.basename(servicePath);
            unloaded = tryExec("systemctl", ["--user", "disable", "--now", unitName]).ok;
            tryExec("systemctl", ["--user", "daemon-reload"]);
          }
        }
        if (existed) {
          fs.unlinkSync(servicePath);
        }
      }

      return {
        ok: true,
        data: {
          action: "uninstall",
          platform,
          label,
          servicePath,
          existed,
          removed: !dryRun && existed,
          unloaded,
          vaultPreserved: true,
          dataDir,
        },
        lines: [
          `${dryRun ? "Would remove" : existed ? "Removed" : "No service file found at"} ${servicePath}`,
          `  vault data preserved at ${dataDir}`,
        ],
      };
    }

    if (action === "status") {
      const installed = fs.existsSync(servicePath);
      let healthy = false;
      let health: Record<string, unknown> | undefined;
      try {
        const res = await fetch(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(1500) });
        if (res.ok) {
          healthy = true;
          health = (await res.json()) as Record<string, unknown>;
        }
      } catch {
        healthy = false;
      }

      const parsedPort = Number.parseInt(port, 10);
      const numericPort = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 4180;
      const remote = await probeRemoteAccess({
        host,
        port: numericPort,
        ...(flags.issuer ? { explicitIssuer: flags.issuer.trim() } : {}),
      });

      return {
        ok: true,
        data: {
          action: "status",
          platform,
          label,
          servicePath,
          installed,
          healthy,
          consoleUrl: `http://${host}:${port}/console`,
          phoneMcpUrl: remote.urls.recommendedMcpUrl,
          urlTier: remote.urls.tier,
          remote,
          ...(health !== undefined ? { health } : {}),
        },
        lines: [
          `nubstack daemon (${platform}): installed=${String(installed)} running=${String(healthy)}`,
          `  service:   ${servicePath}`,
          `  console:   http://${host}:${port}/console`,
          `  phone MCP: ${remote.urls.recommendedMcpUrl} [${remote.urls.tier}] (${remote.readiness})`,
        ],
      };
    }

    return {
      ok: false,
      message: `Unknown daemon action "${action}". Expected: install, uninstall, or status.`,
    };
  },
});
