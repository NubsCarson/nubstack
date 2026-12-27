import path from "node:path";
import {
  ALL_STANDARD_SOURCES,
  CoreSpec,
  Dispatch,
  GRANT_PRESETS,
  NUBSTACK_VERSION,
  Policy,
  Projection,
  Vault,
  attestProjectionText,
  formatBlobPreview,
  readVaultCursor,
  scrubSecrets,
  sha256Hex,
  type RemoteAccessReadiness,
} from "@nubstack/core";
import {
  hashProjectionPayload,
  jsonResponse,
  makeStorageVaultBackend,
  type HttpResponseSpec,
  type RawHttpRequest,
} from "@nubstack/mcp";
import { isValidMasterKeyHex, type ItemRecord, type VaultStoreHandle } from "@nubstack/storage";
import { Effect } from "effect";
import { probeRemoteAccess } from "./remote-probe.ts";
import {
  configureAndPersistMasterKey,
  ensureLocalOwner,
  readPersistedMasterKey,
} from "./vault-context.ts";

type StorageBackendHandle = Effect.Success<ReturnType<typeof makeStorageVaultBackend>>;
type AuditCategory = "policy" | "vault" | "dispatch" | "projection";

interface ConsoleMetadata {
  readonly items: Readonly<
    Record<
      string,
      {
        readonly itemId: string;
        readonly title: string;
        readonly snippet: string;
        readonly fileName: string;
        readonly createdAt: string;
        readonly sensitivity: Policy.Sensitivity;
      }
    >
  >;
  readonly people: Readonly<
    Record<
      string,
      {
        readonly personId: string;
        readonly displayName: string;
        readonly role: string;
      }
    >
  >;
  readonly runners: Readonly<
    Record<
      string,
      {
        readonly runnerId: string;
        readonly label: string;
        readonly host: string;
      }
    >
  >;
  readonly tasks: Readonly<
    Record<
      string,
      {
        readonly taskId: string;
        readonly title: string;
        readonly callerLabel: string;
        readonly promptPreview: string;
      }
    >
  >;
  readonly capsules: Readonly<
    Record<
      string,
      {
        readonly capsuleId: string;
        readonly title: string;
        readonly payloadJson: string;
      }
    >
  >;
  readonly credentials: Readonly<
    Record<
      string,
      {
        readonly credId: string;
        readonly provider: string;
        readonly storedAt: string;
      }
    >
  >;
  readonly auditEvents: readonly {
    readonly id: string;
    readonly category: AuditCategory;
    readonly summary: string;
    readonly actor: string;
    readonly timestamp: string;
  }[];
  readonly lastNotice: string;
  readonly counter: number;
}

export interface LiveConsoleBinding {
  readonly host: string;
  readonly port: number;
  readonly tlsEnabled: boolean;
  readonly issuer?: string;
}

export interface LiveConsoleApiOptions {
  readonly getBinding?: () => LiveConsoleBinding;
  readonly probeRemote?: (binding: LiveConsoleBinding) => Promise<RemoteAccessReadiness>;
  readonly remoteCacheTtlMs?: number;
}

export interface LiveConsoleSnapshot {
  readonly mode: "live";
  readonly dataDir: string;
  readonly version: string;
  readonly stats: {
    readonly totalItems: number;
    readonly totalBlobs: number;
    readonly totalPeople: number;
    readonly totalThreads: number;
    readonly totalAudit: number;
    readonly totalSecrets: number;
  };
  readonly remoteAccess?: RemoteAccessReadiness;
  readonly policy: Policy.PolicyState;
  readonly vault: Vault.VaultState;
  readonly dispatch: Dispatch.DispatchState;
  readonly projection: Projection.ProjectionState;
  readonly metadata: ConsoleMetadata;
}

interface ConsoleSessionState {
  counter: number;
  lastNotice: string;
  readonly capsuleOverrides: Map<string, string>;
}

function toConsoleItemMeta(stored: ItemRecord, snippetOverride?: string): ConsoleMetadata["items"][string] {
  return {
    itemId: stored.itemId,
    title: stored.title || stored.itemId,
    snippet: snippetOverride || stored.body.slice(0, 280),
    fileName: stored.logicalPath ? path.basename(stored.logicalPath) : stored.title || stored.itemId,
    createdAt: new Date(stored.createdAt).toISOString(),
    sensitivity: stored.sensitivity,
  };
}

function normalizeAuditCategory(raw: string): AuditCategory {
  if (raw === "vault" || raw === "dispatch" || raw === "projection" || raw === "policy") {
    return raw;
  }
  if (raw === "search" || raw === "files" || raw === "ingest") {
    return "vault";
  }
  return "policy";
}

function readString(obj: Readonly<Record<string, unknown>> | undefined, key: string): string {
  const value = obj?.[key];
  return typeof value === "string" ? value : "";
}

