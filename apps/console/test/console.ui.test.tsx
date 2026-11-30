// @vitest-environment happy-dom
// spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/policy/index.md, "Story: Manage capability grant lifecycle with immediate revocation and expiration"; spec/vault/index.md, "Story: Resolve people and merge duplicate identities without cycles or orphans"; spec/dispatch/index.md, "Story: Enforce posture-gated enqueue, idempotent dispatch, and single-execution claims"; spec/projection/index.md, "Story: Require exact hash human approval before single external dispatch"
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createConsoleRuntime, readSnapshot, switchVaultPosture } from "../src/runtime.vibe";

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll("button"));
  const found = buttons.find((button) => button.textContent?.includes(label));
  if (!found) {
    throw new Error(`Button not found: ${label}`);
  }
  return found;
}

describe("Nub Stack Console UI journeys", () => {
  const cleanups: (() => void)[] = [];

  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.restoreAllMocks();
  });

  function stubSandboxEndpoint() {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ mode: "sandbox" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }

  test("renders all 8 agent-deeplinks launchers, switches postures, seals opaque credentials, and executes kill switch", () => {
    stubSandboxEndpoint();
    const runtime = createConsoleRuntime();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    cleanups.push(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      void runtime.dispose();
    });

    act(() => {
      root.render(<App runtime={runtime} nodeOrigin="http://localhost:5173" />);
    });

    const launcherLinks = Array.from(container.querySelectorAll('a[aria-label*="with Nub Stack skill"]'));
    expect(launcherLinks).toHaveLength(8);
    const hrefs = launcherLinks.map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.every((href) => href.length > 0)).toBe(true);
    expect(hrefs.some((href) => href.startsWith("antigravity://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("codex://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("claude://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("https://chatgpt.com/"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("cursor://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("openclaw://"))).toBe(true);
    expect(hrefs.some((href) => href.startsWith("hermes://"))).toBe(true);
    expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toBe("Sandbox Mode");

    act(() => {
      findButton(container, "Paranoid").click();
    });
    expect(container.querySelector('output[aria-label="Active posture"]')?.textContent).toContain("Paranoid");

    expect(container.textContent).not.toContain("sealed-imessage-read-cursor");
    expect(container.textContent).not.toContain("sealed-local-hardware-enclave-key");

    act(() => {
      findButton(container, "Dev Only").click();
    });
    expect(container.textContent).toContain("Activated ElizaOS · iPhone (Dev Only)");

    act(() => {
      findButton(container, "Kill Switch (Revoke All)").click();
    });
    expect(container.textContent).toContain("All agent grants are revoked");
  });

  test("navigates across Files & Search, Dispatch & Runners, and Projection Gate workflows", () => {
    stubSandboxEndpoint();
    const runtime = createConsoleRuntime();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    cleanups.push(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      void runtime.dispose();
    });

    act(() => {
      root.render(<App runtime={runtime} nodeOrigin="http://localhost:5173" />);
    });

    act(() => {
      findButton(container, "Files & Search").click();
    });
    expect(container.textContent).toContain("Nextcloud File Drop");
    expect(container.textContent).toContain("People Graph");
    expect(container.textContent).toContain("iMessage · Shaw");
    expect(container.textContent).not.toContain("Restricted hardware recovery checklist");
    expect(container.textContent).not.toContain("Down to pair on the local ElizaOS bridge");
    expect(container.textContent).toContain("Redacted by active security posture");

    act(() => {
      findButton(container, "Dispatch & Runners").click();
    });
    expect(container.textContent).toContain("claude-mac");
    expect(container.textContent).toContain("codex-mac");
    expect(container.textContent).toContain("claude-vps");
    expect(container.textContent).toContain("eliza-phone");

    act(() => {
      findButton(container, "Approve Task").click();
    });
    expect(container.textContent).toContain("Approved task task-phone-01");

    act(() => {
      findButton(container, "Projection Gate").click();
    });
    expect(container.textContent).toContain("Zero-Raw-Data Attestation Verified");
    expect(container.textContent).not.toContain("private-vault-context-never-disclosed");

    act(() => {
      findButton(container, "Approve & Dispatch").click();
    });
    expect(container.textContent).toContain("Dispatched cap-match-01 to the-network.app");
  });

  test("switches into Live Node mode when GET /api/console/snapshot returns live state and posts actions with CSRF header", async () => {
    const runtime = createConsoleRuntime();
    const initialLive = { ...runtime.runSync(readSnapshot()), mode: "live" as const, dataDir: "/tmp/nubstack-live" };
    const afterPosture = {
      ...runtime.runSync(switchVaultPosture("Paranoid")),
      mode: "live" as const,
      dataDir: "/tmp/nubstack-live",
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
      return Promise.resolve(
        new Response(JSON.stringify(afterPosture), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });

    const uiRuntime = createConsoleRuntime();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    cleanups.push(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
      void uiRuntime.dispose();
      void runtime.dispose();
    });

    await act(async () => {
      root.render(<App runtime={uiRuntime} nodeOrigin="http://localhost:5173" />);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toBe("Live Node");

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
  });
});
