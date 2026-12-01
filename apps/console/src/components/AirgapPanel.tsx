import type { Policy } from "@nubstack/core";
import { Alert, Button, Card, CardTitle, Checkbox, Input, Label, cn } from "@repo/ui";
import { useState, type FormEvent } from "react";
import { ALL_POLICY_SPACES, type ConsoleSnapshot } from "../runtime.vibe";
import type { ConsoleActions } from "../useConsole.ts";

const POSTURE_OPTIONS: readonly {
  readonly id: Policy.VaultPosture;
  readonly title: string;
  readonly badge: string;
  readonly tone: string;
  readonly indicator: string;
}[] = [
  {
    id: "OpenVault",
    title: "Open Vault",
    badge: "AGI-pilled · low-cortisol max speed",
    tone: "border-foreground bg-muted/60",
    indicator: "bg-warn",
  },
  {
    id: "Compartments",
    title: "Compartments",
    badge: "Balanced · 1-click presets",
    tone: "border-foreground bg-muted/60",
    indicator: "bg-ok",
  },
  {
    id: "Paranoid",
    title: "Paranoid",
    badge: "Vitalik/Snowden · per-query consent + encryption",
    tone: "border-foreground bg-muted/60",
    indicator: "bg-foreground",
  },
];

const SPACE_LABELS: Readonly<Record<Policy.PolicySpace, string>> = {
  SpacePersonalComms: "Personal Comms",
  SpaceDev: "Dev",
  SpaceFiles: "Files",
  SpaceNotes: "Notes",
  SpaceRestricted: "Restricted",
};

const SENSITIVITIES: readonly Policy.Sensitivity[] = [
  "PublicLevel",
  "StandardLevel",
  "PersonalLevel",
  "RestrictedLevel",
];

function parseSensitivity(value: string): Policy.Sensitivity {
  if (value === "PublicLevel") return "PublicLevel";
  if (value === "StandardLevel") return "StandardLevel";
  if (value === "PersonalLevel") return "PersonalLevel";
  if (value === "RestrictedLevel") return "RestrictedLevel";
  return "StandardLevel";
}

function spaceLabel(space: Policy.PolicySpace): string {
  return SPACE_LABELS[space];
}

export interface AirgapPanelProps {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}

