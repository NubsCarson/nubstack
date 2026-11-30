lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma GrantsBridge(s: PolicyState)
  ensures alwaysGrantIdsAreUniqueAndIndexed(s) <==>
    (s.clock > 0 &&
     (forall g :: g in s.grants ==> g.grantId != "" && g.actorId != "" && g.grantId in s.grantIds && |ProofLib.Filter((other: AccessGrant) => (other.grantId == g.grantId), s.grants)| == 1 && (g.status.GrantActive? ==> g.expiresAt > s.clock)) &&
     (forall id :: id in s.grantIds ==> exists g :: g in s.grants && g.grantId == id))
{}

lemma FindGrantBridge(grants: seq<AccessGrant>, grantId: string)
  ensures findGrant(grants, grantId) ==
    (if (0 < |ProofLib.Filter((g: AccessGrant) => (g.grantId == grantId), grants)|) then ProofLib.Filter((g: AccessGrant) => (g.grantId == grantId), grants)[0] else emptyGrant)
{}

lemma FilterAuthorizedBridge(posture: VaultPosture, encryptionAtRest: bool, clock: int, grant: AccessGrant, candidates: seq<QueryCandidate>, humanConfirmed: bool)
  ensures filterAuthorizedCandidates(posture, encryptionAtRest, clock, grant, candidates, humanConfirmed) ==
    ProofLib.Filter((c: QueryCandidate) => itemPermittedForGrant(posture, encryptionAtRest, clock, grant, c, humanConfirmed), candidates)
{}

lemma FindGrantAt(grants: seq<AccessGrant>, target: AccessGrant)
  requires target in grants
  requires |ProofLib.Filter((other: AccessGrant) => (other.grantId == target.grantId), grants)| == 1
  ensures findGrant(grants, target.grantId) == target
{
  FindGrantBridge(grants, target.grantId);
  var p := (g: AccessGrant) => (g.grantId == target.grantId);
  var q := (other: AccessGrant) => (other.grantId == target.grantId);
  ProofLib.FilterSamePredicate(p, q, grants);
  var f := ProofLib.Filter(p, grants);
  ProofLib.FilterMember(p, grants, target);
  assert target in f;
  assert |f| == 1;
  assert f[0] == target;
}

lemma AllGrantsFindSelf(s: PolicyState)
  requires inv(s)
  ensures forall g :: g in s.grants ==> findGrant(s.grants, g.grantId) == g
{
  GrantsBridge(s);
  forall g | g in s.grants
    ensures findGrant(s.grants, g.grantId) == g
  {
    FindGrantAt(s.grants, g);
  }
}

lemma MapPreservesGrantUniqueness(s: PolicyState, after: PolicyState)
  requires alwaysGrantIdsAreUniqueAndIndexed(s)
  requires after.grantIds == s.grantIds && after.clock > 0
  requires |after.grants| == |s.grants|
  requires forall i :: 0 <= i < |s.grants| ==> after.grants[i].grantId == s.grants[i].grantId && after.grants[i].actorId == s.grants[i].actorId && (after.grants[i].status.GrantActive? ==> after.grants[i].expiresAt > after.clock)
  ensures alwaysGrantIdsAreUniqueAndIndexed(after)
  ensures forall i :: 0 <= i < |s.grants| ==> findGrant(after.grants, s.grants[i].grantId) == after.grants[i]
{
  GrantsBridge(s);
  GrantsBridge(after);
  forall i | 0 <= i < |s.grants|
    ensures |ProofLib.Filter((other: AccessGrant) => (other.grantId == after.grants[i].grantId), after.grants)| == 1
    ensures findGrant(after.grants, s.grants[i].grantId) == after.grants[i]
  {
    var p := (other: AccessGrant) => (other.grantId == s.grants[i].grantId);
    assert s.grants[i] in s.grants;
    ProofLib.FilterLengthPointwise(p, p, s.grants, after.grants);
    FindGrantAt(after.grants, after.grants[i]);
  }
  forall id | id in after.grantIds
    ensures exists g :: g in after.grants && g.grantId == id
  {
    var orig :| orig in s.grants && orig.grantId == id;
    var i :| 0 <= i < |s.grants| && s.grants[i] == orig;
    assert after.grants[i] in after.grants && after.grants[i].grantId == id;
  }
}

