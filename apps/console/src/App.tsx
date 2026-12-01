import { cn, focusRing } from "@repo/ui";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { AgentLauncherBar } from "./components/AgentLauncherBar.tsx";
import { BentoShowcase } from "./components/BentoShowcase.tsx";
import { CopyButton } from "./components/CopyButton.tsx";
import { AppShell } from "./components/shared.tsx";
import type { ManagedRuntime } from "effect";
import type { ConsoleServices } from "./runtime.vibe";

const LazyConsolePage = lazy(() => import("./ConsolePage.tsx"));

function defaultOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null") {
    return window.location.origin;
  }
  return "http://localhost:5173";
}

function readCurrentPath(initialPath?: string): string {
  if (initialPath !== undefined) return initialPath;
  if (typeof window !== "undefined" && typeof window.location?.pathname === "string") {
    return window.location.pathname;
  }
  return "/";
}

function isConsoleRoute(pathname: string): boolean {
  return pathname.replace(/\/+$/, "") === "/console";
}

function isStaticPublicHost(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location?.hostname?.toLowerCase() ?? "";
  return host === "nubstack.dev" || host === "www.nubstack.dev" || host.endsWith(".github.io");
}

const liveProbeListeners = new Set<() => void>();
let liveProbeValue = false;
let liveProbeGen = 0;
let liveProbeController: AbortController | null = null;

function subscribeLiveProbe(listener: () => void): () => void {
  liveProbeListeners.add(listener);
  if (liveProbeController === null && typeof fetch === "function" && typeof window !== "undefined") {
    const protocol = window.location?.protocol;
    if (protocol === "http:" || protocol === "https:") {
      liveProbeGen += 1;
      const gen = liveProbeGen;
      const controller = new AbortController();
      liveProbeController = controller;
      void fetch("/api/console/snapshot", {
        headers: { accept: "application/json" },
        signal: controller.signal,
      })
        .then((res) => (gen === liveProbeGen && res.ok ? (res.json() as Promise<unknown>) : null))
        .then((data) => {
          if (gen !== liveProbeGen) return;
          const next = typeof data === "object" && data !== null && "mode" in data && data.mode === "live";
          if (next !== liveProbeValue) {
            liveProbeValue = next;
            for (const notify of liveProbeListeners) notify();
          }
        })
        .catch(() => undefined);
    }
  }
  return () => {
    liveProbeListeners.delete(listener);
    if (liveProbeListeners.size === 0) {
      liveProbeGen += 1;
      liveProbeController?.abort();
      liveProbeController = null;
      liveProbeValue = false;
    }
  };
}

function noopSubscribe(): () => void {
  return () => undefined;
}

function readFalse(): boolean {
  return false;
}

function readLiveProbe(): boolean {
  return liveProbeValue;
}

function useLiveNodeDetected(enabled: boolean): boolean {
  return useSyncExternalStore(
    enabled ? subscribeLiveProbe : noopSubscribe,
    enabled ? readLiveProbe : readFalse,
    readFalse,
  );
}

const QUICKSTART_SNIPPET = `npx @nubstack/cli init --posture Compartments
npx @nubstack/cli serve --relay --watch`;

function PublicLandingMain({ nodeOrigin }: { readonly nodeOrigin: string }) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-12 px-4 pt-10 pb-24 sm:px-6">
      <AgentLauncherBar nodeOrigin={nodeOrigin} />

      <section id="demo" aria-label="Product walkthrough video" className="scroll-mt-24">
        <div data-nub="video" className="overflow-hidden rounded-xl border border-border bg-card">
          <video
            controls
            playsInline
            preload="metadata"
            poster="/demo-poster.png"
            width={1280}
            height={720}
            className="aspect-video w-full bg-background object-cover"
          >
            <source src="/demo.mp4" type="video/mp4" />
          </video>
        </div>
      </section>

      <BentoShowcase />

      <section aria-labelledby="quickstart-caption" className="flex flex-col gap-3 border-t border-border/70 pt-10">
        <figure className="flex flex-col gap-3">
          <figcaption
            id="quickstart-caption"
            className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-foreground"
          >
            <span className="flex flex-wrap items-baseline gap-2">
              <span>Or run it yourself</span>
              <span className="font-mono text-xs font-normal text-muted-foreground">
                (if you&apos;ve got fingers to spare)
              </span>
            </span>
            <CopyButton text={QUICKSTART_SNIPPET} variant="subtle" />
          </figcaption>
          <pre
            role="region"
            aria-labelledby="quickstart-caption"
            tabIndex={0}
            data-nub="code"
            className="overflow-x-auto rounded-xl border border-border bg-card p-4 font-mono text-xs leading-relaxed text-foreground"
          >
            <code>{QUICKSTART_SNIPPET}</code>
          </pre>
        </figure>
      </section>
    </main>
  );
}

function ConsoleLoadingFallback() {
  return (
    <AppShell
      onConsolePage
      statusSlot={
        <span
          aria-label="Console connection mode"
          className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground"
        >
          Connecting
        </span>
      }
    >
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-10 pb-20 sm:px-6">
        <div className="mx-auto mt-12 flex max-w-xl flex-col gap-3 rounded-lg border border-border bg-card p-6 text-center text-card-foreground shadow-sm">
          <h1 className="text-lg font-semibold text-foreground">Loading Local Security Airgap…</h1>
          <p className="text-xs text-muted-foreground">
            Connecting to <code className="font-mono text-foreground">/api/console/snapshot</code> on this host.
          </p>
        </div>
      </main>
    </AppShell>
  );
}

export function App({
  runtime,
  nodeOrigin = defaultOrigin(),
  initialPath,
}: {
  readonly runtime?: ManagedRuntime.ManagedRuntime<ConsoleServices, never>;
  readonly nodeOrigin?: string;
  readonly initialPath?: string;
}) {
  const onConsolePage = isConsoleRoute(readCurrentPath(initialPath));
  const liveNodeDetected = useLiveNodeDetected(!onConsolePage && !isStaticPublicHost());

  if (onConsolePage) {
    return (
      <Suspense fallback={<ConsoleLoadingFallback />}>
        <LazyConsolePage runtime={runtime} />
      </Suspense>
    );
  }

  return (
    <AppShell
      onConsolePage={false}
      statusSlot={
        liveNodeDetected ? (
          <a
            href="/console"
            aria-label="Open Local Console"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md border border-ok/40 bg-ok/10 px-2.5 py-1 font-mono text-xs text-ok transition-opacity hover:opacity-90",
              focusRing,
            )}
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-ok" />
            Live Node · Console →
          </a>
        ) : null
      }
    >
      <PublicLandingMain nodeOrigin={nodeOrigin} />
    </AppShell>
  );
}
