# Cross-Device Agent Dispatch & Mailbox Relay

Cross-Device Agent Dispatch lets any connected agent (such as ChatGPT on iPhone via Remote MCP, Eliza on Alpha Phone, or Codex on Mac) enqueue prompts and tasks for registered runners on another device (such as Claude Code on Mac or VPS) safely through Nub Stack. Posture and grant rules gate every enqueue and claim, idempotency keys prevent duplicate runnable tasks, claim generations enforce single active execution, terminal tasks never re-enter execution, every lifecycle step appends to an audit log, and `Secret...` credentials never enter dispatch tasks or outputs.

## Story: Register runners and caller grants while keeping credentials airgapped

> As a vault owner, I want to register agent runners on my devices and manage caller dispatch grants under my chosen vault posture while ensuring raw credentials never enter dispatch tasks or outputs.

### Runners, caller grants, and secret credentials stay isolated and uniquely indexed

Runners are uniquely identified by `runnerId`, tied to a device DID and non-empty allowed workspaces, and may be enabled or disabled. Caller grants start active and may be revoked or expired permanently. `SecretDispatchCredential` values stay strictly inside `SecretDispatchKeyring` and cannot flow into tasks, runner state, or audit entries.

```quint
type RunnerKind = RunnerClaudeCode | RunnerCodex | RunnerEliza | RunnerOpenClaw | RunnerHermes
type DispatchPosture = DispatchOpenVault | DispatchCompartments | DispatchParanoid
type DispatchGrantStatus = DGrantActive | DGrantRevoked | DGrantExpired
type DispatchStatus = PendingApproval | Queued | Claimed | Running | Completed | Failed | Cancelled
type DispatchAuditKind = AuditEnqueued | AuditApproved | AuditClaimed | AuditStarted | AuditCompleted | AuditFailed | AuditCancelled

type SecretDispatchCredential = str
type SecretDispatchKeyring = { credentials: List[SecretDispatchCredential] }

type Runner = {
  runnerId: str,
  deviceDid: str,
  kind: RunnerKind,
  allowedWorkspaces: Set[str],
  enabled: bool
}

type DispatchGrant = {
  grantId: str,
  trusted: bool,
  dispatchEnabled: bool,
  allowedRunners: Set[str],
  status: DispatchGrantStatus
}

type DispatchTask = {
  taskId: str,
  callerGrantId: str,
  targetRunnerId: str,
  workspace: str,
  idempotencyKey: str,
  status: DispatchStatus,
  claimGeneration: int,
  activeClaimant: str,
  humanApproved: bool
}

type DispatchAuditEntry = {
  seq: int,
  taskId: str,
  auditKind: DispatchAuditKind,
  runnerId: str,
  claimGeneration: int
}

type DispatchState = {
  posture: DispatchPosture,
  credentialIds: Set[str],
  secretCredentials: SecretDispatchKeyring,
  runnerIds: Set[str],
  runners: List[Runner],
  grantIds: Set[str],
  grants: List[DispatchGrant],
  taskIds: Set[str],
  idempotencyKeys: Set[str],
  tasks: List[DispatchTask],
  auditLog: List[DispatchAuditEntry]
}

pure val initial: DispatchState = {
  posture: DispatchCompartments,
  credentialIds: Set(),
  secretCredentials: { credentials: List() },
  runnerIds: Set(),
  runners: List(),
  grantIds: Set(),
  grants: List(),
  taskIds: Set(),
  idempotencyKeys: Set(),
  tasks: List(),
  auditLog: List()
}

pure val emptyRunner: Runner = {
  runnerId: "",
  deviceDid: "",
  kind: RunnerClaudeCode,
  allowedWorkspaces: Set(),
  enabled: false
}

pure val emptyDispatchGrant: DispatchGrant = {
  grantId: "",
  trusted: false,
  dispatchEnabled: false,
  allowedRunners: Set(),
  status: DGrantRevoked
}

pure val emptyDispatchTask: DispatchTask = {
  taskId: "",
  callerGrantId: "",
  targetRunnerId: "",
  workspace: "",
  idempotencyKey: "",
  status: Cancelled,
  claimGeneration: 0,
  activeClaimant: "",
  humanApproved: false
}

pure val emptyDispatchAudit: DispatchAuditEntry = {
  seq: 0,
  taskId: "",
  auditKind: AuditCancelled,
  runnerId: "",
  claimGeneration: 0
}

pure val credIdValues = Set("runner-tok-1", "mcp-tok-2", "")
pure val secretTokenValues = Set("sec-runner-1", "sec-runner-2")
pure val runnerIdValues = Set("mac-claude", "vps-codex", "")
pure val targetRunnerIdValues = Set("mac-claude", "vps-codex", "")
pure val deviceDidValues = Set("did:key:mac", "did:key:vps", "")
pure val allowedWorkspacesValues = Set(Set("nubstack", "eliza"), Set("nubstack"), Set())
pure val workspaceValues = Set("nubstack", "eliza", "restricted-ws", "")
pure val grantIdValues = Set("dg-phone", "dg-codex", "")
pure val callerGrantIdValues = Set("dg-phone", "dg-codex", "")
pure val allowedRunnersValues = Set(Set("mac-claude"), Set("mac-claude", "vps-codex"), Set())
pure val taskIdValues = Set("task-1", "task-2", "")
pure val idempotencyKeyValues = Set("idem-1", "idem-2", "")
pure val generationValues = Set(0, 1, 2)

pure def findRunner(runners: List[Runner], runnerId: str): Runner =
  runners.select(r => r.runnerId == runnerId).nthOr(0, emptyRunner)

pure def findDispatchGrant(grants: List[DispatchGrant], grantId: str): DispatchGrant =
  grants.select(g => g.grantId == grantId).nthOr(0, emptyDispatchGrant)

pure def findTask(tasks: List[DispatchTask], taskId: str): DispatchTask =
  tasks.select(t => t.taskId == taskId).nthOr(0, emptyDispatchTask)

pure def canSetDispatchPosture(s: DispatchState, nextPosture: DispatchPosture): bool =
  nextPosture != s.posture

pure def setDispatchPosture(s: DispatchState, nextPosture: DispatchPosture): DispatchState =
  { ...s, posture: nextPosture }

pure def canStoreDispatchCredential(s: DispatchState, credId: str): bool =
  credId != "" and not(s.credentialIds.contains(credId))

pure def storeDispatchCredential(s: DispatchState, credId: str, secretToken: SecretDispatchCredential): DispatchState =
  {
    ...s,
    credentialIds: s.credentialIds.union(Set(credId)),
    secretCredentials: { credentials: s.secretCredentials.credentials.append(secretToken) }
  }

pure def canRegisterRunner(
  s: DispatchState,
  runnerId: str,
  deviceDid: str,
  kind: RunnerKind,
  allowedWorkspaces: Set[str]
): bool =
  runnerId != "" and deviceDid != "" and allowedWorkspaces.size() > 0 and not(s.runnerIds.contains(runnerId))

pure def registerRunner(
  s: DispatchState,
  runnerId: str,
  deviceDid: str,
  kind: RunnerKind,
  allowedWorkspaces: Set[str]
): DispatchState =
  {
    ...s,
    runnerIds: s.runnerIds.union(Set(runnerId)),
    runners: s.runners.append({
      runnerId: runnerId,
      deviceDid: deviceDid,
      kind: kind,
      allowedWorkspaces: allowedWorkspaces,
      enabled: true
    })
  }

pure def canSetRunnerEnabled(s: DispatchState, runnerId: str, isEnabled: bool): bool =
  s.runnerIds.contains(runnerId)

pure def setRunnerEnabled(s: DispatchState, runnerId: str, isEnabled: bool): DispatchState =
  {
    ...s,
    runners: s.runners.listMap(r => if (r.runnerId == runnerId) { ...r, enabled: isEnabled } else r)
  }

pure def canRegisterDispatchGrant(
  s: DispatchState,
  grantId: str,
  trusted: bool,
  dispatchEnabled: bool,
  allowedRunners: Set[str]
): bool =
  grantId != "" and not(s.grantIds.contains(grantId))

pure def registerDispatchGrant(
  s: DispatchState,
  grantId: str,
  trusted: bool,
  dispatchEnabled: bool,
  allowedRunners: Set[str]
): DispatchState =
  {
    ...s,
    grantIds: s.grantIds.union(Set(grantId)),
    grants: s.grants.append({
      grantId: grantId,
      trusted: trusted,
      dispatchEnabled: dispatchEnabled,
      allowedRunners: allowedRunners,
      status: DGrantActive
    })
  }

pure def canRevokeDispatchGrant(s: DispatchState, grantId: str): bool =
  s.grantIds.contains(grantId) and findDispatchGrant(s.grants, grantId).status == DGrantActive

pure def revokeDispatchGrant(s: DispatchState, grantId: str): DispatchState =
  {
    ...s,
    grants: s.grants.listMap(g => if (g.grantId == grantId) { ...g, status: DGrantRevoked } else g)
  }

pure def canExpireDispatchGrant(s: DispatchState, grantId: str): bool =
  s.grantIds.contains(grantId) and findDispatchGrant(s.grants, grantId).status == DGrantActive

pure def expireDispatchGrant(s: DispatchState, grantId: str): DispatchState =
  {
    ...s,
    grants: s.grants.listMap(g => if (g.grantId == grantId) { ...g, status: DGrantExpired } else g)
  }

pure def alwaysRunnersAndGrantsIndexed(s: DispatchState): bool =
  s.runners.every(r =>
    r.runnerId != "" and
    r.deviceDid != "" and
    r.allowedWorkspaces.size() > 0 and
    s.runnerIds.contains(r.runnerId) and
    s.runners.select(other => other.runnerId == r.runnerId).length() == 1
  ) and
  s.runnerIds.forall(id => s.runners.some(r => r.runnerId == id)) and
  s.grants.every(g =>
    g.grantId != "" and
    s.grantIds.contains(g.grantId) and
    s.grants.select(other => other.grantId == g.grantId).length() == 1
  ) and
  s.grantIds.forall(id => s.grants.some(g => g.grantId == id))
```

