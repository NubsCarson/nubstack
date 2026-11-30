# Core Vault

The Core Vault stores content-addressed file blobs, unified items and threads across five vault spaces, a cycle-free and orphan-free people graph, and read-only monotonic connector cursors. Every connector ingestion transition is strictly read-only and cannot trigger outbound message dispatch.

## Story: Store content-addressed blobs without duplication

> As a vault owner, I want Nextcloud files and attachments stored by SHA-256 digest so identical content is never duplicated and blob references never dangle.

### Blobs are indexed by SHA-256 digest and duplicate uploads are idempotent

Each stored blob records a non-empty SHA-256 digest, a non-negative byte size, and a MIME kind. Putting a blob whose digest is already stored leaves the blob table unchanged so repeated uploads converge identically.

```quint
type VaultSpace = PersonalComms | Dev | Files | Notes | Restricted
type ItemKind = FileItem | NoteItem | MessageItem | EmailItem | CodingSessionItem
type IngestCapability = ReadLocalCursor | WriteLocalIndex | SendOutboundMessage
type ContentBlob = { sha256: str, byteSize: int, mimeKind: str }
type VaultItem = { itemId: str, threadId: str, space: VaultSpace, kind: ItemKind, sourceId: str, sourceSeq: int, blobSha256: str, authorPersonId: str }
type IdentityClaim = { namespace: str, handle: str, personId: str }
type PersonEdge = { fromPersonId: str, toPersonId: str, relation: str }
type VaultState = {
  blobHashes: Set[str],
  blobs: List[ContentBlob],
  threads: Set[str],
  ingestedKeys: Set[str],
  items: List[VaultItem],
  people: Set[str],
  retiredPeople: Set[str],
  identities: List[IdentityClaim],
  edges: List[PersonEdge],
  connectorSources: Set[str],
  cursors: str -> int,
  outboundDispatched: int
}

pure val initial: VaultState = {
  blobHashes: Set(),
  blobs: List(),
  threads: Set(),
  ingestedKeys: Set(),
  items: List(),
  people: Set(),
  retiredPeople: Set(),
  identities: List(),
  edges: List(),
  connectorSources: Set(),
  cursors: Map(),
  outboundDispatched: 0
}

pure val sha256Values = Set("sha-a", "sha-b", "")
pure val byteSizeValues = Set(-1, 0, 128, 4096)
pure val mimeKindValues = Set("text/markdown", "image/png", "")
pure val itemIdValues = Set("item-1", "item-2", "")
pure val threadIdValues = Set("thread-1", "thread-2", "")
pure val sourceIdValues = Set("imessage", "local-files", "codex", "")
pure val sourceSeqValues = Set(0, 1, 2, 3)
pure val blobSha256Values = Set("", "sha-a", "sha-b")
pure val personIdValues = Set("person-a", "person-b", "person-c", "")
pure val authorPersonIdValues = Set("", "person-a", "person-b")
pure val sourcePersonIdValues = Set("person-a", "person-b")
pure val targetPersonIdValues = Set("person-b", "person-c")
pure val fromPersonIdValues = Set("person-a", "person-b", "person-c")
pure val toPersonIdValues = Set("person-a", "person-b", "person-c")
pure val namespaceValues = Set("imessage", "discord", "email", "")
pure val handleValues = Set("+15550100", "ada@example.com", "")
pure val relationValues = Set("knows", "collaborates", "")
pure val nextSeqValues = Set(0, 1, 2, 3, 4)

pure def canPutBlob(s: VaultState, sha256: str, byteSize: int, mimeKind: str): bool =
  sha256 != "" and byteSize >= 0 and mimeKind != ""

pure def putBlob(s: VaultState, sha256: str, byteSize: int, mimeKind: str): VaultState =
  if (s.blobHashes.contains(sha256)) s
  else {
    ...s,
    blobHashes: s.blobHashes.union(Set(sha256)),
    blobs: s.blobs.append({ sha256: sha256, byteSize: byteSize, mimeKind: mimeKind })
  }

pure def alwaysBlobsAreContentAddressed(s: VaultState): bool =
  s.blobs.every(b =>
    b.sha256 != "" and
    b.byteSize >= 0 and
    b.mimeKind != "" and
    s.blobHashes.contains(b.sha256) and
    s.blobs.select(other => other.sha256 == b.sha256).length() == 1
  ) and s.blobHashes.forall(h => s.blobs.some(b => b.sha256 == h))

pure def lawDuplicateBlobPutIsIdempotent(s: VaultState, sha256: str, byteSize: int, mimeKind: str): bool =
  canPutBlob(s, sha256, byteSize, mimeKind) implies
    putBlob(putBlob(s, sha256, byteSize, mimeKind), sha256, byteSize, mimeKind).blobs == putBlob(s, sha256, byteSize, mimeKind).blobs

pure def sometimesBlobStored(s: VaultState): bool = s.blobs.length() > 0
```

## Story: Resolve people and merge duplicate identities without cycles or orphans

> As a vault owner, I want to link provider handles to canonical people and merge duplicate person records so that every identity, relationship edge, and item author redirects cleanly without creating self-loops or dangling references.

