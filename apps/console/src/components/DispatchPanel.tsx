import { Dispatch } from "@nubstack/core";
import { Alert, Button, Card, CardTitle, EmptyState, Input, Label, cn } from "@repo/ui";
import { useState, type FormEvent } from "react";
import type { ConsoleSnapshot } from "../runtime.vibe";
import type { ConsoleActions } from "../useConsole.ts";

function statusTone(status: Dispatch.DispatchStatus): string {
  switch (status) {
    case "PendingApproval":
      return "bg-warn/15 text-warn";
    case "Queued":
      return "bg-info/15 text-info";
    case "Claimed":
    case "Running":
      return "bg-primary/15 text-primary";
    case "Completed":
      return "bg-ok/15 text-ok";
    case "Failed":
    case "Cancelled":
      return "bg-destructive/10 text-destructive";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function nextLifecycleLabel(status: Dispatch.DispatchStatus): string | null {
  if (status === "Queued") return "Claim";
  if (status === "Claimed") return "Start";
  if (status === "Running") return "Complete";
  return null;
}

export interface DispatchPanelProps {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}

export function DispatchPanel({ snapshot, actions }: DispatchPanelProps) {
  const { dispatch, metadata } = snapshot;
  const activeDispatchGrants = dispatch.grants.filter((g) => g.status === "DGrantActive" && g.dispatchEnabled);
  const [title, setTitle] = useState("");
  const [callerGrantId, setCallerGrantId] = useState("");
  const effectiveCallerGrantId = activeDispatchGrants.some((g) => g.grantId === callerGrantId)
    ? callerGrantId
    : (activeDispatchGrants[0]?.grantId ?? "");
  const [targetRunnerId, setTargetRunnerId] = useState("");
  const effectiveRunnerId = dispatch.runners.some((r) => r.runnerId === targetRunnerId)
    ? targetRunnerId
    : (dispatch.runners[0]?.runnerId ?? "");

  const selectedRunner = Dispatch.findRunner(dispatch.runners, effectiveRunnerId);
  const availableWorkspaces = selectedRunner.allowedWorkspaces;
  const [workspace, setWorkspace] = useState("");
  const effectiveWorkspace = availableWorkspaces.includes(workspace) ? workspace : (availableWorkspaces[0] ?? "");

  const handleEnqueue = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() === "" || effectiveCallerGrantId === "" || effectiveRunnerId === "" || effectiveWorkspace === "") {
      return;
    }
    actions.enqueueTask({
      title,
      callerGrantId: effectiveCallerGrantId,
      callerLabel: effectiveCallerGrantId,
      targetRunnerId: effectiveRunnerId,
      workspace: effectiveWorkspace,
      promptPreview: title,
    });
    setTitle("");
  };

  return (
    <div className="flex flex-col gap-6">
      {dispatch.runners.length === 0 ? (
        <Card className="p-5">
          <EmptyState title="No peer runners registered yet. Run `pnpm cli runner register` on a Mac, VPS, or Pi to enable cross-device dispatch." />
        </Card>
      ) : (
        <section aria-label="Registered Runners" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {dispatch.runners.map((runner) => {
            const meta = metadata.runners[runner.runnerId];
            return (
              <Card key={runner.runnerId} className="gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <span
                        aria-hidden="true"
                        className={cn("size-2 rounded-sm", runner.enabled ? "bg-ok" : "bg-muted-foreground")}
                      />
                      {runner.runnerId}
                    </span>
                    <span className="text-xs text-muted-foreground">{meta?.label ?? runner.kind}</span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={runner.enabled ? "outline" : "secondary"}
                    onClick={() => actions.setRunnerEnabled(runner.runnerId, !runner.enabled)}
                  >
                    {runner.enabled ? "Pause" : "Resume"}
                  </Button>
                </div>
                <div className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
                  <span className="truncate">{meta?.host ?? runner.deviceDid}</span>
                  <span>{runner.allowedWorkspaces.join(" · ")}</span>
                </div>
              </Card>
            );
          })}
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="gap-4 p-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Cross-Device Dispatch Queue ({dispatch.tasks.length})</CardTitle>
            <span className="font-mono text-xs text-muted-foreground">Posture: {dispatch.posture}</span>
          </div>

          {dispatch.tasks.length === 0 ? (
            <EmptyState title="Dispatch queue is empty." />
          ) : (
            dispatch.tasks
              .slice()
              .sort((a, b) => {
                const rank = (s: Dispatch.DispatchStatus): number => {
                  if (s === "PendingApproval") return 0;
                  if (s === "Running" || s === "Claimed") return 1;
                  if (s === "Queued") return 2;
                  return 3;
                };
                return rank(a.status) - rank(b.status);
              })
              .map((task) => {
                const meta = metadata.tasks[task.taskId];
                const canApprove =
                  task.status === "PendingApproval" &&
                  Dispatch.enabled(dispatch, { type: "approveTask", taskId: task.taskId });
                const canCancel = Dispatch.enabled(dispatch, { type: "cancelTask", taskId: task.taskId });
                const nextLabel = nextLifecycleLabel(task.status);
                const canAdvance =
                  (task.status === "Queued" &&
                    Dispatch.enabled(dispatch, { type: "claimTask", taskId: task.taskId, runnerId: task.targetRunnerId })) ||
                  (task.status === "Claimed" &&
                    Dispatch.enabled(dispatch, {
                      type: "startTask",
                      taskId: task.taskId,
                      runnerId: task.activeClaimant,
                      generation: task.claimGeneration,
                    })) ||
                  (task.status === "Running" &&
                    Dispatch.enabled(dispatch, {
                      type: "completeTask",
                      taskId: task.taskId,
                      runnerId: task.activeClaimant,
                      generation: task.claimGeneration,
                    }));

                return (
                  <div
                    key={task.taskId}
                    className={cn(
                      "flex flex-col gap-3 rounded-md border p-4",
                      task.status === "PendingApproval" ? "border-warn bg-warn/10" : "border-border bg-background",
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn("rounded-sm px-2 py-0.5 font-mono text-xs", statusTone(task.status))}>
                            {task.status}
                          </span>
                          <span className="text-sm font-semibold text-foreground">{meta?.title ?? task.taskId}</span>
                        </div>
                        <span className="font-mono text-xs text-muted-foreground">
                          {meta?.callerLabel ?? task.callerGrantId} → {task.targetRunnerId}/{task.workspace} · gen{" "}
                          {task.claimGeneration}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canApprove ? (
                          <Button type="button" size="sm" variant="primary" onClick={() => actions.approveTask(task.taskId)}>
                            Approve Task
                          </Button>
                        ) : null}
                        {nextLabel !== null && canAdvance ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => actions.advanceTask(task.taskId)}
                          >
                            {nextLabel}
                          </Button>
                        ) : null}
                        {canCancel ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => actions.cancelTask(task.taskId)}
                          >
                            Cancel
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">{meta?.promptPreview ?? task.idempotencyKey}</p>
                  </div>
                );
              })
          )}
        </Card>

        <Card className="gap-4 p-5 lg:col-span-4">
          <CardTitle>Dispatch Remote Task</CardTitle>
          {activeDispatchGrants.length === 0 || dispatch.runners.length === 0 ? (
            <Alert variant="warn">
              {dispatch.runners.length === 0
                ? "Register at least one runner before dispatching tasks."
                : "No dispatch-enabled grants active."}
            </Alert>
          ) : (
            <form onSubmit={handleEnqueue} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="dispatch-caller">Caller Grant</Label>
                <select
                  id="dispatch-caller"
                  value={effectiveCallerGrantId}
                  onChange={(e) => setCallerGrantId(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                >
                  {activeDispatchGrants.map((grant) => (
                    <option key={grant.grantId} value={grant.grantId}>
                      {grant.grantId}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="dispatch-runner">Target Runner</Label>
                <select
                  id="dispatch-runner"
                  value={effectiveRunnerId}
                  onChange={(e) => setTargetRunnerId(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                >
                  {dispatch.runners.map((runner) => (
                    <option key={runner.runnerId} value={runner.runnerId}>
                      {runner.runnerId} ({runner.enabled ? "online" : "paused"})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="dispatch-workspace">Workspace</Label>
                <select
                  id="dispatch-workspace"
                  value={effectiveWorkspace}
                  onChange={(e) => setWorkspace(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                >
                  {availableWorkspaces.map((ws) => (
                    <option key={ws} value={ws}>
                      {ws}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="dispatch-title">Task Instruction</Label>
                <Input
                  id="dispatch-title"
                  placeholder="Run pnpm test on workspace"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={title.trim() === "" || !selectedRunner.enabled || effectiveWorkspace === ""}
              >
                Enqueue Idempotent Task
              </Button>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
