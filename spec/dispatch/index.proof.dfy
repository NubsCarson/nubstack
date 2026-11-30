lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma RunnersAndGrantsBridge(s: DispatchState)
  ensures alwaysRunnersAndGrantsIndexed(s) <==>
    ((forall r :: r in s.runners ==> r.runnerId != "" && r.deviceDid != "" && |r.allowedWorkspaces| > 0 && r.runnerId in s.runnerIds && |ProofLib.Filter((other: Runner) => (other.runnerId == r.runnerId), s.runners)| == 1) &&
     (forall id :: id in s.runnerIds ==> exists r :: r in s.runners && r.runnerId == id) &&
     (forall g :: g in s.grants ==> g.grantId != "" && g.grantId in s.grantIds && |ProofLib.Filter((other: DispatchGrant) => (other.grantId == g.grantId), s.grants)| == 1) &&
     (forall id :: id in s.grantIds ==> exists g :: g in s.grants && g.grantId == id))
{}

lemma TaskIdsBridge(s: DispatchState)
  ensures alwaysTaskIdsAreUnique(s) <==>
    ((forall t :: t in s.tasks ==> t.taskId != "" && t.taskId in s.taskIds && |ProofLib.Filter((other: DispatchTask) => (other.taskId == t.taskId), s.tasks)| == 1) &&
     (forall id :: id in s.taskIds ==> exists t :: t in s.tasks && t.taskId == id))
{}

lemma IdemKeysBridge(s: DispatchState)
  ensures alwaysIdempotencyKeysAreUnique(s) <==>
    (forall t :: t in s.tasks ==> t.idempotencyKey != "" && t.idempotencyKey in s.idempotencyKeys && |ProofLib.Filter((other: DispatchTask) => (other.idempotencyKey == t.idempotencyKey), s.tasks)| == 1)
{}

lemma FindTaskBridge(tasks: seq<DispatchTask>, taskId: string)
  ensures findTask(tasks, taskId) ==
    (if (0 < |ProofLib.Filter((t: DispatchTask) => (t.taskId == taskId), tasks)|) then ProofLib.Filter((t: DispatchTask) => (t.taskId == taskId), tasks)[0] else emptyDispatchTask)
{}

lemma FindTaskAt(tasks: seq<DispatchTask>, target: DispatchTask)
  requires target in tasks
  requires |ProofLib.Filter((other: DispatchTask) => (other.taskId == target.taskId), tasks)| == 1
  ensures findTask(tasks, target.taskId) == target
{
  FindTaskBridge(tasks, target.taskId);
  var p := (t: DispatchTask) => (t.taskId == target.taskId);
  var q := (other: DispatchTask) => (other.taskId == target.taskId);
  ProofLib.FilterSamePredicate(p, q, tasks);
  var f := ProofLib.Filter(p, tasks);
  ProofLib.FilterMember(p, tasks, target);
  assert target in f;
  assert |f| == 1;
  assert f[0] == target;
}

lemma AllTasksFindSelf(s: DispatchState)
  requires alwaysTaskIdsAreUnique(s)
  ensures forall t :: t in s.tasks ==> findTask(s.tasks, t.taskId) == t
{
  TaskIdsBridge(s);
  forall t | t in s.tasks
    ensures findTask(s.tasks, t.taskId) == t
  {
    FindTaskAt(s.tasks, t);
  }
}

lemma MapPreservesRunnerUniqueness(s: DispatchState, after: DispatchState)
  requires alwaysRunnersAndGrantsIndexed(s)
  requires after.runnerIds == s.runnerIds && after.grantIds == s.grantIds && after.grants == s.grants
  requires |after.runners| == |s.runners|
  requires forall i :: 0 <= i < |s.runners| ==> after.runners[i].runnerId == s.runners[i].runnerId && after.runners[i].deviceDid == s.runners[i].deviceDid && after.runners[i].allowedWorkspaces == s.runners[i].allowedWorkspaces
  ensures alwaysRunnersAndGrantsIndexed(after)
{
  RunnersAndGrantsBridge(s);
  RunnersAndGrantsBridge(after);
  forall i | 0 <= i < |s.runners|
    ensures |ProofLib.Filter((other: Runner) => (other.runnerId == after.runners[i].runnerId), after.runners)| == 1
  {
    var p := (other: Runner) => (other.runnerId == s.runners[i].runnerId);
    assert s.runners[i] in s.runners;
    ProofLib.FilterLengthPointwise(p, p, s.runners, after.runners);
  }
  forall id | id in after.runnerIds
    ensures exists r :: r in after.runners && r.runnerId == id
  {
    var orig :| orig in s.runners && orig.runnerId == id;
    var i :| 0 <= i < |s.runners| && s.runners[i] == orig;
    assert after.runners[i] in after.runners && after.runners[i].runnerId == id;
  }
}

