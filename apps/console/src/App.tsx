import { Alert, Button, Card, cn } from "@repo/ui";
import { useState } from "react";
import { AgentLauncherBar } from "./components/AgentLauncherBar.tsx";
import { AirgapPanel } from "./components/AirgapPanel.tsx";
import { DispatchPanel } from "./components/DispatchPanel.tsx";
import { ProjectionPanel } from "./components/ProjectionPanel.tsx";
import { VaultPanel } from "./components/VaultPanel.tsx";
import {
  defaultConsoleRuntime,
  useConsole,
  type ConsoleActions,
  type ConsoleConnectionState,
} from "./useConsole.ts";
import type { ManagedRuntime } from "effect";
import type { ConsoleSearchResult, ConsoleServices, ConsoleSnapshot } from "./runtime.vibe";

type ConsoleTab = "airgap" | "vault" | "dispatch" | "projection";

export interface AppProps {
  readonly runtime?: ManagedRuntime.ManagedRuntime<ConsoleServices, never>;
  readonly nodeOrigin?: string;
  readonly initialPath?: string;
}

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

function PublicLandingMain({ nodeOrigin }: { readonly nodeOrigin: string }) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-12 px-4 pt-12 pb-20 sm:px-6">
      <AgentLauncherBar nodeOrigin={nodeOrigin} />

      <section id="demo" aria-labelledby="demo-heading" className="flex flex-col gap-4 border-t border-border pt-10">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="demo-heading" className="text-lg font-semibold tracking-tight text-foreground">
            How It Works
          </h2>
          <span className="font-mono text-xs text-muted-foreground">
            Zero cloud lock-in · Local daemon exposes your private /console after setup
          </span>
        </div>
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-md">
          <video
            controls
            playsInline
            preload="metadata"
            poster="/og.png"
            width={1280}
            height={720}
            className="aspect-video w-full bg-background object-cover"
            {...({ loading: "lazy" } as Record<string, string>)}
          >
            <source src="/demo.mp4" type="video/mp4" />
          </video>
        </div>
      </section>

      <section aria-labelledby="quickstart-caption" className="flex flex-col gap-3 border-t border-border pt-10">
        <figure className="flex flex-col gap-3">
          <figcaption
            id="quickstart-caption"
            className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold text-foreground"
          >
            <span>Or run locally yourself (Node 26+)</span>
            <span className="font-mono text-xs font-normal text-muted-foreground">
              Agent gives you http://127.0.0.1:4180/console once running
            </span>
          </figcaption>
          <pre
            role="region"
            aria-labelledby="quickstart-caption"
            tabIndex={0}
            className="overflow-x-auto rounded-xl border border-border bg-card p-4 font-mono text-xs leading-relaxed text-foreground"
          >
            <code>{`git clone https://github.com/NubsCarson/nubstack.git
cd nubstack && pnpm install && pnpm build
pnpm cli init --posture Compartments
pnpm cli serve --relay --watch`}</code>
          </pre>
        </figure>
      </section>
    </main>
  );
}

