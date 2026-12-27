import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import {
  scrubSecrets,
  toErrorMessage,
  type MacSleepReadiness,
  type RemoteAccessReadiness,
  type RemoteAccessReadinessStatus,
  type RemoteAccessUrlCandidate,
  type RemoteSetupCommands,
  type ResolvedRemoteAccessUrls,
  type TailscaleBackendState,
  type TailscaleProbeSummary,
} from "@nubstack/core";
import { isValidDnsSan, isValidIpSan } from "./tls-helper.ts";

export interface ExecFileResult {
  readonly stdout: string;
  readonly stderr: string;
}

export type ExecFileAsyncFn = (
  bin: string,
  args: readonly string[],
  timeoutMs?: number,
) => Promise<ExecFileResult>;

export interface RemoteProbeOptions {
  readonly port?: number;
  readonly host?: string;
  readonly tlsEnabled?: boolean;
  readonly explicitIssuer?: string;
  readonly tailscaleBin?: string;
  readonly pmsetBin?: string;
  readonly platform?: string;
  readonly timeoutMs?: number;
  readonly execFileFn?: ExecFileAsyncFn;
  readonly pathExists?: (filePath: string) => boolean;
  readonly lanIpv4s?: readonly string[];
  readonly networkInterfacesFn?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  readonly now?: () => Date;
}

export interface RemoteSetupStep {
  readonly step: number;
  readonly title: string;
  readonly status: "done" | "action-needed" | "optional";
  readonly detail: string;
  readonly commands: readonly string[];
}

export interface RemoteSetupPlan {
  readonly mutated: false;
  readonly readiness: RemoteAccessReadinessStatus;
  readonly port: number;
  readonly host: string;
  readonly tlsEnabled: boolean;
  readonly recommendedBaseUrl: string;
  readonly recommendedMcpUrl: string;
  readonly localConsoleUrl: string;
  readonly urlTier: ResolvedRemoteAccessUrls["tier"];
  readonly commands: RemoteSetupCommands;
  readonly steps: readonly RemoteSetupStep[];
  readonly probe: RemoteAccessReadiness;
}

const DEFAULT_PROBE_TIMEOUT_MS = 3_000;
const MACOS_TAILSCALE_FALLBACK_PATHS = [
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
] as const;

export function defaultExecFileAsync(
  bin: string,
  args: readonly string[],
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<ExecFileResult> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      [...args],
      {
        encoding: "utf8",
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const enriched = error as Error & { readonly code?: string | number; readonly stderr?: string; readonly stdout?: string };
          const wrapped = new Error(
            enriched.message || (typeof stderr === "string" && stderr.trim() !== "" ? stderr.trim() : "Command failed"),
          ) as Error & { code?: string | number; stderr?: string; stdout?: string };
          if (enriched.code !== undefined) {
            wrapped.code = enriched.code;
          }
          wrapped.stderr = typeof stderr === "string" ? stderr : "";
          wrapped.stdout = typeof stdout === "string" ? stdout : "";
          reject(wrapped);
          return;
        }
        resolve({
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: typeof stderr === "string" ? stderr : "",
        });
      },
    );
  });
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isEnoentError(error: unknown): boolean {
  if (!isRecord(error) && !(error instanceof Error)) return false;
  const code = (error as { readonly code?: unknown }).code;
  if (code === "ENOENT") return true;
  const msg = toErrorMessage(error);
  return /\bENOENT\b/.test(msg);
}

function formatProbeError(error: unknown): string {
  const stderr =
    isRecord(error) || error instanceof Error
      ? asNonEmptyString((error as { readonly stderr?: unknown }).stderr)
      : undefined;
  const raw = stderr ?? toErrorMessage(error);
  const oneLine = raw.replace(/\s+/g, " ").trim();
  return scrubSecrets(oneLine).text.slice(0, 260);
}

export function isTailscaleIpv4(ip: string): boolean {
  const trimmed = ip.trim();
  if (net.isIP(trimmed) !== 4) return false;
  const parts = trimmed.split(".").map((part) => Number.parseInt(part, 10));
  const first = parts[0];
  const second = parts[1];
  return first === 100 && second !== undefined && second >= 64 && second <= 127;
}

export function isLinkLocalIpv4(ip: string): boolean {
  const trimmed = ip.trim();
  if (net.isIP(trimmed) !== 4) return false;
  return trimmed.startsWith("169.254.");
}

function isPrivateLanIpv4(ip: string): boolean {
  if (net.isIP(ip) !== 4) return false;
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  const a = parts[0] ?? -1;
  const b = parts[1] ?? -1;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  return a === 172 && b >= 16 && b <= 31;
}

export function isLoopbackBindHost(host: string): boolean {
  const cleaned = host.trim().toLowerCase();
  return cleaned === "127.0.0.1" || cleaned === "localhost" || cleaned === "::1" || cleaned === "[::1]";
}

