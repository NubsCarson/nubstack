// spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/dispatch/index.md, "Story: Register runners and caller grants while keeping credentials airgapped"; spec/sync/index.md, "Story: Authorize and revoke device DIDs across personal hardware"
import { describe, expect, test } from "vitest";
import {
  buildRemoteSetupPlan,
  collectLanIpv4s,
  formatRemoteSetupLines,
  formatRemoteStatusLines,
  isTailscaleIpv4,
  parseMacPmsetCustom,
  parseTailscaleServeStatusJson,
  parseTailscaleStatusJson,
  probeMacSleepReadiness,
  probeRemoteAccess,
  probeTailscale,
  proxyTargetMatchesLocalPort,
  resolveRemoteAccessUrls,
  type ExecFileAsyncFn,
} from "../src/index.ts";

function makeEnoent(bin: string): Error & { code: string } {
  const err = new Error(`spawn ${bin} ENOENT`) as Error & { code: string };
  err.code = "ENOENT";
  return err;
}

const SAMPLE_PMSET_READY = [
  "Battery Power:",
  " Sleep On Power Button 1",
  " displaysleep         5",
  " womp                 1",
  " networkoversleep     0",
  " sleep                1",
  " tcpkeepalive         1",
  " disksleep            10",
  "AC Power:",
  " Sleep On Power Button 1",
  " powernap             1",
  " displaysleep         0",
  " womp                 1",
  " networkoversleep     0",
  " sleep                0",
  " tcpkeepalive         1",
  " disksleep            10",
].join("\n");

const SAMPLE_PMSET_SLEEP_RISK = [
  "AC Power:",
  " Sleep On Power Button 1",
  " displaysleep         10",
  " womp                 0",
  " sleep                15",
  " tcpkeepalive         1",
  " disksleep            10",
].join("\n");

const SAMPLE_TS_RUNNING_JSON = JSON.stringify({
  Version: "1.82.0",
  BackendState: "Running",
  MagicDNSSuffix: "tail1234.ts.net",
  CertDomains: ["mac-studio.tail1234.ts.net"],
  Self: {
    HostName: "mac-studio",
    DNSName: "mac-studio.tail1234.ts.net.",
    TailscaleIPs: ["100.101.102.103", "fd7a:115c:a1e0::1"],
    Online: true,
  },
  CurrentTailnet: {
    Name: "example-tailnet",
    MagicDNSSuffix: "tail1234.ts.net",
    MagicDNSEnabled: true,
  },
  Peer: {
    "node-phone": { Online: true },
    "node-vps": { Online: false },
  },
});

const SAMPLE_TS_SERVE_ACTIVE_JSON = JSON.stringify({
  TCP: {
    "443": { HTTPS: true },
  },
  Web: {
    "mac-studio.tail1234.ts.net:443": {
      Handlers: {
        "/": {
          Proxy: "http://127.0.0.1:4180",
        },
      },
    },
  },
});