function LiveConsoleMain({
  snapshot,
  connectionState,
  searchResult,
  isSearching,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly connectionState: ConsoleConnectionState;
  readonly searchResult: ConsoleSearchResult | null;
  readonly isSearching: boolean;
  readonly actions: ConsoleActions;
}) {
  const [activeTab, setActiveTab] = useState<ConsoleTab>("airgap");

  const totalItems = snapshot.stats?.totalItems ?? snapshot.vault.items.length;
  const pendingGrantCount = snapshot.policy.grants.filter((g) => g.status === "GrantPending").length;
  const pendingTaskCount = snapshot.dispatch.tasks.filter((t) => t.status === "PendingApproval").length;
  const draftedCapsuleCount = snapshot.projection.capsules.filter((c) => c.status === "Drafted").length;

  const postureIndicator =
    snapshot.policy.posture === "Paranoid"
      ? "bg-foreground"
      : snapshot.policy.posture === "OpenVault"
        ? "bg-warn"
        : "bg-ok";

  const tabs: readonly { readonly id: ConsoleTab; readonly label: string; readonly count?: number }[] = [
    { id: "airgap", label: "Airgap & Policy", count: pendingGrantCount },
    { id: "vault", label: "Files & Search", count: totalItems },
    { id: "dispatch", label: "Dispatch & Runners", count: pendingTaskCount },
    { id: "projection", label: "Projection Gate", count: draftedCapsuleCount },
  ];

  if (connectionState === "connecting") {
    return (
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-10 pb-20 sm:px-6">
        <Card className="mx-auto mt-12 max-w-xl gap-3 p-6 text-center">
          <h1 className="text-lg font-semibold text-foreground">Connecting to Local Nub Stack Node…</h1>
          <p className="text-xs text-muted-foreground">
            Checking <code className="font-mono text-foreground">/api/console/snapshot</code> on this host.
          </p>
        </Card>
      </main>
    );
  }

  if (connectionState !== "live") {
    return (
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-10 pb-20 sm:px-6">
        <Card className="mx-auto mt-12 max-w-xl gap-4 p-6">
          <div className="flex flex-col gap-1">
            <h1 className="text-lg font-semibold tracking-tight text-foreground">
              No Local Nub Stack Node Connected
            </h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              The security airgap console only renders live data from your own SQLite daemon — never static demo
              data. Paste <code className="font-mono text-foreground">SKILL.md</code> into your agent so it starts your
              node and gives you your private <code className="font-mono text-foreground">/console</code> URL, or start
              it locally:
            </p>
          </div>
          <pre
            role="region"
            aria-label="Start local Nub Stack daemon"
            tabIndex={0}
            className="overflow-x-auto rounded-lg border border-border bg-background p-3 font-mono text-xs text-foreground"
          >
            <code>{`pnpm cli serve --relay --watch
# then open http://127.0.0.1:4180/console`}</code>
          </pre>
          <div className="flex items-center justify-between gap-2">
            <a
              href="/"
              className="inline-flex items-center rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              ← Back to Skill Launcher
            </a>
            <a
              href="/SKILL.md"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-xs text-muted-foreground hover:text-foreground"
            >
              View SKILL.md →
            </a>
          </div>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-10 pb-20 sm:px-6">
      <section id="console" className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Local Security Airgap</h1>
            <output
              aria-label="Active posture"
              className="flex items-center gap-1.5 rounded-md border border-border bg-muted px-2.5 py-0.5 font-mono text-xs text-foreground"
            >
              <span aria-hidden="true" className={cn("size-2 rounded-full", postureIndicator)} />
              {snapshot.policy.posture} · v{snapshot.version}
            </output>
            {snapshot.dataDir ? (
              <span className="font-mono text-xs text-muted-foreground">{snapshot.dataDir}</span>
            ) : null}
          </div>

          <nav aria-label="Console views" className="flex flex-wrap items-center gap-1.5">
            {tabs.map((tab) => (
              <Button
                key={tab.id}
                type="button"
                size="sm"
                variant={activeTab === tab.id ? "primary" : "ghost"}
                aria-current={activeTab === tab.id ? "page" : undefined}
                onClick={() => setActiveTab(tab.id)}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count > 0 ? (
                  <span className="rounded-sm bg-background/20 px-1.5 font-mono text-xs">
                    {tab.count.toLocaleString()}
                  </span>
                ) : null}
              </Button>
            ))}
          </nav>
        </div>

        {snapshot.metadata.lastNotice !== "" ? <Alert variant="info">{snapshot.metadata.lastNotice}</Alert> : null}

        {activeTab === "airgap" ? <AirgapPanel snapshot={snapshot} actions={actions} /> : null}
        {activeTab === "vault" ? (
          <VaultPanel
            snapshot={snapshot}
            actions={actions}
            searchResult={searchResult}
            isSearching={isSearching}
          />
        ) : null}
        {activeTab === "dispatch" ? <DispatchPanel snapshot={snapshot} actions={actions} /> : null}
        {activeTab === "projection" ? <ProjectionPanel snapshot={snapshot} actions={actions} /> : null}
      </section>
    </main>
  );
}