export function collectLanIpv4s(
  networkInterfacesFn: () => NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces,
): readonly string[] {
  const found = new Set<string>();
  const interfaces = networkInterfacesFn();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== "IPv4") continue;
      const addr = entry.address.trim();
      if (!isValidIpSan(addr) || addr.startsWith("127.") || isLinkLocalIpv4(addr) || isTailscaleIpv4(addr)) {
        continue;
      }
      found.add(addr);
    }
  }
  return [...found].sort((left, right) => {
    const leftPrivate = isPrivateLanIpv4(left) ? 0 : 1;
    const rightPrivate = isPrivateLanIpv4(right) ? 0 : 1;
    if (leftPrivate !== rightPrivate) return leftPrivate - rightPrivate;
    return left.localeCompare(right);
  });
}

function normalizeTailscaleBackendState(raw: string | undefined): TailscaleBackendState {
  if (raw === undefined) {
    return "Unknown";
  }
  switch (raw) {
    case "Running":
      return "Running";
    case "NeedsLogin":
    case "NeedsMachineAuth":
      return "NeedsLogin";
    case "Stopped":
      return "Stopped";
    case "Starting":
      return "Starting";
    case "NoState":
      return "NoState";
    default:
      return "Unknown";
  }
}

function sanitizeDnsHost(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/\.$/, "").toLowerCase();
  return isValidDnsSan(cleaned) && cleaned.includes(".") ? cleaned : undefined;
}

export function parseTailscaleStatusJson(raw: string, binary = "tailscale"): TailscaleProbeSummary {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error: unknown) {
    return {
      installed: true,
      binary,
      backendState: "Unknown",
      connected: false,
      magicDnsEnabled: false,
      httpsCertsEnabled: false,
      serveActive: false,
      serveTargetsPort: false,
      serveHandlers: [],
      peerCount: 0,
      onlinePeerCount: 0,
      error: `Invalid JSON from tailscale status: ${formatProbeError(error)}`,
    };
  }

  if (!isRecord(parsed)) {
    return {
      installed: true,
      binary,
      backendState: "Unknown",
      connected: false,
      magicDnsEnabled: false,
      httpsCertsEnabled: false,
      serveActive: false,
      serveTargetsPort: false,
      serveHandlers: [],
      peerCount: 0,
      onlinePeerCount: 0,
      error: "Unexpected tailscale status payload",
    };
  }

  const version = asNonEmptyString(parsed.Version);
  const backendState = normalizeTailscaleBackendState(asNonEmptyString(parsed.BackendState));
  const selfNode = isRecord(parsed.Self) ? parsed.Self : undefined;
  const currentTailnet = isRecord(parsed.CurrentTailnet) ? parsed.CurrentTailnet : undefined;

  const dnsName = sanitizeDnsHost(asNonEmptyString(selfNode?.DNSName));
  const magicDnsSuffix = sanitizeDnsHost(
    asNonEmptyString(currentTailnet?.MagicDNSSuffix) ?? asNonEmptyString(parsed.MagicDNSSuffix),
  );
  const magicDnsEnabled = currentTailnet?.MagicDNSEnabled === true || dnsName !== undefined;

  const rawIps = Array.isArray(selfNode?.TailscaleIPs)
    ? selfNode.TailscaleIPs.filter((item): item is string => typeof item === "string").map((ip) => ip.trim())
    : [];
  const ipv4 =
    rawIps.find((ip) => isTailscaleIpv4(ip)) ??
    rawIps.find((ip) => net.isIP(ip) === 4);
  const ipv6 = rawIps.find((ip) => net.isIP(ip) === 6);

  const certDomains = Array.isArray(parsed.CertDomains)
    ? parsed.CertDomains.filter((item): item is string => typeof item === "string")
        .map((domain) => sanitizeDnsHost(domain))
        .filter((domain): domain is string => domain !== undefined)
    : [];
  const httpsCertsEnabled = certDomains.length > 0;
  const resolvedDnsName = dnsName ?? certDomains[0];

  let peerCount = 0;
  let onlinePeerCount = 0;
  if (isRecord(parsed.Peer)) {
    for (const peerValue of Object.values(parsed.Peer)) {
      if (!isRecord(peerValue)) continue;
      peerCount += 1;
      if (peerValue.Online === true) {
        onlinePeerCount += 1;
      }
    }
  }

  const selfOnline = selfNode?.Online !== false;
  const connected = backendState === "Running" && selfOnline && (resolvedDnsName !== undefined || ipv4 !== undefined);

  return {
    installed: true,
    binary,
    backendState,
    connected,
    ...(version !== undefined ? { version } : {}),
    ...(resolvedDnsName !== undefined ? { dnsName: resolvedDnsName } : {}),
    ...(magicDnsSuffix !== undefined ? { magicDnsSuffix } : {}),
    magicDnsEnabled,
    ...(ipv4 !== undefined ? { ipv4 } : {}),
    ...(ipv6 !== undefined ? { ipv6 } : {}),
    httpsCertsEnabled,
    serveActive: false,
    serveTargetsPort: false,
    serveHandlers: [],
    peerCount,
    onlinePeerCount,
  };
}

interface ParsedServeRoute {
  readonly httpsUrl: string;
  readonly mountPath: string;
  readonly proxyTarget: string;
  readonly matchesPort: boolean;
}

