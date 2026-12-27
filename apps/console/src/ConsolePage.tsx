import { Alert, Button, Card, cn } from "@repo/ui";
import { useState } from "react";
import { AirgapPanel, POSTURE_INDICATOR } from "./components/AirgapPanel.tsx";
import { DispatchPanel } from "./components/DispatchPanel.tsx";
import { ProjectionPanel } from "./components/ProjectionPanel.tsx";
import { AppShell } from "./components/shared.tsx";
import { VaultPanel } from "./components/VaultPanel.tsx";
import { useConsole } from "./useConsole.ts";
import type { ManagedRuntime } from "effect";
import type { ConsoleServices } from "./runtime.vibe";

type ConsoleTab = "airgap" | "vault" | "dispatch" | "projection";

export default function ConsolePage({
  runtime,
}: {
  readonly runtime?: ManagedRuntime.ManagedRuntime<ConsoleServices, never>;
}) {
  const { snapshot, connectionState, searchResult, isSearching, actions } = useConsole(runtime);
  const [activeTab, setActiveTab] = useState<ConsoleTab>("airgap");

  const statusBadge = (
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
  );

  if (connectionState === "connecting") {
    return (
      <AppShell onConsolePage statusSlot={statusBadge}>
        <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-10 pb-20 sm:px-6">
          <Card className="mx-auto mt-12 max-w-xl gap-3 p-6 text-center">
            <h1 className="text-lg font-semibold text-foreground">Connecting to Local nubstack Node…</h1>
            <p className="text-xs text-muted-foreground">
              Checking <code className="font-mono text-foreground">/api/console/snapshot</code> on this host.
            </p>
          </Card>
        </main>
      </AppShell>
    );
  }

  if (connectionState !== "live") {
    return (
      <AppShell onConsolePage statusSlot={statusBadge}>
        <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-10 pb-20 sm:px-6">
          <Card className="mx-auto mt-12 max-w-xl gap-4 p-6">
            <div className="flex flex-col gap-1">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                No Local nubstack Node Connected
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                The security airgap console only renders live data from your own SQLite daemon — never static demo
                data. Paste <code className="font-mono text-foreground">SKILL.md</code> into your agent so it starts
                your node and gives you your private <code className="font-mono text-foreground">/console</code> URL, or
                start it locally:
              </p>
            </div>
            <pre
              role="region"
              aria-label="Start local nubstack daemon"
              tabIndex={0}
              className="overflow-x-auto rounded-lg border border-border bg-background p-3 font-mono text-xs text-foreground"
            >
              <code>{`npx @nubstack/cli serve --relay --watch
# open http://127.0.0.1:4180/console (or run: npx @nubstack/cli remote setup)`}</code>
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
      </AppShell>
    );
  }

  const totalItems = snapshot.stats?.totalItems ?? snapshot.vault.items.length;
  const pendingGrantCount = snapshot.policy.grants.filter((g) => g.status === "GrantPending").length;
  const pendingTaskCount = snapshot.dispatch.tasks.filter((t) => t.status === "PendingApproval").length;
  const draftedCapsuleCount = snapshot.projection.capsules.filter((c) => c.status === "Drafted").length;
  const postureIndicator = POSTURE_INDICATOR[snapshot.policy.posture];

  const tabs: readonly { readonly id: ConsoleTab; readonly label: string; readonly count: number }[] = [
    { id: "airgap", label: "Airgap & Policy", count: pendingGrantCount },
    { id: "vault", label: "Files & Search", count: totalItems },
    { id: "dispatch", label: "Dispatch & Runners", count: pendingTaskCount },
    { id: "projection", label: "Projection Gate", count: draftedCapsuleCount },
  ];

  return (
    <AppShell onConsolePage statusSlot={statusBadge}>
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
                  {tab.count > 0 ? (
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
    </AppShell>
  );
}