lemma MapPreservesDGrantUniqueness(s: DispatchState, after: DispatchState)
  requires alwaysRunnersAndGrantsIndexed(s)
  requires after.runnerIds == s.runnerIds && after.runners == s.runners && after.grantIds == s.grantIds
  requires |after.grants| == |s.grants|
  requires forall i :: 0 <= i < |s.grants| ==> after.grants[i].grantId == s.grants[i].grantId
  ensures alwaysRunnersAndGrantsIndexed(after)
{
  RunnersAndGrantsBridge(s);
  RunnersAndGrantsBridge(after);
  forall i | 0 <= i < |s.grants|
    ensures |ProofLib.Filter((other: DispatchGrant) => (other.grantId == after.grants[i].grantId), after.grants)| == 1
  {
    var p := (other: DispatchGrant) => (other.grantId == s.grants[i].grantId);
    assert s.grants[i] in s.grants;
    ProofLib.FilterLengthPointwise(p, p, s.grants, after.grants);
  }
  forall id | id in after.grantIds
    ensures exists g :: g in after.grants && g.grantId == id
  {
    var orig :| orig in s.grants && orig.grantId == id;
    var i :| 0 <= i < |s.grants| && s.grants[i] == orig;
    assert after.grants[i] in after.grants && after.grants[i].grantId == id;
  }
}

lemma MapPreservesTaskIds(s: DispatchState, after: DispatchState)
  requires alwaysTaskIdsAreUnique(s)
  requires after.taskIds == s.taskIds
  requires |after.tasks| == |s.tasks|
  requires forall i :: 0 <= i < |s.tasks| ==> after.tasks[i].taskId == s.tasks[i].taskId
  ensures alwaysTaskIdsAreUnique(after)
  ensures forall i :: 0 <= i < |s.tasks| ==> findTask(after.tasks, s.tasks[i].taskId) == after.tasks[i]
{
  TaskIdsBridge(s);
  TaskIdsBridge(after);
  forall i | 0 <= i < |s.tasks|
    ensures |ProofLib.Filter((other: DispatchTask) => (other.taskId == after.tasks[i].taskId), after.tasks)| == 1
    ensures findTask(after.tasks, s.tasks[i].taskId) == after.tasks[i]
  {
    var p := (other: DispatchTask) => (other.taskId == s.tasks[i].taskId);
    assert s.tasks[i] in s.tasks;
    ProofLib.FilterLengthPointwise(p, p, s.tasks, after.tasks);
    FindTaskAt(after.tasks, after.tasks[i]);
  }
  forall id | id in after.taskIds
    ensures exists t :: t in after.tasks && t.taskId == id
  {
    var orig :| orig in s.tasks && orig.taskId == id;
    var i :| 0 <= i < |s.tasks| && s.tasks[i] == orig;
    assert after.tasks[i] in after.tasks && after.tasks[i].taskId == id;
  }
}

lemma MapPreservesIdemKeys(s: DispatchState, after: DispatchState)
  requires alwaysIdempotencyKeysAreUnique(s)
  requires after.idempotencyKeys == s.idempotencyKeys
  requires |after.tasks| == |s.tasks|
  requires forall i :: 0 <= i < |s.tasks| ==> after.tasks[i].idempotencyKey == s.tasks[i].idempotencyKey
  ensures alwaysIdempotencyKeysAreUnique(after)
{
  IdemKeysBridge(s);
  IdemKeysBridge(after);
  forall i | 0 <= i < |s.tasks|
    ensures |ProofLib.Filter((other: DispatchTask) => (other.idempotencyKey == after.tasks[i].idempotencyKey), after.tasks)| == 1
  {
    var p := (other: DispatchTask) => (other.idempotencyKey == s.tasks[i].idempotencyKey);
    assert s.tasks[i] in s.tasks;
    ProofLib.FilterLengthPointwise(p, p, s.tasks, after.tasks);
  }
}