function normalizeProxyTargetForParsing(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("https+insecure://")) {
    return `https://${trimmed.slice("https+insecure://".length)}`;
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

export function proxyTargetMatchesLocalPort(proxyTarget: string, port: number): boolean {
  const trimmed = proxyTarget.trim();
  if (trimmed === "") return false;
  if (/^\d{1,5}$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10) === port;
  }
  try {
    const parsed = new URL(normalizeProxyTargetForParsing(trimmed));
    const host = parsed.hostname.toLowerCase();
    if (!isLoopbackBindHost(host)) return false;
    const effectivePort =
      parsed.port !== ""
        ? Number.parseInt(parsed.port, 10)
        : parsed.protocol === "https:"
          ? 443
          : 80;
    return effectivePort === port;
  } catch {
    return false;
  }
}

function formatServeHostPortUrl(hostPortKey: string, fallbackDnsName?: string): string | undefined {
  const trimmed = hostPortKey.trim();
  if (trimmed === "") return undefined;
  const lastColon = trimmed.lastIndexOf(":");
  const rawHost = lastColon > 0 ? trimmed.slice(0, lastColon) : trimmed;
  const rawPort = lastColon > 0 ? trimmed.slice(lastColon + 1) : "443";
  const cleanHost = sanitizeDnsHost(rawHost) ?? sanitizeDnsHost(fallbackDnsName);
  if (!cleanHost) return undefined;
  const parsedPort = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    return `https://${cleanHost}`;
  }
  return parsedPort === 443 ? `https://${cleanHost}` : `https://${cleanHost}:${String(parsedPort)}`;
}

function collectServeRoutesFromWebMap(
  webRecord: Readonly<Record<string, unknown>>,
  port: number,
  fallbackDnsName: string | undefined,
  routes: ParsedServeRoute[],
): void {
  for (const [hostPortKey, siteConfig] of Object.entries(webRecord)) {
    if (!isRecord(siteConfig) || !isRecord(siteConfig.Handlers)) continue;
    const baseHttpsUrl = formatServeHostPortUrl(hostPortKey, fallbackDnsName);
    if (!baseHttpsUrl) continue;
    for (const [mountPath, handlerConfig] of Object.entries(siteConfig.Handlers)) {
      if (!isRecord(handlerConfig)) continue;
      const proxyTarget = asNonEmptyString(handlerConfig.Proxy);
      if (!proxyTarget) continue;
      const cleanMount = mountPath === "/" ? "" : mountPath.replace(/\/+$/, "");
      const httpsUrl = `${baseHttpsUrl}${cleanMount}`;
      routes.push({
        httpsUrl,
        mountPath,
        proxyTarget,
        matchesPort: proxyTargetMatchesLocalPort(proxyTarget, port),
      });
    }
  }
}

export function parseTailscaleServeStatusJson(
  raw: string,
  port: number,
  fallbackDnsName?: string,
): {
  readonly serveActive: boolean;
  readonly serveTargetsPort: boolean;
  readonly serveHttpsUrl?: string;
  readonly serveProxyTarget?: string;
  readonly serveHandlers: readonly string[];
  readonly error?: string;
} {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "{}") {
    return {
      serveActive: false,
      serveTargetsPort: false,
      serveHandlers: [],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error: unknown) {
    return {
      serveActive: false,
      serveTargetsPort: false,
      serveHandlers: [],
      error: `Invalid JSON from tailscale serve status: ${formatProbeError(error)}`,
    };
  }
  if (!isRecord(parsed)) {
    return {
      serveActive: false,
      serveTargetsPort: false,
      serveHandlers: [],
    };
  }

  const routes: ParsedServeRoute[] = [];
  if (isRecord(parsed.Web)) {
    collectServeRoutesFromWebMap(parsed.Web, port, fallbackDnsName, routes);
  }
  if (isRecord(parsed.Foreground)) {
    for (const fgEntry of Object.values(parsed.Foreground)) {
      if (isRecord(fgEntry) && isRecord(fgEntry.Web)) {
        collectServeRoutesFromWebMap(fgEntry.Web, port, fallbackDnsName, routes);
      }
    }
  }

  if (routes.length === 0) {
    return {
      serveActive: false,
      serveTargetsPort: false,
      serveHandlers: [],
    };
  }

  const matchingRoot = routes.find((route) => route.matchesPort && route.mountPath === "/");
  const matchingAny = matchingRoot ?? routes.find((route) => route.matchesPort);
  const chosen = matchingAny ?? routes[0];
  return {
    serveActive: true,
    serveTargetsPort: matchingAny !== undefined,
    ...(chosen ? { serveHttpsUrl: chosen.httpsUrl, serveProxyTarget: chosen.proxyTarget } : {}),
    serveHandlers: routes.map((route) => `${route.httpsUrl} -> ${route.proxyTarget}`),
  };
}

