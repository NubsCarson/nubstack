# Decentralized E2EE Capsule Sync

Nub Stack replicates vault mutations across Mac, VPS, Raspberry Pi, Linux, Windows, and Phone devices using immutable SHA-256 content-addressed end-to-end encrypted Hybrid Logical Clock (HLC) capsules pushed through one or more blind relays. Device DIDs govern authorization and permanent revocation, capsule lifecycles progress monotonically from staging through sealing to multi-relay acknowledgement, and replica merge is proved commutative, associative, and idempotent.

## Story: Authorize and revoke device DIDs across personal hardware

> As a vault owner, I want to authorize each device DID across my Mac, VPS, Pi, Linux, Windows, and Phone and revoke compromised devices permanently so revoked devices can never seal or emit new sync capsules.

### Device DIDs are uniquely registered and revocation is permanent

Each device DID appears at most once in the device registry. Authorizing registers it as active; revoking transitions it permanently to `DeviceRevoked`.

```quint
type DevicePlatform = MacDevice | VpsDevice | PiDevice | LinuxDevice | WindowsDevice | PhoneDevice
type DeviceStatus = DeviceAuthorized | DeviceRevoked
type CapsuleStage = LocalStaged | Sealed | PushedToRelay | RelayAcked

type HlcStamp = { wallTime: int, logical: int }

type SyncDevice = {
  deviceDid: str,
  platform: DevicePlatform,
  status: DeviceStatus
}

type EncryptedCapsule = {
  sha256: str,
  authorDid: str,
  hlc: HlcStamp,
  ciphertextTag: str,
  stage: CapsuleStage,
  relaysPushed: Set[str],
  relaysAcked: Set[str]
}

type SyncState = {
  deviceDids: Set[str],
  devices: List[SyncDevice],
  capsuleHashes: Set[str],
  capsules: List[EncryptedCapsule],
  replicaHlc: HlcStamp
}

pure val zeroHlc: HlcStamp = { wallTime: 0, logical: 0 }

pure val initial: SyncState = {
  deviceDids: Set(),
  devices: List(),
  capsuleHashes: Set(),
  capsules: List(),
  replicaHlc: zeroHlc
}

pure val emptyDevice: SyncDevice = {
  deviceDid: "",
  platform: MacDevice,
  status: DeviceRevoked
}

pure val emptyCapsule: EncryptedCapsule = {
  sha256: "",
  authorDid: "",
  hlc: zeroHlc,
  ciphertextTag: "",
  stage: LocalStaged,
  relaysPushed: Set(),
  relaysAcked: Set()
}

pure val deviceDidValues = Set("did:key:mac", "did:key:vps", "did:key:phone", "")
pure val authorDidValues = Set("did:key:mac", "did:key:vps", "")
pure val sha256Values = Set("cap-sha-1", "cap-sha-2", "")
pure val ciphertextTagValues = Set("aes-gcm-1", "aes-gcm-2", "")
pure val relayIdValues = Set("relay-1", "relay-2", "")
pure val hlcValues = Set(
  { wallTime: 1, logical: 0 },
  { wallTime: 1, logical: 1 },
  { wallTime: 2, logical: 0 }
)
pure val h1Values = hlcValues
pure val h2Values = hlcValues
pure val h3Values = hlcValues
pure val leftValues = Set(Set(), Set("cap-sha-1"), Set("cap-sha-1", "cap-sha-2"))
pure val rightValues = leftValues
pure val thirdValues = leftValues

pure def findDevice(devices: List[SyncDevice], deviceDid: str): SyncDevice =
  devices.select(d => d.deviceDid == deviceDid).nthOr(0, emptyDevice)

pure def findSyncCapsule(capsules: List[EncryptedCapsule], sha256: str): EncryptedCapsule =
  capsules.select(c => c.sha256 == sha256).nthOr(0, emptyCapsule)

pure def canAuthorizeDevice(s: SyncState, deviceDid: str, platform: DevicePlatform): bool =
  deviceDid != "" and not(s.deviceDids.contains(deviceDid))

pure def authorizeDevice(s: SyncState, deviceDid: str, platform: DevicePlatform): SyncState =
  {
    ...s,
    deviceDids: s.deviceDids.union(Set(deviceDid)),
    devices: s.devices.append({ deviceDid: deviceDid, platform: platform, status: DeviceAuthorized })
  }

pure def canRevokeDevice(s: SyncState, deviceDid: str): bool =
  s.deviceDids.contains(deviceDid) and findDevice(s.devices, deviceDid).status == DeviceAuthorized

pure def revokeDevice(s: SyncState, deviceDid: str): SyncState =
  {
    ...s,
    devices: s.devices.listMap(d => if (d.deviceDid == deviceDid) { ...d, status: DeviceRevoked } else d)
  }

pure def alwaysDevicesAreUnique(s: SyncState): bool =
  s.devices.every(d =>
    d.deviceDid != "" and
    s.deviceDids.contains(d.deviceDid) and
    s.devices.select(other => other.deviceDid == d.deviceDid).length() == 1
  ) and s.deviceDids.forall(id => s.devices.some(d => d.deviceDid == id))

pure def stepRevokedDeviceStaysRevoked(before: SyncState, after: SyncState): bool =
  before.devices.every(d =>
    d.status == DeviceRevoked implies findDevice(after.devices, d.deviceDid).status == DeviceRevoked
  )
```

