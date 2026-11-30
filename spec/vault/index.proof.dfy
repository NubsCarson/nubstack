lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma DropOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in ProofLib.Filter((set_x: string) => !((set_x in [v])), xs) <==> x in xs && x != v
{
  forall x
    ensures x in ProofLib.Filter((set_x: string) => !((set_x in [v])), xs) <==> x in xs && x != v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in [v])), xs, x);
  }
}

lemma BlobsBridge(s: VaultState)
  ensures alwaysBlobsAreContentAddressed(s) <==>
    ((forall b :: b in s.blobs ==> b.sha256 != "" && b.byteSize >= 0 && b.mimeKind != "" && b.sha256 in s.blobHashes && |ProofLib.Filter((other: ContentBlob) => (other.sha256 == b.sha256), s.blobs)| == 1) &&
     (forall h :: h in s.blobHashes ==> exists b :: b in s.blobs && b.sha256 == h))
{}

lemma PeopleBridge(s: VaultState)
  ensures alwaysPeopleGraphHasNoCyclesOrOrphans(s) <==>
    (|ProofLib.Filter((set_x: string) => (set_x in s.retiredPeople), s.people)| == 0 &&
     (forall c :: c in s.identities ==> c.namespace != "" && c.handle != "" && c.personId in s.people) &&
     (forall e :: e in s.edges ==> e.relation != "" && e.fromPersonId != e.toPersonId && e.fromPersonId in s.people && e.toPersonId in s.people))
{}

lemma ItemsBridge(s: VaultState)
  ensures alwaysItemsReferenceValidVaultState(s) <==>
    ((forall it :: it in s.items ==>
       it.itemId != "" && it.threadId != "" && it.sourceId != "" && it.sourceSeq > 0 &&
       it.threadId in s.threads && it.itemId in s.ingestedKeys && it.sourceId in s.connectorSources &&
       lookup0_vault(s.cursors, it.sourceId, 0) >= it.sourceSeq &&
       (it.blobSha256 == "" || it.blobSha256 in s.blobHashes) &&
       (it.authorPersonId == "" || it.authorPersonId in s.people) &&
       |ProofLib.Filter((other: VaultItem) => (other.itemId == it.itemId), s.items)| == 1) &&
     (forall k :: k in s.ingestedKeys ==> exists it :: it in s.items && it.itemId == k))
{}

lemma MergeFiltersBridge(s: VaultState, sourcePersonId: string, targetPersonId: string, mappedEdges: seq<PersonEdge>)
  requires |mappedEdges| == |s.edges|
  requires forall i :: 0 <= i < |s.edges| ==> mappedEdges[i] == redirectEdgeEndpoints(s.edges[i], sourcePersonId, targetPersonId)
  ensures mergePerson(s, sourcePersonId, targetPersonId).people == ProofLib.Filter((set_x: string) => !((set_x in [sourcePersonId])), s.people)
  ensures mergePerson(s, sourcePersonId, targetPersonId).retiredPeople == s.retiredPeople + ProofLib.Filter((set_x: string) => !((set_x in s.retiredPeople)), [sourcePersonId])
  ensures mergePerson(s, sourcePersonId, targetPersonId).edges == ProofLib.Filter((e: PersonEdge) => (e.fromPersonId != e.toPersonId), mappedEdges)
{
  var raw := (var s_map := s.edges; seq(|s_map|, i_map requires 0 <= i_map < |s_map| => var e := s_map[i_map]; redirectEdgeEndpoints(e, sourcePersonId, targetPersonId)));
  assert raw == mappedEdges;
}