## Story: Enforce posture-gated enqueue, idempotent dispatch, and single-execution claims

> As a vault owner, I want remote prompts queued only under valid posture and grant rules, deduplicated by idempotency key, claimed by at most one runner generation at a time, never resurrected once terminal, and fully audited.

### Posture and grant rules gate queuing and claiming with strict idempotency and monotonic claim generations

Under `Paranoid`, every newly enqueued task starts in `PendingApproval` and cannot be claimed without explicit human approval. Under `Compartments`, an active grant scoped to the target runner queues immediately while an unscoped active grant enters `PendingApproval`. Under `OpenVault`, an active trusted grant with dispatch enabled queues directly. Duplicate idempotency keys never create a second runnable task. Revoked or expired grants can neither enqueue nor claim tasks. Every claim increments `claimGeneration` strictly, binds `activeClaimant` to the target runner, and terminal tasks (`Completed`, `Failed`, `Cancelled`) never transition back to `Queued`, `Claimed`, or `Running`. Every enqueue, approval, claim, start, completion, failure, and cancellation appends an audit entry.

```quint
pure def initialTaskStatus(posture: DispatchPosture, grant: DispatchGrant, targetRunnerId: str): DispatchStatus =
  if (posture == DispatchParanoid) PendingApproval
  else if (posture == DispatchCompartments) (
    if (grant.allowedRunners.contains(targetRunnerId)) Queued else PendingApproval
  )
  else (
    if (grant.trusted and grant.dispatchEnabled) Queued else PendingApproval
  )

pure def claimPermittedByPosture(posture: DispatchPosture, grant: DispatchGrant, task: DispatchTask): bool =
  grant.status == DGrantActive and
  grant.dispatchEnabled and
  (
    if (posture == DispatchParanoid) task.humanApproved
    else if (posture == DispatchCompartments) (grant.allowedRunners.contains(task.targetRunnerId) or task.humanApproved)
    else (grant.trusted or task.humanApproved)
  )

pure def canEnqueueTask(
  s: DispatchState,
  taskId: str,
  callerGrantId: str,
  targetRunnerId: str,
  workspace: str,
  idempotencyKey: str
): bool = {
  val g = findDispatchGrant(s.grants, callerGrantId)
  val r = findRunner(s.runners, targetRunnerId)
  taskId != "" and
  idempotencyKey != "" and
  workspace != "" and
  not(s.taskIds.contains(taskId)) and
  not(s.idempotencyKeys.contains(idempotencyKey)) and
  s.grantIds.contains(callerGrantId) and
  g.status == DGrantActive and
  g.dispatchEnabled and
  s.runnerIds.contains(targetRunnerId) and
  r.enabled and
  r.allowedWorkspaces.contains(workspace)
}

pure def enqueueTask(
  s: DispatchState,
  taskId: str,
  callerGrantId: str,
  targetRunnerId: str,
  workspace: str,
  idempotencyKey: str
): DispatchState = {
  val g = findDispatchGrant(s.grants, callerGrantId)
  val nextStatus = initialTaskStatus(s.posture, g, targetRunnerId)
  val nextTask = {
    taskId: taskId,
    callerGrantId: callerGrantId,
    targetRunnerId: targetRunnerId,
    workspace: workspace,
    idempotencyKey: idempotencyKey,
    status: nextStatus,
    claimGeneration: 0,
    activeClaimant: "",
    humanApproved: false
  }
  val audit = {
    seq: s.auditLog.length() + 1,
    taskId: taskId,
    auditKind: AuditEnqueued,
    runnerId: targetRunnerId,
    claimGeneration: 0
  }
  {
    ...s,
    taskIds: s.taskIds.union(Set(taskId)),
    idempotencyKeys: s.idempotencyKeys.union(Set(idempotencyKey)),
    tasks: s.tasks.append(nextTask),
    auditLog: s.auditLog.append(audit)
  }
}

pure def canApproveTask(s: DispatchState, taskId: str): bool = {
  val t = findTask(s.tasks, taskId)
  val g = findDispatchGrant(s.grants, t.callerGrantId)
  s.taskIds.contains(taskId) and
  (t.status == PendingApproval or (t.status == Queued and not(t.humanApproved))) and
  g.status == DGrantActive and
  g.dispatchEnabled
}

pure def approveTask(s: DispatchState, taskId: str): DispatchState = {
  val t = findTask(s.tasks, taskId)
  val audit = {
    seq: s.auditLog.length() + 1,
    taskId: taskId,
    auditKind: AuditApproved,
    runnerId: t.targetRunnerId,
    claimGeneration: t.claimGeneration
  }
  {
    ...s,
    tasks: s.tasks.listMap(row =>
      if (row.taskId == taskId) { ...row, status: Queued, humanApproved: true } else row
    ),
    auditLog: s.auditLog.append(audit)
  }
}

pure def canClaimTask(s: DispatchState, taskId: str, runnerId: str): bool = {
  val t = findTask(s.tasks, taskId)
  val g = findDispatchGrant(s.grants, t.callerGrantId)
  val r = findRunner(s.runners, runnerId)
  s.taskIds.contains(taskId) and
  t.status == Queued and
  t.targetRunnerId == runnerId and
  t.activeClaimant == "" and
  s.runnerIds.contains(runnerId) and
  r.enabled and
  r.allowedWorkspaces.contains(t.workspace) and
  claimPermittedByPosture(s.posture, g, t)
}

pure def claimTask(s: DispatchState, taskId: str, runnerId: str): DispatchState = {
  val t = findTask(s.tasks, taskId)
  val nextGen = t.claimGeneration + 1
  val audit = {
    seq: s.auditLog.length() + 1,
    taskId: taskId,
    auditKind: AuditClaimed,
    runnerId: runnerId,
    claimGeneration: nextGen
  }
  {
    ...s,
    tasks: s.tasks.listMap(row =>
      if (row.taskId == taskId) {
        ...row,
        status: Claimed,
        claimGeneration: nextGen,
        activeClaimant: runnerId
      } else row
    ),
    auditLog: s.auditLog.append(audit)
  }
}

pure def canStartTask(s: DispatchState, taskId: str, runnerId: str, generation: int): bool = {
  val t = findTask(s.tasks, taskId)
  val g = findDispatchGrant(s.grants, t.callerGrantId)
  s.taskIds.contains(taskId) and
  t.status == Claimed and
  t.activeClaimant == runnerId and
  t.claimGeneration == generation and
  g.status == DGrantActive
}

pure def startTask(s: DispatchState, taskId: str, runnerId: str, generation: int): DispatchState = {
  val audit = {
    seq: s.auditLog.length() + 1,
    taskId: taskId,
    auditKind: AuditStarted,
    runnerId: runnerId,
    claimGeneration: generation
  }
  {
    ...s,
    tasks: s.tasks.listMap(row =>
      if (row.taskId == taskId) { ...row, status: Running } else row
    ),
    auditLog: s.auditLog.append(audit)
  }
}

pure def canReleaseClaim(s: DispatchState, taskId: str, runnerId: str, generation: int): bool = {
  val t = findTask(s.tasks, taskId)
  s.taskIds.contains(taskId) and
  t.status == Claimed and
  t.activeClaimant == runnerId and
  t.claimGeneration == generation
}

pure def releaseClaim(s: DispatchState, taskId: str, runnerId: str, generation: int): DispatchState =
  {
    ...s,
    tasks: s.tasks.listMap(row =>
      if (row.taskId == taskId) { ...row, status: Queued, activeClaimant: "" } else row
    )
  }

pure def canCompleteTask(s: DispatchState, taskId: str, runnerId: str, generation: int): bool = {
  val t = findTask(s.tasks, taskId)
  s.taskIds.contains(taskId) and
  t.status == Running and
  t.activeClaimant == runnerId and
  t.claimGeneration == generation
}

pure def completeTask(s: DispatchState, taskId: str, runnerId: str, generation: int): DispatchState = {
  val audit = {
    seq: s.auditLog.length() + 1,
    taskId: taskId,
    auditKind: AuditCompleted,
    runnerId: runnerId,
    claimGeneration: generation
  }
  {
    ...s,
    tasks: s.tasks.listMap(row =>
      if (row.taskId == taskId) { ...row, status: Completed, activeClaimant: "" } else row
    ),
    auditLog: s.auditLog.append(audit)
  }
}

pure def canFailTask(s: DispatchState, taskId: str, runnerId: str, generation: int): bool = {
  val t = findTask(s.tasks, taskId)
  s.taskIds.contains(taskId) and
  (t.status == Claimed or t.status == Running) and
  t.activeClaimant == runnerId and
  t.claimGeneration == generation
}

pure def failTask(s: DispatchState, taskId: str, runnerId: str, generation: int): DispatchState = {
  val audit = {
    seq: s.auditLog.length() + 1,
    taskId: taskId,
    auditKind: AuditFailed,
    runnerId: runnerId,
    claimGeneration: generation
  }
  {
    ...s,
    tasks: s.tasks.listMap(row =>
      if (row.taskId == taskId) { ...row, status: Failed, activeClaimant: "" } else row
    ),
    auditLog: s.auditLog.append(audit)
  }
}

pure def canCancelTask(s: DispatchState, taskId: str): bool = {
  val t = findTask(s.tasks, taskId)
  s.taskIds.contains(taskId) and t.status != Completed and t.status != Failed and t.status != Cancelled
}

pure def cancelTask(s: DispatchState, taskId: str): DispatchState = {
  val t = findTask(s.tasks, taskId)
  val audit = {
    seq: s.auditLog.length() + 1,
    taskId: taskId,
    auditKind: AuditCancelled,
    runnerId: t.targetRunnerId,
    claimGeneration: t.claimGeneration
  }
  {
    ...s,
    tasks: s.tasks.listMap(row =>
      if (row.taskId == taskId) { ...row, status: Cancelled, activeClaimant: "" } else row
    ),
    auditLog: s.auditLog.append(audit)
  }
}

pure def alwaysTaskIdsAreUnique(s: DispatchState): bool =
  s.tasks.every(t =>
    t.taskId != "" and
    s.taskIds.contains(t.taskId) and
    s.tasks.select(other => other.taskId == t.taskId).length() == 1
  ) and
  s.taskIds.forall(id => s.tasks.some(t => t.taskId == id))

pure def alwaysIdempotencyKeysAreUnique(s: DispatchState): bool =
  s.tasks.every(t =>
    t.idempotencyKey != "" and
    s.idempotencyKeys.contains(t.idempotencyKey) and
    s.tasks.select(other => other.idempotencyKey == t.idempotencyKey).length() == 1
  )

pure def alwaysSingleActiveClaimPerTask(s: DispatchState): bool =
  s.tasks.every(t =>
    t.targetRunnerId != "" and
    t.claimGeneration >= 0 and
    (
      if (t.status == Claimed or t.status == Running)
        t.activeClaimant == t.targetRunnerId and t.claimGeneration > 0
      else
        t.activeClaimant == ""
    )
  )

pure def alwaysDispatchAuditSequenced(s: DispatchState): bool =
  s.auditLog.every(entry =>
    entry.seq >= 1 and
    entry.seq <= s.auditLog.length() and
    entry.taskId != "" and
    entry.claimGeneration >= 0 and
    s.auditLog.nthOr(entry.seq - 1, emptyDispatchAudit) == entry
  )

pure def taskTransitionMonotonic(b: DispatchTask, a: DispatchTask): bool =
  a.claimGeneration >= b.claimGeneration and
  ((b.status == Completed or b.status == Failed or b.status == Cancelled) implies
    (a.status == b.status and a.claimGeneration == b.claimGeneration and a.activeClaimant == "")) and
  ((b.status != Claimed and a.status == Claimed) implies a.claimGeneration == b.claimGeneration + 1)

pure def stepClaimGenerationMonotonicAndTerminalFinal(before: DispatchState, after: DispatchState): bool =
  before.tasks.every(b => taskTransitionMonotonic(b, findTask(after.tasks, b.taskId)))

pure def stepDispatchAuditAppended(before: DispatchState, via: str, after: DispatchState): bool =
  after.auditLog.length() >= before.auditLog.length() and
  before.auditLog.every(entry => after.auditLog.nthOr(entry.seq - 1, emptyDispatchAudit) == entry) and
  (
    (via == "enqueueTask" or via == "approveTask" or via == "claimTask" or via == "startTask" or via == "completeTask" or via == "failTask" or via == "cancelTask") implies
      after.auditLog.length() == before.auditLog.length() + 1
  )

pure def lawParanoidNeverQueuesWithoutApproval(grant: DispatchGrant, targetRunnerId: str): bool =
  initialTaskStatus(DispatchParanoid, grant, targetRunnerId) == PendingApproval

pure def lawRevokedOrExpiredGrantCannotClaim(posture: DispatchPosture, grant: DispatchGrant, task: DispatchTask): bool =
  grant.status != DGrantActive implies not(claimPermittedByPosture(posture, grant, task))

pure val grantValues = Set(
  { grantId: "dg-phone", trusted: true, dispatchEnabled: true, allowedRunners: Set("mac-claude"), status: DGrantActive },
  { grantId: "dg-codex", trusted: false, dispatchEnabled: true, allowedRunners: Set(), status: DGrantActive },
  { grantId: "dg-revoked", trusted: true, dispatchEnabled: true, allowedRunners: Set("mac-claude"), status: DGrantRevoked }
)

pure val taskValues = Set(
  { taskId: "task-1", callerGrantId: "dg-phone", targetRunnerId: "mac-claude", workspace: "nubstack", idempotencyKey: "idem-1", status: Queued, claimGeneration: 0, activeClaimant: "", humanApproved: false },
  { taskId: "task-2", callerGrantId: "dg-phone", targetRunnerId: "mac-claude", workspace: "nubstack", idempotencyKey: "idem-2", status: Queued, claimGeneration: 0, activeClaimant: "", humanApproved: true }
)

pure def sometimesParanoidTaskCompletedAfterApproval(s: DispatchState): bool =
  s.posture == DispatchParanoid and s.tasks.some(t => t.status == Completed and t.humanApproved and t.claimGeneration >= 1)

pure def sometimesTaskReclaimedWithHigherGeneration(s: DispatchState): bool =
  s.tasks.some(t => t.status == Completed and t.claimGeneration >= 2)

pure def sometimesTaskCancelled(s: DispatchState): bool =
  s.tasks.some(t => t.status == Cancelled)

pure val eval_witness_sometimesParanoidTaskCompletedAfterApproval = (
  ("setDispatchPosture", DispatchParanoid),
  ("registerRunner", "mac-claude", "did:key:mac", RunnerClaudeCode, Set("nubstack")),
  ("registerDispatchGrant", "dg-phone", true, true, Set("mac-claude")),
  ("enqueueTask", "task-1", "dg-phone", "mac-claude", "nubstack", "idem-1"),
  ("approveTask", "task-1"),
  ("claimTask", "task-1", "mac-claude"),
  ("startTask", "task-1", "mac-claude", 1),
  ("completeTask", "task-1", "mac-claude", 1)
)

pure val eval_witness_sometimesTaskReclaimedWithHigherGeneration = (
  ("setDispatchPosture", DispatchOpenVault),
  ("registerRunner", "mac-claude", "did:key:mac", RunnerClaudeCode, Set("nubstack")),
  ("registerDispatchGrant", "dg-phone", true, true, Set("mac-claude")),
  ("enqueueTask", "task-1", "dg-phone", "mac-claude", "nubstack", "idem-1"),
  ("claimTask", "task-1", "mac-claude"),
  ("releaseClaim", "task-1", "mac-claude", 1),
  ("claimTask", "task-1", "mac-claude"),
  ("startTask", "task-1", "mac-claude", 2),
  ("completeTask", "task-1", "mac-claude", 2)
)
```