lemma AppendTaskPreservesIds(s: DispatchState, after: DispatchState, added: DispatchTask)
  requires alwaysTaskIdsAreUnique(s)
  requires added.taskId != "" && !(added.taskId in s.taskIds)
  requires after.taskIds == s.taskIds + ProofLib.Filter((set_x: string) => !((set_x in s.taskIds)), [added.taskId])
  requires after.tasks == s.tasks + [added]
  ensures alwaysTaskIdsAreUnique(after)
  ensures forall b :: b in s.tasks ==> findTask(after.tasks, b.taskId) == b
{
  TaskIdsBridge(s);
  TaskIdsBridge(after);
  AddOneStr(s.taskIds, added.taskId);
  forall t | t in after.tasks
    ensures |ProofLib.Filter((other: DispatchTask) => (other.taskId == t.taskId), after.tasks)| == 1
  {
    var p := (other: DispatchTask) => (other.taskId == t.taskId);
    ProofLib.FilterAppend(p, s.tasks, added);
    if t == added {
      ProofLib.FilterNone(p, s.tasks);
    } else {
      assert t in s.tasks;
      assert t.taskId != added.taskId;
    }
  }
  forall b | b in s.tasks
    ensures findTask(after.tasks, b.taskId) == b
  {
    FindTaskAt(after.tasks, b);
  }
}

lemma AppendTaskPreservesIdemKeys(s: DispatchState, after: DispatchState, added: DispatchTask)
  requires alwaysIdempotencyKeysAreUnique(s)
  requires added.idempotencyKey != "" && !(added.idempotencyKey in s.idempotencyKeys)
  requires after.idempotencyKeys == s.idempotencyKeys + ProofLib.Filter((set_x: string) => !((set_x in s.idempotencyKeys)), [added.idempotencyKey])
  requires after.tasks == s.tasks + [added]
  ensures alwaysIdempotencyKeysAreUnique(after)
{
  IdemKeysBridge(s);
  IdemKeysBridge(after);
  AddOneStr(s.idempotencyKeys, added.idempotencyKey);
  forall t | t in after.tasks
    ensures |ProofLib.Filter((other: DispatchTask) => (other.idempotencyKey == t.idempotencyKey), after.tasks)| == 1
  {
    var p := (other: DispatchTask) => (other.idempotencyKey == t.idempotencyKey);
    ProofLib.FilterAppend(p, s.tasks, added);
    if t == added {
      ProofLib.FilterNone(p, s.tasks);
    } else {
      assert t in s.tasks;
      assert t.idempotencyKey != added.idempotencyKey;
    }
  }
}