lemma putBlob_ensures(s: VaultState, sha256: string, byteSize: int, mimeKind: string)
  ensures (inv(s) ==> canPutBlob(s, sha256, byteSize, mimeKind) ==> alwaysBlobsAreContentAddressed(putBlob(s, sha256, byteSize, mimeKind)))
  ensures (inv(s) ==> canPutBlob(s, sha256, byteSize, mimeKind) ==> alwaysPeopleGraphHasNoCyclesOrOrphans(putBlob(s, sha256, byteSize, mimeKind)))
  ensures (inv(s) ==> canPutBlob(s, sha256, byteSize, mimeKind) ==> alwaysItemsReferenceValidVaultState(putBlob(s, sha256, byteSize, mimeKind)))
  ensures (inv(s) ==> canPutBlob(s, sha256, byteSize, mimeKind) ==> alwaysConnectorCursorsNonNegative(putBlob(s, sha256, byteSize, mimeKind)))
  ensures (inv(s) ==> canPutBlob(s, sha256, byteSize, mimeKind) ==> alwaysIngestionIsReadOnly(putBlob(s, sha256, byteSize, mimeKind)))
  ensures (inv(s) ==> canPutBlob(s, sha256, byteSize, mimeKind) ==> stepRetiredPeopleStayRetired(s, putBlob(s, sha256, byteSize, mimeKind)))
  ensures (inv(s) ==> canPutBlob(s, sha256, byteSize, mimeKind) ==> stepCursorsNeverRegress(s, putBlob(s, sha256, byteSize, mimeKind)))
{
  if inv(s) && canPutBlob(s, sha256, byteSize, mimeKind) && !(sha256 in s.blobHashes) {
    var after := putBlob(s, sha256, byteSize, mimeKind);
    var added := ContentBlob(sha256, byteSize, mimeKind);
    BlobsBridge(s);
    BlobsBridge(after);
    assert after.blobHashes == s.blobHashes + ProofLib.Filter((set_x: string) => !((set_x in s.blobHashes)), [sha256]);
    AddOneStr(s.blobHashes, sha256);
    forall b | b in after.blobs
      ensures |ProofLib.Filter((other: ContentBlob) => (other.sha256 == b.sha256), after.blobs)| == 1
    {
      var p := (other: ContentBlob) => (other.sha256 == b.sha256);
      ProofLib.FilterAppend(p, s.blobs, added);
      if b == added {
        ProofLib.FilterNone(p, s.blobs);
      } else {
        assert b in s.blobs;
        assert b.sha256 != sha256;
      }
    }
  }
}

lemma lawDuplicateBlobPutIsIdempotent_ensures(s: VaultState, sha256: string, byteSize: int, mimeKind: string)
  ensures (lawDuplicateBlobPutIsIdempotent(s, sha256, byteSize, mimeKind) == true)
{
  if canPutBlob(s, sha256, byteSize, mimeKind) && !(sha256 in s.blobHashes) {
    var once := putBlob(s, sha256, byteSize, mimeKind);
    assert once.blobHashes == s.blobHashes + ProofLib.Filter((set_x: string) => !((set_x in s.blobHashes)), [sha256]);
    AddOneStr(s.blobHashes, sha256);
    assert sha256 in once.blobHashes;
  }
}

lemma addPerson_ensures(s: VaultState, personId: string)
  ensures (inv(s) ==> canAddPerson(s, personId) ==> alwaysBlobsAreContentAddressed(addPerson(s, personId)))
  ensures (inv(s) ==> canAddPerson(s, personId) ==> alwaysPeopleGraphHasNoCyclesOrOrphans(addPerson(s, personId)))
  ensures (inv(s) ==> canAddPerson(s, personId) ==> alwaysItemsReferenceValidVaultState(addPerson(s, personId)))
  ensures (inv(s) ==> canAddPerson(s, personId) ==> alwaysConnectorCursorsNonNegative(addPerson(s, personId)))
  ensures (inv(s) ==> canAddPerson(s, personId) ==> alwaysIngestionIsReadOnly(addPerson(s, personId)))
  ensures (inv(s) ==> canAddPerson(s, personId) ==> stepRetiredPeopleStayRetired(s, addPerson(s, personId)))
  ensures (inv(s) ==> canAddPerson(s, personId) ==> stepCursorsNeverRegress(s, addPerson(s, personId)))
{
  if inv(s) && canAddPerson(s, personId) {
    var after := addPerson(s, personId);
    PeopleBridge(s);
    PeopleBridge(after);
    assert after.people == s.people + ProofLib.Filter((set_x: string) => !((set_x in s.people)), [personId]);
    AddOneStr(s.people, personId);
    ProofLib.FilterNone((set_x: string) => (set_x in s.retiredPeople), s.people);
    ProofLib.FilterNone((set_x: string) => (set_x in after.retiredPeople), after.people);
  }
}

