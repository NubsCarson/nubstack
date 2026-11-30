lemma UnionStrMember(xs: seq<string>, ys: seq<string>)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), ys) <==> x in xs || x in ys
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), ys) <==> x in xs || x in ys
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), ys, x);
  }
}

lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  UnionStrMember(xs, [v]);
}

lemma MergeCapsuleSetsFilter(left: seq<string>, right: seq<string>)
  ensures mergeCapsuleSets(left, right) == left + ProofLib.Filter((set_x: string) => !((set_x in left)), right)
{}

lemma DevicesBridge(s: SyncState)
  ensures alwaysDevicesAreUnique(s) <==>
    ((forall d :: d in s.devices ==> d.deviceDid != "" && d.deviceDid in s.deviceDids && |ProofLib.Filter((other: SyncDevice) => (other.deviceDid == d.deviceDid), s.devices)| == 1) &&
     (forall id :: id in s.deviceDids ==> exists d :: d in s.devices && d.deviceDid == id))
{}

lemma CapsulesBridge(s: SyncState)
  ensures alwaysCapsulesAreValidAndAckedAfterPush(s) <==>
    (s.replicaHlc.wallTime >= 0 && s.replicaHlc.logical >= 0 &&
     (forall c :: c in s.capsules ==>
       c.sha256 != "" && c.authorDid != "" && c.ciphertextTag != "" &&
       c.hlc.wallTime > 0 && c.hlc.logical >= 0 && hlcLte(c.hlc, s.replicaHlc) &&
       c.sha256 in s.capsuleHashes &&
       |ProofLib.Filter((other: EncryptedCapsule) => (other.sha256 == c.sha256), s.capsules)| == 1 &&
       (forall set_x :: set_x in c.relaysAcked ==> set_x in c.relaysPushed) &&
       ((c.stage.LocalStaged? || c.stage.Sealed?) ==> (|c.relaysPushed| == 0 && |c.relaysAcked| == 0)) &&
       (c.stage.PushedToRelay? ==> (|c.relaysPushed| > 0 && |c.relaysAcked| == 0)) &&
       (c.stage.RelayAcked? ==> |c.relaysAcked| > 0)) &&
     (forall h :: h in s.capsuleHashes ==> exists c :: c in s.capsules && c.sha256 == h))
{}

lemma FindDeviceBridge(devices: seq<SyncDevice>, deviceDid: string)
  ensures findDevice(devices, deviceDid) ==
    (if (0 < |ProofLib.Filter((d: SyncDevice) => (d.deviceDid == deviceDid), devices)|) then ProofLib.Filter((d: SyncDevice) => (d.deviceDid == deviceDid), devices)[0] else emptyDevice)
{}

lemma FindSyncCapsuleBridge(capsules: seq<EncryptedCapsule>, sha256: string)
  ensures findSyncCapsule(capsules, sha256) ==
    (if (0 < |ProofLib.Filter((c: EncryptedCapsule) => (c.sha256 == sha256), capsules)|) then ProofLib.Filter((c: EncryptedCapsule) => (c.sha256 == sha256), capsules)[0] else emptyCapsule)
{}

lemma FindDeviceAt(devices: seq<SyncDevice>, target: SyncDevice)
  requires target in devices
  requires |ProofLib.Filter((other: SyncDevice) => (other.deviceDid == target.deviceDid), devices)| == 1
  ensures findDevice(devices, target.deviceDid) == target
{
  FindDeviceBridge(devices, target.deviceDid);
  var p := (d: SyncDevice) => (d.deviceDid == target.deviceDid);
  var q := (other: SyncDevice) => (other.deviceDid == target.deviceDid);
  ProofLib.FilterSamePredicate(p, q, devices);
  var f := ProofLib.Filter(p, devices);
  ProofLib.FilterMember(p, devices, target);
  assert target in f;
  assert |f| == 1;
  assert f[0] == target;
}