function readBool(obj: Readonly<Record<string, unknown>> | undefined, key: string): boolean {
  return obj?.[key] === true;
}

function readStringArray(obj: Readonly<Record<string, unknown>> | undefined, key: string): readonly string[] {
  const value = obj?.[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
}

function readNumberArray(obj: Readonly<Record<string, unknown>> | undefined, key: string): readonly number[] {
  const value = obj?.[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is number => typeof entry === "number" && Number.isFinite(entry));
}

async function ensureMasterKeyReady(store: VaultStoreHandle, dataDir: string): Promise<void> {
  const current = await Effect.runPromise(store.policyMachine.get());
  if (current.encryptionAtRest && current.masterKeyId !== "" && readPersistedMasterKey(dataDir) !== undefined) {
    return;
  }
  await configureAndPersistMasterKey(store, dataDir, "mk-console-local");
}

async function buildLiveSnapshot(
  store: VaultStoreHandle,
  backend: StorageBackendHandle,
  dataDir: string,
  session: ConsoleSessionState,
  remoteAccess?: RemoteAccessReadiness,
): Promise<LiveConsoleSnapshot> {
  const [policy, vault, recentItems, dispatch, projection, peopleRows, secretRows, auditRows, vaultStats] = await Promise.all([
    Effect.runPromise(store.policyMachine.get()),
    Effect.runPromise(store.readVaultSnapshot(100)),
    Effect.runPromise(store.listRecentItems(100)),
    Effect.runPromise(store.dispatchMachine.get()),
    Effect.runPromise(store.projectionMachine.get()),
    Effect.runPromise(store.listPeople(true)),
    Effect.runPromise(store.listSecrets()),
    Effect.runPromise(store.listAuditLog(80)),
    Effect.runPromise(store.stats()),
  ]);

  const items: Record<string, ConsoleMetadata["items"][string]> = {};
  for (const stored of recentItems) {
    items[stored.itemId] = toConsoleItemMeta(stored);
  }
  for (const vItem of vault.items) {
    if (!(vItem.itemId in items)) {
      items[vItem.itemId] = {
        itemId: vItem.itemId,
        title: vItem.itemId,
        snippet: `${vItem.kind} (${vItem.sourceId})`,
        fileName: vItem.itemId,
        createdAt: "Stored",
        sensitivity: vItem.space === "PersonalComms" ? "PersonalLevel" : "StandardLevel",
      };
    }
  }

  const people: Record<string, ConsoleMetadata["people"][string]> = {};
  for (const person of peopleRows) {
    people[person.personId] = {
      personId: person.personId,
      displayName: person.displayName,
      role: person.mergedInto ? `Merged -> ${person.mergedInto}` : "Vault Contact",
    };
  }
  for (const personId of vault.people) {
    if (!(personId in people)) {
      people[personId] = { personId, displayName: personId, role: "Vault Contact" };
    }
  }

  const runners: Record<string, ConsoleMetadata["runners"][string]> = {};
  for (const runner of dispatch.runners) {
    runners[runner.runnerId] = {
      runnerId: runner.runnerId,
      label: `${runner.runnerId} · ${runner.kind.replace(/^Runner/, "")}`,
      host: runner.deviceDid,
    };
  }

  const tasks: Record<string, ConsoleMetadata["tasks"][string]> = {};
  for (const task of dispatch.tasks) {
    const payload = await Effect.runPromise(backend.getDispatchPayload(task.taskId));
    tasks[task.taskId] = {
      taskId: task.taskId,
      title: payload ? payload.prompt.slice(0, 72) : task.taskId,
      callerLabel: task.callerGrantId,
      promptPreview: payload ? payload.prompt : `${task.targetRunnerId}:${task.workspace}`,
    };
  }

  const capsules: Record<string, ConsoleMetadata["capsules"][string]> = {};
  for (const cap of projection.capsules) {
    const draft = await Effect.runPromise(backend.getProjectionDraft(cap.capsuleId));
    const overrideJson = session.capsuleOverrides.get(cap.capsuleId);
    const payloadJson =
      overrideJson ??
      (draft
        ? JSON.stringify(draft.payload, null, 2)
        : JSON.stringify({ capsuleId: cap.capsuleId, targetApp: cap.targetApp, kind: cap.kind }, null, 2));
    capsules[cap.capsuleId] = {
      capsuleId: cap.capsuleId,
      title: `${cap.kind} · ${cap.targetApp}`,
      payloadJson,
    };
  }

  const credentials: Record<string, ConsoleMetadata["credentials"][string]> = {};
  for (const secret of secretRows) {
    credentials[secret.credId] = {
      credId: secret.credId,
      provider: secret.label,
      storedAt: new Date(secret.rotatedAt).toISOString(),
    };
  }
  for (const credId of policy.credentialIds) {
    if (!(credId in credentials)) {
      credentials[credId] = { credId, provider: credId, storedAt: "Sealed · Local" };
    }
  }

  const auditEvents = auditRows.map((row) => ({
    id: `audit-${String(row.seq)}`,
    category: normalizeAuditCategory(row.category),
    summary: row.targetId ? `${row.action} (${row.targetId})` : row.action,
    actor: row.actorId,
    timestamp: new Date(row.timestamp).toISOString(),
  }));

  return {
    mode: "live",
    dataDir,
    version: NUBSTACK_VERSION,
    stats: {
      totalItems: vaultStats.itemCount,
      totalBlobs: vaultStats.blobCount,
      totalPeople: vaultStats.peopleCount,
      totalThreads: vaultStats.threadCount,
      totalAudit: vaultStats.auditCount,
      totalSecrets: vaultStats.secretCount,
    },
    ...(remoteAccess !== undefined ? { remoteAccess } : {}),
    policy,
    vault,
    dispatch,
    projection,
    metadata: {
      items,
      people,
      runners,
      tasks,
      capsules,
      credentials,
      auditEvents,
      lastNotice: session.lastNotice,
      counter: Math.max(session.counter, auditRows.length),
    },
  };
}

async function recordAction(
  store: VaultStoreHandle,
  session: ConsoleSessionState,
  category: AuditCategory,
  action: string,
  notice: string,
  targetId?: string,
): Promise<void> {
  session.counter += 1;
  session.lastNotice = notice;
  await Effect.runPromise(
    store.appendAudit({
      category,
      actorId: "local-console",
      action,
      ...(targetId ? { targetId } : {}),
      detail: { notice },
    }),
  );
}

async function handlePolicyAction(
  store: VaultStoreHandle,
  dataDir: string,
  session: ConsoleSessionState,
  action: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): Promise<boolean> {
  switch (action) {
    case "setPosture": {
      const nextPosture = readString(payload, "nextPosture") as Policy.VaultPosture;
      if (nextPosture !== "OpenVault" && nextPosture !== "Compartments" && nextPosture !== "Paranoid") {
        return true;
      }
      if (nextPosture === "Paranoid") {
        await ensureMasterKeyReady(store, dataDir);
      }
      const curPolicy = await Effect.runPromise(store.policyMachine.get());
      if (Policy.enabled(curPolicy, { type: "setPosture", nextPosture })) {
        await Effect.runPromise(store.policyMachine.send({ type: "setPosture", nextPosture }));
      }
      const nextDispatch = CoreSpec.dispatchPostureOf(nextPosture);
      const curDispatch = await Effect.runPromise(store.dispatchMachine.get());
      if (Dispatch.enabled(curDispatch, { type: "setDispatchPosture", nextPosture: nextDispatch })) {
        await Effect.runPromise(store.dispatchMachine.send({ type: "setDispatchPosture", nextPosture: nextDispatch }));
      }
      await recordAction(store, session, "policy", "setPosture", `Posture switched to ${nextPosture}`, nextPosture);
      return true;
    }
    case "approveGrant": {
      const grantId = readString(payload, "grantId");
      const preset = readString(payload, "preset") || "custom";
      const cur = await Effect.runPromise(store.policyMachine.get());
      const existing = Policy.findGrant(cur.grants, grantId);
      if (existing.grantId === "" || existing.status !== "GrantPending") {
        return true;
      }
      if (preset === "custom") {
        await Effect.runPromise(store.policyMachine.send({ type: "approveGrant", grantId }));
        await Effect.runPromise(store.policyMachine.send({ type: "activateGrant", grantId }));
        await recordAction(store, session, "policy", "approveGrant", `Activated ${existing.actorId}`, grantId);
        return true;
      }
      session.counter += 1;
      const newGrantId = `${grantId}-${preset}-${String(session.counter)}`;
      const isFull = preset === "full-personal";
      const presetConfig = GRANT_PRESETS[isFull ? "personal" : "dev"];
      await Effect.runPromise(store.policyMachine.send({ type: "revokeGrant", grantId }));
      await Effect.runPromise(
        store.policyMachine.send({
          type: "requestGrant",
          grantId: newGrantId,
          actorId: existing.actorId,
          trustedAgent: isFull,
          allowedSpaces: [...presetConfig.allowedSpaces],
          allowedSources: [...presetConfig.allowedSources],
          maxSensitivity: presetConfig.maxSensitivity,
          restrictedElevated: false,
          expiresAt: cur.clock + 86400,
        }),
      );
      await Effect.runPromise(store.policyMachine.send({ type: "approveGrant", grantId: newGrantId }));
      await Effect.runPromise(store.policyMachine.send({ type: "activateGrant", grantId: newGrantId }));
      await recordAction(
        store,
        session,
        "policy",
        "approveGrant",
        `Activated ${existing.actorId} (${isFull ? "Full Personal" : "Dev Only"})`,
        newGrantId,
      );
      return true;
    }
    case "issueGrant": {
      const actorId = readString(payload, "actorId").trim();
      const allowedSpaces = readStringArray(payload, "allowedSpaces") as readonly Policy.PolicySpace[];
      if (actorId === "" || allowedSpaces.length === 0) {
        return true;
      }
      const cur = await Effect.runPromise(store.policyMachine.get());
      session.counter += 1;
      const grantId = `grant-custom-${String(Date.now())}-${String(session.counter)}`;
      const allowedSources = readStringArray(payload, "allowedSources");
      const maxSensitivity = (readString(payload, "maxSensitivity") || "StandardLevel") as Policy.Sensitivity;
      await Effect.runPromise(
        store.policyMachine.send({
          type: "requestGrant",
          grantId,
          actorId,
          trustedAgent: readBool(payload, "trustedAgent"),
          allowedSpaces: [...allowedSpaces],
          allowedSources: allowedSources.length > 0 ? [...allowedSources] : [...ALL_STANDARD_SOURCES],
          maxSensitivity,
          restrictedElevated: readBool(payload, "restrictedElevated"),
          expiresAt: cur.clock + 86400,
        }),
      );
      await Effect.runPromise(store.policyMachine.send({ type: "approveGrant", grantId }));
      await Effect.runPromise(store.policyMachine.send({ type: "activateGrant", grantId }));
      await recordAction(store, session, "policy", "issueGrant", `Grant issued for ${actorId}`, grantId);
      return true;
    }
    case "revokeGrant": {
      const grantId = readString(payload, "grantId");
      const curPolicy = await Effect.runPromise(store.policyMachine.get());
      if (Policy.enabled(curPolicy, { type: "revokeGrant", grantId })) {
        await Effect.runPromise(store.policyMachine.send({ type: "revokeGrant", grantId }));
      }
      const curDispatch = await Effect.runPromise(store.dispatchMachine.get());
      if (Dispatch.enabled(curDispatch, { type: "revokeDispatchGrant", grantId })) {
        await Effect.runPromise(store.dispatchMachine.send({ type: "revokeDispatchGrant", grantId }));
      }
      await recordAction(store, session, "policy", "revokeGrant", `Revoked ${grantId}`, grantId);
      return true;
    }
    case "killSwitch": {
      const curPolicy = await Effect.runPromise(store.policyMachine.get());
      let revoked = 0;
      for (const grant of curPolicy.grants) {
        const latest = await Effect.runPromise(store.policyMachine.get());
        if (Policy.enabled(latest, { type: "revokeGrant", grantId: grant.grantId })) {
          await Effect.runPromise(store.policyMachine.send({ type: "revokeGrant", grantId: grant.grantId }));
          revoked += 1;
        }
      }
      const curDispatch = await Effect.runPromise(store.dispatchMachine.get());
      for (const dg of curDispatch.grants) {
        const latest = await Effect.runPromise(store.dispatchMachine.get());
        if (Dispatch.enabled(latest, { type: "revokeDispatchGrant", grantId: dg.grantId })) {
          await Effect.runPromise(store.dispatchMachine.send({ type: "revokeDispatchGrant", grantId: dg.grantId }));
        }
      }
      for (const task of curDispatch.tasks) {
        const latest = await Effect.runPromise(store.dispatchMachine.get());
        if (Dispatch.enabled(latest, { type: "cancelTask", taskId: task.taskId })) {
          await Effect.runPromise(store.dispatchMachine.send({ type: "cancelTask", taskId: task.taskId }));
        }
      }
      await recordAction(
        store,
        session,
        "policy",
        "killSwitch",
        `Kill Switch: ${String(revoked)} grants revoked immediately`,
      );
      return true;
    }
    case "storeCredential": {
      const credId = readString(payload, "credId").trim();
      const provider = readString(payload, "provider").trim();
      const secretToken = readString(payload, "secretToken");
      if (credId === "" || secretToken.trim() === "") {
        return true;
      }
      await ensureMasterKeyReady(store, dataDir);
      await Effect.runPromise(
        store.storeSecret({
          credId,
          label: provider !== "" ? provider : credId,
          secretValue: secretToken,
        }),
      );
      session.counter += 1;
      session.lastNotice = `Credential ${credId} sealed locally`;
      return true;
    }
    case "configureMasterKey": {
      const keyId = readString(payload, "keyId").trim();
      const secretKey = readString(payload, "secretKey").trim();
      if (keyId === "" || secretKey === "") {
        return true;
      }
      const keyHex = isValidMasterKeyHex(secretKey) ? secretKey : sha256Hex(secretKey);
      const configured = await configureAndPersistMasterKey(store, dataDir, keyId, keyHex);
      session.counter += 1;
      session.lastNotice = `Master key ${configured.keyId} active`;
      return true;
    }
    default:
      return false;
  }
}

async function handleVaultAndGraphAction(
  store: VaultStoreHandle,
  session: ConsoleSessionState,
  action: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): Promise<boolean> {
  switch (action) {
    case "runQuery": {
      const grantId = readString(payload, "grantId");
      const queryText = readString(payload, "queryText").trim();
      const humanConfirmed = readBool(payload, "humanConfirmed");
      const hits = await Effect.runPromise(
        store.search({
          ...(queryText !== "" ? { query: queryText } : {}),
          limit: 50,
        }),
      );
      const candidates: Policy.QueryCandidate[] = hits.map((hit) => ({
        itemId: hit.item.itemId,
        space: CoreSpec.policySpaceOf(hit.item.space),
        sourceId: hit.item.sourceId,
        sensitivity: hit.item.sensitivity,
      }));
      const curPolicy = await Effect.runPromise(store.policyMachine.get());
      const queryHash = sha256Hex(`${grantId}:${queryText || "*"}:${String(curPolicy.auditLog.length + 1)}`);
      if (Policy.enabled(curPolicy, { type: "executeQuery", grantId, queryHash, candidates, humanConfirmed })) {
        const nextPolicy = await Effect.runPromise(
          store.policyMachine.send({ type: "executeQuery", grantId, queryHash, candidates, humanConfirmed }),
        );
        await recordAction(
          store,
          session,
          "policy",
          "runQuery",
          `Query audited: ${String(nextPolicy.lastDeliveredItemIds.length)} items permitted`,
          grantId,
        );
      }
      return true;
    }
    case "dropFile": {
      const fileName = readString(payload, "fileName").trim();
      if (fileName === "") {
        return true;
      }
      const mimeKind = readString(payload, "mimeKind").trim() || "application/octet-stream";
      const bytes = Uint8Array.from(readNumberArray(payload, "bytes"));
      const snippet = readString(payload, "snippet").trim();
      const space = (readString(payload, "space") || "Files") as Vault.VaultSpace;
      const kind = (readString(payload, "kind") || "FileItem") as Vault.ItemKind;
      const sensitivity = (readString(payload, "sensitivity") || "StandardLevel") as Policy.Sensitivity;
      const blob = await Effect.runPromise(store.putBlob({ bytes, mimeKind, logicalPath: fileName }));
      await ensureLocalOwner(store);
      const sourceId = kind === "NoteItem" ? "notes" : "file-drop";
      const vaultState = await Effect.runPromise(store.vaultMachine.get());
      const nextSeq = Math.max(await Effect.runPromise(store.getCursor(sourceId)), readVaultCursor(vaultState.cursors, sourceId)) + 1;
      session.counter += 1;
      const itemId = `item-drop-${String(Date.now())}-${String(session.counter)}`;
      const body = snippet !== "" ? snippet : formatBlobPreview(mimeKind, bytes);
      await Effect.runPromise(
        store.ingestItem({
          itemId,
          threadId: `thread-drop-${sourceId}`,
          space,
          kind,
          sourceId,
          sourceSeq: nextSeq,
          blobSha256: blob.sha256,
          authorPersonId: "local-owner",
          title: fileName,
          body,
          logicalPath: fileName,
          sensitivity,
        }),
      );
      await Effect.runPromise(store.advanceCursor(sourceId, nextSeq));
      await Effect.runPromise(store.syncMarkdownMirror());
      await recordAction(store, session, "vault", "dropFile", `Stored ${fileName} (${blob.sha256.slice(0, 10)})`, itemId);
      return true;
    }
    case "mergePerson": {
      const sourcePersonId = readString(payload, "sourcePersonId");
      const targetPersonId = readString(payload, "targetPersonId");
      const curVault = await Effect.runPromise(store.vaultMachine.get());
      if (Vault.enabled(curVault, { type: "mergePerson", sourcePersonId, targetPersonId })) {
        await Effect.runPromise(store.mergePerson({ sourcePersonId, targetPersonId }));
        await Effect.runPromise(store.syncMarkdownMirror());
        await recordAction(
          store,
          session,
          "vault",
          "mergePerson",
          `Merged ${sourcePersonId} into ${targetPersonId}`,
          targetPersonId,
        );
      }
      return true;
    }
    case "linkIdentity": {
      const personId = readString(payload, "personId");
      const namespace = readString(payload, "namespace").trim().toLowerCase();
      const handle = readString(payload, "handle").trim();
      if (personId === "" || namespace === "" || handle === "") {
        return true;
      }
      const curVault = await Effect.runPromise(store.vaultMachine.get());
      if (Vault.enabled(curVault, { type: "linkIdentity", namespace, handle, personId })) {
        await Effect.runPromise(store.linkIdentity({ personId, namespace, handle }));
        await Effect.runPromise(store.syncMarkdownMirror());
        await recordAction(store, session, "vault", "linkIdentity", `Linked ${namespace}:${handle}`, personId);
      }
      return true;
    }
    default:
      return false;
  }
}

async function handleDispatchAndProjectionAction(
  store: VaultStoreHandle,
  backend: StorageBackendHandle,
  session: ConsoleSessionState,
  action: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): Promise<boolean> {
  switch (action) {
    case "setRunnerEnabled": {
      const runnerId = readString(payload, "runnerId");
      const isEnabled = readBool(payload, "isEnabled");
      const cur = await Effect.runPromise(store.dispatchMachine.get());
      if (Dispatch.enabled(cur, { type: "setRunnerEnabled", runnerId, isEnabled })) {
        await Effect.runPromise(store.dispatchMachine.send({ type: "setRunnerEnabled", runnerId, isEnabled }));
        await recordAction(
          store,
          session,
          "dispatch",
          "setRunnerEnabled",
          `Runner ${runnerId} ${isEnabled ? "online" : "paused"}`,
          runnerId,
        );
      }
      return true;
    }
    case "enqueueTask": {
      const title = readString(payload, "title").trim();
      const callerGrantId = readString(payload, "callerGrantId");
      const targetRunnerId = readString(payload, "targetRunnerId");
      const workspace = readString(payload, "workspace");
      const promptPreview = scrubSecrets(readString(payload, "promptPreview").trim() || title).text;
      if (title === "" || callerGrantId === "" || targetRunnerId === "" || workspace === "") {
        return true;
      }
      session.counter += 1;
      const taskId = `task-${String(Date.now())}-${String(session.counter)}`;
      const idempotencyKey = `console-${targetRunnerId}-${String(Date.now())}-${String(session.counter)}`;
      const ev: Dispatch.Event = {
        type: "enqueueTask",
        taskId,
        callerGrantId,
        targetRunnerId,
        workspace,
        idempotencyKey,
      };
      const cur = await Effect.runPromise(store.dispatchMachine.get());
      if (Dispatch.enabled(cur, ev)) {
        await Effect.runPromise(store.dispatchMachine.send(ev));
        await Effect.runPromise(
          backend.saveDispatchPayload({
            taskId,
            prompt: promptPreview,
            workspace,
            targetRunnerId,
            createdAt: new Date().toISOString(),
          }),
        );
        await recordAction(store, session, "dispatch", "enqueueTask", `Task ${taskId} queued for ${targetRunnerId}`, taskId);
      }
      return true;
    }
    case "approveTask": {
      const taskId = readString(payload, "taskId");
      const cur = await Effect.runPromise(store.dispatchMachine.get());
      if (Dispatch.enabled(cur, { type: "approveTask", taskId })) {
        await Effect.runPromise(store.dispatchMachine.send({ type: "approveTask", taskId }));
        await recordAction(store, session, "dispatch", "approveTask", `Approved task ${taskId}`, taskId);
      }
      return true;
    }
    case "advanceTask": {
      const taskId = readString(payload, "taskId");
      const cur = await Effect.runPromise(store.dispatchMachine.get());
      const task = Dispatch.findTask(cur.tasks, taskId);
      if (task.status === "Queued" && Dispatch.enabled(cur, { type: "claimTask", taskId, runnerId: task.targetRunnerId })) {
        await Effect.runPromise(store.dispatchMachine.send({ type: "claimTask", taskId, runnerId: task.targetRunnerId }));
        await recordAction(store, session, "dispatch", "claimTask", `${task.targetRunnerId} claimed ${taskId}`, taskId);
      } else if (
        task.status === "Claimed" &&
        Dispatch.enabled(cur, { type: "startTask", taskId, runnerId: task.activeClaimant, generation: task.claimGeneration })
      ) {
        await Effect.runPromise(
          store.dispatchMachine.send({
            type: "startTask",
            taskId,
            runnerId: task.activeClaimant,
            generation: task.claimGeneration,
          }),
        );
        await recordAction(store, session, "dispatch", "startTask", `${taskId} running`, taskId);
      } else if (
        task.status === "Running" &&
        Dispatch.enabled(cur, { type: "completeTask", taskId, runnerId: task.activeClaimant, generation: task.claimGeneration })
      ) {
        await Effect.runPromise(
          store.dispatchMachine.send({
            type: "completeTask",
            taskId,
            runnerId: task.activeClaimant,
            generation: task.claimGeneration,
          }),
        );
        await recordAction(store, session, "dispatch", "completeTask", `${taskId} completed`, taskId);
      }
      return true;
    }
    case "cancelTask": {
      const taskId = readString(payload, "taskId");
      const cur = await Effect.runPromise(store.dispatchMachine.get());
      if (Dispatch.enabled(cur, { type: "cancelTask", taskId })) {
        await Effect.runPromise(store.dispatchMachine.send({ type: "cancelTask", taskId }));
        await recordAction(store, session, "dispatch", "cancelTask", `Cancelled ${taskId}`, taskId);
      }
      return true;
    }
    case "editCapsule": {
      const capsuleId = readString(payload, "capsuleId");
      const trimmed = readString(payload, "nextPayloadJson").trim();
      if (capsuleId === "" || trimmed === "") {
        return true;
      }
      const scrub = attestProjectionText(trimmed);
      if (!Projection.scrubIsClean(scrub)) {
        await recordAction(store, session, "projection", "editCapsuleRejected", `Rejected unclean edit to ${capsuleId}`, capsuleId);
        return true;
      }
      const cur = await Effect.runPromise(store.projectionMachine.get());
      const cap = Projection.findCapsule(cur.capsules, capsuleId);
      if (cap.capsuleId === "") {
        return true;
      }
      const newHash = hashProjectionPayload(cap.targetApp, cap.kind, { summary: trimmed });
      if (Projection.enabled(cur, { type: "editDraft", capsuleId, newContentHash: newHash, scrub })) {
        await Effect.runPromise(
          store.projectionMachine.send({ type: "editDraft", capsuleId, newContentHash: newHash, scrub }),
        );
        session.capsuleOverrides.set(capsuleId, trimmed);
        await Effect.runPromise(
          backend.saveProjectionDraft({
            capsuleId,
            targetApp: cap.targetApp,
            kind: cap.kind,
            payload: { summary: trimmed },
            contentHash: newHash,
            updatedAt: new Date().toISOString(),
          }),
        );
        await recordAction(
          store,
          session,
          "projection",
          "editCapsule",
          `Updated ${capsuleId} — re-approval required`,
          capsuleId,
        );
      }
      return true;
    }
    case "approveAndDispatch": {
      const capsuleId = readString(payload, "capsuleId");
      let cur = await Effect.runPromise(store.projectionMachine.get());
      const cap = Projection.findCapsule(cur.capsules, capsuleId);
      if (cap.capsuleId === "") {
        return true;
      }
      if (cap.status === "Drafted" && Projection.enabled(cur, { type: "approveCapsule", capsuleId, previewedHash: cap.contentHash })) {
        cur = await Effect.runPromise(
          store.projectionMachine.send({ type: "approveCapsule", capsuleId, previewedHash: cap.contentHash }),
        );
      }
      if (Projection.enabled(cur, { type: "dispatchCapsule", capsuleId })) {
        await Effect.runPromise(store.projectionMachine.send({ type: "dispatchCapsule", capsuleId }));
        await recordAction(
          store,
          session,
          "projection",
          "approveAndDispatch",
          `Dispatched ${capsuleId} to ${cap.targetApp}`,
          capsuleId,
        );
      }
      return true;
    }
    case "revokeCapsule": {
      const capsuleId = readString(payload, "capsuleId");
      const cur = await Effect.runPromise(store.projectionMachine.get());
      if (Projection.enabled(cur, { type: "revokeCapsule", capsuleId })) {
        await Effect.runPromise(store.projectionMachine.send({ type: "revokeCapsule", capsuleId }));
        await recordAction(store, session, "projection", "revokeCapsule", `Revoked capsule ${capsuleId}`, capsuleId);
      }
      return true;
    }
    default:
      return false;
  }
}

const PROXY_FORWARDING_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
  "via",
  "cf-connecting-ip",
  "x-real-ip",
  "true-client-ip",
] as const;