lemma mergePerson_ensures(s: VaultState, sourcePersonId: string, targetPersonId: string)
  ensures (inv(s) ==> canMergePerson(s, sourcePersonId, targetPersonId) ==> alwaysBlobsAreContentAddressed(mergePerson(s, sourcePersonId, targetPersonId)))
  ensures (inv(s) ==> canMergePerson(s, sourcePersonId, targetPersonId) ==> alwaysPeopleGraphHasNoCyclesOrOrphans(mergePerson(s, sourcePersonId, targetPersonId)))
  ensures (inv(s) ==> canMergePerson(s, sourcePersonId, targetPersonId) ==> alwaysItemsReferenceValidVaultState(mergePerson(s, sourcePersonId, targetPersonId)))
  ensures (inv(s) ==> canMergePerson(s, sourcePersonId, targetPersonId) ==> alwaysConnectorCursorsNonNegative(mergePerson(s, sourcePersonId, targetPersonId)))
  ensures (inv(s) ==> canMergePerson(s, sourcePersonId, targetPersonId) ==> alwaysIngestionIsReadOnly(mergePerson(s, sourcePersonId, targetPersonId)))
  ensures (inv(s) ==> canMergePerson(s, sourcePersonId, targetPersonId) ==> stepRetiredPeopleStayRetired(s, mergePerson(s, sourcePersonId, targetPersonId)))
  ensures (inv(s) ==> canMergePerson(s, sourcePersonId, targetPersonId) ==> stepCursorsNeverRegress(s, mergePerson(s, sourcePersonId, targetPersonId)))
{
  if inv(s) && canMergePerson(s, sourcePersonId, targetPersonId) {
    var after := mergePerson(s, sourcePersonId, targetPersonId);
    var mappedEdges := seq(|s.edges|, i_map requires 0 <= i_map < |s.edges| => var e := s.edges[i_map]; redirectEdgeEndpoints(e, sourcePersonId, targetPersonId));
    PeopleBridge(s);
    PeopleBridge(after);
    ItemsBridge(s);
    ItemsBridge(after);
    MergeFiltersBridge(s, sourcePersonId, targetPersonId, mappedEdges);
    DropOneStr(s.people, sourcePersonId);
    AddOneStr(s.retiredPeople, sourcePersonId);
    ProofLib.FilterNone((set_x: string) => (set_x in s.retiredPeople), s.people);
    forall i | 0 <= i < |after.people|
      ensures !(after.people[i] in after.retiredPeople)
    {
      assert after.people[i] in after.people;
      assert after.people[i] in s.people && after.people[i] != sourcePersonId;
      var j :| 0 <= j < |s.people| && s.people[j] == after.people[i];
      assert !(s.people[j] in s.retiredPeople);
    }
    ProofLib.FilterNone((set_x: string) => (set_x in after.retiredPeople), after.people);
    forall i | 0 <= i < |s.identities|
      ensures after.identities[i].namespace != "" && after.identities[i].handle != "" && after.identities[i].personId in after.people
    {
      assert s.identities[i] in s.identities;
    }
    forall e | e in after.edges
      ensures e.relation != "" && e.fromPersonId != e.toPersonId && e.fromPersonId in after.people && e.toPersonId in after.people
    {
      ProofLib.FilterMember((e: PersonEdge) => (e.fromPersonId != e.toPersonId), mappedEdges, e);
      assert e in mappedEdges;
      var i :| 0 <= i < |s.edges| && mappedEdges[i] == e;
      assert s.edges[i] in s.edges;
    }
    forall i | 0 <= i < |s.items|
      ensures |ProofLib.Filter((other: VaultItem) => (other.itemId == after.items[i].itemId), after.items)| == 1
    {
      var p := (other: VaultItem) => (other.itemId == s.items[i].itemId);
      ProofLib.FilterLengthPointwise(p, p, s.items, after.items);
      assert s.items[i] in s.items;
    }
    forall k | k in after.ingestedKeys
      ensures exists it :: it in after.items && it.itemId == k
    {
      assert k in s.ingestedKeys;
      var orig :| orig in s.items && orig.itemId == k;
      var idx :| 0 <= idx < |s.items| && s.items[idx] == orig;
      assert after.items[idx] in after.items && after.items[idx].itemId == k;
    }
  }
}