lemma FindSyncCapsuleAt(capsules: seq<EncryptedCapsule>, target: EncryptedCapsule)
  requires target in capsules
  requires |ProofLib.Filter((other: EncryptedCapsule) => (other.sha256 == target.sha256), capsules)| == 1
  ensures findSyncCapsule(capsules, target.sha256) == target
{
  FindSyncCapsuleBridge(capsules, target.sha256);
  var p := (c: EncryptedCapsule) => (c.sha256 == target.sha256);
  var q := (other: EncryptedCapsule) => (other.sha256 == target.sha256);
  ProofLib.FilterSamePredicate(p, q, capsules);
  var f := ProofLib.Filter(p, capsules);
  ProofLib.FilterMember(p, capsules, target);
  assert target in f;
  assert |f| == 1;
  assert f[0] == target;
}

lemma AllDevicesAndCapsulesFindSelf(s: SyncState)
  requires inv(s)
  ensures forall d :: d in s.devices ==> findDevice(s.devices, d.deviceDid) == d
  ensures forall c :: c in s.capsules ==> findSyncCapsule(s.capsules, c.sha256) == c
{
  DevicesBridge(s);
  CapsulesBridge(s);
  forall d | d in s.devices
    ensures findDevice(s.devices, d.deviceDid) == d
  {
    FindDeviceAt(s.devices, d);
  }
  forall c | c in s.capsules
    ensures findSyncCapsule(s.capsules, c.sha256) == c
  {
    FindSyncCapsuleAt(s.capsules, c);
  }
}

lemma MapPreservesDeviceUniqueness(s: SyncState, after: SyncState)
  requires alwaysDevicesAreUnique(s)
  requires after.deviceDids == s.deviceDids
  requires |after.devices| == |s.devices|
  requires forall i :: 0 <= i < |s.devices| ==> after.devices[i].deviceDid == s.devices[i].deviceDid
  ensures alwaysDevicesAreUnique(after)
  ensures forall i :: 0 <= i < |s.devices| ==> findDevice(after.devices, s.devices[i].deviceDid) == after.devices[i]
{
  DevicesBridge(s);
  DevicesBridge(after);
  forall i | 0 <= i < |s.devices|
    ensures |ProofLib.Filter((other: SyncDevice) => (other.deviceDid == after.devices[i].deviceDid), after.devices)| == 1
    ensures findDevice(after.devices, s.devices[i].deviceDid) == after.devices[i]
  {
    var p := (other: SyncDevice) => (other.deviceDid == s.devices[i].deviceDid);
    assert s.devices[i] in s.devices;
    ProofLib.FilterLengthPointwise(p, p, s.devices, after.devices);
    FindDeviceAt(after.devices, after.devices[i]);
  }
  forall id | id in after.deviceDids
    ensures exists d :: d in after.devices && d.deviceDid == id
  {
    var orig :| orig in s.devices && orig.deviceDid == id;
    var i :| 0 <= i < |s.devices| && s.devices[i] == orig;
    assert after.devices[i] in after.devices && after.devices[i].deviceDid == id;
  }
}