lemma configureMasterKey_ensures(s: PolicyState, keyId: string, secretKey: string)
  ensures (inv(s) ==> canConfigureMasterKey(s, keyId) ==> alwaysParanoidRequiresAtRestEncryption(configureMasterKey(s, keyId, secretKey)))
  ensures (inv(s) ==> canConfigureMasterKey(s, keyId) ==> alwaysEncryptionBackedByMasterKey(configureMasterKey(s, keyId, secretKey)))
  ensures (inv(s) ==> canConfigureMasterKey(s, keyId) ==> alwaysGrantIdsAreUniqueAndIndexed(configureMasterKey(s, keyId, secretKey)))
  ensures (inv(s) ==> canConfigureMasterKey(s, keyId) ==> alwaysAuditLogStrictlySequenced(configureMasterKey(s, keyId, secretKey)))
  ensures (inv(s) ==> canConfigureMasterKey(s, keyId) ==> stepClockNeverRegresses(s, configureMasterKey(s, keyId, secretKey)))
  ensures (inv(s) ==> canConfigureMasterKey(s, keyId) ==> stepTerminalGrantsStayTerminal(s, configureMasterKey(s, keyId, secretKey)))
  ensures (inv(s) ==> canConfigureMasterKey(s, keyId) ==> stepAuditLogIsAppendOnly(s, "configureMasterKey", configureMasterKey(s, keyId, secretKey)))
{
  if inv(s) && canConfigureMasterKey(s, keyId) {
    AllGrantsFindSelf(s);
  }
}

lemma storeCredential_ensures(s: PolicyState, credId: string, secretToken: string)
  ensures (inv(s) ==> canStoreCredential(s, credId) ==> alwaysParanoidRequiresAtRestEncryption(storeCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreCredential(s, credId) ==> alwaysEncryptionBackedByMasterKey(storeCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreCredential(s, credId) ==> alwaysGrantIdsAreUniqueAndIndexed(storeCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreCredential(s, credId) ==> alwaysAuditLogStrictlySequenced(storeCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreCredential(s, credId) ==> stepClockNeverRegresses(s, storeCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreCredential(s, credId) ==> stepTerminalGrantsStayTerminal(s, storeCredential(s, credId, secretToken)))
  ensures (inv(s) ==> canStoreCredential(s, credId) ==> stepAuditLogIsAppendOnly(s, "storeCredential", storeCredential(s, credId, secretToken)))
{
  if inv(s) && canStoreCredential(s, credId) {
    AllGrantsFindSelf(s);
  }
}

lemma setPosture_ensures(s: PolicyState, nextPosture: VaultPosture)
  ensures (inv(s) ==> canSetPosture(s, nextPosture) ==> alwaysParanoidRequiresAtRestEncryption(setPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetPosture(s, nextPosture) ==> alwaysEncryptionBackedByMasterKey(setPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetPosture(s, nextPosture) ==> alwaysGrantIdsAreUniqueAndIndexed(setPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetPosture(s, nextPosture) ==> alwaysAuditLogStrictlySequenced(setPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetPosture(s, nextPosture) ==> stepClockNeverRegresses(s, setPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetPosture(s, nextPosture) ==> stepTerminalGrantsStayTerminal(s, setPosture(s, nextPosture)))
  ensures (inv(s) ==> canSetPosture(s, nextPosture) ==> stepAuditLogIsAppendOnly(s, "setPosture", setPosture(s, nextPosture)))
{
  if inv(s) && canSetPosture(s, nextPosture) {
    AllGrantsFindSelf(s);
  }
}

lemma requestGrant_ensures(s: PolicyState, grantId: string, actorId: string, trustedAgent: bool, allowedSpaces: seq<PolicySpace>, allowedSources: seq<string>, maxSensitivity: Sensitivity, restrictedElevated: bool, expiresAt: int)
  ensures (inv(s) ==> canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) ==> alwaysParanoidRequiresAtRestEncryption(requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt)))
  ensures (inv(s) ==> canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) ==> alwaysEncryptionBackedByMasterKey(requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt)))
  ensures (inv(s) ==> canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) ==> alwaysGrantIdsAreUniqueAndIndexed(requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt)))
  ensures (inv(s) ==> canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) ==> alwaysAuditLogStrictlySequenced(requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt)))
  ensures (inv(s) ==> canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) ==> stepClockNeverRegresses(s, requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt)))
  ensures (inv(s) ==> canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) ==> stepTerminalGrantsStayTerminal(s, requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt)))
  ensures (inv(s) ==> canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) ==> stepAuditLogIsAppendOnly(s, "requestGrant", requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt)))
{
  if inv(s) && canRequestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt) {
    var after := requestGrant(s, grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt);
    var added := AccessGrant(grantId, actorId, trustedAgent, allowedSpaces, allowedSources, maxSensitivity, restrictedElevated, expiresAt, GrantStatus.GrantPending);
    GrantsBridge(s);
    GrantsBridge(after);
    assert after.grantIds == s.grantIds + ProofLib.Filter((set_x: string) => !((set_x in s.grantIds)), [grantId]);
    AddOneStr(s.grantIds, grantId);
    forall g | g in after.grants
      ensures |ProofLib.Filter((other: AccessGrant) => (other.grantId == g.grantId), after.grants)| == 1
    {
      var p := (other: AccessGrant) => (other.grantId == g.grantId);
      ProofLib.FilterAppend(p, s.grants, added);
      if g == added {
        ProofLib.FilterNone(p, s.grants);
      } else {
        assert g in s.grants;
        assert g.grantId != grantId;
      }
    }
    forall g | g in s.grants
      ensures findGrant(after.grants, g.grantId) == g
    {
      FindGrantAt(after.grants, g);
    }
  }
}

