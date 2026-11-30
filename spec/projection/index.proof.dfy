lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma CapsulesBridge(s: ProjectionState)
  ensures alwaysCapsulesAreValidAndScrubbed(s) <==>
    ((forall c :: c in s.capsules ==> (c.capsuleId != "" && c.targetApp != "" && c.contentHash != "" && c.revision >= 1 && scrubIsClean(c.scrub) && c.capsuleId in s.capsuleIds && |ProofLib.Filter((other: ProjectionCapsule) => (other.capsuleId == c.capsuleId), s.capsules)| == 1)) &&
     (forall id :: id in s.capsuleIds ==> exists c :: c in s.capsules && c.capsuleId == id))
{}

lemma FindCapsuleBridge(capsules: seq<ProjectionCapsule>, capsuleId: string)
  ensures findCapsule(capsules, capsuleId) ==
    (if (0 < |ProofLib.Filter((c: ProjectionCapsule) => (c.capsuleId == capsuleId), capsules)|) then ProofLib.Filter((c: ProjectionCapsule) => (c.capsuleId == capsuleId), capsules)[0] else emptyCapsule)
{}

lemma FindCapsuleAt(capsules: seq<ProjectionCapsule>, target: ProjectionCapsule)
  requires target in capsules
  requires |ProofLib.Filter((other: ProjectionCapsule) => (other.capsuleId == target.capsuleId), capsules)| == 1
  ensures findCapsule(capsules, target.capsuleId) == target
{
  FindCapsuleBridge(capsules, target.capsuleId);
  var p := (c: ProjectionCapsule) => (c.capsuleId == target.capsuleId);
  var q := (other: ProjectionCapsule) => (other.capsuleId == target.capsuleId);
  ProofLib.FilterSamePredicate(p, q, capsules);
  var f := ProofLib.Filter(p, capsules);
  ProofLib.FilterMember(p, capsules, target);
  assert target in f;
  assert |f| == 1;
  assert f[0] == target;
}

lemma AllCapsulesFindSelf(s: ProjectionState)
  requires inv(s)
  ensures forall c :: c in s.capsules ==> findCapsule(s.capsules, c.capsuleId) == c
{
  CapsulesBridge(s);
  forall c | c in s.capsules
    ensures findCapsule(s.capsules, c.capsuleId) == c
  {
    FindCapsuleAt(s.capsules, c);
  }
}

lemma MapPreservesCapsuleUniqueness(s: ProjectionState, after: ProjectionState)
  requires alwaysCapsulesAreValidAndScrubbed(s)
  requires after.capsuleIds == s.capsuleIds
  requires |after.capsules| == |s.capsules|
  requires forall i :: 0 <= i < |s.capsules| ==> after.capsules[i].capsuleId == s.capsules[i].capsuleId && after.capsules[i].targetApp != "" && after.capsules[i].contentHash != "" && after.capsules[i].revision >= 1 && scrubIsClean(after.capsules[i].scrub)
  ensures alwaysCapsulesAreValidAndScrubbed(after)
  ensures forall i :: 0 <= i < |s.capsules| ==> findCapsule(after.capsules, s.capsules[i].capsuleId) == after.capsules[i]
{
  CapsulesBridge(s);
  CapsulesBridge(after);
  forall i | 0 <= i < |s.capsules|
    ensures |ProofLib.Filter((other: ProjectionCapsule) => (other.capsuleId == after.capsules[i].capsuleId), after.capsules)| == 1
    ensures findCapsule(after.capsules, s.capsules[i].capsuleId) == after.capsules[i]
  {
    var p := (other: ProjectionCapsule) => (other.capsuleId == s.capsules[i].capsuleId);
    assert s.capsules[i] in s.capsules;
    ProofLib.FilterLengthPointwise(p, p, s.capsules, after.capsules);
    FindCapsuleAt(after.capsules, after.capsules[i]);
  }
  forall id | id in after.capsuleIds
    ensures exists c :: c in after.capsules && c.capsuleId == id
  {
    var orig :| orig in s.capsules && orig.capsuleId == id;
    var i :| 0 <= i < |s.capsules| && s.capsules[i] == orig;
    assert after.capsules[i] in after.capsules && after.capsules[i].capsuleId == id;
  }
}