const LOOPBACK_HOST_PATTERN = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  return LOOPBACK_HOST_PATTERN.test(hostHeader.trim().toLowerCase());
}

function isLoopbackOriginHeader(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

function isDirectLoopbackConsoleRequest(request: RawHttpRequest): boolean {
  if (!isLoopbackAddress(request.incoming.socket?.remoteAddress)) {
    return false;
  }
  for (const header of PROXY_FORWARDING_HEADERS) {
    if (request.headers[header] !== undefined) {
      return false;
    }
  }
  if (!isLoopbackHostHeader(request.headers.host)) {
    return false;
  }
  if (!isLoopbackOriginHeader(request.headers.origin)) {
    return false;
  }
  return true;
}

export function createLiveConsoleApiHandler(
  store: VaultStoreHandle,
  dataDir: string,
  options?: LiveConsoleApiOptions,
): (request: RawHttpRequest) => Promise<HttpResponseSpec | undefined> {
  const session: ConsoleSessionState = {
    counter: 0,
    lastNotice: `Live nubstack daemon connected (${dataDir})`,
    capsuleOverrides: new Map(),
  };
  let cachedBackend: Promise<StorageBackendHandle> | undefined;
  const getBackend = (): Promise<StorageBackendHandle> => {
    cachedBackend ??= Effect.runPromise(makeStorageVaultBackend(store));
    return cachedBackend;
  };
  const cacheTtlMs = options?.remoteCacheTtlMs ?? 5_000;
  let cachedRemote: { readonly key: string; readonly probedAtMs: number; readonly value: RemoteAccessReadiness } | undefined;
  const resolveBinding = (): LiveConsoleBinding =>
    options?.getBinding?.() ?? { host: "127.0.0.1", port: 4180, tlsEnabled: false };
  const readRemoteAccess = async (forceRefresh = false): Promise<RemoteAccessReadiness> => {
    const binding = resolveBinding();
    const key = `${binding.host}:${String(binding.port)}:${String(binding.tlsEnabled)}:${binding.issuer ?? ""}`;
    const nowMs = Date.now();
    if (!forceRefresh && cachedRemote !== undefined && cachedRemote.key === key && nowMs - cachedRemote.probedAtMs < cacheTtlMs) {
      return cachedRemote.value;
    }
    const fresh = options?.probeRemote
      ? await options.probeRemote(binding)
      : await probeRemoteAccess({
          host: binding.host,
          port: binding.port,
          tlsEnabled: binding.tlsEnabled,
          ...(binding.issuer ? { explicitIssuer: binding.issuer } : {}),
        });
    cachedRemote = { key, probedAtMs: nowMs, value: fresh };
    return fresh;
  };

  return async (request: RawHttpRequest): Promise<HttpResponseSpec | undefined> => {
    if (!request.pathname.startsWith("/api/console/")) {
      return undefined;
    }
    if (!isDirectLoopbackConsoleRequest(request)) {
      return jsonResponse(403, {
        error: "LOCAL_CONSOLE_ONLY",
        message: "Console API only accepts direct loopback requests (proxy-forwarded and remote hosts are blocked)",
      });
    }

    if (request.pathname === "/api/console/remote" && request.method.toUpperCase() === "GET") {
      const remoteAccess = await readRemoteAccess(true);
      return jsonResponse(200, remoteAccess);
    }

    if (request.pathname === "/api/console/snapshot" && request.method.toUpperCase() === "GET") {
      const [backend, remoteAccess] = await Promise.all([getBackend(), readRemoteAccess(false)]);
      const snapshot = await buildLiveSnapshot(store, backend, dataDir, session, remoteAccess);
      return jsonResponse(200, snapshot);
    }

    if (request.pathname === "/api/console/search" && request.method.toUpperCase() === "GET") {
      const query = (request.searchParams.q ?? "").trim();
      const source = (request.searchParams.source ?? "all").trim();
      const parsedLimit = Number.parseInt(request.searchParams.limit ?? "60", 10);
      const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 60;
      const hits = await Effect.runPromise(
        store.search({
          ...(query !== "" ? { query } : {}),
          ...(source !== "" && source !== "all" ? { sources: [source] } : {}),
          limit,
        }),
      );
      const items: Record<string, ConsoleMetadata["items"][string]> = {};
      const vaultItems: Vault.VaultItem[] = hits.map((hit) => {
        const stored = hit.item;
        items[stored.itemId] = toConsoleItemMeta(stored, hit.snippet);
        return {
          itemId: stored.itemId,
          threadId: stored.threadId,
          space: stored.space,
          kind: stored.kind,
          sourceId: stored.sourceId,
          sourceSeq: stored.sourceSeq,
          blobSha256: stored.blobSha256,
          authorPersonId: stored.authorPersonId,
        };
      });
      return jsonResponse(200, {
        query,
        source,
        totalReturned: vaultItems.length,
        vaultItems,
        items,
      });
    }

    if (request.pathname === "/api/console/action" && request.method.toUpperCase() === "POST") {
      if (request.headers["x-nubstack-console"] !== "1") {
        return jsonResponse(403, {
          error: "CSRF_FORBIDDEN",
          message: "Missing required X-Nubstack-Console: 1 header",
        });
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(request.rawBody || "{}");
      } catch {
        return jsonResponse(400, { error: "INVALID_JSON", message: "Request body must be valid JSON" });
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return jsonResponse(400, { error: "INVALID_ACTION", message: "Action request must be a JSON object" });
      }
      const req = parsed as { readonly action: unknown; readonly payload?: Readonly<Record<string, unknown>> };
      if (typeof req.action !== "string" || req.action.length === 0) {
        return jsonResponse(400, { error: "INVALID_ACTION", message: "Missing action field" });
      }
      const backend = await getBackend();
      const forceRemoteRefresh = req.action === "refreshRemote";
      const handled = forceRemoteRefresh
        ? (() => {
            session.counter += 1;
            session.lastNotice = "Refreshed live Tailscale & macOS remote-access probe";
            return true;
          })()
        : (await handlePolicyAction(store, dataDir, session, req.action, req.payload)) ||
          (await handleVaultAndGraphAction(store, session, req.action, req.payload)) ||
          (await handleDispatchAndProjectionAction(store, backend, session, req.action, req.payload));
      if (!handled) {
        return jsonResponse(400, { error: "UNKNOWN_ACTION", message: `Unknown console action "${req.action}"` });
      }
      const remoteAccess = await readRemoteAccess(forceRemoteRefresh);
      const snapshot = await buildLiveSnapshot(store, backend, dataDir, session, remoteAccess);
      return jsonResponse(200, snapshot);
    }

    return undefined;
  };
}