lemma approveGrant_ensures(s: PolicyState, grantId: string)
  ensures (inv(s) ==> canApproveGrant(s, grantId) ==> alwaysParanoidRequiresAtRestEncryption(approveGrant(s, grantId)))
  ensures (inv(s) ==> canApproveGrant(s, grantId) ==> alwaysEncryptionBackedByMasterKey(approveGrant(s, grantId)))
  ensures (inv(s) ==> canApproveGrant(s, grantId) ==> alwaysGrantIdsAreUniqueAndIndexed(approveGrant(s, grantId)))
  ensures (inv(s) ==> canApproveGrant(s, grantId) ==> alwaysAuditLogStrictlySequenced(approveGrant(s, grantId)))
  ensures (inv(s) ==> canApproveGrant(s, grantId) ==> stepClockNeverRegresses(s, approveGrant(s, grantId)))
  ensures (inv(s) ==> canApproveGrant(s, grantId) ==> stepTerminalGrantsStayTerminal(s, approveGrant(s, grantId)))
  ensures (inv(s) ==> canApproveGrant(s, grantId) ==> stepAuditLogIsAppendOnly(s, "approveGrant", approveGrant(s, grantId)))
{
  if inv(s) && canApproveGrant(s, grantId) {
    AllGrantsFindSelf(s);
    var after := approveGrant(s, grantId);
    MapPreservesGrantUniqueness(s, after);
  }
}

lemma activateGrant_ensures(s: PolicyState, grantId: string)
  ensures (inv(s) ==> canActivateGrant(s, grantId) ==> alwaysParanoidRequiresAtRestEncryption(activateGrant(s, grantId)))
  ensures (inv(s) ==> canActivateGrant(s, grantId) ==> alwaysEncryptionBackedByMasterKey(activateGrant(s, grantId)))
  ensures (inv(s) ==> canActivateGrant(s, grantId) ==> alwaysGrantIdsAreUniqueAndIndexed(activateGrant(s, grantId)))
  ensures (inv(s) ==> canActivateGrant(s, grantId) ==> alwaysAuditLogStrictlySequenced(activateGrant(s, grantId)))
  ensures (inv(s) ==> canActivateGrant(s, grantId) ==> stepClockNeverRegresses(s, activateGrant(s, grantId)))
  ensures (inv(s) ==> canActivateGrant(s, grantId) ==> stepTerminalGrantsStayTerminal(s, activateGrant(s, grantId)))
  ensures (inv(s) ==> canActivateGrant(s, grantId) ==> stepAuditLogIsAppendOnly(s, "activateGrant", activateGrant(s, grantId)))
{
  if inv(s) && canActivateGrant(s, grantId) {
    AllGrantsFindSelf(s);
    var after := activateGrant(s, grantId);
    MapPreservesGrantUniqueness(s, after);
  }
}