lemma MapPreservesSyncCapsuleUniqueness(s: SyncState, after: SyncState)
  requires alwaysCapsulesAreValidAndAckedAfterPush(s)
  requires after.capsuleHashes == s.capsuleHashes && after.replicaHlc == s.replicaHlc
  requires |after.capsules| == |s.capsules|
  requires forall i :: 0 <= i < |s.capsules| ==> after.capsules[i].sha256 == s.capsules[i].sha256
  ensures forall i :: 0 <= i < |s.capsules| ==> |ProofLib.Filter((other: EncryptedCapsule) => (other.sha256 == after.capsules[i].sha256), after.capsules)| == 1
  ensures forall i :: 0 <= i < |s.capsules| ==> findSyncCapsule(after.capsules, s.capsules[i].sha256) == after.capsules[i]
  ensures forall h :: h in after.capsuleHashes ==> exists c :: c in after.capsules && c.sha256 == h
{
  CapsulesBridge(s);
  forall i | 0 <= i < |s.capsules|
    ensures |ProofLib.Filter((other: EncryptedCapsule) => (other.sha256 == after.capsules[i].sha256), after.capsules)| == 1
    ensures findSyncCapsule(after.capsules, s.capsules[i].sha256) == after.capsules[i]
  {
    var p := (other: EncryptedCapsule) => (other.sha256 == s.capsules[i].sha256);
    assert s.capsules[i] in s.capsules;
    ProofLib.FilterLengthPointwise(p, p, s.capsules, after.capsules);
    FindSyncCapsuleAt(after.capsules, after.capsules[i]);
  }
  forall h | h in after.capsuleHashes
    ensures exists c :: c in after.capsules && c.sha256 == h
  {
    var orig :| orig in s.capsules && orig.sha256 == h;
    var i :| 0 <= i < |s.capsules| && s.capsules[i] == orig;
    assert after.capsules[i] in after.capsules && after.capsules[i].sha256 == h;
  }
}

lemma authorizeDevice_ensures(s: SyncState, deviceDid: string, platform: DevicePlatform)
  ensures (inv(s) ==> canAuthorizeDevice(s, deviceDid, platform) ==> alwaysDevicesAreUnique(authorizeDevice(s, deviceDid, platform)))
  ensures (inv(s) ==> canAuthorizeDevice(s, deviceDid, platform) ==> alwaysCapsulesAreValidAndAckedAfterPush(authorizeDevice(s, deviceDid, platform)))
  ensures (inv(s) ==> canAuthorizeDevice(s, deviceDid, platform) ==> stepRevokedDeviceStaysRevoked(s, authorizeDevice(s, deviceDid, platform)))
  ensures (inv(s) ==> canAuthorizeDevice(s, deviceDid, platform) ==> stepCapsulesImmutableAndMonotonic(s, authorizeDevice(s, deviceDid, platform)))
{
  if inv(s) && canAuthorizeDevice(s, deviceDid, platform) {
    AllDevicesAndCapsulesFindSelf(s);
    var after := authorizeDevice(s, deviceDid, platform);
    var added := SyncDevice(deviceDid, platform, DeviceStatus.DeviceAuthorized);
    DevicesBridge(s);
    DevicesBridge(after);
    assert after.deviceDids == s.deviceDids + ProofLib.Filter((set_x: string) => !((set_x in s.deviceDids)), [deviceDid]);
    AddOneStr(s.deviceDids, deviceDid);
    forall d | d in after.devices
      ensures |ProofLib.Filter((other: SyncDevice) => (other.deviceDid == d.deviceDid), after.devices)| == 1
    {
      var p := (other: SyncDevice) => (other.deviceDid == d.deviceDid);
      ProofLib.FilterAppend(p, s.devices, added);
      if d == added {
        ProofLib.FilterNone(p, s.devices);
      } else {
        assert d in s.devices;
        assert d.deviceDid != deviceDid;
      }
    }
    forall d | d in s.devices
      ensures findDevice(after.devices, d.deviceDid) == d
    {
      FindDeviceAt(after.devices, d);
    }
  }
}

lemma revokeDevice_ensures(s: SyncState, deviceDid: string)
  ensures (inv(s) ==> canRevokeDevice(s, deviceDid) ==> alwaysDevicesAreUnique(revokeDevice(s, deviceDid)))
  ensures (inv(s) ==> canRevokeDevice(s, deviceDid) ==> alwaysCapsulesAreValidAndAckedAfterPush(revokeDevice(s, deviceDid)))
  ensures (inv(s) ==> canRevokeDevice(s, deviceDid) ==> stepRevokedDeviceStaysRevoked(s, revokeDevice(s, deviceDid)))
  ensures (inv(s) ==> canRevokeDevice(s, deviceDid) ==> stepCapsulesImmutableAndMonotonic(s, revokeDevice(s, deviceDid)))
{
  if inv(s) && canRevokeDevice(s, deviceDid) {
    AllDevicesAndCapsulesFindSelf(s);
    var after := revokeDevice(s, deviceDid);
    MapPreservesDeviceUniqueness(s, after);
  }
}

