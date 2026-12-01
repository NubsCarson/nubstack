import { Alert, Button, cn } from "@repo/ui";
import { useState } from "react";
import { AgentLauncherBar } from "./components/AgentLauncherBar.tsx";
import { AirgapPanel } from "./components/AirgapPanel.tsx";
import { DispatchPanel } from "./components/DispatchPanel.tsx";
import { ProjectionPanel } from "./components/ProjectionPanel.tsx";
import { VaultPanel } from "./components/VaultPanel.tsx";
import { defaultConsoleRuntime, useConsole } from "./useConsole.ts";
import type { ManagedRuntime } from "effect";
import type { ConsoleServices } from "./runtime.vibe";

type ConsoleTab = "airgap" | "vault" | "dispatch" | "projection";

export interface AppProps {
  readonly runtime?: ManagedRuntime.ManagedRuntime<ConsoleServices, never>;
  readonly nodeOrigin?: string;
}

function defaultOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null") {
    return window.location.origin;
  }
  return "http://localhost:5173";
}

export function App({ runtime = defaultConsoleRuntime, nodeOrigin = defaultOrigin() }: AppProps) {
  const { snapshot, actions } = useConsole(runtime);
  const [activeTab, setActiveTab] = useState<ConsoleTab>("airgap");
  const [darkMode, setDarkMode] = useState(true);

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
    { id: "vault", label: "Files & Search", count: snapshot.vault.items.length },
    { id: "dispatch", label: "Dispatch & Runners", count: pendingTaskCount },
    { id: "projection", label: "Projection Gate", count: draftedCapsuleCount },
  ];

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
          <div className="flex items-center gap-3">
            <svg
              aria-hidden
              viewBox="0 0 32 32"
              className="size-7 shrink-0 rounded-lg border border-border bg-secondary text-foreground"
            >
              <path
                d="M9 7V25H13.5V15C13.5 13.5 14.5 12.5 16 12.5C17.5 12.5 18.5 13.5 18.5 15V25H23V14C23 10 20.5 8 17.5 8C15.5 8 14 8.8 12.5 10.5V7H9Z"
                fill="currentColor"
              />
            </svg>
            <h1 className="font-mono text-sm font-bold tracking-tight text-foreground">
              &lt;NubStack/&gt;
            </h1>
          </div>

          <div className="hidden items-center gap-5 text-xs text-muted-foreground sm:flex">
            <a href="#console" className="transition-colors hover:text-foreground">
              Console
            </a>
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
          </div>

          <div className="flex items-center gap-2">
            <span
              aria-label="Console connection mode"
              className={cn(
                "rounded-md border border-border px-2 py-0.5 font-mono text-xs",
                snapshot.mode === "live"
                  ? "border-ok/40 bg-ok/10 text-ok"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {snapshot.mode === "live" ? "Live Node" : "Sandbox Mode"}
            </span>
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

      <main className="mx-auto flex max-w-5xl flex-col gap-12 px-4 pt-12 pb-20 sm:px-6">
        <AgentLauncherBar nodeOrigin={nodeOrigin} />

        <section id="console" className="flex flex-col gap-5 border-t border-border pt-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                Local Security Airgap
              </h2>
              <output
                aria-label="Active posture"
                className="flex items-center gap-1.5 rounded-md border border-border bg-muted px-2.5 py-0.5 font-mono text-xs text-foreground"
              >
                <span aria-hidden className={cn("size-2 rounded-full", postureIndicator)} />
                {snapshot.policy.posture} · v{snapshot.version}
              </output>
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
                      {tab.count}
                    </span>
                  ) : null}
                </Button>
              ))}
            </nav>
          </div>

          {snapshot.metadata.lastNotice !== "" ? (
            <Alert variant="info">{snapshot.metadata.lastNotice}</Alert>
          ) : null}

          {activeTab === "airgap" ? <AirgapPanel snapshot={snapshot} actions={actions} /> : null}
          {activeTab === "vault" ? <VaultPanel snapshot={snapshot} actions={actions} /> : null}
          {activeTab === "dispatch" ? <DispatchPanel snapshot={snapshot} actions={actions} /> : null}
          {activeTab === "projection" ? <ProjectionPanel snapshot={snapshot} actions={actions} /> : null}
        </section>
      </main>
    </div>
  );
}