lemma revokeGrant_ensures(s: PolicyState, grantId: string)
  ensures (inv(s) ==> canRevokeGrant(s, grantId) ==> alwaysParanoidRequiresAtRestEncryption(revokeGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeGrant(s, grantId) ==> alwaysEncryptionBackedByMasterKey(revokeGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeGrant(s, grantId) ==> alwaysGrantIdsAreUniqueAndIndexed(revokeGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeGrant(s, grantId) ==> alwaysAuditLogStrictlySequenced(revokeGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeGrant(s, grantId) ==> stepClockNeverRegresses(s, revokeGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeGrant(s, grantId) ==> stepTerminalGrantsStayTerminal(s, revokeGrant(s, grantId)))
  ensures (inv(s) ==> canRevokeGrant(s, grantId) ==> stepAuditLogIsAppendOnly(s, "revokeGrant", revokeGrant(s, grantId)))
{
  if inv(s) && canRevokeGrant(s, grantId) {
    AllGrantsFindSelf(s);
    var after := revokeGrant(s, grantId);
    MapPreservesGrantUniqueness(s, after);
  }
}

lemma advanceClock_ensures(s: PolicyState, nextClock: int)
  ensures (inv(s) ==> canAdvanceClock(s, nextClock) ==> alwaysParanoidRequiresAtRestEncryption(advanceClock(s, nextClock)))
  ensures (inv(s) ==> canAdvanceClock(s, nextClock) ==> alwaysEncryptionBackedByMasterKey(advanceClock(s, nextClock)))
  ensures (inv(s) ==> canAdvanceClock(s, nextClock) ==> alwaysGrantIdsAreUniqueAndIndexed(advanceClock(s, nextClock)))
  ensures (inv(s) ==> canAdvanceClock(s, nextClock) ==> alwaysAuditLogStrictlySequenced(advanceClock(s, nextClock)))
  ensures (inv(s) ==> canAdvanceClock(s, nextClock) ==> stepClockNeverRegresses(s, advanceClock(s, nextClock)))
  ensures (inv(s) ==> canAdvanceClock(s, nextClock) ==> stepTerminalGrantsStayTerminal(s, advanceClock(s, nextClock)))
  ensures (inv(s) ==> canAdvanceClock(s, nextClock) ==> stepAuditLogIsAppendOnly(s, "advanceClock", advanceClock(s, nextClock)))
{
  if inv(s) && canAdvanceClock(s, nextClock) {
    AllGrantsFindSelf(s);
    var after := advanceClock(s, nextClock);
    MapPreservesGrantUniqueness(s, after);
  }
}

lemma executeQuery_ensures(s: PolicyState, grantId: string, queryHash: string, candidates: seq<QueryCandidate>, humanConfirmed: bool)
  ensures (inv(s) ==> canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) ==> alwaysParanoidRequiresAtRestEncryption(executeQuery(s, grantId, queryHash, candidates, humanConfirmed)))
  ensures (inv(s) ==> canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) ==> alwaysEncryptionBackedByMasterKey(executeQuery(s, grantId, queryHash, candidates, humanConfirmed)))
  ensures (inv(s) ==> canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) ==> alwaysGrantIdsAreUniqueAndIndexed(executeQuery(s, grantId, queryHash, candidates, humanConfirmed)))
  ensures (inv(s) ==> canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) ==> alwaysAuditLogStrictlySequenced(executeQuery(s, grantId, queryHash, candidates, humanConfirmed)))
  ensures (inv(s) ==> canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) ==> stepClockNeverRegresses(s, executeQuery(s, grantId, queryHash, candidates, humanConfirmed)))
  ensures (inv(s) ==> canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) ==> stepTerminalGrantsStayTerminal(s, executeQuery(s, grantId, queryHash, candidates, humanConfirmed)))
  ensures (inv(s) ==> canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) ==> stepAuditLogIsAppendOnly(s, "executeQuery", executeQuery(s, grantId, queryHash, candidates, humanConfirmed)))
{
  if inv(s) && canExecuteQuery(s, grantId, queryHash, candidates, humanConfirmed) {
    AllGrantsFindSelf(s);
    var g :| g in s.grants && g.grantId == grantId;
    assert findGrant(s.grants, grantId) == g;
    assert g.grantId != "";
  }
}

lemma lawAuthorizedResultsRespectEveryBound_ensures(posture: VaultPosture, encryptionAtRest: bool, clock: int, grant: AccessGrant, candidates: seq<QueryCandidate>, humanConfirmed: bool)
  ensures (lawAuthorizedResultsRespectEveryBound(posture, encryptionAtRest, clock, grant, candidates, humanConfirmed) == true)
{
  FilterAuthorizedBridge(posture, encryptionAtRest, clock, grant, candidates, humanConfirmed);
  var p := (c: QueryCandidate) => itemPermittedForGrant(posture, encryptionAtRest, clock, grant, c, humanConfirmed);
  forall c | c in ProofLib.Filter(p, candidates)
    ensures itemPermittedForGrant(posture, encryptionAtRest, clock, grant, c, humanConfirmed)
  {
    ProofLib.FilterMember(p, candidates, c);
  }
}
