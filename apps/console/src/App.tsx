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
  const [darkMode, setDarkMode] = useState(false);

  const pendingGrantCount = snapshot.policy.grants.filter((g) => g.status === "GrantPending").length;
  const pendingTaskCount = snapshot.dispatch.tasks.filter((t) => t.status === "PendingApproval").length;
  const draftedCapsuleCount = snapshot.projection.capsules.filter((c) => c.status === "Drafted").length;

  const postureIndicator =
    snapshot.policy.posture === "Paranoid"
      ? "bg-primary"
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
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-3">
            <svg
              aria-hidden
              viewBox="0 0 32 32"
              className="size-7 shrink-0 rounded-md bg-primary text-primary-foreground"
            >
              <path
                d="M9 22V10h3.2l6.6 8.2V10H22v12h-3.2l-6.6-8.2V22H9z"
                fill="currentColor"
              />
            </svg>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold text-foreground">Nub Stack Console</h1>
              <output
                aria-label="Active posture"
                className="flex items-center gap-1.5 rounded-sm bg-muted px-2 py-0.5 font-mono text-xs text-foreground"
              >
                <span aria-hidden className={cn("size-2 rounded-sm", postureIndicator)} />
                {snapshot.policy.posture} · v{snapshot.version}
              </output>
              <span
                aria-label="Console connection mode"
                className={cn(
                  "rounded-sm px-2 py-0.5 font-mono text-xs",
                  snapshot.mode === "live" ? "bg-ok/15 text-ok" : "bg-muted text-muted-foreground",
                )}
              >
                {snapshot.mode === "live" ? "Live Node" : "Sandbox Mode"}
              </span>
            </div>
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
                  <span className="rounded-sm bg-background/20 px-1.5 font-mono text-xs">{tab.count}</span>
                ) : null}
              </Button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label="Toggle color theme"
              onClick={toggleTheme}
            >
              {darkMode ? "Light" : "Dark"}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-6">
        <AgentLauncherBar nodeOrigin={nodeOrigin} />

        {snapshot.metadata.lastNotice !== "" ? (
          <Alert variant="info">{snapshot.metadata.lastNotice}</Alert>
        ) : null}

        {activeTab === "airgap" ? <AirgapPanel snapshot={snapshot} actions={actions} /> : null}
        {activeTab === "vault" ? <VaultPanel snapshot={snapshot} actions={actions} /> : null}
        {activeTab === "dispatch" ? <DispatchPanel snapshot={snapshot} actions={actions} /> : null}
        {activeTab === "projection" ? <ProjectionPanel snapshot={snapshot} actions={actions} /> : null}
      </main>
    </div>
  );
}