describe('Tailscale & always-on macOS remote access probe (spec/dispatch/index.md, "Story: Register runners and caller grants while keeping credentials airgapped")', () => {
  test('degrades gracefully when Tailscale is not installed and resolves LAN then loopback URLs (spec/dispatch/index.md, "Story: Register runners and caller grants while keeping credentials airgapped")', async () => {
    const calls: Array<{ readonly bin: string; readonly args: readonly string[] }> = [];
    const execFileFn: ExecFileAsyncFn = (bin, args) => {
      calls.push({ bin, args });
      if (bin === "pmset") {
        return Promise.resolve({ stdout: SAMPLE_PMSET_READY, stderr: "" });
      }
      return Promise.reject(makeEnoent(bin));
    };

    const withLan = await probeRemoteAccess({
      port: 4180,
      host: "127.0.0.1",
      platform: "darwin",
      execFileFn,
      lanIpv4s: ["192.168.1.42"],
      now: () => new Date("2026-12-27T02:00:00.000Z"),
    });

    expect(withLan.readiness).toBe("not-installed");
    expect(withLan.phoneReachable).toBe(false);
    expect(withLan.tailscale.installed).toBe(false);
    expect(withLan.tailscale.backendState).toBe("NotInstalled");
    expect(withLan.urls.tier).toBe("lan");
    expect(withLan.urls.recommendedBaseUrl).toBe("http://192.168.1.42:4180");
    expect(withLan.urls.recommendedMcpUrl).toBe("http://192.168.1.42:4180/mcp");
    expect(withLan.urls.localConsoleUrl).toBe("http://127.0.0.1:4180/console");
    expect(withLan.sleep.status).toBe("ready");
    expect(withLan.sleep.acSleepMinutes).toBe(0);
    expect(withLan.sleep.acWakeOnLan).toBe(true);
    expect(withLan.commands.installTailscale).toBe("brew install --cask tailscale");
    expect(withLan.commands.tailscaleServe).toBe("tailscale serve --bg https / http://127.0.0.1:4180");
    expect(calls.some((c) => c.bin === "tailscale" && c.args[0] === "status")).toBe(true);
    expect(calls.some((c) => c.bin === "pmset" && c.args[0] === "-g" && c.args[1] === "custom")).toBe(true);

    const loopbackOnly = await probeRemoteAccess({
      port: 4180,
      host: "127.0.0.1",
      platform: "darwin",
      execFileFn,
      lanIpv4s: [],
    });
    expect(loopbackOnly.urls.tier).toBe("loopback");
    expect(loopbackOnly.urls.recommendedBaseUrl).toBe("http://127.0.0.1:4180");
    expect(loopbackOnly.urls.recommendedMcpUrl).toBe("http://127.0.0.1:4180/mcp");

    const plan = buildRemoteSetupPlan(withLan);
    expect(plan.mutated).toBe(false);
    expect(plan.steps).toHaveLength(4);
    expect(plan.steps[0]?.commands).toContain("brew install --cask tailscale");
    expect(plan.steps[1]?.commands).toContain("tailscale serve --bg https / http://127.0.0.1:4180");
    expect(formatRemoteSetupLines(plan).join("\n")).toContain("no host settings modified");
    expect(formatRemoteStatusLines(withLan).join("\n")).toContain("not-installed");
  });

  test('falls back to /Applications/Tailscale.app on macOS when tailscale is not on PATH (spec/sync/index.md, "Story: Authorize and revoke device DIDs across personal hardware")', async () => {
    const appBin = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    const execFileFn: ExecFileAsyncFn = (bin, args) => {
      if (bin === "tailscale") {
        return Promise.reject(makeEnoent(bin));
      }
      if (bin === appBin && args[0] === "status") {
        return Promise.resolve({ stdout: SAMPLE_TS_RUNNING_JSON, stderr: "" });
      }
      if (bin === appBin && args[0] === "serve") {
        return Promise.resolve({ stdout: SAMPLE_TS_SERVE_ACTIVE_JSON, stderr: "" });
      }
      return Promise.reject(new Error(`Unexpected command: ${bin} ${args.join(" ")}`));
    };

    const ts = await probeTailscale({
      port: 4180,
      platform: "darwin",
      execFileFn,
      pathExists: (filePath) => filePath === appBin,
    });

    expect(ts.installed).toBe(true);
    expect(ts.binary).toBe(appBin);
    expect(ts.connected).toBe(true);
    expect(ts.dnsName).toBe("mac-studio.tail1234.ts.net");
    expect(ts.ipv4).toBe("100.101.102.103");
    expect(ts.serveActive).toBe(true);
    expect(ts.serveTargetsPort).toBe(true);
    expect(ts.serveHttpsUrl).toBe("https://mac-studio.tail1234.ts.net");
    expect(ts.peerCount).toBe(2);
    expect(ts.onlinePeerCount).toBe(1);
  });

  test('reports logged-out and stopped Tailscale states cleanly and scrubs secret-like stderr (spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures")', async () => {
    const needsLoginExec: ExecFileAsyncFn = (_bin, args) => {
      if (args[0] === "status") {
        return Promise.resolve({
          stdout: JSON.stringify({
            Version: "1.82.0",
            BackendState: "NeedsLogin",
            Self: { Online: false, TailscaleIPs: [] },
          }),
          stderr: "",
        });
      }
      return Promise.reject(new Error("serve should not be called when disconnected"));
    };

    const report = await probeRemoteAccess({
      port: 4180,
      platform: "linux",
      execFileFn: needsLoginExec,
      lanIpv4s: ["10.0.0.12"],
    });
    expect(report.readiness).toBe("needs-login");
    expect(report.phoneReachable).toBe(false);
    expect(report.tailscale.installed).toBe(true);
    expect(report.tailscale.backendState).toBe("NeedsLogin");
    expect(report.sleep.status).toBe("not-applicable");
    expect(report.urls.tier).toBe("lan");

    const stoppedExec: ExecFileAsyncFn = () => {
      const err = new Error("failed to connect to local tailscaled with token=ghp_1234567890abcdefghij1234567890") as Error & {
        stderr?: string;
      };
      err.stderr = "failed to connect to local tailscaled token=ghp_1234567890abcdefghij1234567890";
      return Promise.reject(err);
    };

    const stopped = await probeTailscale({ platform: "linux", execFileFn: stoppedExec });
    expect(stopped.installed).toBe(true);
    expect(stopped.backendState).toBe("Stopped");
    expect(stopped.connected).toBe(false);
    expect(stopped.error).not.toContain("ghp_1234567890abcdefghij1234567890");
    expect(stopped.error).toContain("[REDACTED:GITHUB_TOKEN]");
  });

  test('detects active Tailscale Serve HTTPS, Foreground routes, and port mismatches accurately (spec/dispatch/index.md, "Story: Register runners and caller grants while keeping credentials airgapped")', async () => {
    expect(proxyTargetMatchesLocalPort("http://127.0.0.1:4180", 4180)).toBe(true);
    expect(proxyTargetMatchesLocalPort("http://localhost:4180", 4180)).toBe(true);
    expect(proxyTargetMatchesLocalPort("https+insecure://127.0.0.1:4180", 4180)).toBe(true);
    expect(proxyTargetMatchesLocalPort("http://[::1]:4180", 4180)).toBe(true);
    expect(proxyTargetMatchesLocalPort("http://127.0.0.1:3000", 4180)).toBe(false);
    expect(proxyTargetMatchesLocalPort("http://192.168.1.9:4180", 4180)).toBe(false);

    const fgServe = parseTailscaleServeStatusJson(
      JSON.stringify({
        Foreground: {
          "session-1": {
            Web: {
              "mac-studio.tail1234.ts.net:8443": {
                Handlers: {
                  "/": { Proxy: "http://localhost:4180" },
                },
              },
            },
          },
        },
      }),
      4180,
    );
    expect(fgServe.serveActive).toBe(true);
    expect(fgServe.serveTargetsPort).toBe(true);
    expect(fgServe.serveHttpsUrl).toBe("https://mac-studio.tail1234.ts.net:8443");

    const mismatchExec: ExecFileAsyncFn = (bin, args) => {
      if (bin === "pmset") return Promise.resolve({ stdout: SAMPLE_PMSET_READY, stderr: "" });
      if (args[0] === "status") return Promise.resolve({ stdout: SAMPLE_TS_RUNNING_JSON, stderr: "" });
      return Promise.resolve({
        stdout: JSON.stringify({
          Web: {
            "mac-studio.tail1234.ts.net:443": {
              Handlers: {
                "/": { Proxy: "http://127.0.0.1:3000" },
              },
            },
          },
        }),
        stderr: "",
      });
    };

    const mismatch = await probeRemoteAccess({
      port: 4180,
      platform: "darwin",
      execFileFn: mismatchExec,
      lanIpv4s: ["192.168.1.42"],
    });
    expect(mismatch.tailscale.serveActive).toBe(true);
    expect(mismatch.tailscale.serveTargetsPort).toBe(false);
    expect(mismatch.readiness).toBe("needs-serve");
    expect(mismatch.phoneReachable).toBe(false);
    expect(mismatch.diagnostics.some((d) => d.includes("port 4180"))).toBe(true);

    const readyExec: ExecFileAsyncFn = (bin, args) => {
      if (bin === "pmset") return Promise.resolve({ stdout: SAMPLE_PMSET_READY, stderr: "" });
      if (args[0] === "status") return Promise.resolve({ stdout: SAMPLE_TS_RUNNING_JSON, stderr: "" });
      return Promise.resolve({ stdout: SAMPLE_TS_SERVE_ACTIVE_JSON, stderr: "" });
    };

    const ready = await probeRemoteAccess({
      port: 4180,
      platform: "darwin",
      execFileFn: readyExec,
      lanIpv4s: ["192.168.1.42"],
    });
    expect(ready.readiness).toBe("ready");
    expect(ready.phoneReachable).toBe(true);
    expect(ready.urls.tier).toBe("tailscale-https");
    expect(ready.urls.recommendedBaseUrl).toBe("https://mac-studio.tail1234.ts.net");
    expect(ready.urls.recommendedMcpUrl).toBe("https://mac-studio.tail1234.ts.net/mcp");
    expect(ready.urls.candidates.map((c) => c.tier)).toEqual([
      "tailscale-https",
      "tailscale-ipv4",
      "lan",
      "loopback",
    ]);
  });

  test('enforces strict Tailscale-first URL resolution precedence and filters Tailscale/link-local LAN IPs (spec/sync/index.md, "Story: Authorize and revoke device DIDs across personal hardware")', () => {
    expect(isTailscaleIpv4("100.64.0.1")).toBe(true);
    expect(isTailscaleIpv4("100.127.255.254")).toBe(true);
    expect(isTailscaleIpv4("100.63.0.1")).toBe(false);
    expect(isTailscaleIpv4("100.128.0.1")).toBe(false);
    expect(isTailscaleIpv4("192.168.1.10")).toBe(false);

    const lanIps = collectLanIpv4s(() => ({
      lo0: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }],
      utun4: [{ address: "100.101.102.103", netmask: "255.192.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "100.101.102.103/10" }],
      en1: [{ address: "169.254.12.34", netmask: "255.255.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "169.254.12.34/16" }],
      en0: [{ address: "192.168.1.50", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "192.168.1.50/24" }],
      en2: [{ address: "203.0.113.5", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "203.0.113.5/24" }],
    }));
    expect(lanIps).toEqual(["192.168.1.50", "203.0.113.5"]);

    const tsIpv4Only = parseTailscaleStatusJson(
      JSON.stringify({
        BackendState: "Running",
        Self: { TailscaleIPs: ["100.88.1.9"], Online: true },
      }),
    );
    const tier2 = resolveRemoteAccessUrls({
      port: 4180,
      host: "127.0.0.1",
      tlsEnabled: false,
      tailscale: tsIpv4Only,
      lanIpv4s: ["192.168.1.50"],
    });
    expect(tier2.tier).toBe("tailscale-ipv4");
    expect(tier2.recommendedBaseUrl).toBe("http://100.88.1.9:4180");
    expect(tier2.candidates.map((c) => c.tier)).toEqual(["tailscale-ipv4", "lan", "loopback"]);

    const tsDisconnected = parseTailscaleStatusJson(JSON.stringify({ BackendState: "Stopped" }));
    const tier3 = resolveRemoteAccessUrls({
      port: 4180,
      host: "127.0.0.1",
      tlsEnabled: false,
      tailscale: tsDisconnected,
      lanIpv4s: ["192.168.1.50"],
    });
    expect(tier3.tier).toBe("lan");
    expect(tier3.recommendedBaseUrl).toBe("http://192.168.1.50:4180");

    const tier4 = resolveRemoteAccessUrls({
      port: 4180,
      host: "127.0.0.1",
      tlsEnabled: false,
      tailscale: tsDisconnected,
      lanIpv4s: [],
    });
    expect(tier4.tier).toBe("loopback");
    expect(tier4.recommendedBaseUrl).toBe("http://127.0.0.1:4180");
  });

  test('parses macOS pmset -g custom sleep readiness without confusing displaysleep or button settings (spec/dispatch/index.md, "Story: Register runners and caller grants while keeping credentials airgapped")', async () => {
    const ready = parseMacPmsetCustom(SAMPLE_PMSET_READY);
    expect(ready.status).toBe("ready");
    expect(ready.acSleepMinutes).toBe(0);
    expect(ready.batterySleepMinutes).toBe(1);
    expect(ready.acWakeOnLan).toBe(true);
    expect(ready.acTcpKeepAlive).toBe(true);
    expect(ready.acPowerNap).toBe(true);

    const risk = parseMacPmsetCustom(SAMPLE_PMSET_SLEEP_RISK);
    expect(risk.status).toBe("sleep-risk");
    expect(risk.acSleepMinutes).toBe(15);
    expect(risk.acWakeOnLan).toBe(false);
    expect(risk.hint).toContain("15 min");
    expect(risk.hint).toContain("caffeinate -s");

    const failedPmset = await probeMacSleepReadiness({
      platform: "darwin",
      execFileFn: () => Promise.reject(new Error("pmset unavailable")),
    });
    expect(failedPmset.status).toBe("unknown");
    expect(failedPmset.error).toContain("pmset unavailable");

    let calledOnLinux = false;
    const linux = await probeMacSleepReadiness({
      platform: "linux",
      execFileFn: () => {
        calledOnLinux = true;
        return Promise.resolve({ stdout: "", stderr: "" });
      },
    });
    expect(calledOnLinux).toBe(false);
    expect(linux.status).toBe("not-applicable");
    expect(linux.supported).toBe(false);
  });
});