lemma setDispatchPosture_ensures(s: DispatchState, nextPosture: DispatchPosture)
  ensures (inv(s) ==> canSetDispatchPosture(s, nextPosture) ==> alwaysRunnersAndGrantsIndexed(setDispatchPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetDispatchPosture(s, nextPosture) ==> alwaysTaskIdsAreUnique(setDispatchPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetDispatchPosture(s, nextPosture) ==> alwaysIdempotencyKeysAreUnique(setDispatchPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetDispatchPosture(s, nextPosture) ==> alwaysSingleActiveClaimPerTask(setDispatchPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetDispatchPosture(s, nextPosture) ==> alwaysDispatchAuditSequenced(setDispatchPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetDispatchPosture(s, nextPosture) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, setDispatchPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetDispatchPosture(s, nextPosture) ==> stepDispatchAuditAppended(s, "setDispatchPosture", setDispatchPosture(s, nextPosture)))
{
  if inv(s) && canSetDispatchPosture(s, nextPosture) {
    AllTasksFindSelf(s);
  }
}

lemma storeDispatchCredential_ensures(s: DispatchState, credId: string, secretToken: string)
  ensures (inv(s) ==> canStoreDispatchCredential(s, credId) ==> alwaysRunnersAndGrantsIndexed(storeDispatchCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreDispatchCredential(s, credId) ==> alwaysTaskIdsAreUnique(storeDispatchCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreDispatchCredential(s, credId) ==> alwaysIdempotencyKeysAreUnique(storeDispatchCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreDispatchCredential(s, credId) ==> alwaysSingleActiveClaimPerTask(storeDispatchCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreDispatchCredential(s, credId) ==> alwaysDispatchAuditSequenced(storeDispatchCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreDispatchCredential(s, credId) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, storeDispatchCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreDispatchCredential(s, credId) ==> stepDispatchAuditAppended(s, "storeDispatchCredential", storeDispatchCredential(s, credId, secretToken)))
{
  if inv(s) && canStoreDispatchCredential(s, credId) {
    AllTasksFindSelf(s);
  }
}

lemma registerRunner_ensures(s: DispatchState, runnerId: string, deviceDid: string, kind: RunnerKind, allowedWorkspaces: seq<string>)
  ensures (inv(s) ==> canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) ==> alwaysRunnersAndGrantsIndexed(registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces)))
  ensures (inv(s) ==> canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) ==> alwaysTaskIdsAreUnique(registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces)))
  ensures (inv(s) ==> canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) ==> alwaysIdempotencyKeysAreUnique(registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces)))
  ensures (inv(s) ==> canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) ==> alwaysSingleActiveClaimPerTask(registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces)))
  ensures (inv(s) ==> canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) ==> alwaysDispatchAuditSequenced(registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces)))
  ensures (inv(s) ==> canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces)))
  ensures (inv(s) ==> canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) ==> stepDispatchAuditAppended(s, "registerRunner", registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces)))
{
  if inv(s) && canRegisterRunner(s, runnerId, deviceDid, kind, allowedWorkspaces) {
    AllTasksFindSelf(s);
    var after := registerRunner(s, runnerId, deviceDid, kind, allowedWorkspaces);
    var added := Runner(runnerId, deviceDid, kind, allowedWorkspaces, true);
    RunnersAndGrantsBridge(s);
    RunnersAndGrantsBridge(after);
    assert after.runnerIds == s.runnerIds + ProofLib.Filter((set_x: string) => !((set_x in s.runnerIds)), [runnerId]);
    AddOneStr(s.runnerIds, runnerId);
    forall r | r in after.runners
      ensures |ProofLib.Filter((other: Runner) => (other.runnerId == r.runnerId), after.runners)| == 1
    {
      var p := (other: Runner) => (other.runnerId == r.runnerId);
      ProofLib.FilterAppend(p, s.runners, added);
      if r == added {
        ProofLib.FilterNone(p, s.runners);
      } else {
        assert r in s.runners;
        assert r.runnerId != runnerId;
      }
    }
  }
}

lemma setRunnerEnabled_ensures(s: DispatchState, runnerId: string, isEnabled: bool)
  ensures (inv(s) ==> canSetRunnerEnabled(s, runnerId, isEnabled) ==> alwaysRunnersAndGrantsIndexed(setRunnerEnabled(s, runnerId, isEnabled)))
  ensures (inv(s) ==> canSetRunnerEnabled(s, runnerId, isEnabled) ==> alwaysTaskIdsAreUnique(setRunnerEnabled(s, runnerId, isEnabled)))
  ensures (inv(s) ==> canSetRunnerEnabled(s, runnerId, isEnabled) ==> alwaysIdempotencyKeysAreUnique(setRunnerEnabled(s, runnerId, isEnabled)))
  ensures (inv(s) ==> canSetRunnerEnabled(s, runnerId, isEnabled) ==> alwaysSingleActiveClaimPerTask(setRunnerEnabled(s, runnerId, isEnabled)))
  ensures (inv(s) ==> canSetRunnerEnabled(s, runnerId, isEnabled) ==> alwaysDispatchAuditSequenced(setRunnerEnabled(s, runnerId, isEnabled)))
  ensures (inv(s) ==> canSetRunnerEnabled(s, runnerId, isEnabled) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, setRunnerEnabled(s, runnerId, isEnabled)))
  ensures (inv(s) ==> canSetRunnerEnabled(s, runnerId, isEnabled) ==> stepDispatchAuditAppended(s, "setRunnerEnabled", setRunnerEnabled(s, runnerId, isEnabled)))
{
  if inv(s) && canSetRunnerEnabled(s, runnerId, isEnabled) {
    AllTasksFindSelf(s);
    var after := setRunnerEnabled(s, runnerId, isEnabled);
    MapPreservesRunnerUniqueness(s, after);
  }
}