export function parseMacPmsetCustom(raw: string, platform = "darwin"): MacSleepReadiness {
  let section: "none" | "ac" | "battery" = "none";
  const acValues = new Map<string, number>();
  const batteryValues = new Map<string, number>();

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (/^ac power:/i.test(line)) {
      section = "ac";
      continue;
    }
    if (/^battery power:/i.test(line)) {
      section = "battery";
      continue;
    }
    if (line.endsWith(":")) {
      section = "none";
      continue;
    }
    if (section === "none") continue;
    const match = /^([a-z0-9_ ]+?)\s+(-?\d+)$/i.exec(line);
    if (!match) continue;
    const key = (match[1] ?? "").trim().toLowerCase();
    const val = Number.parseInt(match[2] ?? "", 10);
    if (!Number.isFinite(val)) continue;
    if (section === "ac") {
      acValues.set(key, val);
    } else {
      batteryValues.set(key, val);
    }
  }

  const acSleepMinutes = acValues.get("sleep");
  const batterySleepMinutes = batteryValues.get("sleep");
  const acDisplaySleepMinutes = acValues.get("displaysleep");
  const acWompRaw = acValues.get("womp");
  const acTcpRaw = acValues.get("tcpkeepalive");
  const acPowerNapRaw = acValues.get("powernap");

  const acWakeOnLan = acWompRaw !== undefined ? acWompRaw === 1 : undefined;
  const acTcpKeepAlive = acTcpRaw !== undefined ? acTcpRaw === 1 : undefined;
  const acPowerNap = acPowerNapRaw !== undefined ? acPowerNapRaw === 1 : undefined;

  if (acSleepMinutes === undefined) {
    return {
      platform,
      supported: true,
      status: "unknown",
      ...(batterySleepMinutes !== undefined ? { batterySleepMinutes } : {}),
      ...(acDisplaySleepMinutes !== undefined ? { acDisplaySleepMinutes } : {}),
      ...(acWakeOnLan !== undefined ? { acWakeOnLan } : {}),
      ...(acTcpKeepAlive !== undefined ? { acTcpKeepAlive } : {}),
      ...(acPowerNap !== undefined ? { acPowerNap } : {}),
      hint: "Could not read AC Power sleep setting from `pmset -g custom`. Check System Settings to keep your Mac awake on AC power.",
    };
  }

  if (acSleepMinutes === 0) {
    const hint =
      acWakeOnLan === true
        ? "AC Power sleep is disabled (sleep=0) with Wake for network access enabled. Keep your Mac plugged in for 24/7 phone access."
        : "AC Power sleep is disabled (sleep=0). Keep your Mac plugged in and enable Wake for network access in System Settings if needed.";
    return {
      platform,
      supported: true,
      status: "ready",
      acSleepMinutes,
      ...(batterySleepMinutes !== undefined ? { batterySleepMinutes } : {}),
      ...(acDisplaySleepMinutes !== undefined ? { acDisplaySleepMinutes } : {}),
      ...(acWakeOnLan !== undefined ? { acWakeOnLan } : {}),
      ...(acTcpKeepAlive !== undefined ? { acTcpKeepAlive } : {}),
      ...(acPowerNap !== undefined ? { acPowerNap } : {}),
      hint,
    };
  }

  return {
    platform,
    supported: true,
    status: "sleep-risk",
    acSleepMinutes,
    ...(batterySleepMinutes !== undefined ? { batterySleepMinutes } : {}),
    ...(acDisplaySleepMinutes !== undefined ? { acDisplaySleepMinutes } : {}),
    ...(acWakeOnLan !== undefined ? { acWakeOnLan } : {}),
    ...(acTcpKeepAlive !== undefined ? { acTcpKeepAlive } : {}),
    ...(acPowerNap !== undefined ? { acPowerNap } : {}),
    hint: `Mac sleeps after ${String(acSleepMinutes)} min on AC power, which drops remote phone access. Use \`caffeinate -s\` or disable automatic sleeping on AC power in System Settings.`,
  };
}

function formatBaseUrl(scheme: "http" | "https", host: string, port: number): string {
  const defaultPort = scheme === "https" ? 443 : 80;
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return port === defaultPort ? `${scheme}://${formattedHost}` : `${scheme}://${formattedHost}:${String(port)}`;
}