lemma bufferRawItem_ensures(s: ProjectionState, rawItem: string)
  ensures (inv(s) ==> alwaysCapsulesAreValidAndScrubbed(bufferRawItem(s, rawItem)))
  ensures (inv(s) ==> alwaysApprovalMatchesExactHash(bufferRawItem(s, rawItem)))
  ensures (inv(s) ==> alwaysDispatchedAtMostOnce(bufferRawItem(s, rawItem)))
  ensures (inv(s) ==> stepEditInvalidatesApproval(s, "bufferRawItem", bufferRawItem(s, rawItem)))
  ensures (inv(s) ==> stepDispatchRequiresExactPriorApproval(s, bufferRawItem(s, rawItem)))
  ensures (inv(s) ==> stepRevokedCapsuleStaysRevoked(s, bufferRawItem(s, rawItem)))
{
  if inv(s) {
    AllCapsulesFindSelf(s);
  }
}

lemma draftCapsule_ensures(s: ProjectionState, capsuleId: string, targetApp: string, kind: CapsuleKind, contentHash: string, scrub: ScrubAttestation)
  ensures (inv(s) ==> canDraftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub) ==> alwaysCapsulesAreValidAndScrubbed(draftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub)))
  ensures (inv(s) ==> canDraftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub) ==> alwaysApprovalMatchesExactHash(draftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub)))
  ensures (inv(s) ==> canDraftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub) ==> alwaysDispatchedAtMostOnce(draftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub)))
  ensures (inv(s) ==> canDraftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub) ==> stepEditInvalidatesApproval(s, "draftCapsule", draftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub)))
  ensures (inv(s) ==> canDraftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub) ==> stepDispatchRequiresExactPriorApproval(s, draftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub)))
  ensures (inv(s) ==> canDraftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub) ==> stepRevokedCapsuleStaysRevoked(s, draftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub)))
{
  if inv(s) && canDraftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub) {
    var after := draftCapsule(s, capsuleId, targetApp, kind, contentHash, scrub);
    var added := ProjectionCapsule(capsuleId, targetApp, kind, contentHash, "", 1, scrub, CapsuleStatus.Drafted, 0);
    CapsulesBridge(s);
    CapsulesBridge(after);
    assert after.capsuleIds == s.capsuleIds + ProofLib.Filter((set_x: string) => !((set_x in s.capsuleIds)), [capsuleId]);
    AddOneStr(s.capsuleIds, capsuleId);
    forall c | c in after.capsules
      ensures |ProofLib.Filter((other: ProjectionCapsule) => (other.capsuleId == c.capsuleId), after.capsules)| == 1
    {
      var p := (other: ProjectionCapsule) => (other.capsuleId == c.capsuleId);
      ProofLib.FilterAppend(p, s.capsules, added);
      if c == added {
        ProofLib.FilterNone(p, s.capsules);
      } else {
        assert c in s.capsules;
        assert c.capsuleId != capsuleId;
      }
    }
    forall b | b in s.capsules
      ensures findCapsule(after.capsules, b.capsuleId) == b
    {
      FindCapsuleAt(after.capsules, b);
    }
  }
}

lemma editDraft_ensures(s: ProjectionState, capsuleId: string, newContentHash: string, scrub: ScrubAttestation)
  ensures (inv(s) ==> canEditDraft(s, capsuleId, newContentHash, scrub) ==> alwaysCapsulesAreValidAndScrubbed(editDraft(s, capsuleId, newContentHash, scrub)))
  ensures (inv(s) ==> canEditDraft(s, capsuleId, newContentHash, scrub) ==> alwaysApprovalMatchesExactHash(editDraft(s, capsuleId, newContentHash, scrub)))
  ensures (inv(s) ==> canEditDraft(s, capsuleId, newContentHash, scrub) ==> alwaysDispatchedAtMostOnce(editDraft(s, capsuleId, newContentHash, scrub)))
  ensures (inv(s) ==> canEditDraft(s, capsuleId, newContentHash, scrub) ==> stepEditInvalidatesApproval(s, "editDraft", editDraft(s, capsuleId, newContentHash, scrub)))
  ensures (inv(s) ==> canEditDraft(s, capsuleId, newContentHash, scrub) ==> stepDispatchRequiresExactPriorApproval(s, editDraft(s, capsuleId, newContentHash, scrub)))
  ensures (inv(s) ==> canEditDraft(s, capsuleId, newContentHash, scrub) ==> stepRevokedCapsuleStaysRevoked(s, editDraft(s, capsuleId, newContentHash, scrub)))
{
  if inv(s) && canEditDraft(s, capsuleId, newContentHash, scrub) {
    AllCapsulesFindSelf(s);
    var after := editDraft(s, capsuleId, newContentHash, scrub);
    MapPreservesCapsuleUniqueness(s, after);
  }
}

