# Zero-Trust Policy & Firewall

The Policy Firewall governs how agents and external clients read from Nub Stack across three user-selectable security postures (`OpenVault`, `Compartments`, and `Paranoid`), enforces capability grant lifecycles with immediate revocation and monotonic expiration, guarantees confidentiality of raw credentials and master keys via `Secret...` non-interference types, and records every authorized query in an append-only audit log.

## Story: Protect credentials and enforce three vault security postures

> As a vault owner, I want to choose between OpenVault, Compartments, and Paranoid postures while knowing raw OAuth tokens, passwords, and encryption keys can never reach agent responses, audit logs, or UI state.

### Secret credentials and master keys never cross into public state, logs, or responses

`SecretCredential` and `SecretMasterKey` reside exclusively inside `SecretKeyring`. No transition, guard, helper, query response, or audit entry ever reads or declassifies raw secret bytes. Paranoid posture requires at-rest encryption backed by a configured master key ID.

```quint
type VaultPosture = OpenVault | Compartments | Paranoid
type PolicySpace = SpacePersonalComms | SpaceDev | SpaceFiles | SpaceNotes | SpaceRestricted
type Sensitivity = PublicLevel | StandardLevel | PersonalLevel | RestrictedLevel
type GrantStatus = GrantPending | GrantApproved | GrantActive | GrantRevoked | GrantExpired

type SecretCredential = str
type SecretMasterKey = str
type SecretCredentials = List[SecretCredential]
type SecretKeyring = { masterKey: SecretMasterKey, credentials: SecretCredentials }

type AccessGrant = {
  grantId: str,
  actorId: str,
  trustedAgent: bool,
  allowedSpaces: Set[PolicySpace],
  allowedSources: Set[str],
  maxSensitivity: Sensitivity,
  restrictedElevated: bool,
  expiresAt: int,
  status: GrantStatus
}

type QueryCandidate = {
  itemId: str,
  space: PolicySpace,
  sourceId: str,
  sensitivity: Sensitivity
}

type AuditRecord = {
  seq: int,
  grantId: str,
  actorId: str,
  queryHash: str,
  deliveredCount: int,
  timestamp: int
}

type PolicyState = {
  posture: VaultPosture,
  encryptionAtRest: bool,
  masterKeyId: str,
  credentialIds: Set[str],
  keyring: SecretKeyring,
  clock: int,
  grantIds: Set[str],
  grants: List[AccessGrant],
  auditLog: List[AuditRecord],
  lastDeliveredItemIds: List[str]
}

pure val emptySecretKeyring: SecretKeyring = { masterKey: "", credentials: List() }

pure val initial: PolicyState = {
  posture: Compartments,
  encryptionAtRest: false,
  masterKeyId: "",
  credentialIds: Set(),
  keyring: emptySecretKeyring,
  clock: 1,
  grantIds: Set(),
  grants: List(),
  auditLog: List(),
  lastDeliveredItemIds: List()
}

pure val emptyAuditRecord: AuditRecord = {
  seq: 0,
  grantId: "",
  actorId: "",
  queryHash: "",
  deliveredCount: 0,
  timestamp: 0
}

pure val emptyGrant: AccessGrant = {
  grantId: "",
  actorId: "",
  trustedAgent: false,
  allowedSpaces: Set(),
  allowedSources: Set(),
  maxSensitivity: PublicLevel,
  restrictedElevated: false,
  expiresAt: 0,
  status: GrantRevoked
}

pure val credIdValues = Set("oauth-gmail", "imap-pass", "")
pure val secretTokenValues = Set("tok-alpha", "tok-beta")
pure val keyIdValues = Set("mk-1", "mk-2", "")
pure val secretKeyValues = Set("aes-key-1", "aes-key-2")
pure val grantIdValues = Set("grant-1", "grant-2", "")
pure val actorIdValues = Set("eliza", "codex", "claude-code", "")
pure val allowedSpacesValues = Set(
  Set(SpaceDev, SpaceFiles),
  Set(SpacePersonalComms, SpaceNotes),
  Set(SpaceRestricted, SpaceFiles),
  Set()
)
pure val allowedSourcesValues = Set(Set("local-files", "codex"), Set("imessage", "local-files"), Set())
pure val expiresAtValues = Set(0, 2, 4, 6)
pure val nextClockValues = Set(1, 2, 3, 5)
pure val queryHashValues = Set("q-1", "q-2", "")
pure val candidatesValues = Set(
  List(),
  List(
    { itemId: "i-dev", space: SpaceDev, sourceId: "codex", sensitivity: StandardLevel },
    { itemId: "i-comms", space: SpacePersonalComms, sourceId: "imessage", sensitivity: PersonalLevel },
    { itemId: "i-secret", space: SpaceRestricted, sourceId: "local-files", sensitivity: RestrictedLevel }
  )
)
pure val candidateValues = Set(
  { itemId: "i-dev", space: SpaceDev, sourceId: "codex", sensitivity: StandardLevel },
  { itemId: "i-comms", space: SpacePersonalComms, sourceId: "imessage", sensitivity: PersonalLevel },
  { itemId: "i-secret", space: SpaceRestricted, sourceId: "local-files", sensitivity: RestrictedLevel }
)
pure val grantValues = Set(
  { grantId: "grant-1", actorId: "eliza", trustedAgent: true, allowedSpaces: Set(SpaceDev), allowedSources: Set("codex"), maxSensitivity: PersonalLevel, restrictedElevated: false, expiresAt: 5, status: GrantActive },
  { grantId: "grant-2", actorId: "codex", trustedAgent: false, allowedSpaces: Set(SpacePersonalComms), allowedSources: Set("imessage"), maxSensitivity: PersonalLevel, restrictedElevated: false, expiresAt: 5, status: GrantActive },
  { grantId: "grant-3", actorId: "eliza", trustedAgent: true, allowedSpaces: Set(SpaceRestricted), allowedSources: Set("local-files"), maxSensitivity: RestrictedLevel, restrictedElevated: true, expiresAt: 5, status: GrantActive },
  { grantId: "grant-4", actorId: "codex", trustedAgent: true, allowedSpaces: Set(SpaceDev), allowedSources: Set("codex"), maxSensitivity: StandardLevel, restrictedElevated: false, expiresAt: 5, status: GrantRevoked }
)

pure def sensitivityRank(level: Sensitivity): int =
  if (level == PublicLevel) 0
  else if (level == StandardLevel) 1
  else if (level == PersonalLevel) 2
  else 3

pure def sensitivityWithin(itemLevel: Sensitivity, maxLevel: Sensitivity): bool =
  sensitivityRank(itemLevel) <= sensitivityRank(maxLevel)

pure def canConfigureMasterKey(s: PolicyState, keyId: str): bool =
  keyId != ""

pure def configureMasterKey(s: PolicyState, keyId: str, secretKey: SecretMasterKey): PolicyState =
  {
    ...s,
    encryptionAtRest: true,
    masterKeyId: keyId,
    keyring: { ...s.keyring, masterKey: secretKey }
  }

pure def canStoreCredential(s: PolicyState, credId: str): bool =
  credId != "" and not(s.credentialIds.contains(credId))

pure def storeCredential(s: PolicyState, credId: str, secretToken: SecretCredential): PolicyState =
  {
    ...s,
    credentialIds: s.credentialIds.union(Set(credId)),
    keyring: { ...s.keyring, credentials: s.keyring.credentials.append(secretToken) }
  }

pure def canSetPosture(s: PolicyState, nextPosture: VaultPosture): bool =
  nextPosture != Paranoid or (s.encryptionAtRest and s.masterKeyId != "")

pure def setPosture(s: PolicyState, nextPosture: VaultPosture): PolicyState =
  { ...s, posture: nextPosture }

pure def alwaysParanoidRequiresAtRestEncryption(s: PolicyState): bool =
  s.posture == Paranoid implies (s.encryptionAtRest and s.masterKeyId != "")

pure def alwaysEncryptionBackedByMasterKey(s: PolicyState): bool =
  s.encryptionAtRest implies s.masterKeyId != ""
```