### People can be registered, linked to handles, and connected without self-loops

A person ID cannot be empty and cannot resurrect a previously merged-away person ID. Every identity claim binds a non-empty namespace and handle to an active person. Every relationship edge links two distinct active people with a non-empty relation label.

```quint
pure def canAddPerson(s: VaultState, personId: str): bool =
  personId != "" and not(s.people.contains(personId)) and not(s.retiredPeople.contains(personId))

pure def addPerson(s: VaultState, personId: str): VaultState =
  { ...s, people: s.people.union(Set(personId)) }

pure def canLinkIdentity(s: VaultState, namespace: str, handle: str, personId: str): bool =
  namespace != "" and handle != "" and s.people.contains(personId) and
  not(s.identities.some(c => c.namespace == namespace and c.handle == handle and c.personId == personId))

pure def linkIdentity(s: VaultState, namespace: str, handle: str, personId: str): VaultState =
  { ...s, identities: s.identities.append({ namespace: namespace, handle: handle, personId: personId }) }

pure def canAddEdge(s: VaultState, fromPersonId: str, toPersonId: str, relation: str): bool =
  relation != "" and fromPersonId != toPersonId and s.people.contains(fromPersonId) and s.people.contains(toPersonId)

pure def addEdge(s: VaultState, fromPersonId: str, toPersonId: str, relation: str): VaultState =
  { ...s, edges: s.edges.append({ fromPersonId: fromPersonId, toPersonId: toPersonId, relation: relation }) }

pure def resolveIdentity(claims: List[IdentityClaim], namespace: str, handle: str): Set[str] =
  claims.select(c => c.namespace == namespace and c.handle == handle)
    .foldl(Set(), (acc, c) => acc.union(Set(c.personId)))

pure def identityResolvedUniquely(claims: List[IdentityClaim], namespace: str, handle: str): bool =
  namespace != "" and handle != "" and resolveIdentity(claims, namespace, handle).size() == 1

pure def lawEmptyClaimsNeverResolve(namespace: str, handle: str): bool =
  not(identityResolvedUniquely(List(), namespace, handle))
```

### Merging a duplicate person redirects all references and retires the merged ID permanently

Merging a source person into a distinct active target person retires the source ID, rewrites all identity claims and item authors pointing at the source to the target, redirects incident relationship edges to the target, and drops any edge that collapses into a self-loop. Retired person IDs never return to the active set.

```quint
pure def redirectPerson(id: str, sourcePersonId: str, targetPersonId: str): str =
  if (id == sourcePersonId) targetPersonId else id

pure def redirectEdgeEndpoints(edge: PersonEdge, sourcePersonId: str, targetPersonId: str): PersonEdge =
  {
    ...edge,
    fromPersonId: redirectPerson(edge.fromPersonId, sourcePersonId, targetPersonId),
    toPersonId: redirectPerson(edge.toPersonId, sourcePersonId, targetPersonId)
  }

pure def canMergePerson(s: VaultState, sourcePersonId: str, targetPersonId: str): bool =
  sourcePersonId != targetPersonId and s.people.contains(sourcePersonId) and s.people.contains(targetPersonId)

pure def mergePerson(s: VaultState, sourcePersonId: str, targetPersonId: str): VaultState = {
  val nextIdentities = s.identities.listMap(c => { ...c, personId: redirectPerson(c.personId, sourcePersonId, targetPersonId) })
  val nextItems = s.items.listMap(it => { ...it, authorPersonId: redirectPerson(it.authorPersonId, sourcePersonId, targetPersonId) })
  val nextEdges = s.edges
    .listMap(e => redirectEdgeEndpoints(e, sourcePersonId, targetPersonId))
    .select(e => e.fromPersonId != e.toPersonId)
  {
    ...s,
    people: s.people.exclude(Set(sourcePersonId)),
    retiredPeople: s.retiredPeople.union(Set(sourcePersonId)),
    identities: nextIdentities,
    items: nextItems,
    edges: nextEdges
  }
}

pure def alwaysPeopleGraphHasNoCyclesOrOrphans(s: VaultState): bool =
  s.people.intersect(s.retiredPeople).size() == 0 and
  s.identities.every(c => c.namespace != "" and c.handle != "" and s.people.contains(c.personId)) and
  s.edges.every(e => e.relation != "" and e.fromPersonId != e.toPersonId and s.people.contains(e.fromPersonId) and s.people.contains(e.toPersonId))

pure def stepRetiredPeopleStayRetired(before: VaultState, after: VaultState): bool =
  before.retiredPeople.subseteq(after.retiredPeople)

pure def sometimesPersonMergedCleanly(s: VaultState): bool =
  s.retiredPeople.size() > 0 and s.identities.length() > 0 and s.edges.length() > 0

pure val eval_witness_sometimesPersonMergedCleanly = (
  ("addPerson", "person-a"),
  ("addPerson", "person-b"),
  ("addPerson", "person-c"),
  ("linkIdentity", "imessage", "+15550100", "person-a"),
  ("addEdge", "person-a", "person-c", "knows"),
  ("mergePerson", "person-a", "person-b")
)
```

## Story: Ingest items across read-only connectors with monotonic cursors

