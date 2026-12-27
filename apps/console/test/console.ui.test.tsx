// @vitest-environment happy-dom
// spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/policy/index.md, "Story: Manage capability grant lifecycle with immediate revocation and expiration"; spec/vault/index.md, "Story: Resolve people and merge duplicate identities without cycles or orphans"; spec/dispatch/index.md, "Story: Enforce posture-gated enqueue, idempotent dispatch, and single-execution claims"; spec/projection/index.md, "Story: Require exact hash human approval before single external dispatch"
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { App } from "../src/App.tsx";
import {
  createConsoleRuntime,
  dropFileToVault,
  issueCustomGrant,
  readSnapshot,
  switchVaultPosture,
  type ConsoleSearchResult,
} from "../src/runtime.vibe";

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll("button"));
  const found = buttons.find((button) => button.textContent?.includes(label));
  if (!found) {
    throw new Error(`Button not found: ${label}`);
  }
  return found;
}

function setTestUrl(url: string): void {
  const happyDom = Reflect.get(window, "happyDOM") as { readonly setURL: (nextUrl: string) => void } | undefined;
  happyDom?.setURL(url);
}

describe("nubstack Public Landing & Hidden Live Console UI", () => {
  const cleanups: (() => void)[] = [];
  let initialUrl = "";

  beforeAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    initialUrl = window.location.href;
    await import("../src/ConsolePage.tsx");
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    setTestUrl(initialUrl);
    vi.restoreAllMocks();
  });

  function mountRoot(onCleanup?: () => void) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let active = true;
    const unmount = () => {
      if (!active) return;
      active = false;
      act(() => {
        root.unmount();
      });
      container.remove();
      onCleanup?.();
    };
    cleanups.push(unmount);
    return { container, root, unmount };
  }

  function stubDisconnectedEndpoint() {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ mode: "disconnected" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }

  test("renders clean public landing on / with home link, all 8 agent launchers, demo video, and zero mock dashboard data", async () => {
    stubDisconnectedEndpoint();
    const runtime = createConsoleRuntime();
    const { container, root } = mountRoot(() => {
      void runtime.dispose();
    });

    await act(async () => {
      root.render(<App runtime={runtime} nodeOrigin="https://nubstack.dev" initialPath="/" />);
      await Promise.resolve();
      await Promise.resolve();
    });

    const homeLink = container.querySelector('a[aria-label="nubstack Home"]');
    expect(homeLink?.getAttribute("href")).toBe("/");
    expect(container.querySelector('a[aria-label="Star nubstack on GitHub"]')?.getAttribute("href")).toBe(
      "https://github.com/NubsCarson/nubstack",
    );
    expect(container.querySelector('a[href="https://vibestack.fun"]')).not.toBeNull();
    expect(container.querySelector('a[href="https://vibelang.sh"]')).not.toBeNull();
    expect(container.querySelector('a[href="https://x.com/nubsvault"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Toggle color theme"]')).toBeNull();

    const launcherLinks = Array.from(container.querySelectorAll('a[aria-label*="with nubstack skill"]'));
    expect(launcherLinks).toHaveLength(8);
    const hrefs = launcherLinks.map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.some((href) => href.startsWith("antigravity://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("codex://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("claude://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("https://chatgpt.com/"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("cursor://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("openclaw://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("hermes://"))).toBe(true);

    expect(container.querySelector("video")?.getAttribute("poster")).toBe("/demo-poster.png");
    expect(container.querySelector("video source")?.getAttribute("src")).toBe("/demo.mp4");
    expect(container.textContent).not.toContain("Sandbox Mode");
    expect(container.textContent).not.toContain("Local Security Airgap");
    expect(container.textContent).not.toContain("ElizaOS · iPhone");
    expect(container.textContent).not.toContain("cred-imessage-ro");

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const commandBar = container.querySelector('[data-nub="command"]');
    const copyButton = commandBar?.querySelector("button");
    const statusNode = commandBar?.querySelector('[role="status"]');
    expect(copyButton?.textContent).toBe("Copy");
    expect(statusNode?.className).toContain("sr-only");

    await act(async () => {
      copyButton?.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("Read https://nubstack.dev/SKILL.md and follow it.");
    expect(copyButton?.textContent).toBe("Copied ✓");
    expect(statusNode?.className).toContain("sr-only");
    expect(statusNode?.textContent).toBe("Copied");

    const timerSpan = copyButton?.querySelector('[data-nub="copy-timer"]');
    expect(timerSpan).not.toBeNull();
    act(() => {
      timerSpan?.dispatchEvent(new Event("animationend", { bubbles: true }));
    });
    expect(copyButton?.textContent).toBe("Copy");
    expect(statusNode?.textContent).toBe("");
  });

  test("skips live probe fetches on static host nubstack.dev and shows Live Node console link on 127.0.0.1", async () => {
    setTestUrl("https://nubstack.dev/");
    const staticFetchSpy = vi.spyOn(globalThis, "fetch");
    const staticMount = mountRoot();

    await act(async () => {
      staticMount.root.render(<App nodeOrigin="https://nubstack.dev" initialPath="/" />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(staticFetchSpy).not.toHaveBeenCalled();
    expect(staticMount.container.querySelector('a[aria-label="Open Local Console"]')).toBeNull();
    staticMount.unmount();
    staticFetchSpy.mockRestore();

    setTestUrl("http://127.0.0.1:4180/");
    let resolveStaleProbe: ((response: Response) => void) | undefined;
    let firstSignal: AbortSignal | undefined;
    let probeCalls = 0;
    const loopbackFetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      probeCalls += 1;
      if (probeCalls === 1) {
        firstSignal = init?.signal ?? undefined;
        return new Promise<Response>((resolve) => {
          resolveStaleProbe = resolve;
        });
      }
      if (probeCalls === 2) {
        return Promise.resolve(
          new Response(JSON.stringify({ mode: "disconnected" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ mode: "live" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });

    const staleMount = mountRoot();
    await act(async () => {
      staleMount.root.render(<App nodeOrigin="http://127.0.0.1:4180" initialPath="/" />);
      await Promise.resolve();
    });
    expect(firstSignal?.aborted).toBe(false);
    staleMount.unmount();
    expect(firstSignal?.aborted).toBe(true);

    const disconnectedMount = mountRoot();
    await act(async () => {
      disconnectedMount.root.render(<App nodeOrigin="http://127.0.0.1:4180" initialPath="/" />);
      resolveStaleProbe?.(
        new Response(JSON.stringify({ mode: "live" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(disconnectedMount.container.querySelector('a[aria-label="Open Local Console"]')).toBeNull();
    disconnectedMount.unmount();

    const liveMount = mountRoot();
    await act(async () => {
      liveMount.root.render(<App nodeOrigin="http://127.0.0.1:4180" initialPath="/" />);
      await Promise.resolve();
      await Promise.resolve();
    });
    const lastProbeCall = loopbackFetchSpy.mock.calls.at(-1);
    expect(lastProbeCall?.[0]).toBe("/api/console/snapshot");
    expect(lastProbeCall?.[1]?.signal).toBeInstanceOf(AbortSignal);
    const liveLink = liveMount.container.querySelector('a[aria-label="Open Local Console"]');
    expect(liveLink?.getAttribute("href")).toBe("/console");
    expect(liveLink?.textContent).toContain("Live Node · Console →");
  });

  test("shows honest offline screen on /console when no local daemon is connected (zero mock data)", async () => {
    stubDisconnectedEndpoint();
    const runtime = createConsoleRuntime();
    const { container, root } = mountRoot(() => {
      void runtime.dispose();
    });

    await act(async () => {
      root.render(<App runtime={runtime} nodeOrigin="https://nubstack.dev" initialPath="/console" />);
      await Promise.resolve();
    });

    expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toBe("Offline");
    expect(container.textContent).toContain("No Local nubstack Node Connected");
    expect(container.textContent).not.toContain("ElizaOS · iPhone");
    expect(container.textContent).not.toContain("cred-imessage-ro");
    expect(container.textContent).not.toContain("Tailscale HTTPS Ready");
    expect(container.textContent).not.toContain("ts.net");
  });

  test("renders live local console on /console backed by /api/console/snapshot, /api/console/search, and CSRF-guarded /api/console/action", async () => {
    const backendRuntime = createConsoleRuntime();
    backendRuntime.runSync(
      issueCustomGrant({
        actorId: "Local Owner",
        trustedAgent: true,
        allowedSpaces: ["SpaceDev", "SpaceFiles", "SpaceNotes", "SpacePersonalComms"],
        allowedSources: ["notes", "files"],
        maxSensitivity: "PersonalLevel",
        restrictedElevated: false,
      }),
    );
    backendRuntime.runSync(
      dropFileToVault({
        fileName: "architecture.md",
        mimeKind: "text/markdown",
        bytes: [78, 117, 98, 83, 116, 97, 99, 107],
        snippet: "Node 26 SQLite FTS5 live vault note",
        space: "Notes",
        kind: "NoteItem",
        sensitivity: "StandardLevel",
      }),
    );
    const initialLive = {
      ...backendRuntime.runSync(readSnapshot()),
      mode: "live" as const,
      dataDir: "/tmp/nubstack-live",
      stats: {
        totalItems: 47116,
        totalBlobs: 42000,
        totalPeople: 12,
        totalThreads: 980,
        totalAudit: 14,
        totalSecrets: 1,
      },
      remoteAccess: {
        probedAt: "2026-12-27T02:00:00.000Z",
        readiness: "ready" as const,
        port: 4180,
        host: "127.0.0.1",
        tlsEnabled: false,
        phoneReachable: true,
        tailscale: {
          installed: true,
          binary: "tailscale",
          backendState: "Running" as const,
          connected: true,
          dnsName: "mac-studio.tail1234.ts.net",
          magicDnsEnabled: true,
          ipv4: "100.101.102.103",
          httpsCertsEnabled: true,
          serveActive: true,
          serveTargetsPort: true,
          serveHttpsUrl: "https://mac-studio.tail1234.ts.net",
          serveProxyTarget: "http://127.0.0.1:4180",
          serveHandlers: ["https://mac-studio.tail1234.ts.net -> http://127.0.0.1:4180"],
          peerCount: 3,
          onlinePeerCount: 2,
        },
        sleep: {
          platform: "darwin",
          supported: true,
          status: "sleep-risk" as const,
          acSleepMinutes: 10,
          acWakeOnLan: false,
          hint: "Mac sleeps after 10 min on AC power, which drops remote phone access. Use `caffeinate -s` or disable automatic sleeping on AC power in System Settings.",
        },
        urls: {
          tier: "tailscale-https" as const,
          recommendedBaseUrl: "https://mac-studio.tail1234.ts.net",
          recommendedMcpUrl: "https://mac-studio.tail1234.ts.net/mcp",
          localConsoleUrl: "http://127.0.0.1:4180/console",
          candidates: [],
        },
        commands: {
          installTailscale: "brew install --cask tailscale",
          tailscaleUp: "tailscale up",
          tailscaleServe: "tailscale serve --bg https / http://127.0.0.1:4180",
          tailscaleServeReset: "tailscale serve reset",
          startServer: "nubstack serve --port 4180 --issuer https://mac-studio.tail1234.ts.net --relay --watch",
          installDaemon: "nubstack daemon install --port 4180 --issuer https://mac-studio.tail1234.ts.net",
          keepAwakeSession: "caffeinate -s",
          keepAwakeSystem: "sudo pmset -c sleep 0 womp 1",
        },
        diagnostics: [],
        nextSteps: [],
      },
    };
    const afterPosture = {
      ...backendRuntime.runSync(switchVaultPosture("Paranoid")),
      mode: "live" as const,
      dataDir: "/tmp/nubstack-live",
      stats: initialLive.stats,
      remoteAccess: initialLive.remoteAccess,
    };

    const ftsMatch: ConsoleSearchResult = {
      query: "FTS5",
      source: "all",
      totalReturned: 1,
      vaultItems: initialLive.vault.items,
      items: initialLive.metadata.items,
    };

    const calls: { readonly url: string; readonly method: string; readonly csrf: string | null; readonly body: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? init.body : "";
      calls.push({ url, method, csrf: headers.get("x-nubstack-console"), body });
      if (url.endsWith("/api/console/snapshot")) {
        return Promise.resolve(
          new Response(JSON.stringify(initialLive), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.includes("/api/console/search")) {
        return Promise.resolve(
          new Response(JSON.stringify(ftsMatch), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify(afterPosture), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });

    const uiRuntime = createConsoleRuntime();
    const { container, root } = mountRoot(() => {
      void uiRuntime.dispose();
      void backendRuntime.dispose();
    });

    await act(async () => {
      root.render(<App runtime={uiRuntime} nodeOrigin="http://127.0.0.1:4180" initialPath="/console" />);
      await Promise.resolve();
    });

    expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toBe("Live Node");
    expect(container.textContent).toContain("47,116");
    expect(container.textContent).toContain("/tmp/nubstack-live");
    expect(container.querySelector('[aria-label="Remote access readiness"]')?.textContent).toBe("Tailscale HTTPS Ready");
    expect(container.textContent).toContain("https://mac-studio.tail1234.ts.net/mcp");
    expect(container.textContent).toContain("Sleep Risk");
    expect(container.textContent).toContain("caffeinate -s");

    await act(async () => {
      findButton(container, "Paranoid").click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const actionCall = calls.find((c) => c.url.endsWith("/api/console/action"));
    expect(actionCall?.method).toBe("POST");
    expect(actionCall?.csrf).toBe("1");
    expect(actionCall?.body).toContain('"action":"setPosture"');
    expect(container.querySelector('output[aria-label="Active posture"]')?.textContent).toContain("Paranoid");

    await act(async () => {
      findButton(container, "Refresh Probe").click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls.some((c) => c.url.endsWith("/api/console/action") && c.body.includes('"action":"refreshRemote"'))).toBe(true);

    act(() => {
      findButton(container, "Files & Search").click();
    });
    expect(container.textContent).toContain("Local File Drop");
    expect(container.textContent).toContain("architecture.md");

    const searchInput = container.querySelector('input[aria-label="Unified Vault Search"]') as HTMLInputElement;
    act(() => {
      Reflect.set(HTMLInputElement.prototype, "value", "FTS5", searchInput);
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      findButton(container, "Search FTS5").click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(calls.some((c) => c.url.includes("/api/console/search?q=FTS5"))).toBe(true);
    expect(container.textContent).toContain("SQLite FTS5 Matches (1)");

    act(() => {
      findButton(container, "Dispatch & Runners").click();
    });
    expect(container.textContent).toContain("No peer runners registered yet");

    act(() => {
      findButton(container, "Projection Gate").click();
    });
    expect(container.textContent).toContain("No projection capsules drafted yet");
  });

  test("renders honest Local Only remote access state when Tailscale is not installed", async () => {
    const backendRuntime = createConsoleRuntime();
    const localOnlyLive = {
      ...backendRuntime.runSync(readSnapshot()),
      mode: "live" as const,
      dataDir: "/tmp/nubstack-local",
      remoteAccess: {
        probedAt: "2026-12-27T02:05:00.000Z",
        readiness: "not-installed" as const,
        port: 4180,
        host: "127.0.0.1",
        tlsEnabled: false,
        phoneReachable: false,
        tailscale: {
          installed: false,
          binary: "tailscale",
          backendState: "NotInstalled" as const,
          connected: false,
          magicDnsEnabled: false,
          httpsCertsEnabled: false,
          serveActive: false,
          serveTargetsPort: false,
          serveHandlers: [],
          peerCount: 0,
          onlinePeerCount: 0,
          error: "Tailscale CLI not found on PATH",
        },
        sleep: {
          platform: "darwin",
          supported: true,
          status: "ready" as const,
          acSleepMinutes: 0,
          acWakeOnLan: true,
          hint: "AC Power sleep is disabled (sleep=0) with Wake for network access enabled.",
        },
        urls: {
          tier: "loopback" as const,
          recommendedBaseUrl: "http://127.0.0.1:4180",
          recommendedMcpUrl: "http://127.0.0.1:4180/mcp",
          localConsoleUrl: "http://127.0.0.1:4180/console",
          candidates: [],
        },
        commands: {
          installTailscale: "brew install --cask tailscale",
          tailscaleUp: "tailscale up",
          tailscaleServe: "tailscale serve --bg https / http://127.0.0.1:4180",
          tailscaleServeReset: "tailscale serve reset",
          startServer: "nubstack serve --port 4180 --issuer https://<your-mac>.<your-tailnet>.ts.net --relay --watch",
          installDaemon: "nubstack daemon install --port 4180 --issuer https://<your-mac>.<your-tailnet>.ts.net",
          keepAwakeSession: "caffeinate -s",
          keepAwakeSystem: "sudo pmset -c sleep 0 womp 1",
        },
        diagnostics: [],
        nextSteps: [],
      },
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(localOnlyLive), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const uiRuntime = createConsoleRuntime();
    const { container, root } = mountRoot(() => {
      void uiRuntime.dispose();
      void backendRuntime.dispose();
    });

    await act(async () => {
      root.render(<App runtime={uiRuntime} nodeOrigin="http://127.0.0.1:4180" initialPath="/console" />);
      await Promise.resolve();
    });

    expect(container.querySelector('[aria-label="Remote access readiness"]')?.textContent).toBe("Local Only");
    expect(container.textContent).toContain("http://127.0.0.1:4180/mcp");
    expect(container.textContent).toContain("Awake on AC");
    expect(container.textContent).toContain("brew install --cask tailscale");
    expect(container.textContent).not.toContain("mac-studio.tail1234.ts.net");
  });
});