## Story: Stage, seal, and replicate encrypted HLC capsules over blind relays

> As a vault owner, I want each local mutation sealed as an immutable content-addressed encrypted capsule, pushed to one or more blind relays for censorship resistance, and acknowledged without ever regressing stage or mutating ciphertext.

### Capsules progress monotonically from LocalStaged to Sealed, PushedToRelay, and RelayAcked

Only an authorized device can stage or seal a capsule. A capsule's `authorDid`, `hlc`, and `ciphertextTag` are immutable once created. Pushing requires the capsule to be at least `Sealed`, and a relay can acknowledge only a capsule that was pushed to it.

```quint
pure def stageRank(stage: CapsuleStage): int =
  if (stage == LocalStaged) 0
  else if (stage == Sealed) 1
  else if (stage == PushedToRelay) 2
  else 3

pure def hlcLte(x: HlcStamp, y: HlcStamp): bool =
  x.wallTime < y.wallTime or (x.wallTime == y.wallTime and x.logical <= y.logical)

pure def hlcJoin(a: HlcStamp, b: HlcStamp): HlcStamp =
  if (a.wallTime > b.wallTime) a
  else if (b.wallTime > a.wallTime) b
  else if (a.logical >= b.logical) a
  else b

pure def canStageCapsule(
  s: SyncState,
  sha256: str,
  authorDid: str,
  hlc: HlcStamp,
  ciphertextTag: str
): bool =
  sha256 != "" and
  ciphertextTag != "" and
  hlc.wallTime > 0 and
  hlc.logical >= 0 and
  not(s.capsuleHashes.contains(sha256)) and
  s.deviceDids.contains(authorDid) and
  findDevice(s.devices, authorDid).status == DeviceAuthorized

pure def stageCapsule(
  s: SyncState,
  sha256: str,
  authorDid: str,
  hlc: HlcStamp,
  ciphertextTag: str
): SyncState =
  {
    ...s,
    capsuleHashes: s.capsuleHashes.union(Set(sha256)),
    capsules: s.capsules.append({
      sha256: sha256,
      authorDid: authorDid,
      hlc: hlc,
      ciphertextTag: ciphertextTag,
      stage: LocalStaged,
      relaysPushed: Set(),
      relaysAcked: Set()
    }),
    replicaHlc: hlcJoin(s.replicaHlc, hlc)
  }

pure def canSealCapsule(s: SyncState, sha256: str): bool = {
  val c = findSyncCapsule(s.capsules, sha256)
  s.capsuleHashes.contains(sha256) and
  c.stage == LocalStaged and
  findDevice(s.devices, c.authorDid).status == DeviceAuthorized
}

pure def sealCapsule(s: SyncState, sha256: str): SyncState =
  {
    ...s,
    capsules: s.capsules.listMap(c => if (c.sha256 == sha256) { ...c, stage: Sealed } else c)
  }

pure def canPushCapsuleToRelay(s: SyncState, sha256: str, relayId: str): bool = {
  val c = findSyncCapsule(s.capsules, sha256)
  relayId != "" and
  s.capsuleHashes.contains(sha256) and
  c.stage != LocalStaged
}

pure def pushCapsuleToRelay(s: SyncState, sha256: str, relayId: str): SyncState =
  {
    ...s,
    capsules: s.capsules.listMap(c =>
      if (c.sha256 == sha256) {
        ...c,
        stage: if (c.stage == Sealed) PushedToRelay else c.stage,
        relaysPushed: c.relaysPushed.union(Set(relayId))
      } else c
    )
  }

pure def canAckCapsuleFromRelay(s: SyncState, sha256: str, relayId: str): bool = {
  val c = findSyncCapsule(s.capsules, sha256)
  relayId != "" and
  s.capsuleHashes.contains(sha256) and
  (c.stage == PushedToRelay or c.stage == RelayAcked) and
  c.relaysPushed.contains(relayId)
}

pure def ackCapsuleFromRelay(s: SyncState, sha256: str, relayId: str): SyncState =
  {
    ...s,
    capsules: s.capsules.listMap(c =>
      if (c.sha256 == sha256) {
        ...c,
        stage: RelayAcked,
        relaysAcked: c.relaysAcked.union(Set(relayId))
      } else c
    )
  }

pure def canReceivePeerCapsule(
  s: SyncState,
  sha256: str,
  authorDid: str,
  hlc: HlcStamp,
  ciphertextTag: str,
  relayId: str
): bool =
  sha256 != "" and
  ciphertextTag != "" and
  relayId != "" and
  hlc.wallTime > 0 and
  hlc.logical >= 0 and
  s.deviceDids.contains(authorDid) and
  findDevice(s.devices, authorDid).status == DeviceAuthorized

pure def receivePeerCapsule(
  s: SyncState,
  sha256: str,
  authorDid: str,
  hlc: HlcStamp,
  ciphertextTag: str,
  relayId: str
): SyncState =
  if (s.capsuleHashes.contains(sha256)) { ...s, replicaHlc: hlcJoin(s.replicaHlc, hlc) }
  else {
    ...s,
    capsuleHashes: s.capsuleHashes.union(Set(sha256)),
    capsules: s.capsules.append({
      sha256: sha256,
      authorDid: authorDid,
      hlc: hlc,
      ciphertextTag: ciphertextTag,
      stage: RelayAcked,
      relaysPushed: Set(relayId),
      relaysAcked: Set(relayId)
    }),
    replicaHlc: hlcJoin(s.replicaHlc, hlc)
  }

pure def alwaysCapsulesAreValidAndAckedAfterPush(s: SyncState): bool =
  s.replicaHlc.wallTime >= 0 and
  s.replicaHlc.logical >= 0 and
  s.capsules.every(c =>
    c.sha256 != "" and
    c.authorDid != "" and
    c.ciphertextTag != "" and
    c.hlc.wallTime > 0 and
    c.hlc.logical >= 0 and
    hlcLte(c.hlc, s.replicaHlc) and
    s.capsuleHashes.contains(c.sha256) and
    s.capsules.select(other => other.sha256 == c.sha256).length() == 1 and
    c.relaysAcked.subseteq(c.relaysPushed) and
    ((c.stage == LocalStaged or c.stage == Sealed) implies (c.relaysPushed.size() == 0 and c.relaysAcked.size() == 0)) and
    (c.stage == PushedToRelay implies (c.relaysPushed.size() > 0 and c.relaysAcked.size() == 0)) and
    (c.stage == RelayAcked implies c.relaysAcked.size() > 0)
  ) and s.capsuleHashes.forall(h => s.capsules.some(c => c.sha256 == h))

pure def capsuleTransitionImmutable(prevCap: EncryptedCapsule, nextCap: EncryptedCapsule): bool =
  nextCap.authorDid == prevCap.authorDid and
  nextCap.hlc == prevCap.hlc and
  nextCap.ciphertextTag == prevCap.ciphertextTag and
  stageRank(nextCap.stage) >= stageRank(prevCap.stage) and
  prevCap.relaysPushed.subseteq(nextCap.relaysPushed) and
  prevCap.relaysAcked.subseteq(nextCap.relaysAcked)

pure def stepCapsulesImmutableAndMonotonic(before: SyncState, after: SyncState): bool =
  hlcLte(before.replicaHlc, after.replicaHlc) and
  before.capsuleHashes.subseteq(after.capsuleHashes) and
  before.capsules.every(prevCap => capsuleTransitionImmutable(prevCap, findSyncCapsule(after.capsules, prevCap.sha256)))
```

