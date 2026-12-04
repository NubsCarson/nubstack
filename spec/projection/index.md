# Consented External App Projection Gate

The Projection Gate sits between the sovereign vault and external applications such as The Network. Raw vault items and secrets never cross directly to external apps: an agent drafts a PII-scrubbed `ProjectionCapsule`, a human previews and approves the exact content hash, any edit invalidates prior approval, and each approved capsule dispatches at most once or may be revoked.

## Story: Draft PII-scrubbed projection capsules without exposing raw vault items

> As a vault owner, I want my agent to prepare redacted MatchProfile, Availability, or RedLines capsules for external apps while proving raw messages, third-party handles, and secrets never leak into a capsule.

### Only scrubbed capsules without raw messages, third-party handles, or secrets can be drafted

Raw vault payloads held as `SecretRawItem` never enter any `ProjectionCapsule` or dispatch receipt. A capsule draft must carry a clean scrub attestation declaring zero raw messages, zero third-party handles, and zero secrets.

```quint
type CapsuleKind = MatchProfile | Availability | RedLines
type CapsuleStatus = Drafted | Approved | Dispatched | Revoked
type SecretRawItem = str
type SecretRawBuffer = { items: List[SecretRawItem] }

type ScrubAttestation = {
  containsRawMessages: bool,
  containsThirdPartyHandles: bool,
  containsSecrets: bool
}

type ProjectionCapsule = {
  capsuleId: str,
  targetApp: str,
  kind: CapsuleKind,
  contentHash: str,
  approvedHash: str,
  revision: int,
  scrub: ScrubAttestation,
  status: CapsuleStatus,
  dispatchCount: int
}

type DispatchReceipt = {
  capsuleId: str,
  targetApp: str,
  contentHash: str,
  revision: int
}

type ProjectionState = {
  rawInputs: SecretRawBuffer,
  capsuleIds: Set[str],
  capsules: List[ProjectionCapsule],
  dispatchedReceipts: List[DispatchReceipt]
}

pure val initial: ProjectionState = {
  rawInputs: { items: List() },
  capsuleIds: Set(),
  capsules: List(),
  dispatchedReceipts: List()
}

pure val emptyCapsule: ProjectionCapsule = {
  capsuleId: "",
  targetApp: "",
  kind: MatchProfile,
  contentHash: "",
  approvedHash: "",
  revision: 0,
  scrub: { containsRawMessages: false, containsThirdPartyHandles: false, containsSecrets: false },
  status: Revoked,
  dispatchCount: 0
}

pure val rawItemValues = Set("raw-imessage-1", "raw-dm-2")
pure val capsuleIdValues = Set("cap-1", "cap-2", "")
pure val targetAppValues = Set("thenetwork", "slop-date", "friends-help", "")
pure val contentHashValues = Set("hash-v1", "hash-v2", "")
pure val newContentHashValues = Set("hash-v2", "hash-v3", "")
pure val previewedHashValues = Set("hash-v1", "hash-v2", "wrong-hash", "")
pure val scrubValues = Set(
  { containsRawMessages: false, containsThirdPartyHandles: false, containsSecrets: false },
  { containsRawMessages: true, containsThirdPartyHandles: false, containsSecrets: false },
  { containsRawMessages: false, containsThirdPartyHandles: true, containsSecrets: false },
  { containsRawMessages: false, containsThirdPartyHandles: false, containsSecrets: true }
)

pure def scrubIsClean(scrub: ScrubAttestation): bool =
  not(scrub.containsRawMessages) and not(scrub.containsThirdPartyHandles) and not(scrub.containsSecrets)

pure def findCapsule(capsules: List[ProjectionCapsule], capsuleId: str): ProjectionCapsule =
  capsules.select(c => c.capsuleId == capsuleId).nthOr(0, emptyCapsule)

pure def bufferRawItem(s: ProjectionState, rawItem: SecretRawItem): ProjectionState =
  { ...s, rawInputs: { items: s.rawInputs.items.append(rawItem) } }

pure def canDraftCapsule(
  s: ProjectionState,
  capsuleId: str,
  targetApp: str,
  kind: CapsuleKind,
  contentHash: str,
  scrub: ScrubAttestation
): bool =
  capsuleId != "" and
  targetApp != "" and
  contentHash != "" and
  scrubIsClean(scrub) and
  not(s.capsuleIds.contains(capsuleId))

pure def draftCapsule(
  s: ProjectionState,
  capsuleId: str,
  targetApp: str,
  kind: CapsuleKind,
  contentHash: str,
  scrub: ScrubAttestation
): ProjectionState =
  {
    ...s,
    capsuleIds: s.capsuleIds.union(Set(capsuleId)),
    capsules: s.capsules.append({
      capsuleId: capsuleId,
      targetApp: targetApp,
      kind: kind,
      contentHash: contentHash,
      approvedHash: "",
      revision: 1,
      scrub: scrub,
      status: Drafted,
      dispatchCount: 0
    })
  }

pure def lawUnscrubbedCapsuleIsRejected(scrub: ScrubAttestation): bool =
  (scrub.containsRawMessages or scrub.containsThirdPartyHandles or scrub.containsSecrets) implies not(scrubIsClean(scrub))
```