lemma registerDispatchGrant_ensures(s: DispatchState, grantId: string, trusted: bool, dispatchEnabled: bool, allowedRunners: seq<string>)
  ensures (inv(s) ==> canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) ==> alwaysRunnersAndGrantsIndexed(registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners)))
  ensures (inv(s) ==> canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) ==> alwaysTaskIdsAreUnique(registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners)))
  ensures (inv(s) ==> canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) ==> alwaysIdempotencyKeysAreUnique(registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners)))
  ensures (inv(s) ==> canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) ==> alwaysSingleActiveClaimPerTask(registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners)))
  ensures (inv(s) ==> canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) ==> alwaysDispatchAuditSequenced(registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners)))
  ensures (inv(s) ==> canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners)))
  ensures (inv(s) ==> canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) ==> stepDispatchAuditAppended(s, "registerDispatchGrant", registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners)))
{
  if inv(s) && canRegisterDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners) {
    AllTasksFindSelf(s);
    var after := registerDispatchGrant(s, grantId, trusted, dispatchEnabled, allowedRunners);
    var added := DispatchGrant(grantId, trusted, dispatchEnabled, allowedRunners, DispatchGrantStatus.DGrantActive);
    RunnersAndGrantsBridge(s);
    RunnersAndGrantsBridge(after);
    assert after.grantIds == s.grantIds + ProofLib.Filter((set_x: string) => !((set_x in s.grantIds)), [grantId]);
    AddOneStr(s.grantIds, grantId);
    forall g | g in after.grants
      ensures |ProofLib.Filter((other: DispatchGrant) => (other.grantId == g.grantId), after.grants)| == 1
    {
      var p := (other: DispatchGrant) => (other.grantId == g.grantId);
      ProofLib.FilterAppend(p, s.grants, added);
      if g == added {
        ProofLib.FilterNone(p, s.grants);
      } else {
        assert g in s.grants;
        assert g.grantId != grantId;
      }
    }
  }
}