## Story: Manage capability grant lifecycle with immediate revocation and expiration

> As a vault owner, I want every agent grant to progress explicitly from Pending through Approved to Active, and to stop working immediately when revoked or expired.

### Grants transition monotonically to Active and terminate permanently when revoked or expired

A grant starts as `Pending` with a future expiration timestamp. Only a `Pending` grant can be `Approved`; only an unexpired `Approved` grant can become `Active`. Revocation terminates a `Pending`, `Approved`, or `Active` grant immediately. Advancing the vault clock monotonically marks every non-revoked grant whose expiration has arrived as `Expired`. Neither `Revoked` nor `Expired` grants ever reactivate.

```quint
pure def findGrant(grants: List[AccessGrant], grantId: str): AccessGrant =
  grants.select(g => g.grantId == grantId).nthOr(0, emptyGrant)

pure def canRequestGrant(
  s: PolicyState,
  grantId: str,
  actorId: str,
  trustedAgent: bool,
  allowedSpaces: Set[PolicySpace],
  allowedSources: Set[str],
  maxSensitivity: Sensitivity,
  restrictedElevated: bool,
  expiresAt: int
): bool =
  grantId != "" and actorId != "" and not(s.grantIds.contains(grantId)) and expiresAt > s.clock

pure def requestGrant(
  s: PolicyState,
  grantId: str,
  actorId: str,
  trustedAgent: bool,
  allowedSpaces: Set[PolicySpace],
  allowedSources: Set[str],
  maxSensitivity: Sensitivity,
  restrictedElevated: bool,
  expiresAt: int
): PolicyState =
  {
    ...s,
    grantIds: s.grantIds.union(Set(grantId)),
    grants: s.grants.append({
      grantId: grantId,
      actorId: actorId,
      trustedAgent: trustedAgent,
      allowedSpaces: allowedSpaces,
      allowedSources: allowedSources,
      maxSensitivity: maxSensitivity,
      restrictedElevated: restrictedElevated,
      expiresAt: expiresAt,
      status: GrantPending
    })
  }

pure def canApproveGrant(s: PolicyState, grantId: str): bool =
  s.grantIds.contains(grantId) and findGrant(s.grants, grantId).status == GrantPending

pure def approveGrant(s: PolicyState, grantId: str): PolicyState =
  {
    ...s,
    grants: s.grants.listMap(g => if (g.grantId == grantId) { ...g, status: GrantApproved } else g)
  }

pure def canActivateGrant(s: PolicyState, grantId: str): bool = {
  val g = findGrant(s.grants, grantId)
  s.grantIds.contains(grantId) and g.status == GrantApproved and g.expiresAt > s.clock
}

pure def activateGrant(s: PolicyState, grantId: str): PolicyState =
  {
    ...s,
    grants: s.grants.listMap(g => if (g.grantId == grantId) { ...g, status: GrantActive } else g)
  }

pure def canRevokeGrant(s: PolicyState, grantId: str): bool = {
  val g = findGrant(s.grants, grantId)
  s.grantIds.contains(grantId) and (g.status == GrantPending or g.status == GrantApproved or g.status == GrantActive)
}

pure def revokeGrant(s: PolicyState, grantId: str): PolicyState =
  {
    ...s,
    grants: s.grants.listMap(g => if (g.grantId == grantId) { ...g, status: GrantRevoked } else g)
  }

pure def canAdvanceClock(s: PolicyState, nextClock: int): bool =
  nextClock > s.clock

pure def advanceClock(s: PolicyState, nextClock: int): PolicyState =
  {
    ...s,
    clock: nextClock,
    grants: s.grants.listMap(g =>
      if (g.status != GrantRevoked and g.expiresAt <= nextClock) { ...g, status: GrantExpired } else g
    )
  }

pure def alwaysGrantIdsAreUniqueAndIndexed(s: PolicyState): bool =
  s.clock > 0 and
  s.grants.every(g =>
    g.grantId != "" and
    g.actorId != "" and
    s.grantIds.contains(g.grantId) and
    s.grants.select(other => other.grantId == g.grantId).length() == 1 and
    (g.status == GrantActive implies g.expiresAt > s.clock)
  ) and s.grantIds.forall(id => s.grants.some(g => g.grantId == id))

pure def stepClockNeverRegresses(before: PolicyState, after: PolicyState): bool =
  after.clock >= before.clock

pure def stepTerminalGrantsStayTerminal(before: PolicyState, after: PolicyState): bool =
  before.grants.every(g =>
    (g.status == GrantRevoked implies findGrant(after.grants, g.grantId).status == GrantRevoked) and
    (g.status == GrantExpired implies findGrant(after.grants, g.grantId).status == GrantExpired)
  )

pure def sometimesGrantRevoked(s: PolicyState): bool =
  s.grants.some(g => g.status == GrantRevoked)

pure def sometimesGrantExpired(s: PolicyState): bool =
  s.grants.some(g => g.status == GrantExpired)
```

