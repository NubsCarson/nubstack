// spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/projection/index.md, "Story: Draft PII-scrubbed projection capsules without exposing raw vault items"
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { App } from "../src/App.tsx";
import ConsolePage from "../src/ConsolePage.tsx";
import { createConsoleRuntime } from "../src/runtime.vibe";

describe("Console Chromium browser", () => {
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
    return { container, root };
  }

  test("renders public landing with 8 agent launchers and zero mock data", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ mode: "disconnected" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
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
    const launcherLinks = container.querySelectorAll('a[aria-label*="with nubstack skill"]');
    expect(launcherLinks).toHaveLength(8);
    expect(container.textContent).not.toContain("Sandbox Mode");
    expect(container.textContent).not.toContain("ElizaOS · iPhone");
    expect(container.textContent).not.toContain("cred-imessage-ro");
  });

  test("renders offline /console airgap screen without mock data", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ mode: "disconnected" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const runtime = createConsoleRuntime();
    const { container, root } = mountRoot(() => {
      void runtime.dispose();
    });

    act(() => {
      root.render(<ConsolePage runtime={runtime} />);
    });
    await vi.waitFor(async () => {
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toBe("Offline");
    });

    expect(container.textContent).toContain("No Local nubstack Node Connected");
    expect(container.textContent).not.toContain("Sandbox Mode");
    expect(container.textContent).not.toContain("shawmakesmagic");
  });
});