lemma approveCapsule_ensures(s: ProjectionState, capsuleId: string, previewedHash: string)
  ensures (inv(s) ==> canApproveCapsule(s, capsuleId, previewedHash) ==> alwaysCapsulesAreValidAndScrubbed(approveCapsule(s, capsuleId, previewedHash)))
  ensures (inv(s) ==> canApproveCapsule(s, capsuleId, previewedHash) ==> alwaysApprovalMatchesExactHash(approveCapsule(s, capsuleId, previewedHash)))
  ensures (inv(s) ==> canApproveCapsule(s, capsuleId, previewedHash) ==> alwaysDispatchedAtMostOnce(approveCapsule(s, capsuleId, previewedHash)))
  ensures (inv(s) ==> canApproveCapsule(s, capsuleId, previewedHash) ==> stepEditInvalidatesApproval(s, "approveCapsule", approveCapsule(s, capsuleId, previewedHash)))
  ensures (inv(s) ==> canApproveCapsule(s, capsuleId, previewedHash) ==> stepDispatchRequiresExactPriorApproval(s, approveCapsule(s, capsuleId, previewedHash)))
  ensures (inv(s) ==> canApproveCapsule(s, capsuleId, previewedHash) ==> stepRevokedCapsuleStaysRevoked(s, approveCapsule(s, capsuleId, previewedHash)))
{
  if inv(s) && canApproveCapsule(s, capsuleId, previewedHash) {
    AllCapsulesFindSelf(s);
    var after := approveCapsule(s, capsuleId, previewedHash);
    MapPreservesCapsuleUniqueness(s, after);
  }
}

lemma dispatchCapsule_ensures(s: ProjectionState, capsuleId: string)
  ensures (inv(s) ==> canDispatchCapsule(s, capsuleId) ==> alwaysCapsulesAreValidAndScrubbed(dispatchCapsule(s, capsuleId)))
  ensures (inv(s) ==> canDispatchCapsule(s, capsuleId) ==> alwaysApprovalMatchesExactHash(dispatchCapsule(s, capsuleId)))
  ensures (inv(s) ==> canDispatchCapsule(s, capsuleId) ==> alwaysDispatchedAtMostOnce(dispatchCapsule(s, capsuleId)))
  ensures (inv(s) ==> canDispatchCapsule(s, capsuleId) ==> stepEditInvalidatesApproval(s, "dispatchCapsule", dispatchCapsule(s, capsuleId)))
  ensures (inv(s) ==> canDispatchCapsule(s, capsuleId) ==> stepDispatchRequiresExactPriorApproval(s, dispatchCapsule(s, capsuleId)))
  ensures (inv(s) ==> canDispatchCapsule(s, capsuleId) ==> stepRevokedCapsuleStaysRevoked(s, dispatchCapsule(s, capsuleId)))
{
  if inv(s) && canDispatchCapsule(s, capsuleId) {
    AllCapsulesFindSelf(s);
    var after := dispatchCapsule(s, capsuleId);
    MapPreservesCapsuleUniqueness(s, after);
  }
}

lemma revokeCapsule_ensures(s: ProjectionState, capsuleId: string)
  ensures (inv(s) ==> canRevokeCapsule(s, capsuleId) ==> alwaysCapsulesAreValidAndScrubbed(revokeCapsule(s, capsuleId)))
  ensures (inv(s) ==> canRevokeCapsule(s, capsuleId) ==> alwaysApprovalMatchesExactHash(revokeCapsule(s, capsuleId)))
  ensures (inv(s) ==> canRevokeCapsule(s, capsuleId) ==> alwaysDispatchedAtMostOnce(revokeCapsule(s, capsuleId)))
  ensures (inv(s) ==> canRevokeCapsule(s, capsuleId) ==> stepEditInvalidatesApproval(s, "revokeCapsule", revokeCapsule(s, capsuleId)))
  ensures (inv(s) ==> canRevokeCapsule(s, capsuleId) ==> stepDispatchRequiresExactPriorApproval(s, revokeCapsule(s, capsuleId)))
  ensures (inv(s) ==> canRevokeCapsule(s, capsuleId) ==> stepRevokedCapsuleStaysRevoked(s, revokeCapsule(s, capsuleId)))
{
  if inv(s) && canRevokeCapsule(s, capsuleId) {
    AllCapsulesFindSelf(s);
    var after := revokeCapsule(s, capsuleId);
    MapPreservesCapsuleUniqueness(s, after);
  }
}