export function resolveRemoteAccessUrls(input: {
  readonly port: number;
  readonly host: string;
  readonly tlsEnabled: boolean;
  readonly explicitIssuer?: string;
  readonly tailscale: TailscaleProbeSummary;
  readonly lanIpv4s: readonly string[];
}): ResolvedRemoteAccessUrls {
  const scheme: "http" | "https" = input.tlsEnabled ? "https" : "http";
  const loopbackHost = isLoopbackBindHost(input.host) ? input.host : "127.0.0.1";
  const loopbackBaseUrl = formatBaseUrl(scheme, loopbackHost, input.port);
  const localConsoleUrl = `${loopbackBaseUrl}/console`;
  const boundToLoopback = isLoopbackBindHost(input.host);
  const candidates: RemoteAccessUrlCandidate[] = [];

  if (
    input.tailscale.connected &&
    input.tailscale.dnsName !== undefined &&
    (input.tailscale.serveTargetsPort || input.tailscale.httpsCertsEnabled || input.tlsEnabled)
  ) {
    const baseUrl = input.tailscale.serveTargetsPort && input.tailscale.serveHttpsUrl
      ? input.tailscale.serveHttpsUrl.replace(/\/+$/, "")
      : input.tlsEnabled
        ? formatBaseUrl("https", input.tailscale.dnsName, input.port)
        : `https://${input.tailscale.dnsName}`;
    const reachableNow = input.tailscale.serveTargetsPort || (input.tlsEnabled && !boundToLoopback);
    const note = input.tailscale.serveTargetsPort
      ? "Active Tailscale MagicDNS HTTPS reverse proxy (recommended for Phone-to-Mac MCP)"
      : input.tlsEnabled && !boundToLoopback
        ? "Direct HTTPS over Tailscale MagicDNS"
        : `MagicDNS HTTPS ready — run \`tailscale serve --bg https / http://127.0.0.1:${String(input.port)}\` to activate`;
    candidates.push({
      tier: "tailscale-https",
      label: "Tailscale MagicDNS HTTPS",
      baseUrl,
      mcpUrl: `${baseUrl}/mcp`,
      reachableNow,
      note,
    });
  }

  if (input.tailscale.connected && input.tailscale.ipv4 !== undefined) {
    const baseUrl = formatBaseUrl(scheme, input.tailscale.ipv4, input.port);
    candidates.push({
      tier: "tailscale-ipv4",
      label: "Tailscale IPv4",
      baseUrl,
      mcpUrl: `${baseUrl}/mcp`,
      reachableNow: !boundToLoopback,
      note: boundToLoopback
        ? "Tailscale tailnet IPv4 (prefer Tailscale Serve HTTPS, or bind --host 0.0.0.0 for direct access)"
        : "Direct Tailscale IPv4 access across your tailnet",
    });
  }

  const primaryLan = input.lanIpv4s[0];
  if (primaryLan !== undefined) {
    const baseUrl = formatBaseUrl(scheme, primaryLan, input.port);
    candidates.push({
      tier: "lan",
      label: "LAN IPv4",
      baseUrl,
      mcpUrl: `${baseUrl}/mcp`,
      reachableNow: !boundToLoopback,
      note: boundToLoopback
        ? "Local Wi-Fi LAN IP (same network only; requires --host 0.0.0.0 or Tailscale Serve)"
        : "Same-network LAN IPv4 access",
    });
  }

  candidates.push({
    tier: "loopback",
    label: "Loopback",
    baseUrl: loopbackBaseUrl,
    mcpUrl: `${loopbackBaseUrl}/mcp`,
    reachableNow: true,
    note: "Local machine loopback only (Local Airgap Console always stays here)",
  });

  const primary = candidates[0] ?? {
    tier: "loopback" as const,
    label: "Loopback",
    baseUrl: loopbackBaseUrl,
    mcpUrl: `${loopbackBaseUrl}/mcp`,
    reachableNow: true,
    note: "Local machine loopback only",
  };

  const cleanIssuer = input.explicitIssuer?.trim().replace(/\/+$/, "");
  return {
    tier: primary.tier,
    recommendedBaseUrl: primary.baseUrl,
    recommendedMcpUrl: primary.mcpUrl,
    localConsoleUrl,
    ...(cleanIssuer ? { explicitIssuer: cleanIssuer } : {}),
    candidates,
  };
}

export function buildRemoteSetupCommands(input: {
  readonly port: number;
  readonly tlsEnabled: boolean;
  readonly tailscaleDnsName?: string;
}): RemoteSetupCommands {
  const portStr = String(input.port);
  const proxyTarget = input.tlsEnabled
    ? `https+insecure://127.0.0.1:${portStr}`
    : `http://127.0.0.1:${portStr}`;
  const issuerHost = input.tailscaleDnsName ?? "<your-mac>.<your-tailnet>.ts.net";
  const issuerUrl = `https://${issuerHost}`;
  const tlsFlag = input.tlsEnabled ? " --tls" : "";
  return {
    installTailscale: "brew install --cask tailscale",
    tailscaleUp: "tailscale up",
    tailscaleServe: `tailscale serve --bg https / ${proxyTarget}`,
    tailscaleServeReset: "tailscale serve reset",
    startServer: `nubstack serve --port ${portStr}${tlsFlag} --issuer ${issuerUrl} --relay --watch`,
    installDaemon: `nubstack daemon install --port ${portStr} --issuer ${issuerUrl}`,
    keepAwakeSession: "caffeinate -s",
    keepAwakeSystem: "sudo pmset -c sleep 0 womp 1",
  };
}

function resolveCandidateTailscaleBinaries(
  explicitBin: string | undefined,
  platform: string,
  pathExists: (filePath: string) => boolean,
): readonly string[] {
  if (explicitBin !== undefined && explicitBin.trim() !== "") {
    return [explicitBin.trim()];
  }
  const candidates: string[] = ["tailscale"];
  if (platform === "darwin") {
    for (const fallback of MACOS_TAILSCALE_FALLBACK_PATHS) {
      if (pathExists(fallback)) {
        candidates.push(fallback);
      }
    }
  }
  return candidates;
}