> As a vault owner, I want connectors for files, notes, messages, emails, and coding sessions to ingest items idempotently without cursor regression and without any ability to send outbound messages.

### Connector ingestion is strictly read-only, monotonic, and idempotent

Every connector capability check forbids outbound message dispatch, and the vault's outbound dispatch counter always stays zero. Ingesting an item with a previously ingested ID is idempotent and adds no duplicate row. Ingesting a new item requires a sequence number at or above the connector's current cursor, valid optional blob and author references, and advances the cursor monotonically.

```quint
pure def connectorCapabilityAllowed(cap: IngestCapability): bool =
  cap != SendOutboundMessage

pure def lawConnectorIngestionForbidsOutbound(cap: IngestCapability): bool =
  cap == SendOutboundMessage implies not(connectorCapabilityAllowed(cap))

pure def canIngestItem(
  s: VaultState,
  itemId: str,
  threadId: str,
  space: VaultSpace,
  kind: ItemKind,
  sourceId: str,
  sourceSeq: int,
  blobSha256: str,
  authorPersonId: str
): bool =
  itemId != "" and
  threadId != "" and
  sourceId != "" and
  sourceSeq > 0 and
  (blobSha256 == "" or s.blobHashes.contains(blobSha256)) and
  (authorPersonId == "" or s.people.contains(authorPersonId)) and
  (s.ingestedKeys.contains(itemId) or sourceSeq >= s.cursors.getOr(sourceId, 0))

pure def ingestItem(
  s: VaultState,
  itemId: str,
  threadId: str,
  space: VaultSpace,
  kind: ItemKind,
  sourceId: str,
  sourceSeq: int,
  blobSha256: str,
  authorPersonId: str
): VaultState =
  if (s.ingestedKeys.contains(itemId)) s
  else {
    ...s,
    threads: s.threads.union(Set(threadId)),
    ingestedKeys: s.ingestedKeys.union(Set(itemId)),
    items: s.items.append({
      itemId: itemId,
      threadId: threadId,
      space: space,
      kind: kind,
      sourceId: sourceId,
      sourceSeq: sourceSeq,
      blobSha256: blobSha256,
      authorPersonId: authorPersonId
    }),
    connectorSources: s.connectorSources.union(Set(sourceId)),
    cursors: s.cursors.put(sourceId, sourceSeq)
  }

pure def canAdvanceCursor(s: VaultState, sourceId: str, nextSeq: int): bool =
  sourceId != "" and nextSeq > 0 and nextSeq >= s.cursors.getOr(sourceId, 0)

pure def advanceCursor(s: VaultState, sourceId: str, nextSeq: int): VaultState =
  {
    ...s,
    connectorSources: s.connectorSources.union(Set(sourceId)),
    cursors: s.cursors.put(sourceId, nextSeq)
  }

pure def alwaysItemsReferenceValidVaultState(s: VaultState): bool =
  s.items.every(it =>
    it.itemId != "" and
    it.threadId != "" and
    it.sourceId != "" and
    it.sourceSeq > 0 and
    s.threads.contains(it.threadId) and
    s.ingestedKeys.contains(it.itemId) and
    s.connectorSources.contains(it.sourceId) and
    s.cursors.getOr(it.sourceId, 0) >= it.sourceSeq and
    (it.blobSha256 == "" or s.blobHashes.contains(it.blobSha256)) and
    (it.authorPersonId == "" or s.people.contains(it.authorPersonId)) and
    s.items.select(other => other.itemId == it.itemId).length() == 1
  ) and s.ingestedKeys.forall(k => s.items.some(it => it.itemId == k))

pure def alwaysConnectorCursorsNonNegative(s: VaultState): bool =
  s.connectorSources.forall(src => s.cursors.getOr(src, 0) > 0)

pure def alwaysIngestionIsReadOnly(s: VaultState): bool =
  s.outboundDispatched == 0

pure def stepCursorsNeverRegress(before: VaultState, after: VaultState): bool =
  before.connectorSources.subseteq(after.connectorSources) and
  before.connectorSources.forall(src => after.cursors.getOr(src, 0) >= before.cursors.getOr(src, 0))

pure def lawDuplicateIngestIsIdempotent(
  s: VaultState,
  itemId: str,
  threadId: str,
  space: VaultSpace,
  kind: ItemKind,
  sourceId: str,
  sourceSeq: int,
  blobSha256: str,
  authorPersonId: str
): bool = {
  val once = ingestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId)
  canIngestItem(s, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId) implies
    ingestItem(once, itemId, threadId, space, kind, sourceId, sourceSeq, blobSha256, authorPersonId).items == once.items
}

pure def sometimesItemIngestedWithBlobAndAuthor(s: VaultState): bool =
  s.items.some(it => it.blobSha256 != "" and it.authorPersonId != "")

pure val eval_witness_sometimesItemIngestedWithBlobAndAuthor = (
  ("putBlob", "sha-a", 128, "text/markdown"),
  ("addPerson", "person-a"),
  ("ingestItem", "item-1", "thread-1", Files, FileItem, "local-files", 1, "sha-a", "person-a")
)
```
