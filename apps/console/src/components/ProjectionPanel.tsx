import { attestProjectionText, Projection } from "@nubstack/core";
import { Alert, Button, Card, CardTitle, EmptyState, Label, Textarea, cn } from "@repo/ui";
import { useState } from "react";
import type { ConsoleSnapshot } from "../runtime.vibe";
import type { ConsoleActions } from "../useConsole.ts";

function capsuleStatusTone(status: Projection.CapsuleStatus): string {
  switch (status) {
    case "Drafted":
      return "bg-warn/15 text-warn";
    case "Approved":
      return "bg-info/15 text-info";
    case "Dispatched":
      return "bg-ok/15 text-ok";
    case "Revoked":
      return "bg-destructive/10 text-destructive";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export interface ProjectionPanelProps {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}

export function ProjectionPanel({ snapshot, actions }: ProjectionPanelProps) {
  const { projection, metadata } = snapshot;
  const [selectedId, setSelectedId] = useState("");
  const activeCapsule =
    projection.capsules.find((c) => c.capsuleId === selectedId) ?? projection.capsules[0] ?? Projection.emptyCapsule;
  const storedPreview = metadata.capsules[activeCapsule.capsuleId];
  const [draftEdits, setDraftEdits] = useState<Readonly<Record<string, string>>>({});
  const editorValue = draftEdits[activeCapsule.capsuleId] ?? storedPreview?.payloadJson ?? "{}";

  const canEdit = activeCapsule.status === "Drafted" || activeCapsule.status === "Approved";
  const isDirty = editorValue.trim() !== (storedPreview?.payloadJson ?? "").trim();
  const effectiveScrub = isDirty ? attestProjectionText(editorValue) : activeCapsule.scrub;
  const isClean = Projection.scrubIsClean(effectiveScrub);
  const canApproveAndDispatch =
    !isDirty &&
    (Projection.enabled(projection, {
      type: "approveCapsule",
      capsuleId: activeCapsule.capsuleId,
      previewedHash: activeCapsule.contentHash,
    }) ||
      Projection.enabled(projection, {
        type: "dispatchCapsule",
        capsuleId: activeCapsule.capsuleId,
      }));
  const canRevoke = Projection.enabled(projection, {
    type: "revokeCapsule",
    capsuleId: activeCapsule.capsuleId,
  });

  const handleSaveEdit = () => {
    if (!canEdit || !isDirty) return;
    actions.editCapsule(activeCapsule.capsuleId, editorValue);
    if (Projection.scrubIsClean(attestProjectionText(editorValue))) {
      setDraftEdits((prev) => {
        const copy = { ...prev };
        delete copy[activeCapsule.capsuleId];
        return copy;
      });
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="flex flex-col gap-3 lg:col-span-4">
        <Card className="gap-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Projection Capsules</CardTitle>
            <span className="font-mono text-xs text-muted-foreground">{projection.capsules.length} total</span>
          </div>
          {projection.capsules.length === 0 ? (
            <EmptyState title="No projection capsules drafted yet." />
          ) : (
            projection.capsules.map((capsule) => {
              const preview = metadata.capsules[capsule.capsuleId];
              const selected = capsule.capsuleId === activeCapsule.capsuleId;
              return (
                <button
                  key={capsule.capsuleId}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedId(capsule.capsuleId)}
                  className={cn(
                    "flex flex-col gap-1.5 rounded-md border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected ? "border-primary bg-accent" : "border-border bg-background hover:bg-muted/50",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">{capsule.kind}</span>
                    <span className={cn("rounded-sm px-2 py-0.5 font-mono text-xs", capsuleStatusTone(capsule.status))}>
                      {capsule.status}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">{preview?.title ?? capsule.capsuleId}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {capsule.targetApp} · rev {capsule.revision}
                  </span>
                </button>
              );
            })
          )}
        </Card>

        <Card className="gap-3 p-5">
          <CardTitle>Dispatched Receipts ({projection.dispatchedReceipts.length})</CardTitle>
          {projection.dispatchedReceipts.length === 0 ? (
            <span className="text-xs text-muted-foreground">No capsules dispatched yet.</span>
          ) : (
            projection.dispatchedReceipts.map((receipt) => (
              <div
                key={`${receipt.capsuleId}-${receipt.revision}`}
                className="flex flex-col gap-0.5 rounded-md border border-ok bg-ok/10 px-3 py-2 font-mono text-xs"
              >
                <span className="font-medium text-foreground">
                  {receipt.capsuleId} → {receipt.targetApp}
                </span>
                <span className="text-muted-foreground">
                  rev {receipt.revision} · sha256:{receipt.contentHash.slice(0, 14)}
                </span>
              </div>
            ))
          )}
        </Card>
      </div>

      <Card className="gap-4 p-5 lg:col-span-8">
        {projection.capsules.length === 0 ? (
          <EmptyState title="Agents draft scrubbed external capsules via `projection_draft`. You preview and approve the exact SHA-256 hash here before anything leaves your node." />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <CardTitle>
                  {activeCapsule.kind} · {storedPreview?.title ?? activeCapsule.capsuleId}
                </CardTitle>
                <span className="font-mono text-xs text-muted-foreground">
                  Target: {activeCapsule.targetApp} · Hash: {activeCapsule.contentHash.slice(0, 20)} · Rev{" "}
                  {activeCapsule.revision}
                </span>
              </div>
              <span
                className={cn(
                  "rounded-sm px-2.5 py-1 font-mono text-xs font-medium",
                  capsuleStatusTone(activeCapsule.status),
                )}
              >
                {activeCapsule.status}
              </span>
            </div>

            <Alert variant={isClean ? "ok" : "destructive"}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  {isClean ? "Zero-Raw-Data Attestation Verified" : "PII Scrub Check Failed — Edit Blocked"}
                </span>
                <span className="font-mono text-xs">
                  Raw Messages: {effectiveScrub.containsRawMessages ? "FAIL" : "0"} · 3P Handles:{" "}
                  {effectiveScrub.containsThirdPartyHandles ? "FAIL" : "0"} · Secrets:{" "}
                  {effectiveScrub.containsSecrets ? "FAIL" : "0"}
                </span>
              </div>
            </Alert>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="projection-payload-editor">Exact PII-Stripped Capsule Payload</Label>
              <Textarea
                id="projection-payload-editor"
                rows={10}
                disabled={!canEdit}
                value={editorValue}
                onChange={(e) =>
                  setDraftEdits((prev) => ({
                    ...prev,
                    [activeCapsule.capsuleId]: e.target.value,
                  }))
                }
                className="font-mono text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
              <div className="flex items-center gap-2">
                {canEdit && isDirty ? (
                  <Button type="button" size="sm" variant="secondary" onClick={handleSaveEdit}>
                    Save Edit (Re-hash &amp; Clear Approval)
                  </Button>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={!canRevoke}
                  onClick={() => actions.revokeCapsule(activeCapsule.capsuleId)}
                >
                  Revoke
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={!canApproveAndDispatch}
                  onClick={() => actions.approveAndDispatch(activeCapsule.capsuleId)}
                >
                  Approve &amp; Dispatch
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