lemma revokeDispatchGrant_ensures(s: DispatchState, grantId: string)
  ensures (inv(s) ==> canRevokeDispatchGrant(s, grantId) ==> alwaysRunnersAndGrantsIndexed(revokeDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeDispatchGrant(s, grantId) ==> alwaysTaskIdsAreUnique(revokeDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeDispatchGrant(s, grantId) ==> alwaysIdempotencyKeysAreUnique(revokeDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeDispatchGrant(s, grantId) ==> alwaysSingleActiveClaimPerTask(revokeDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeDispatchGrant(s, grantId) ==> alwaysDispatchAuditSequenced(revokeDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeDispatchGrant(s, grantId) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, revokeDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeDispatchGrant(s, grantId) ==> stepDispatchAuditAppended(s, "revokeDispatchGrant", revokeDispatchGrant(s, grantId)))
{
  if inv(s) && canRevokeDispatchGrant(s, grantId) {
    AllTasksFindSelf(s);
    var after := revokeDispatchGrant(s, grantId);
    MapPreservesDGrantUniqueness(s, after);
  }
}

lemma expireDispatchGrant_ensures(s: DispatchState, grantId: string)
  ensures (inv(s) ==> canExpireDispatchGrant(s, grantId) ==> alwaysRunnersAndGrantsIndexed(expireDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canExpireDispatchGrant(s, grantId) ==> alwaysTaskIdsAreUnique(expireDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canExpireDispatchGrant(s, grantId) ==> alwaysIdempotencyKeysAreUnique(expireDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canExpireDispatchGrant(s, grantId) ==> alwaysSingleActiveClaimPerTask(expireDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canExpireDispatchGrant(s, grantId) ==> alwaysDispatchAuditSequenced(expireDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canExpireDispatchGrant(s, grantId) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, expireDispatchGrant(s, grantId)))
  ensures (inv(s) ==> canExpireDispatchGrant(s, grantId) ==> stepDispatchAuditAppended(s, "expireDispatchGrant", expireDispatchGrant(s, grantId)))
{
  if inv(s) && canExpireDispatchGrant(s, grantId) {
    AllTasksFindSelf(s);
    var after := expireDispatchGrant(s, grantId);
    MapPreservesDGrantUniqueness(s, after);
  }
}

lemma enqueueTask_ensures(s: DispatchState, taskId: string, callerGrantId: string, targetRunnerId: string, workspace: string, idempotencyKey: string)
  ensures (inv(s) ==> canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) ==> alwaysRunnersAndGrantsIndexed(enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey)))
  ensures (inv(s) ==> canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) ==> alwaysTaskIdsAreUnique(enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey)))
  ensures (inv(s) ==> canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) ==> alwaysIdempotencyKeysAreUnique(enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey)))
  ensures (inv(s) ==> canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) ==> alwaysSingleActiveClaimPerTask(enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey)))
  ensures (inv(s) ==> canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) ==> alwaysDispatchAuditSequenced(enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey)))
  ensures (inv(s) ==> canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey)))
  ensures (inv(s) ==> canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) ==> stepDispatchAuditAppended(s, "enqueueTask", enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey)))
{
  if inv(s) && canEnqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey) {
    var after := enqueueTask(s, taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey);
    var g := findDispatchGrant(s.grants, callerGrantId);
    var nextStatus := initialTaskStatus(s.posture, g, targetRunnerId);
    var added := DispatchTask(taskId, callerGrantId, targetRunnerId, workspace, idempotencyKey, nextStatus, 0, "", false);
    assert after.taskIds == s.taskIds + ProofLib.Filter((set_x: string) => !((set_x in s.taskIds)), [taskId]);
    assert after.idempotencyKeys == s.idempotencyKeys + ProofLib.Filter((set_x: string) => !((set_x in s.idempotencyKeys)), [idempotencyKey]);
    AppendTaskPreservesIds(s, after, added);
    AppendTaskPreservesIdemKeys(s, after, added);
  }
}

lemma approveTask_ensures(s: DispatchState, taskId: string)
  ensures (inv(s) ==> canApproveTask(s, taskId) ==> alwaysRunnersAndGrantsIndexed(approveTask(s, taskId)))
  ensures (inv(s) ==> canApproveTask(s, taskId) ==> alwaysTaskIdsAreUnique(approveTask(s, taskId)))
  ensures (inv(s) ==> canApproveTask(s, taskId) ==> alwaysIdempotencyKeysAreUnique(approveTask(s, taskId)))
  ensures (inv(s) ==> canApproveTask(s, taskId) ==> alwaysSingleActiveClaimPerTask(approveTask(s, taskId)))
  ensures (inv(s) ==> canApproveTask(s, taskId) ==> alwaysDispatchAuditSequenced(approveTask(s, taskId)))
  ensures (inv(s) ==> canApproveTask(s, taskId) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, approveTask(s, taskId)))
  ensures (inv(s) ==> canApproveTask(s, taskId) ==> stepDispatchAuditAppended(s, "approveTask", approveTask(s, taskId)))
{
  if inv(s) && canApproveTask(s, taskId) {
    AllTasksFindSelf(s);
    var after := approveTask(s, taskId);
    MapPreservesTaskIds(s, after);
    MapPreservesIdemKeys(s, after);
    var t :| t in s.tasks && t.taskId == taskId;
    assert findTask(s.tasks, taskId) == t;
  }
}