lemma stageCapsule_ensures(s: SyncState, sha256: string, authorDid: string, hlc: HlcStamp, ciphertextTag: string)
  ensures (inv(s) ==> canStageCapsule(s, sha256, authorDid, hlc, ciphertextTag) ==> alwaysDevicesAreUnique(stageCapsule(s, sha256, authorDid, hlc, ciphertextTag)))
  ensures (inv(s) ==> canStageCapsule(s, sha256, authorDid, hlc, ciphertextTag) ==> alwaysCapsulesAreValidAndAckedAfterPush(stageCapsule(s, sha256, authorDid, hlc, ciphertextTag)))
  ensures (inv(s) ==> canStageCapsule(s, sha256, authorDid, hlc, ciphertextTag) ==> stepRevokedDeviceStaysRevoked(s, stageCapsule(s, sha256, authorDid, hlc, ciphertextTag)))
  ensures (inv(s) ==> canStageCapsule(s, sha256, authorDid, hlc, ciphertextTag) ==> stepCapsulesImmutableAndMonotonic(s, stageCapsule(s, sha256, authorDid, hlc, ciphertextTag)))
{
  if inv(s) && canStageCapsule(s, sha256, authorDid, hlc, ciphertextTag) {
    AllDevicesAndCapsulesFindSelf(s);
    var after := stageCapsule(s, sha256, authorDid, hlc, ciphertextTag);
    var added := EncryptedCapsule(sha256, authorDid, hlc, ciphertextTag, CapsuleStage.LocalStaged, [], []);
    CapsulesBridge(s);
    CapsulesBridge(after);
    assert after.capsuleHashes == s.capsuleHashes + ProofLib.Filter((set_x: string) => !((set_x in s.capsuleHashes)), [sha256]);
    AddOneStr(s.capsuleHashes, sha256);
    forall c | c in after.capsules
      ensures |ProofLib.Filter((other: EncryptedCapsule) => (other.sha256 == c.sha256), after.capsules)| == 1
    {
      var p := (other: EncryptedCapsule) => (other.sha256 == c.sha256);
      ProofLib.FilterAppend(p, s.capsules, added);
      if c == added {
        ProofLib.FilterNone(p, s.capsules);
      } else {
        assert c in s.capsules;
        assert c.sha256 != sha256;
      }
    }
    forall c | c in s.capsules
      ensures findSyncCapsule(after.capsules, c.sha256) == c
    {
      FindSyncCapsuleAt(after.capsules, c);
    }
  }
}

lemma sealCapsule_ensures(s: SyncState, sha256: string)
  ensures (inv(s) ==> canSealCapsule(s, sha256) ==> alwaysDevicesAreUnique(sealCapsule(s, sha256)))
  ensures (inv(s) ==> canSealCapsule(s, sha256) ==> alwaysCapsulesAreValidAndAckedAfterPush(sealCapsule(s, sha256)))
  ensures (inv(s) ==> canSealCapsule(s, sha256) ==> stepRevokedDeviceStaysRevoked(s, sealCapsule(s, sha256)))
  ensures (inv(s) ==> canSealCapsule(s, sha256) ==> stepCapsulesImmutableAndMonotonic(s, sealCapsule(s, sha256)))
{
  if inv(s) && canSealCapsule(s, sha256) {
    AllDevicesAndCapsulesFindSelf(s);
    var after := sealCapsule(s, sha256);
    CapsulesBridge(s);
    CapsulesBridge(after);
    MapPreservesSyncCapsuleUniqueness(s, after);
  }
}

