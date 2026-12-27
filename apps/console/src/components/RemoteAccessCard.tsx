import type {
  MacSleepReadinessStatus,
  RemoteAccessReadiness,
  RemoteAccessReadinessStatus,
  RemoteAccessUrlTier,
} from "@nubstack/core";
import { Button, Card, CardTitle, cn } from "@repo/ui";
import type { ConsoleSnapshot } from "../runtime.vibe";
import type { ConsoleActions } from "../useConsole.ts";
import { CopyButton } from "./CopyButton.tsx";

const READINESS_BADGE: Readonly<
  Record<RemoteAccessReadinessStatus, { readonly label: string; readonly tone: string }>
> = {
  ready: { label: "Tailscale HTTPS Ready", tone: "bg-ok/15 text-ok" },
  "needs-serve": { label: "Tailscale Serve Needed", tone: "bg-warn/15 text-warn" },
  "needs-login": { label: "Tailscale Needs Login", tone: "bg-warn/15 text-warn" },
  "not-installed": { label: "Local Only", tone: "bg-muted text-muted-foreground" },
};

const SLEEP_BADGE: Readonly<Record<MacSleepReadinessStatus, { readonly label: string; readonly tone: string }>> = {
  ready: { label: "Awake on AC", tone: "bg-ok/15 text-ok" },
  "sleep-risk": { label: "Sleep Risk", tone: "bg-warn/15 text-warn" },
  unknown: { label: "Sleep Unknown", tone: "bg-muted text-muted-foreground" },
  "not-applicable": { label: "Non-macOS", tone: "bg-muted text-muted-foreground" },
};

const TIER_LABEL: Readonly<Record<RemoteAccessUrlTier, string>> = {
  "tailscale-https": "Tailscale MagicDNS HTTPS",
  "tailscale-ipv4": "Tailscale IPv4",
  lan: "LAN IPv4",
  loopback: "Loopback",
};

function primarySetupCommand(remote: RemoteAccessReadiness): { readonly label: string; readonly command: string } | null {
  if (remote.readiness === "not-installed") {
    return { label: "Install Tailscale on macOS", command: remote.commands.installTailscale };
  }
  if (remote.readiness === "needs-login") {
    return { label: "Connect Mac to Tailscale", command: remote.commands.tailscaleUp };
  }
  if (remote.readiness === "needs-serve") {
    return { label: "Expose Loopback via Tailscale Serve", command: remote.commands.tailscaleServe };
  }
  if (remote.sleep.status === "sleep-risk") {
    return { label: "Keep Mac Awake (Session Guard)", command: remote.commands.keepAwakeSession };
  }
  return null;
}

export function RemoteAccessCard({
  snapshot,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}) {
  const remote = snapshot.remoteAccess;

  if (remote === undefined) {
    return (
      <Card aria-label="Phone-to-Mac Remote Access" className="gap-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Remote Phone Access</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="Refresh remote access probe"
            onClick={actions.refreshRemote}
          >
            Refresh Probe
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Live Tailscale and macOS sleep-guard diagnostics are unavailable from this snapshot. Run{" "}
          <code className="font-mono text-foreground">nubstack remote status</code> locally to inspect reachability.
        </p>
      </Card>
    );
  }

  const readinessBadge = READINESS_BADGE[remote.readiness];
  const sleepBadge = SLEEP_BADGE[remote.sleep.status];
  const nextCommand = primarySetupCommand(remote);

  return (
    <Card aria-label="Phone-to-Mac Remote Access" className="gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>Remote Phone Access</CardTitle>
          <span
            aria-label="Remote access readiness"
            className={cn("rounded-sm px-2 py-0.5 font-mono text-xs", readinessBadge.tone)}
          >
            {readinessBadge.label}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label="Refresh remote access probe"
          onClick={actions.refreshRemote}
        >
          Refresh Probe
        </Button>
      </div>

      <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-foreground">Recommended Phone MCP URL</span>
          <span className="rounded-sm bg-background px-2 py-0.5 font-mono text-xs text-muted-foreground">
            {TIER_LABEL[remote.urls.tier]}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2">
          <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
            {remote.urls.recommendedMcpUrl}
          </code>
          <CopyButton text={remote.urls.recommendedMcpUrl} variant="subtle" />
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          Local Airgap Console stays loopback-locked at {remote.urls.localConsoleUrl}
        </span>
      </div>

      <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">Tailscale Mesh</span>
          <span
            className={cn(
              "rounded-sm px-2 py-0.5 font-mono",
              remote.tailscale.connected ? "bg-ok/15 text-ok" : "bg-muted text-muted-foreground",
            )}
          >
            {remote.tailscale.backendState}
          </span>
        </div>
        {remote.tailscale.connected ? (
          <div className="flex flex-col gap-1 font-mono text-muted-foreground">
            {remote.tailscale.dnsName ? <span>MagicDNS: {remote.tailscale.dnsName}</span> : null}
            {remote.tailscale.ipv4 ? <span>Tailscale IPv4: {remote.tailscale.ipv4}</span> : null}
            <span>
              Serve HTTPS: {remote.tailscale.serveTargetsPort ? `Active -> :${String(remote.port)}` : "Not configured"} ·
              Peers: {String(remote.tailscale.onlinePeerCount)}/{String(remote.tailscale.peerCount)} online
            </span>
          </div>
        ) : (
          <span className="text-muted-foreground">
            {remote.tailscale.error ?? "Tailscale is not connected on this host."}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">Always-On Sleep Guard</span>
          <span className={cn("rounded-sm px-2 py-0.5 font-mono", sleepBadge.tone)}>{sleepBadge.label}</span>
        </div>
        <p className="leading-relaxed text-muted-foreground">{remote.sleep.hint}</p>
        {remote.sleep.acSleepMinutes !== undefined ? (
          <span className="font-mono text-muted-foreground">
            AC sleep: {String(remote.sleep.acSleepMinutes)}m
            {remote.sleep.acWakeOnLan !== undefined
              ? ` · Wake on network: ${remote.sleep.acWakeOnLan ? "on" : "off"}`
              : ""}
          </span>
        ) : null}
      </div>

      {nextCommand !== null ? (
        <div className="flex flex-col gap-1.5 border-t border-border pt-3 text-xs">
          <span className="font-medium text-foreground">{nextCommand.label}</span>
          <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2">
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">{nextCommand.command}</code>
            <CopyButton text={nextCommand.command} variant="subtle" />
          </div>
          <span className="text-muted-foreground">
            Read-only guidance — run manually or inspect full steps with{" "}
            <code className="font-mono text-foreground">nubstack remote setup</code>.
          </span>
        </div>
      ) : null}
    </Card>
  );
}