lemma claimTask_ensures(s: DispatchState, taskId: string, runnerId: string)
  ensures (inv(s) ==> canClaimTask(s, taskId, runnerId) ==> alwaysRunnersAndGrantsIndexed(claimTask(s, taskId, runnerId)))
  ensures (inv(s) ==> canClaimTask(s, taskId, runnerId) ==> alwaysTaskIdsAreUnique(claimTask(s, taskId, runnerId)))
  ensures (inv(s) ==> canClaimTask(s, taskId, runnerId) ==> alwaysIdempotencyKeysAreUnique(claimTask(s, taskId, runnerId)))
  ensures (inv(s) ==> canClaimTask(s, taskId, runnerId) ==> alwaysSingleActiveClaimPerTask(claimTask(s, taskId, runnerId)))
  ensures (inv(s) ==> canClaimTask(s, taskId, runnerId) ==> alwaysDispatchAuditSequenced(claimTask(s, taskId, runnerId)))
  ensures (inv(s) ==> canClaimTask(s, taskId, runnerId) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, claimTask(s, taskId, runnerId)))
  ensures (inv(s) ==> canClaimTask(s, taskId, runnerId) ==> stepDispatchAuditAppended(s, "claimTask", claimTask(s, taskId, runnerId)))
{
  if inv(s) && canClaimTask(s, taskId, runnerId) {
    AllTasksFindSelf(s);
    var after := claimTask(s, taskId, runnerId);
    MapPreservesTaskIds(s, after);
    MapPreservesIdemKeys(s, after);
    var t :| t in s.tasks && t.taskId == taskId;
    assert findTask(s.tasks, taskId) == t;
  }
}