lemma pushCapsuleToRelay_ensures(s: SyncState, sha256: string, relayId: string)
  ensures (inv(s) ==> canPushCapsuleToRelay(s, sha256, relayId) ==> alwaysDevicesAreUnique(pushCapsuleToRelay(s, sha256, relayId)))
  ensures (inv(s) ==> canPushCapsuleToRelay(s, sha256, relayId) ==> alwaysCapsulesAreValidAndAckedAfterPush(pushCapsuleToRelay(s, sha256, relayId)))
  ensures (inv(s) ==> canPushCapsuleToRelay(s, sha256, relayId) ==> stepRevokedDeviceStaysRevoked(s, pushCapsuleToRelay(s, sha256, relayId)))
  ensures (inv(s) ==> canPushCapsuleToRelay(s, sha256, relayId) ==> stepCapsulesImmutableAndMonotonic(s, pushCapsuleToRelay(s, sha256, relayId)))
{
  if inv(s) && canPushCapsuleToRelay(s, sha256, relayId) {
    AllDevicesAndCapsulesFindSelf(s);
    var after := pushCapsuleToRelay(s, sha256, relayId);
    CapsulesBridge(s);
    CapsulesBridge(after);
    MapPreservesSyncCapsuleUniqueness(s, after);
    forall i | 0 <= i < |s.capsules|
      ensures s.capsules[i].sha256 == sha256 ==>
        (forall x :: x in after.capsules[i].relaysPushed <==> x in s.capsules[i].relaysPushed || x == relayId) &&
        |after.capsules[i].relaysPushed| > 0
    {
      if s.capsules[i].sha256 == sha256 {
        var c := s.capsules[i];
        assert after.capsules[i].relaysPushed == c.relaysPushed + ProofLib.Filter((set_x: string) => !((set_x in c.relaysPushed)), [relayId]);
        AddOneStr(c.relaysPushed, relayId);
        assert relayId in after.capsules[i].relaysPushed;
      }
    }
  }
}

lemma ackCapsuleFromRelay_ensures(s: SyncState, sha256: string, relayId: string)
  ensures (inv(s) ==> canAckCapsuleFromRelay(s, sha256, relayId) ==> alwaysDevicesAreUnique(ackCapsuleFromRelay(s, sha256, relayId)))
  ensures (inv(s) ==> canAckCapsuleFromRelay(s, sha256, relayId) ==> alwaysCapsulesAreValidAndAckedAfterPush(ackCapsuleFromRelay(s, sha256, relayId)))
  ensures (inv(s) ==> canAckCapsuleFromRelay(s, sha256, relayId) ==> stepRevokedDeviceStaysRevoked(s, ackCapsuleFromRelay(s, sha256, relayId)))
  ensures (inv(s) ==> canAckCapsuleFromRelay(s, sha256, relayId) ==> stepCapsulesImmutableAndMonotonic(s, ackCapsuleFromRelay(s, sha256, relayId)))
{
  if inv(s) && canAckCapsuleFromRelay(s, sha256, relayId) {
    AllDevicesAndCapsulesFindSelf(s);
    var after := ackCapsuleFromRelay(s, sha256, relayId);
    CapsulesBridge(s);
    CapsulesBridge(after);
    MapPreservesSyncCapsuleUniqueness(s, after);
    forall i | 0 <= i < |s.capsules|
      ensures s.capsules[i].sha256 == sha256 ==>
        (forall x :: x in after.capsules[i].relaysAcked <==> x in s.capsules[i].relaysAcked || x == relayId) &&
        |after.capsules[i].relaysAcked| > 0
    {
      if s.capsules[i].sha256 == sha256 {
        var c := s.capsules[i];
        assert after.capsules[i].relaysAcked == c.relaysAcked + ProofLib.Filter((set_x: string) => !((set_x in c.relaysAcked)), [relayId]);
        AddOneStr(c.relaysAcked, relayId);
        assert relayId in after.capsules[i].relaysAcked;
      }
    }
  }
}