export async function probeTailscale(options: RemoteProbeOptions = {}): Promise<TailscaleProbeSummary> {
  const port = options.port ?? 4180;
  const platform = options.platform ?? process.platform;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const execFn = options.execFileFn ?? defaultExecFileAsync;
  const pathExists = options.pathExists ?? (options.execFileFn ? () => false : fs.existsSync);
  const candidates = resolveCandidateTailscaleBinaries(options.tailscaleBin, platform, pathExists);

  let chosenBin = candidates[0] ?? "tailscale";
  let statusStdout: string | undefined;
  let lastError: unknown;

  for (const candidate of candidates) {
    chosenBin = candidate;
    try {
      const result = await execFn(candidate, ["status", "--json"], timeoutMs);
      statusStdout = result.stdout;
      lastError = undefined;
      break;
    } catch (error: unknown) {
      lastError = error;
      if (isEnoentError(error)) {
        continue;
      }
      const stdoutFromErr =
        (isRecord(error) || error instanceof Error)
          ? asNonEmptyString((error as { readonly stdout?: unknown }).stdout)
          : undefined;
      if (stdoutFromErr !== undefined && stdoutFromErr.startsWith("{")) {
        statusStdout = stdoutFromErr;
        lastError = undefined;
      }
      break;
    }
  }

  if (statusStdout === undefined) {
    if (isEnoentError(lastError)) {
      return {
        installed: false,
        binary: chosenBin,
        backendState: "NotInstalled",
        connected: false,
        magicDnsEnabled: false,
        httpsCertsEnabled: false,
        serveActive: false,
        serveTargetsPort: false,
        serveHandlers: [],
        peerCount: 0,
        onlinePeerCount: 0,
        error:
          platform === "darwin"
            ? "Tailscale CLI not found on PATH or in /Applications/Tailscale.app"
            : "Tailscale CLI not found on PATH",
      };
    }

    const detail = formatProbeError(lastError);
    const inferredState: TailscaleBackendState = /logged out|needslogin|not logged in/i.test(detail)
      ? "NeedsLogin"
      : /stopped|not running|failed to connect to local tailscaled/i.test(detail)
        ? "Stopped"
        : "Unknown";
    return {
      installed: true,
      binary: chosenBin,
      backendState: inferredState,
      connected: false,
      magicDnsEnabled: false,
      httpsCertsEnabled: false,
      serveActive: false,
      serveTargetsPort: false,
      serveHandlers: [],
      peerCount: 0,
      onlinePeerCount: 0,
      error: detail,
    };
  }

  const baseStatus = parseTailscaleStatusJson(statusStdout, chosenBin);
  if (!baseStatus.connected) {
    return baseStatus;
  }

  try {
    const serveRes = await execFn(chosenBin, ["serve", "status", "--json"], timeoutMs);
    const serveInfo = parseTailscaleServeStatusJson(serveRes.stdout, port, baseStatus.dnsName);
    return {
      ...baseStatus,
      serveActive: serveInfo.serveActive,
      serveTargetsPort: serveInfo.serveTargetsPort,
      ...(serveInfo.serveHttpsUrl !== undefined ? { serveHttpsUrl: serveInfo.serveHttpsUrl } : {}),
      ...(serveInfo.serveProxyTarget !== undefined ? { serveProxyTarget: serveInfo.serveProxyTarget } : {}),
      serveHandlers: serveInfo.serveHandlers,
      ...(serveInfo.error !== undefined ? { error: serveInfo.error } : {}),
    };
  } catch (error: unknown) {
    return {
      ...baseStatus,
      error: `Unable to inspect tailscale serve status: ${formatProbeError(error)}`,
    };
  }
}