export function App({ runtime = defaultConsoleRuntime, nodeOrigin = defaultOrigin(), initialPath }: AppProps) {
  const { snapshot, connectionState, searchResult, isSearching, actions } = useConsole(runtime);
  const [darkMode, setDarkMode] = useState(true);
  const onConsolePage = isConsoleRoute(readCurrentPath(initialPath));

  const toggleTheme = () => {
    setDarkMode((prev) => {
      const next = !prev;
      if (typeof document !== "undefined") {
        document.documentElement.classList.toggle("dark", next);
        document.documentElement.classList.toggle("light", !next);
      }
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 px-4 pt-4 sm:px-6">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 rounded-xl border border-border bg-card/90 px-4 py-2.5 backdrop-blur-md">
          <a
            href="/"
            aria-label="Nub Stack Home"
            className="flex items-center gap-3 rounded-lg transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 32 32"
              className="size-7 shrink-0 rounded-lg border border-border bg-secondary text-foreground"
            >
              <path
                d="M9 7V25H13.5V15C13.5 13.5 14.5 12.5 16 12.5C17.5 12.5 18.5 13.5 18.5 15V25H23V14C23 10 20.5 8 17.5 8C15.5 8 14 8.8 12.5 10.5V7H9Z"
                fill="currentColor"
              />
            </svg>
            <span className="font-mono text-sm font-bold tracking-tight text-foreground">
              &lt;NubStack/&gt;
            </span>
          </a>

          <nav aria-label="Primary navigation" className="hidden items-center gap-5 text-xs text-muted-foreground sm:flex">
            {!onConsolePage ? (
              <a href="#demo" className="transition-colors hover:text-foreground">
                Demo
              </a>
            ) : null}
            <a
              href="/SKILL.md"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono transition-colors hover:text-foreground"
            >
              SKILL.md
            </a>
            <a
              href="https://github.com/NubsCarson/nubstack/blob/main/ROADMAP.md"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-foreground"
            >
              Roadmap
            </a>
            <a
              href="https://github.com/NubsCarson/nubstack"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-foreground"
            >
              GitHub
            </a>
          </nav>

          <div className="flex items-center gap-2">
            {connectionState === "live" && !onConsolePage ? (
              <a
                href="/console"
                aria-label="Open Local Console"
                className="inline-flex items-center gap-1.5 rounded-md border border-ok/40 bg-ok/10 px-2.5 py-1 font-mono text-xs text-ok transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span aria-hidden="true" className="size-1.5 rounded-full bg-ok" />
                Live Node · Console →
              </a>
            ) : null}
            {onConsolePage ? (
              <span
                aria-label="Console connection mode"
                className={cn(
                  "rounded-md border border-border px-2 py-0.5 font-mono text-xs",
                  connectionState === "live"
                    ? "border-ok/40 bg-ok/10 text-ok"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {connectionState === "live"
                  ? "Live Node"
                  : connectionState === "connecting"
                    ? "Connecting"
                    : "Offline"}
              </span>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Toggle color theme"
              onClick={toggleTheme}
            >
              {darkMode ? "Light" : "Dark"}
            </Button>
          </div>
        </div>
      </header>

      {onConsolePage ? (
        <LiveConsoleMain
          snapshot={snapshot}
          connectionState={connectionState}
          searchResult={searchResult}
          isSearching={isSearching}
          actions={actions}
        />
      ) : (
        <PublicLandingMain nodeOrigin={nodeOrigin} />
      )}

      <footer className="border-t border-border px-4 py-6 text-center font-mono text-xs text-muted-foreground sm:px-6">
        Nub Stack · 100% MIT · Node 26 SQLite + OAuth 2.1 MCP · 313/313 Dafny Proved
      </footer>
    </div>
  );
}