lemma startTask_ensures(s: DispatchState, taskId: string, runnerId: string, generation: int)
  ensures (inv(s) ==> canStartTask(s, taskId, runnerId, generation) ==> alwaysRunnersAndGrantsIndexed(startTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canStartTask(s, taskId, runnerId, generation) ==> alwaysTaskIdsAreUnique(startTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canStartTask(s, taskId, runnerId, generation) ==> alwaysIdempotencyKeysAreUnique(startTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canStartTask(s, taskId, runnerId, generation) ==> alwaysSingleActiveClaimPerTask(startTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canStartTask(s, taskId, runnerId, generation) ==> alwaysDispatchAuditSequenced(startTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canStartTask(s, taskId, runnerId, generation) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, startTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canStartTask(s, taskId, runnerId, generation) ==> stepDispatchAuditAppended(s, "startTask", startTask(s, taskId, runnerId, generation)))
{
  if inv(s) && canStartTask(s, taskId, runnerId, generation) {
    AllTasksFindSelf(s);
    var after := startTask(s, taskId, runnerId, generation);
    MapPreservesTaskIds(s, after);
    MapPreservesIdemKeys(s, after);
    var t :| t in s.tasks && t.taskId == taskId;
    assert findTask(s.tasks, taskId) == t;
  }
}

lemma releaseClaim_ensures(s: DispatchState, taskId: string, runnerId: string, generation: int)
  ensures (inv(s) ==> canReleaseClaim(s, taskId, runnerId, generation) ==> alwaysRunnersAndGrantsIndexed(releaseClaim(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canReleaseClaim(s, taskId, runnerId, generation) ==> alwaysTaskIdsAreUnique(releaseClaim(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canReleaseClaim(s, taskId, runnerId, generation) ==> alwaysIdempotencyKeysAreUnique(releaseClaim(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canReleaseClaim(s, taskId, runnerId, generation) ==> alwaysSingleActiveClaimPerTask(releaseClaim(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canReleaseClaim(s, taskId, runnerId, generation) ==> alwaysDispatchAuditSequenced(releaseClaim(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canReleaseClaim(s, taskId, runnerId, generation) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, releaseClaim(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canReleaseClaim(s, taskId, runnerId, generation) ==> stepDispatchAuditAppended(s, "releaseClaim", releaseClaim(s, taskId, runnerId, generation)))
{
  if inv(s) && canReleaseClaim(s, taskId, runnerId, generation) {
    AllTasksFindSelf(s);
    var after := releaseClaim(s, taskId, runnerId, generation);
    MapPreservesTaskIds(s, after);
    MapPreservesIdemKeys(s, after);
    var t :| t in s.tasks && t.taskId == taskId;
    assert findTask(s.tasks, taskId) == t;
  }
}

lemma completeTask_ensures(s: DispatchState, taskId: string, runnerId: string, generation: int)
  ensures (inv(s) ==> canCompleteTask(s, taskId, runnerId, generation) ==> alwaysRunnersAndGrantsIndexed(completeTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canCompleteTask(s, taskId, runnerId, generation) ==> alwaysTaskIdsAreUnique(completeTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canCompleteTask(s, taskId, runnerId, generation) ==> alwaysIdempotencyKeysAreUnique(completeTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canCompleteTask(s, taskId, runnerId, generation) ==> alwaysSingleActiveClaimPerTask(completeTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canCompleteTask(s, taskId, runnerId, generation) ==> alwaysDispatchAuditSequenced(completeTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canCompleteTask(s, taskId, runnerId, generation) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, completeTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canCompleteTask(s, taskId, runnerId, generation) ==> stepDispatchAuditAppended(s, "completeTask", completeTask(s, taskId, runnerId, generation)))
{
  if inv(s) && canCompleteTask(s, taskId, runnerId, generation) {
    AllTasksFindSelf(s);
    var after := completeTask(s, taskId, runnerId, generation);
    MapPreservesTaskIds(s, after);
    MapPreservesIdemKeys(s, after);
    var t :| t in s.tasks && t.taskId == taskId;
    assert findTask(s.tasks, taskId) == t;
  }
}

lemma failTask_ensures(s: DispatchState, taskId: string, runnerId: string, generation: int)
  ensures (inv(s) ==> canFailTask(s, taskId, runnerId, generation) ==> alwaysRunnersAndGrantsIndexed(failTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canFailTask(s, taskId, runnerId, generation) ==> alwaysTaskIdsAreUnique(failTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canFailTask(s, taskId, runnerId, generation) ==> alwaysIdempotencyKeysAreUnique(failTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canFailTask(s, taskId, runnerId, generation) ==> alwaysSingleActiveClaimPerTask(failTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canFailTask(s, taskId, runnerId, generation) ==> alwaysDispatchAuditSequenced(failTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canFailTask(s, taskId, runnerId, generation) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, failTask(s, taskId, runnerId, generation)))
  ensures (inv(s) ==> canFailTask(s, taskId, runnerId, generation) ==> stepDispatchAuditAppended(s, "failTask", failTask(s, taskId, runnerId, generation)))
{
  if inv(s) && canFailTask(s, taskId, runnerId, generation) {
    AllTasksFindSelf(s);
    var after := failTask(s, taskId, runnerId, generation);
    MapPreservesTaskIds(s, after);
    MapPreservesIdemKeys(s, after);
    var t :| t in s.tasks && t.taskId == taskId;
    assert findTask(s.tasks, taskId) == t;
  }
}

lemma cancelTask_ensures(s: DispatchState, taskId: string)
  ensures (inv(s) ==> canCancelTask(s, taskId) ==> alwaysRunnersAndGrantsIndexed(cancelTask(s, taskId)))
  ensures (inv(s) ==> canCancelTask(s, taskId) ==> alwaysTaskIdsAreUnique(cancelTask(s, taskId)))
  ensures (inv(s) ==> canCancelTask(s, taskId) ==> alwaysIdempotencyKeysAreUnique(cancelTask(s, taskId)))
  ensures (inv(s) ==> canCancelTask(s, taskId) ==> alwaysSingleActiveClaimPerTask(cancelTask(s, taskId)))
  ensures (inv(s) ==> canCancelTask(s, taskId) ==> alwaysDispatchAuditSequenced(cancelTask(s, taskId)))
  ensures (inv(s) ==> canCancelTask(s, taskId) ==> stepClaimGenerationMonotonicAndTerminalFinal(s, cancelTask(s, taskId)))
  ensures (inv(s) ==> canCancelTask(s, taskId) ==> stepDispatchAuditAppended(s, "cancelTask", cancelTask(s, taskId)))
{
  if inv(s) && canCancelTask(s, taskId) {
    AllTasksFindSelf(s);
    var after := cancelTask(s, taskId);
    MapPreservesTaskIds(s, after);
    MapPreservesIdemKeys(s, after);
    var t :| t in s.tasks && t.taskId == taskId;
    assert findTask(s.tasks, taskId) == t;
  }
}