## Story: Authorize every vault query and append an audit record

> As a vault owner, I want every returned item checked against active grant scopes, sensitivity ceiling, restricted elevation, and posture confirmation rules, with an append-only audit entry written for every allowed read.

### Authorized queries filter strictly by grant and posture and always append an audit record

An item is permitted only for an active, unexpired grant within the sensitivity ceiling, never from `SpaceRestricted` or `RestrictedLevel` without explicit elevation, following the active posture (`OpenVault` allows trusted agents all non-restricted spaces; `Compartments` enforces declared spaces and sources; `Paranoid` additionally requires at-rest encryption and explicit human confirmation for `SpacePersonalComms`). Revoked or expired grants fail every query. Every allowed query appends a strictly sequenced audit record.

```quint
pure def itemPermittedForGrant(
  posture: VaultPosture,
  encryptionAtRest: bool,
  clock: int,
  grant: AccessGrant,
  candidate: QueryCandidate,
  humanConfirmed: bool
): bool =
  grant.status == GrantActive and
  grant.expiresAt > clock and
  sensitivityWithin(candidate.sensitivity, grant.maxSensitivity) and
  (
    (candidate.space != SpaceRestricted and candidate.sensitivity != RestrictedLevel) or
    (grant.restrictedElevated and grant.allowedSpaces.contains(SpaceRestricted))
  ) and
  (
    if (posture == OpenVault)
      (grant.trustedAgent and candidate.space != SpaceRestricted) or
      (grant.allowedSpaces.contains(candidate.space) and grant.allowedSources.contains(candidate.sourceId))
    else if (posture == Compartments)
      grant.allowedSpaces.contains(candidate.space) and grant.allowedSources.contains(candidate.sourceId)
    else
      encryptionAtRest and
      grant.allowedSpaces.contains(candidate.space) and
      grant.allowedSources.contains(candidate.sourceId) and
      (candidate.space != SpacePersonalComms or humanConfirmed)
  )

pure def filterAuthorizedCandidates(
  posture: VaultPosture,
  encryptionAtRest: bool,
  clock: int,
  grant: AccessGrant,
  candidates: List[QueryCandidate],
  humanConfirmed: bool
): List[QueryCandidate] =
  candidates.select(c => itemPermittedForGrant(posture, encryptionAtRest, clock, grant, c, humanConfirmed))

pure def canExecuteQuery(
  s: PolicyState,
  grantId: str,
  queryHash: str,
  candidates: List[QueryCandidate],
  humanConfirmed: bool
): bool = {
  val g = findGrant(s.grants, grantId)
  queryHash != "" and
  s.grantIds.contains(grantId) and
  g.status == GrantActive and
  g.expiresAt > s.clock and
  (s.posture != Paranoid or s.encryptionAtRest)
}

pure def executeQuery(
  s: PolicyState,
  grantId: str,
  queryHash: str,
  candidates: List[QueryCandidate],
  humanConfirmed: bool
): PolicyState = {
  val g = findGrant(s.grants, grantId)
  val allowed = filterAuthorizedCandidates(s.posture, s.encryptionAtRest, s.clock, g, candidates, humanConfirmed)
  val record = {
    seq: s.auditLog.length() + 1,
    grantId: g.grantId,
    actorId: g.actorId,
    queryHash: queryHash,
    deliveredCount: allowed.length(),
    timestamp: s.clock
  }
  {
    ...s,
    auditLog: s.auditLog.append(record),
    lastDeliveredItemIds: allowed.listMap(c => c.itemId)
  }
}

pure def alwaysAuditLogStrictlySequenced(s: PolicyState): bool =
  s.auditLog.every(entry =>
    entry.seq >= 1 and
    entry.seq <= s.auditLog.length() and
    entry.grantId != "" and
    entry.queryHash != "" and
    entry.deliveredCount >= 0 and
    s.auditLog.nthOr(entry.seq - 1, emptyAuditRecord) == entry
  )

pure def stepAuditLogIsAppendOnly(before: PolicyState, via: str, after: PolicyState): bool =
  after.auditLog.length() >= before.auditLog.length() and
  before.auditLog.every(entry => after.auditLog.nthOr(entry.seq - 1, emptyAuditRecord) == entry) and
  (via == "executeQuery" implies after.auditLog.length() == before.auditLog.length() + 1)

pure def lawRevokedOrExpiredGrantNeverPermits(
  posture: VaultPosture,
  encryptionAtRest: bool,
  clock: int,
  grant: AccessGrant,
  candidate: QueryCandidate,
  humanConfirmed: bool
): bool =
  (grant.status == GrantRevoked or grant.status == GrantExpired or grant.expiresAt <= clock) implies
    not(itemPermittedForGrant(posture, encryptionAtRest, clock, grant, candidate, humanConfirmed))

pure def lawRestrictedRequiresExplicitElevation(
  posture: VaultPosture,
  encryptionAtRest: bool,
  clock: int,
  grant: AccessGrant,
  candidate: QueryCandidate,
  humanConfirmed: bool
): bool =
  ((candidate.space == SpaceRestricted or candidate.sensitivity == RestrictedLevel) and not(grant.restrictedElevated)) implies
    not(itemPermittedForGrant(posture, encryptionAtRest, clock, grant, candidate, humanConfirmed))

pure def lawParanoidPersonalCommsRequiresConfirmation(
  encryptionAtRest: bool,
  clock: int,
  grant: AccessGrant,
  candidate: QueryCandidate
): bool =
  candidate.space == SpacePersonalComms implies
    not(itemPermittedForGrant(Paranoid, encryptionAtRest, clock, grant, candidate, false))

pure def lawAuthorizedResultsRespectEveryBound(
  posture: VaultPosture,
  encryptionAtRest: bool,
  clock: int,
  grant: AccessGrant,
  candidates: List[QueryCandidate],
  humanConfirmed: bool
): bool =
  filterAuthorizedCandidates(posture, encryptionAtRest, clock, grant, candidates, humanConfirmed)
    .every(c => itemPermittedForGrant(posture, encryptionAtRest, clock, grant, c, humanConfirmed))

pure def sometimesQueryAuditedUnderParanoid(s: PolicyState): bool =
  s.posture == Paranoid and s.auditLog.length() > 0 and s.lastDeliveredItemIds.length() > 0

pure val eval_witness_sometimesQueryAuditedUnderParanoid = (
  ("configureMasterKey", "mk-1", "aes-key-1"),
  ("setPosture", Paranoid),
  ("requestGrant", "grant-1", "eliza", true, Set(SpacePersonalComms, SpaceNotes), Set("imessage", "local-files"), PersonalLevel, false, 6),
  ("approveGrant", "grant-1"),
  ("activateGrant", "grant-1"),
  ("executeQuery", "grant-1", "q-1", List({ itemId: "i-comms", space: SpacePersonalComms, sourceId: "imessage", sensitivity: PersonalLevel }), true)
)
```