## Story: Merge out-of-order and duplicated peer capsules deterministically

> As a vault owner syncing across Mac, VPS, Pi, Linux, Windows, and Phone, I want out-of-order and duplicated peer capsules to merge commutatively, associatively, and idempotently so every replica converges to the exact same state.

### Capsule set union and HLC join form a commutative, associative, idempotent join-semilattice

Merging two replicas' content-addressed capsule hash sets via union and joining their Hybrid Logical Clocks via `hlcJoin` satisfies commutativity, associativity, and idempotency. Receiving a duplicate peer capsule leaves the capsule list unchanged.

```quint
pure def sameCapsuleSet(left: Set[str], right: Set[str]): bool =
  left.subseteq(right) and right.subseteq(left)

pure def mergeCapsuleSets(left: Set[str], right: Set[str]): Set[str] =
  left.union(right)

pure def lawCapsuleMergeIsCommutative(left: Set[str], right: Set[str]): bool =
  sameCapsuleSet(mergeCapsuleSets(left, right), mergeCapsuleSets(right, left))

pure def lawCapsuleMergeIsAssociative(left: Set[str], right: Set[str], third: Set[str]): bool =
  sameCapsuleSet(
    mergeCapsuleSets(mergeCapsuleSets(left, right), third),
    mergeCapsuleSets(left, mergeCapsuleSets(right, third))
  )

pure def lawCapsuleMergeIsIdempotent(left: Set[str]): bool =
  sameCapsuleSet(mergeCapsuleSets(left, left), left)

pure def lawHlcJoinIsCommutative(h1: HlcStamp, h2: HlcStamp): bool =
  hlcJoin(h1, h2) == hlcJoin(h2, h1)

pure def lawHlcJoinIsAssociative(h1: HlcStamp, h2: HlcStamp, h3: HlcStamp): bool =
  hlcJoin(hlcJoin(h1, h2), h3) == hlcJoin(h1, hlcJoin(h2, h3))

pure def lawHlcJoinIsIdempotent(h1: HlcStamp): bool =
  hlcJoin(h1, h1) == h1

pure def lawDuplicatePeerReceiveIsIdempotent(
  s: SyncState,
  sha256: str,
  authorDid: str,
  hlc: HlcStamp,
  ciphertextTag: str,
  relayId: str
): bool = {
  val once = receivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId)
  val twice = receivePeerCapsule(once, sha256, authorDid, hlc, ciphertextTag, relayId)
  canReceivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId) implies
    (twice.capsules.length() == once.capsules.length() and twice.replicaHlc == once.replicaHlc)
}

pure def sometimesCapsuleAckedByMultipleRelays(s: SyncState): bool =
  s.capsules.some(c => c.stage == RelayAcked and c.relaysAcked.size() >= 2)

pure def sometimesDeviceRevokedAfterSealing(s: SyncState): bool =
  s.devices.some(d => d.status == DeviceRevoked) and s.capsules.some(c => c.stage != LocalStaged)

pure val eval_witness_sometimesCapsuleAckedByMultipleRelays = (
  ("authorizeDevice", "did:key:mac", MacDevice),
  ("stageCapsule", "cap-sha-1", "did:key:mac", { wallTime: 1, logical: 0 }, "aes-gcm-1"),
  ("sealCapsule", "cap-sha-1"),
  ("pushCapsuleToRelay", "cap-sha-1", "relay-1"),
  ("ackCapsuleFromRelay", "cap-sha-1", "relay-1"),
  ("pushCapsuleToRelay", "cap-sha-1", "relay-2"),
  ("ackCapsuleFromRelay", "cap-sha-1", "relay-2")
)
```