## Story: Require exact hash human approval before single external dispatch

> As a vault owner, I want to review and approve the exact hash of a scrubbed capsule before it is dispatched to an external app, have any subsequent edit invalidate my prior approval, and allow revocation or at-most-once dispatch.

### Editing a draft invalidates prior approval and only an exact approved hash can dispatch once

Approving a drafted capsule binds `approvedHash` to the exact `contentHash` the human previewed. Editing a `Drafted` or `Approved` capsule increments its revision, changes its `contentHash`, clears `approvedHash`, and resets its status to `Drafted`. Dispatching requires `Approved` status with matching hash and zero prior dispatches, records one dispatch receipt, and increments `dispatchCount` to one. Revocation is permanent and blocks any future edit, approval, or dispatch.

```quint
pure def canEditDraft(
  s: ProjectionState,
  capsuleId: str,
  newContentHash: str,
  scrub: ScrubAttestation
): bool = {
  val c = findCapsule(s.capsules, capsuleId)
  s.capsuleIds.contains(capsuleId) and
  (c.status == Drafted or c.status == Approved) and
  newContentHash != "" and
  newContentHash != c.contentHash and
  scrubIsClean(scrub)
}

pure def editDraft(
  s: ProjectionState,
  capsuleId: str,
  newContentHash: str,
  scrub: ScrubAttestation
): ProjectionState =
  {
    ...s,
    capsules: s.capsules.listMap(c =>
      if (c.capsuleId == capsuleId) {
        ...c,
        contentHash: newContentHash,
        approvedHash: "",
        revision: c.revision + 1,
        scrub: scrub,
        status: Drafted
      } else c
    )
  }

pure def canApproveCapsule(s: ProjectionState, capsuleId: str, previewedHash: str): bool = {
  val c = findCapsule(s.capsules, capsuleId)
  s.capsuleIds.contains(capsuleId) and
  c.status == Drafted and
  previewedHash != "" and
  previewedHash == c.contentHash and
  scrubIsClean(c.scrub)
}

pure def approveCapsule(s: ProjectionState, capsuleId: str, previewedHash: str): ProjectionState =
  {
    ...s,
    capsules: s.capsules.listMap(c =>
      if (c.capsuleId == capsuleId) { ...c, approvedHash: previewedHash, status: Approved } else c
    )
  }

pure def canDispatchCapsule(s: ProjectionState, capsuleId: str): bool = {
  val c = findCapsule(s.capsules, capsuleId)
  s.capsuleIds.contains(capsuleId) and
  c.status == Approved and
  c.approvedHash != "" and
  c.approvedHash == c.contentHash and
  c.dispatchCount == 0 and
  scrubIsClean(c.scrub)
}

pure def dispatchCapsule(s: ProjectionState, capsuleId: str): ProjectionState = {
  val c = findCapsule(s.capsules, capsuleId)
  {
    ...s,
    capsules: s.capsules.listMap(cap =>
      if (cap.capsuleId == capsuleId) { ...cap, status: Dispatched, dispatchCount: cap.dispatchCount + 1 } else cap
    ),
    dispatchedReceipts: s.dispatchedReceipts.append({
      capsuleId: c.capsuleId,
      targetApp: c.targetApp,
      contentHash: c.contentHash,
      revision: c.revision
    })
  }
}

pure def canRevokeCapsule(s: ProjectionState, capsuleId: str): bool = {
  val c = findCapsule(s.capsules, capsuleId)
  s.capsuleIds.contains(capsuleId) and c.status != Revoked
}

pure def revokeCapsule(s: ProjectionState, capsuleId: str): ProjectionState =
  {
    ...s,
    capsules: s.capsules.listMap(c =>
      if (c.capsuleId == capsuleId) { ...c, approvedHash: "", status: Revoked } else c
    )
  }

pure def alwaysCapsulesAreValidAndScrubbed(s: ProjectionState): bool =
  s.capsules.every(c =>
    c.capsuleId != "" and
    c.targetApp != "" and
    c.contentHash != "" and
    c.revision >= 1 and
    scrubIsClean(c.scrub) and
    s.capsuleIds.contains(c.capsuleId) and
    s.capsules.select(other => other.capsuleId == c.capsuleId).length() == 1
  ) and s.capsuleIds.forall(id => s.capsules.some(c => c.capsuleId == id))

pure def alwaysApprovalMatchesExactHash(s: ProjectionState): bool =
  s.capsules.every(c =>
    ((c.status == Approved or c.status == Dispatched) implies (c.approvedHash == c.contentHash and c.approvedHash != "")) and
    ((c.status == Drafted or c.status == Revoked) implies c.approvedHash == "")
  )

pure def alwaysDispatchedAtMostOnce(s: ProjectionState): bool =
  s.capsules.every(c =>
    (c.dispatchCount == 0 or c.dispatchCount == 1) and
    (c.status == Dispatched implies c.dispatchCount == 1) and
    ((c.status == Drafted or c.status == Approved) implies c.dispatchCount == 0)
  )

pure def editInvalidatesPair(b: ProjectionCapsule, a: ProjectionCapsule): bool =
  a.contentHash != b.contentHash implies (a.status == Drafted and a.approvedHash == "")

pure def dispatchPriorApprovalPair(b: ProjectionCapsule, a: ProjectionCapsule): bool =
  a.dispatchCount > b.dispatchCount implies (
    b.status == Approved and
    b.approvedHash == b.contentHash and
    b.approvedHash != "" and
    b.dispatchCount == 0 and
    a.dispatchCount == 1
  )

pure def revokedPairStaysRevoked(b: ProjectionCapsule, a: ProjectionCapsule): bool =
  b.status == Revoked implies (a.status == Revoked and a.dispatchCount == b.dispatchCount and a.approvedHash == "")

pure def stepEditInvalidatesApproval(before: ProjectionState, via: str, after: ProjectionState): bool =
  before.capsules.every(b => editInvalidatesPair(b, findCapsule(after.capsules, b.capsuleId)))

pure def stepDispatchRequiresExactPriorApproval(before: ProjectionState, after: ProjectionState): bool =
  before.capsules.every(b => dispatchPriorApprovalPair(b, findCapsule(after.capsules, b.capsuleId)))

pure def stepRevokedCapsuleStaysRevoked(before: ProjectionState, after: ProjectionState): bool =
  before.capsules.every(b => revokedPairStaysRevoked(b, findCapsule(after.capsules, b.capsuleId)))

pure def sometimesEditedDraftReapprovedAndDispatched(s: ProjectionState): bool =
  s.capsules.some(c => c.revision >= 2 and c.status == Dispatched and c.dispatchCount == 1)

pure def sometimesCapsuleRevoked(s: ProjectionState): bool =
  s.capsules.some(c => c.status == Revoked)

pure val eval_witness_sometimesEditedDraftReapprovedAndDispatched = (
  ("draftCapsule", "cap-1", "thenetwork", MatchProfile, "hash-v1", { containsRawMessages: false, containsThirdPartyHandles: false, containsSecrets: false }),
  ("approveCapsule", "cap-1", "hash-v1"),
  ("editDraft", "cap-1", "hash-v2", { containsRawMessages: false, containsThirdPartyHandles: false, containsSecrets: false }),
  ("approveCapsule", "cap-1", "hash-v2"),
  ("dispatchCapsule", "cap-1")
)
```