function GrantsCard({ snapshot, actions }: AirgapPanelProps) {
  const { policy } = snapshot;
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customActor, setCustomActor] = useState("");
  const [customSpaces, setCustomSpaces] = useState<readonly Policy.PolicySpace[]>(["SpaceDev", "SpaceFiles"]);
  const [customSensitivity, setCustomSensitivity] = useState<Policy.Sensitivity>("StandardLevel");
  const [customTrusted, setCustomTrusted] = useState(false);

  const pendingGrants = policy.grants.filter((g) => g.status === "GrantPending");
  const activeGrants = policy.grants.filter((g) => g.status === "GrantActive" || g.status === "GrantApproved");
  const inactiveGrants = policy.grants.filter((g) => g.status === "GrantRevoked" || g.status === "GrantExpired");

  const toggleCustomSpace = (space: Policy.PolicySpace) => {
    setCustomSpaces((prev) => (prev.includes(space) ? prev.filter((item) => item !== space) : [...prev, space]));
  };

  const handleIssueCustomGrant = (event: FormEvent) => {
    event.preventDefault();
    if (customActor.trim() === "" || customSpaces.length === 0) return;
    actions.issueGrant({
      actorId: customActor,
      trustedAgent: customTrusted,
      allowedSpaces: customSpaces,
      allowedSources: [],
      maxSensitivity: customSensitivity,
      restrictedElevated: customSpaces.includes("SpaceRestricted"),
    });
    setCustomActor("");
    setShowCustomForm(false);
  };

  return (
    <Card className="gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CardTitle>Connected Agents &amp; Grants</CardTitle>
          <span className="rounded-sm bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
            {activeGrants.length} active · {pendingGrants.length} pending
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setShowCustomForm((prev) => !prev)}>
            {showCustomForm ? "Close Builder" : "New Grant"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={actions.killSwitch}
            disabled={activeGrants.length === 0 && pendingGrants.length === 0}
          >
            Kill Switch (Revoke All)
          </Button>
        </div>
      </div>

      {showCustomForm ? (
        <form
          onSubmit={handleIssueCustomGrant}
          className="flex flex-col gap-3 rounded-md border border-border bg-muted/40 p-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="custom-actor-id">Agent Label</Label>
              <Input
                id="custom-actor-id"
                placeholder="Cursor · MacBook Pro"
                value={customActor}
                onChange={(e) => setCustomActor(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="custom-sensitivity">Max Sensitivity</Label>
              <select
                id="custom-sensitivity"
                value={customSensitivity}
                onChange={(e) => setCustomSensitivity(parseSensitivity(e.target.value))}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {SENSITIVITIES.map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {ALL_POLICY_SPACES.map((space) => (
              <Label key={space} className="cursor-pointer text-xs">
                <Checkbox checked={customSpaces.includes(space)} onCheckedChange={() => toggleCustomSpace(space)} />
                {spaceLabel(space)}
              </Label>
            ))}
            <Label className="cursor-pointer text-xs">
              <Checkbox checked={customTrusted} onCheckedChange={(checked) => setCustomTrusted(checked === true)} />
              Trusted Agent
            </Label>
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={customActor.trim() === "" || customSpaces.length === 0}>
              Approve &amp; Activate Custom Grant
            </Button>
          </div>
        </form>
      ) : null}

      {pendingGrants.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold text-warn">Pending Approvals ({pendingGrants.length})</div>
          {pendingGrants.map((grant) => (
            <div
              key={grant.grantId}
              className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium text-foreground">{grant.actorId}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {grant.allowedSpaces.map(spaceLabel).join(" · ")}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  onClick={() => actions.approveGrant(grant.grantId, "full-personal")}
                >
                  Full Personal
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => actions.approveGrant(grant.grantId, "dev-only")}
                >
                  Dev Only
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => actions.approveGrant(grant.grantId, "custom")}
                >
                  Custom
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => actions.revokeGrant(grant.grantId)}>
                  Deny
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="text-xs font-semibold text-muted-foreground">Active Grants ({activeGrants.length})</div>
        {activeGrants.length === 0 ? (
          <Alert variant="warn">All agent grants are revoked. Issue a grant to re-enable access.</Alert>
        ) : (
          activeGrants.map((grant) => (
            <div
              key={grant.grantId}
              className="flex flex-col gap-2 rounded-md border border-border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span aria-hidden className="size-2 rounded-sm bg-ok" />
                  <span className="text-sm font-medium text-foreground">{grant.actorId}</span>
                  <span className="font-mono text-xs text-muted-foreground">{grant.maxSensitivity}</span>
                </div>
                <span className="font-mono text-xs text-muted-foreground">
                  {grant.allowedSpaces.map(spaceLabel).join(" · ")}
                </span>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => actions.revokeGrant(grant.grantId)}>
                Revoke
              </Button>
            </div>
          ))
        )}
      </div>

      {inactiveGrants.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border pt-3">
          <div className="text-xs font-medium text-muted-foreground">
            Revoked / Expired ({inactiveGrants.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {inactiveGrants.map((grant) => (
              <span
                key={grant.grantId}
                className="rounded-sm bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground line-through"
              >
                {grant.actorId}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function AuditLogCard({ snapshot }: { readonly snapshot: ConsoleSnapshot }) {
  const { policy, dispatch, metadata } = snapshot;
  const unifiedAuditCount = policy.auditLog.length + dispatch.auditLog.length + metadata.auditEvents.length;

  return (
    <Card className="gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Append-Only Audit Log</CardTitle>
        <span className="font-mono text-xs text-muted-foreground">{unifiedAuditCount} immutable records</span>
      </div>
      <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
        {policy.auditLog
          .slice()
          .reverse()
          .map((record) => (
            <div
              key={`pol-${record.seq}`}
              className="flex items-start justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-xs"
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-medium text-foreground">
                  Query #{record.seq} · {record.actorId}
                </span>
                <span className="font-mono text-muted-foreground">
                  hash:{record.queryHash.slice(0, 14)} · delivered {record.deliveredCount} items
                </span>
              </div>
              <span className="shrink-0 rounded-sm bg-info/15 px-1.5 py-0.5 font-mono text-info">Policy</span>
            </div>
          ))}
        {dispatch.auditLog
          .slice()
          .reverse()
          .map((entry) => (
            <div
              key={`disp-${entry.seq}`}
              className="flex items-start justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-xs"
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-medium text-foreground">
                  {entry.auditKind} · {entry.taskId}
                </span>
                <span className="font-mono text-muted-foreground">
                  runner:{entry.runnerId} · gen {entry.claimGeneration}
                </span>
              </div>
              <span className="shrink-0 rounded-sm bg-primary/10 px-1.5 py-0.5 font-mono text-primary">Dispatch</span>
            </div>
          ))}
        {metadata.auditEvents.map((event) => (
          <div
            key={event.id}
            className="flex items-start justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-xs"
          >
            <div className="flex flex-col gap-0.5">
              <span className="font-medium text-foreground">{event.summary}</span>
              <span className="font-mono text-muted-foreground">
                {event.actor} · {event.timestamp}
              </span>
            </div>
            <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">
              {event.category}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function CredentialsVaultCard({ snapshot, actions }: AirgapPanelProps) {
  const { policy, metadata } = snapshot;
  const [credId, setCredId] = useState("");
  const [credProvider, setCredProvider] = useState("");
  const [credSecret, setCredSecret] = useState("");
  const [masterKeyId, setMasterKeyId] = useState("");
  const [masterKeySecret, setMasterKeySecret] = useState("");

  const handleStoreCredential = (event: FormEvent) => {
    event.preventDefault();
    if (credId.trim() === "" || credSecret.trim() === "") return;
    actions.storeCredential(credId, credProvider, credSecret);
    setCredId("");
    setCredProvider("");
    setCredSecret("");
  };

  const handleRotateMasterKey = (event: FormEvent) => {
    event.preventDefault();
    if (masterKeyId.trim() === "" || masterKeySecret.trim() === "") return;
    actions.configureMasterKey(masterKeyId, masterKeySecret);
    setMasterKeyId("");
    setMasterKeySecret("");
  };

  return (
    <Card className="gap-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Isolated Credentials Vault</CardTitle>
        <span className="rounded-sm bg-ok/15 px-2 py-0.5 font-mono text-xs text-ok">Opaque Only</span>
      </div>

      <div className="flex items-center justify-between rounded-md border border-border bg-muted/40 px-3 py-2.5 text-xs">
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">At-Rest Master Key</span>
          <span className="font-mono text-muted-foreground">
            {policy.encryptionAtRest ? policy.masterKeyId : "Not configured"}
          </span>
        </div>
        <span className="rounded-sm bg-ok/15 px-2 py-0.5 font-mono text-ok">
          {policy.encryptionAtRest ? "Encrypted" : "Unsealed"}
        </span>
      </div>

      <form onSubmit={handleStoreCredential} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="cred-id-input">Credential ID</Label>
            <Input
              id="cred-id-input"
              placeholder="cred-telegram-ro"
              value={credId}
              onChange={(e) => setCredId(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cred-provider-input">Connector</Label>
            <Input
              id="cred-provider-input"
              placeholder="Telegram Read-Only"
              value={credProvider}
              onChange={(e) => setCredProvider(e.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="cred-secret-input">Secret Token (Airgapped — Never Sent to Agents)</Label>
          <Input
            id="cred-secret-input"
            type="password"
            autoComplete="new-password"
            placeholder="Paste connector token locally..."
            value={credSecret}
            onChange={(e) => setCredSecret(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          size="sm"
          disabled={credId.trim() === "" || credSecret.trim() === "" || policy.credentialIds.includes(credId.trim())}
        >
          Seal Credential Locally
        </Button>
      </form>

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <div className="text-xs font-semibold text-muted-foreground">
          Sealed Credentials ({policy.credentialIds.length})
        </div>
        {policy.credentialIds.length === 0 ? (
          <p className="text-xs text-muted-foreground">No connector credentials sealed yet.</p>
        ) : (
          policy.credentialIds.map((id) => {
            const meta = metadata.credentials[id];
            return (
              <div
                key={id}
                className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
              >
                <div className="flex flex-col">
                  <span className="font-mono font-medium text-foreground">{id}</span>
                  <span className="text-muted-foreground">{meta?.provider ?? "Local Connector"}</span>
                </div>
                <span className="rounded-sm bg-muted px-2 py-0.5 font-mono text-muted-foreground">
                  •••••••• · {meta?.storedAt ?? "Sealed"}
                </span>
              </div>
            );
          })
        )}
      </div>

      <form onSubmit={handleRotateMasterKey} className="flex flex-col gap-2 border-t border-border pt-3">
        <div className="text-xs font-semibold text-muted-foreground">Rotate Master Key</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            aria-label="Master Key ID"
            placeholder="mk-local-01"
            value={masterKeyId}
            onChange={(e) => setMasterKeyId(e.target.value)}
          />
          <Input
            aria-label="Master Key Passphrase"
            type="password"
            autoComplete="new-password"
            placeholder="Passphrase..."
            value={masterKeySecret}
            onChange={(e) => setMasterKeySecret(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={masterKeyId.trim() === "" || masterKeySecret.trim() === ""}
        >
          Configure Master Key
        </Button>
      </form>
    </Card>
  );
}

export function AirgapPanel({ snapshot, actions }: AirgapPanelProps) {
  const { policy } = snapshot;

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Security Posture" className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {POSTURE_OPTIONS.map((option) => {
          const selected = policy.posture === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={selected}
              onClick={() => actions.setPosture(option.id)}
              className={cn(
                "flex flex-col gap-2 rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? cn(option.tone, "shadow-sm") : "border-border bg-card hover:bg-accent/50",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <span aria-hidden className={cn("size-2.5 rounded-sm", option.indicator)} />
                  {option.title}
                </span>
                {selected ? (
                  <span className="rounded-sm bg-card px-2 py-0.5 font-mono text-xs font-medium text-foreground">
                    Active
                  </span>
                ) : null}
              </div>
              <span className="text-xs text-muted-foreground">{option.badge}</span>
            </button>
          );
        })}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-7">
          <GrantsCard snapshot={snapshot} actions={actions} />
          <AuditLogCard snapshot={snapshot} />
        </div>
        <div className="flex flex-col gap-6 lg:col-span-5">
          <CredentialsVaultCard snapshot={snapshot} actions={actions} />
        </div>
      </div>
    </div>
  );
}