lemma receivePeerCapsule_ensures(s: SyncState, sha256: string, authorDid: string, hlc: HlcStamp, ciphertextTag: string, relayId: string)
  ensures (inv(s) ==> canReceivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId) ==> alwaysDevicesAreUnique(receivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId)))
  ensures (inv(s) ==> canReceivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId) ==> alwaysCapsulesAreValidAndAckedAfterPush(receivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId)))
  ensures (inv(s) ==> canReceivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId) ==> stepRevokedDeviceStaysRevoked(s, receivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId)))
  ensures (inv(s) ==> canReceivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId) ==> stepCapsulesImmutableAndMonotonic(s, receivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId)))
{
  if inv(s) && canReceivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId) {
    AllDevicesAndCapsulesFindSelf(s);
    if !(sha256 in s.capsuleHashes) {
      var after := receivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId);
      var added := EncryptedCapsule(sha256, authorDid, hlc, ciphertextTag, CapsuleStage.RelayAcked, [relayId], [relayId]);
      CapsulesBridge(s);
      CapsulesBridge(after);
      assert after.capsuleHashes == s.capsuleHashes + ProofLib.Filter((set_x: string) => !((set_x in s.capsuleHashes)), [sha256]);
      AddOneStr(s.capsuleHashes, sha256);
      forall c | c in after.capsules
        ensures |ProofLib.Filter((other: EncryptedCapsule) => (other.sha256 == c.sha256), after.capsules)| == 1
      {
        var p := (other: EncryptedCapsule) => (other.sha256 == c.sha256);
        ProofLib.FilterAppend(p, s.capsules, added);
        if c == added {
          ProofLib.FilterNone(p, s.capsules);
        } else {
          assert c in s.capsules;
          assert c.sha256 != sha256;
        }
      }
      forall c | c in s.capsules
        ensures findSyncCapsule(after.capsules, c.sha256) == c
      {
        FindSyncCapsuleAt(after.capsules, c);
      }
    }
  }
}

lemma lawCapsuleMergeIsCommutative_ensures(left: seq<string>, right: seq<string>)
  ensures (lawCapsuleMergeIsCommutative(left, right) == true)
{
  MergeCapsuleSetsFilter(left, right);
  MergeCapsuleSetsFilter(right, left);
  UnionStrMember(left, right);
  UnionStrMember(right, left);
}

lemma lawCapsuleMergeIsAssociative_ensures(left: seq<string>, right: seq<string>, third: seq<string>)
  ensures (lawCapsuleMergeIsAssociative(left, right, third) == true)
{
  var lr := mergeCapsuleSets(left, right);
  var rt := mergeCapsuleSets(right, third);
  MergeCapsuleSetsFilter(left, right);
  MergeCapsuleSetsFilter(right, third);
  MergeCapsuleSetsFilter(lr, third);
  MergeCapsuleSetsFilter(left, rt);
  UnionStrMember(left, right);
  UnionStrMember(right, third);
  UnionStrMember(lr, third);
  UnionStrMember(left, rt);
}

lemma lawCapsuleMergeIsIdempotent_ensures(left: seq<string>)
  ensures (lawCapsuleMergeIsIdempotent(left) == true)
{
  MergeCapsuleSetsFilter(left, left);
  UnionStrMember(left, left);
}

lemma lawDuplicatePeerReceiveIsIdempotent_ensures(s: SyncState, sha256: string, authorDid: string, hlc: HlcStamp, ciphertextTag: string, relayId: string)
  ensures (lawDuplicatePeerReceiveIsIdempotent(s, sha256, authorDid, hlc, ciphertextTag, relayId) == true)
{
  if canReceivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId) {
    if !(sha256 in s.capsuleHashes) {
      var once := receivePeerCapsule(s, sha256, authorDid, hlc, ciphertextTag, relayId);
      assert once.capsuleHashes == s.capsuleHashes + ProofLib.Filter((set_x: string) => !((set_x in s.capsuleHashes)), [sha256]);
      AddOneStr(s.capsuleHashes, sha256);
      assert sha256 in once.capsuleHashes;
    }
  }
}