lemma ingestItem_ensures(s: VaultState, itemId: string, threadId: string, space: VaultSpace, kind: ItemKind, sourceId: string, sourceSeq: int, blobSha256: string, authorPersonId: string)
  ensures (inv(s) ==> canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) ==> alwaysBlobsAreContentAddressed(ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)))
  ensures (inv(s) ==> canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) ==> alwaysPeopleGraphHasNoCyclesOrOrphans(ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)))
  ensures (inv(s) ==> canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) ==> alwaysItemsReferenceValidVaultState(ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)))
  ensures (inv(s) ==> canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) ==> alwaysConnectorCursorsNonNegative(ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)))
  ensures (inv(s) ==> canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) ==> alwaysIngestionIsReadOnly(ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)))
  ensures (inv(s) ==> canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) ==> stepRetiredPeopleStayRetired(s, ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)))
  ensures (inv(s) ==> canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) ==> stepCursorsNeverRegress(s, ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)))
{
  if inv(s) && canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) && !(itemId in s.ingestedKeys) {
    var after := ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId);
    var added := VaultItem(itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId);
    ItemsBridge(s);
    ItemsBridge(after);
    assert after.threads == s.threads + ProofLib.Filter((set_x: string) => !((set_x in s.threads)), [threadId]);
    assert after.ingestedKeys == s.ingestedKeys + ProofLib.Filter((set_x: string) => !((set_x in s.ingestedKeys)), [itemId]);
    assert after.connectorSources == s.connectorSources + ProofLib.Filter((set_x: string) => !((set_x in s.connectorSources)), [sourceId]);
    AddOneStr(s.threads, threadId);
    AddOneStr(s.ingestedKeys, itemId);
    AddOneStr(s.connectorSources, sourceId);
    forall it | it in after.items
      ensures |ProofLib.Filter((other: VaultItem) => (other.itemId == it.itemId), after.items)| == 1
    {
      var p := (other: VaultItem) => (other.itemId == it.itemId);
      ProofLib.FilterAppend(p, s.items, added);
      if it == added {
        ProofLib.FilterNone(p, s.items);
      } else {
        assert it in s.items;
        assert it.itemId != itemId;
      }
    }
  }
}

lemma advanceCursor_ensures(s: VaultState, sourceId: string, nextSeq: int)
  ensures (inv(s) ==> canAdvanceCursor(s, sourceId, nextSeq) ==> alwaysBlobsAreContentAddressed(advanceCursor(s, sourceId, nextSeq)))
  ensures (inv(s) ==> canAdvanceCursor(s, sourceId, nextSeq) ==> alwaysPeopleGraphHasNoCyclesOrOrphans(advanceCursor(s, sourceId, nextSeq)))
  ensures (inv(s) ==> canAdvanceCursor(s, sourceId, nextSeq) ==> alwaysItemsReferenceValidVaultState(advanceCursor(s, sourceId, nextSeq)))
  ensures (inv(s) ==> canAdvanceCursor(s, sourceId, nextSeq) ==> alwaysConnectorCursorsNonNegative(advanceCursor(s, sourceId, nextSeq)))
  ensures (inv(s) ==> canAdvanceCursor(s, sourceId, nextSeq) ==> alwaysIngestionIsReadOnly(advanceCursor(s, sourceId, nextSeq)))
  ensures (inv(s) ==> canAdvanceCursor(s, sourceId, nextSeq) ==> stepRetiredPeopleStayRetired(s, advanceCursor(s, sourceId, nextSeq)))
  ensures (inv(s) ==> canAdvanceCursor(s, sourceId, nextSeq) ==> stepCursorsNeverRegress(s, advanceCursor(s, sourceId, nextSeq)))
{
  if inv(s) && canAdvanceCursor(s, sourceId, nextSeq) {
    var after := advanceCursor(s, sourceId, nextSeq);
    assert after.connectorSources == s.connectorSources + ProofLib.Filter((set_x: string) => !((set_x in s.connectorSources)), [sourceId]);
    AddOneStr(s.connectorSources, sourceId);
  }
}

lemma lawDuplicateIngestIsIdempotent_ensures(s: VaultState, itemId: string, threadId: string, space: VaultSpace, kind: ItemKind, sourceId: string, sourceSeq: int, blobSha256: string, authorPersonId: string)
  ensures (lawDuplicateIngestIsIdempotent(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) == true)
{
  if canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) && !(itemId in s.ingestedKeys) {
    var once := ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId);
    assert once.ingestedKeys == s.ingestedKeys + ProofLib.Filter((set_x: string) => !((set_x in s.ingestedKeys)), [itemId]);
    AddOneStr(s.ingestedKeys, itemId);
    assert itemId in once.ingestedKeys;
  }
}