export async function probeMacSleepReadiness(options: RemoteProbeOptions = {}): Promise<MacSleepReadiness> {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin") {
    return {
      platform,
      supported: false,
      status: "not-applicable",
      hint:
        platform === "linux"
          ? "macOS pmset check is not applicable on Linux. For 24/7 uptime, install the user service (`nubstack daemon install`) and enable linger (`loginctl enable-linger`)."
          : `macOS pmset check is not applicable on ${platform}.`,
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const execFn = options.execFileFn ?? defaultExecFileAsync;
  const pmsetBin = options.pmsetBin ?? "pmset";

  try {
    const res = await execFn(pmsetBin, ["-g", "custom"], timeoutMs);
    return parseMacPmsetCustom(res.stdout, platform);
  } catch (error: unknown) {
    return {
      platform,
      supported: true,
      status: "unknown",
      hint: "Could not run read-only `pmset -g custom`. Check macOS System Settings to ensure AC Power sleep is disabled.",
      error: formatProbeError(error),
    };
  }
}

export async function probeRemoteAccess(options: RemoteProbeOptions = {}): Promise<RemoteAccessReadiness> {
  const port = options.port ?? 4180;
  const host = options.host ?? "127.0.0.1";
  const tlsEnabled = options.tlsEnabled ?? false;
  const now = options.now ?? (() => new Date());

  const [tailscale, sleep] = await Promise.all([
    probeTailscale(options),
    probeMacSleepReadiness(options),
  ]);

  const lanIpv4s = options.lanIpv4s ?? collectLanIpv4s(options.networkInterfacesFn);
  const urls = resolveRemoteAccessUrls({
    port,
    host,
    tlsEnabled,
    ...(options.explicitIssuer ? { explicitIssuer: options.explicitIssuer } : {}),
    tailscale,
    lanIpv4s,
  });
  const commands = buildRemoteSetupCommands({
    port,
    tlsEnabled,
    ...(tailscale.dnsName ? { tailscaleDnsName: tailscale.dnsName } : {}),
  });

  const boundToLoopback = isLoopbackBindHost(host);
  const phoneReachable =
    tailscale.connected &&
    (tailscale.serveTargetsPort || (tlsEnabled && tailscale.dnsName !== undefined && !boundToLoopback));

  let readiness: RemoteAccessReadinessStatus;
  if (!tailscale.installed) {
    readiness = "not-installed";
  } else if (!tailscale.connected) {
    readiness = "needs-login";
  } else if (phoneReachable) {
    readiness = "ready";
  } else {
    readiness = "needs-serve";
  }

  const diagnostics: string[] = [];
  const nextSteps: string[] = [];

  if (!tailscale.installed) {
    diagnostics.push("Tailscale is not installed on this host (remote phone access requires Tailscale or a reverse tunnel).");
    nextSteps.push(`Install Tailscale: ${commands.installTailscale}`);
    nextSteps.push(`Sign in to your tailnet: ${commands.tailscaleUp}`);
    nextSteps.push(`Expose local loopback over Tailscale HTTPS: ${commands.tailscaleServe}`);
  } else if (!tailscale.connected) {
    diagnostics.push(
      `Tailscale is installed (${tailscale.backendState}) but not connected${tailscale.error ? `: ${tailscale.error}` : "."}`,
    );
    nextSteps.push(`Connect this machine to Tailscale: ${commands.tailscaleUp}`);
    nextSteps.push(`Expose local loopback over Tailscale HTTPS: ${commands.tailscaleServe}`);
  } else {
    if (!tailscale.magicDnsEnabled || tailscale.dnsName === undefined) {
      diagnostics.push("Tailscale is connected, but MagicDNS hostname is unavailable (enable MagicDNS in Tailscale Admin).");
    }
    if (!tailscale.httpsCertsEnabled && !tailscale.serveTargetsPort) {
      diagnostics.push("Tailscale HTTPS Certificates are not enabled on this tailnet (enable HTTPS in Tailscale Admin -> DNS).");
    }
    if (tailscale.serveActive && !tailscale.serveTargetsPort) {
      diagnostics.push(
        `Tailscale Serve is active, but none of its HTTPS handlers target local port ${String(port)} (found: ${tailscale.serveHandlers.join(", ")}).`,
      );
      nextSteps.push(`Route Tailscale HTTPS to local port ${String(port)}: ${commands.tailscaleServe}`);
    } else if (!tailscale.serveTargetsPort && !(tlsEnabled && !boundToLoopback)) {
      diagnostics.push(`Tailscale is connected (${tailscale.dnsName ?? tailscale.ipv4 ?? "tailnet"}), but \`tailscale serve\` is not forwarding HTTPS to port ${String(port)} yet.`);
      nextSteps.push(`Enable persistent Tailscale Serve HTTPS proxy: ${commands.tailscaleServe}`);
    }
    if (tailscale.error) {
      diagnostics.push(tailscale.error);
    }
  }

  if (sleep.status === "sleep-risk") {
    diagnostics.push(sleep.hint);
    nextSteps.push(`Keep Mac awake while running: ${commands.keepAwakeSession} (or permanent AC setting: ${commands.keepAwakeSystem})`);
  } else if (sleep.status === "unknown" && sleep.supported) {
    diagnostics.push(sleep.hint);
  }

  if (readiness === "ready") {
    nextSteps.push(`Connect Phone MCP (ChatGPT iPhone / Claude Mobile / Alpha Phone) to: ${urls.recommendedMcpUrl}`);
    nextSteps.push(`Start or keep daemon running with matching issuer: ${commands.startServer}`);
  } else if (readiness === "needs-serve") {
    nextSteps.push(`Start nubstack with Tailscale issuer: ${commands.startServer}`);
  }

  return {
    probedAt: now().toISOString(),
    readiness,
    port,
    host,
    tlsEnabled,
    phoneReachable,
    tailscale,
    sleep,
    urls,
    commands,
    diagnostics,
    nextSteps,
  };
}

export function buildRemoteSetupPlan(probe: RemoteAccessReadiness): RemoteSetupPlan {
  const tailscaleConnected = probe.tailscale.installed && probe.tailscale.connected;
  const serveDone = probe.tailscale.serveTargetsPort;
  const sleepReady = probe.sleep.status === "ready" || probe.sleep.status === "not-applicable";

  const steps: RemoteSetupStep[] = [
    {
      step: 1,
      title: "Install and connect Tailscale on Mac and Phone",
      status: tailscaleConnected ? "done" : "action-needed",
      detail: tailscaleConnected
        ? `Tailscale is running (${probe.tailscale.dnsName ?? probe.tailscale.ipv4 ?? "connected"}). Install the Tailscale app on your iPhone/Android and sign into the same tailnet.`
        : probe.tailscale.installed
          ? `Tailscale CLI is installed (${probe.tailscale.backendState}) — sign in and enable MagicDNS + HTTPS Certificates in Tailscale Admin Console.`
          : "Install Tailscale on macOS (without modifying system settings automatically) and sign in on both your Mac and phone. Enable MagicDNS + HTTPS Certificates in Tailscale Admin Console.",
      commands: probe.tailscale.installed
        ? [probe.commands.tailscaleUp]
        : [probe.commands.installTailscale, probe.commands.tailscaleUp],
    },
    {
      step: 2,
      title: `Expose local nubstack loopback (127.0.0.1:${String(probe.port)}) via Tailscale Serve HTTPS`,
      status: serveDone ? "done" : "action-needed",
      detail: serveDone
        ? `Tailscale Serve is already routing ${probe.tailscale.serveHttpsUrl ?? probe.urls.recommendedBaseUrl} -> ${probe.tailscale.serveProxyTarget ?? `http://127.0.0.1:${String(probe.port)}`}.`
        : "Runs an encrypted, tailnet-only HTTPS reverse proxy to your local loopback daemon. Your /api/console/* airgap stays strictly loopback-locked on your Mac while /mcp and OAuth 2.1 work from your phone.",
      commands: [probe.commands.tailscaleServe, probe.commands.startServer],
    },
    {
      step: 3,
      title: "Keep your Mac awake and auto-start nubstack on login (read-only guidance)",
      status: sleepReady ? "optional" : "action-needed",
      detail: `${probe.sleep.hint} No macOS settings are modified automatically — use System Settings -> Battery/Energy -> Prevent automatic sleeping on power adapter, or run one of these manually:`,
      commands: [
        probe.commands.keepAwakeSession,
        probe.commands.keepAwakeSystem,
        probe.commands.installDaemon,
      ],
    },
    {
      step: 4,
      title: "Pair ChatGPT iPhone, Claude Mobile, or Alpha Phone over OAuth 2.1",
      status: probe.phoneReachable ? "action-needed" : "optional",
      detail: `Point your phone agent's Remote MCP URL at ${probe.urls.recommendedMcpUrl} (tier: ${probe.urls.tier}). Approve the OAuth 2.1 PKCE S256 consent screen in your browser; open ${probe.urls.localConsoleUrl} locally on your Mac for credentials, posture changes, and the Kill Switch.`,
      commands: [probe.urls.recommendedMcpUrl],
    },
  ];

  return {
    mutated: false,
    readiness: probe.readiness,
    port: probe.port,
    host: probe.host,
    tlsEnabled: probe.tlsEnabled,
    recommendedBaseUrl: probe.urls.recommendedBaseUrl,
    recommendedMcpUrl: probe.urls.recommendedMcpUrl,
    localConsoleUrl: probe.urls.localConsoleUrl,
    urlTier: probe.urls.tier,
    commands: probe.commands,
    steps,
    probe,
  };
}

export function formatRemoteStatusLines(report: RemoteAccessReadiness): readonly string[] {
  const tsSummary = !report.tailscale.installed
    ? "not installed"
    : report.tailscale.connected
      ? `${report.tailscale.backendState}${report.tailscale.dnsName ? ` (${report.tailscale.dnsName})` : ""}${report.tailscale.ipv4 ? ` · ${report.tailscale.ipv4}` : ""} · serve=${report.tailscale.serveTargetsPort ? "active" : report.tailscale.serveActive ? "other-port" : "off"}`
      : `${report.tailscale.backendState} (disconnected)`;

  const sleepSummary =
    report.sleep.acSleepMinutes !== undefined
      ? `${report.sleep.status} (AC sleep=${String(report.sleep.acSleepMinutes)}m${report.sleep.acWakeOnLan !== undefined ? `, womp=${report.sleep.acWakeOnLan ? "1" : "0"}` : ""})`
      : report.sleep.status;

  return [
    `nubstack remote access: ${report.readiness} (phoneReachable=${String(report.phoneReachable)})`,
    `  Tailscale:    ${tsSummary}`,
    `  Phone MCP:    ${report.urls.recommendedMcpUrl} [${report.urls.tier}]`,
    `  Local Airgap: ${report.urls.localConsoleUrl} (loopback only)`,
    `  Sleep Guard:  ${sleepSummary} — ${report.sleep.hint}`,
    ...report.diagnostics.map((item) => `  diagnostic:   ${item}`),
    ...report.nextSteps.map((step) => `  next:         ${step}`),
  ];
}

export function formatRemoteSetupLines(plan: RemoteSetupPlan): readonly string[] {
  const lines: string[] = [
    `nubstack remote setup (read-only plan; no host settings modified)`,
    `  readiness:    ${plan.readiness}`,
    `  Phone MCP:    ${plan.recommendedMcpUrl} [${plan.urlTier}]`,
    `  Local Airgap: ${plan.localConsoleUrl}`,
  ];
  for (const step of plan.steps) {
    lines.push(`  ${String(step.step)}. [${step.status}] ${step.title}`);
    lines.push(`     ${step.detail}`);
    for (const cmd of step.commands) {
      lines.push(`     $ ${cmd}`);
    }
  }
  lines.push(`  Teardown Tailscale Serve: ${plan.commands.tailscaleServeReset}`);
  return lines;
}
