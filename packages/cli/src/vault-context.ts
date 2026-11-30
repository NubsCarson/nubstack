import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Dispatch, Policy, SyncSpec } from "@nubstack/core";
import type { NormalizedIngestBatch } from "@nubstack/connectors";
import { openVaultStore, type VaultStoreHandle } from "@nubstack/storage";
import {
  generateDeviceIdentity,
  type DeviceKeypair,
  type PublicDeviceKey,
  type SealedCapsuleEnvelope,
} from "@nubstack/sync";
import { Effect } from "effect";

export interface NodeMetadata {
  readonly vaultId: string;
  readonly deviceName: string;
  readonly platform: SyncSpec.DevicePlatform;
  readonly identity: DeviceKeypair;
  readonly knownPeers: readonly PublicDeviceKey[];
  readonly masterKeyId?: string;
}

export function resolveDataDir(flagValue: string | undefined, cwd: string): string {
  const raw = flagValue ?? process.env.NUBSTACK_DATA_DIR ?? path.join(os.homedir(), ".nubstack");
  if (raw.startsWith("~/")) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return path.isAbsolute(raw) ? raw : path.resolve(cwd, raw);
}

export function nodeMetaPath(dataDir: string): string {
  return path.join(dataDir, "node.json");
}

export function masterKeyPath(dataDir: string): string {
  return path.join(dataDir, ".master.key");
}

export function envelopesPath(dataDir: string): string {
  return path.join(dataDir, "sync-envelopes.json");
}

export function readPersistedMasterKey(dataDir: string): string | undefined {
  const file = masterKeyPath(dataDir);
  if (!fs.existsSync(file)) {
    return undefined;
  }
  const raw = fs.readFileSync(file, "utf8").trim();
  return raw.length > 0 ? raw : undefined;
}

export function writePersistedMasterKey(dataDir: string, masterKeyHex: string): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = masterKeyPath(dataDir);
  fs.writeFileSync(file, `${masterKeyHex.trim()}\n`, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

export function readNodeMetadata(dataDir: string): NodeMetadata | undefined {
  const file = nodeMetaPath(dataDir);
  if (!fs.existsSync(file)) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  return parsed as NodeMetadata;
}

export function writeNodeMetadata(dataDir: string, meta: NodeMetadata): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = nodeMetaPath(dataDir);
  fs.writeFileSync(file, `${JSON.stringify(meta, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

export function readStoredEnvelopes(dataDir: string): readonly SealedCapsuleEnvelope[] {
  const file = envelopesPath(dataDir);
  if (!fs.existsSync(file)) {
    return [];
  }
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed as readonly SealedCapsuleEnvelope[];
}

export function appendStoredEnvelope(dataDir: string, envelope: SealedCapsuleEnvelope): void {
  const current = readStoredEnvelopes(dataDir);
  const filtered = current.filter((entry) => entry.sha256 !== envelope.sha256);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(envelopesPath(dataDir), `${JSON.stringify([...filtered, envelope], null, 2)}\n`, "utf8");
}

export function mapCliPlatform(raw: string | undefined): SyncSpec.DevicePlatform {
  switch ((raw ?? "").toLowerCase()) {
    case "mac":
    case "darwin":
    case "macdevice":
      return "MacDevice";
    case "vps":
    case "vpsdevice":
      return "VpsDevice";
    case "pi":
    case "pidevice":
      return "PiDevice";
    case "windows":
    case "win32":
    case "windowsdevice":
      return "WindowsDevice";
    case "phone":
    case "ios":
    case "android":
    case "phonedevice":
      return "PhoneDevice";
    case "linux":
    case "linuxdevice":
      return "LinuxDevice";
    default:
      return process.platform === "darwin"
        ? "MacDevice"
        : process.platform === "win32"
          ? "WindowsDevice"
          : "LinuxDevice";
  }
}

export function parseVaultPosture(raw: string | undefined): Policy.VaultPosture | undefined {
  switch ((raw ?? "").toLowerCase()) {
    case "openvault":
    case "open-vault":
    case "open":
      return "OpenVault";
    case "compartments":
    case "balanced":
      return "Compartments";
    case "paranoid":
      return "Paranoid";
    default:
      return undefined;
  }
}

export function mapPostureToDispatch(posture: Policy.VaultPosture): Dispatch.DispatchPosture {
  switch (posture) {
    case "OpenVault":
      return "DispatchOpenVault";
    case "Compartments":
      return "DispatchCompartments";
    case "Paranoid":
      return "DispatchParanoid";
  }
}

export async function runEffect<A, E>(eff: Effect.Effect<A, E>): Promise<A> {
  return Effect.runPromise(eff);
}

export async function withVaultStore<T>(
  dataDir: string,
  fn: (store: VaultStoreHandle) => Promise<T>,
  masterKeyHex?: string,
): Promise<T> {
  const effectiveKey = masterKeyHex ?? process.env.NUBSTACK_MASTER_KEY ?? readPersistedMasterKey(dataDir);
  const store = await runEffect(
    openVaultStore({
      dataDir,
      ...(effectiveKey !== undefined && effectiveKey.length > 0 ? { masterKeyHex: effectiveKey } : {}),
    }),
  );
  try {
    return await fn(store);
  } finally {
    await runEffect(store.close());
  }
}

export async function ensureNodeIdentity(
  dataDir: string,
  platform?: SyncSpec.DevicePlatform,
  deviceName?: string,
  vaultId?: string,
): Promise<NodeMetadata> {
  const existing = readNodeMetadata(dataDir);
  if (existing) {
    return existing;
  }
  const targetPlatform = platform ?? mapCliPlatform(undefined);
  const identity = await runEffect(generateDeviceIdentity(targetPlatform));
  const created: NodeMetadata = {
    vaultId: vaultId ?? `vault-${os.hostname().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    deviceName: deviceName ?? os.hostname(),
    platform: targetPlatform,
    identity,
    knownPeers: [],
  };
  writeNodeMetadata(dataDir, created);
  return created;
}

export interface AppliedBatchSummary {
  readonly sourceId: string;
  readonly blobsStored: number;
  readonly peopleAdded: number;
  readonly identitiesLinked: number;
  readonly itemsIngested: number;
  readonly nextCursor: number;
}

export async function applyConnectorBatchToStore(
  store: VaultStoreHandle,
  batch: NormalizedIngestBatch,
): Promise<AppliedBatchSummary> {
  let blobsStored = 0;
  for (const blob of batch.blobs) {
    const bytes = new Uint8Array(Buffer.from(blob.contentBase64, "base64"));
    await runEffect(
      store.putBlob({
        bytes,
        mimeKind: blob.mimeKind,
        logicalPath: blob.logicalPath,
      }),
    );
    blobsStored += 1;
  }

  let peopleAdded = 0;
  for (const person of batch.people) {
    const existing = await runEffect(store.getPerson(person.personId));
    if (!existing) {
      await runEffect(
        store.addPerson({
          personId: person.personId,
          displayName: person.displayName,
        }),
      );
      peopleAdded += 1;
    }
  }

  let identitiesLinked = 0;
  for (const identity of batch.identities) {
    const resolved = await runEffect(store.resolvePersonByIdentity(identity.namespace, identity.handle));
    if (!resolved) {
      const targetPerson = await runEffect(store.getPerson(identity.personId));
      if (!targetPerson) {
        await runEffect(store.addPerson({ personId: identity.personId, displayName: identity.personId }));
      }
      await runEffect(
        store.linkIdentity({
          namespace: identity.namespace,
          handle: identity.handle,
          personId: identity.personId,
        }),
      );
      identitiesLinked += 1;
    }
  }

  let itemsIngested = 0;
  for (const item of batch.items) {
    const existing = await runEffect(store.getItem(item.itemId));
    if (existing) {
      continue;
    }
    const authorPersonId = item.authorPersonId.trim().length > 0 ? item.authorPersonId.trim() : "unknown-sender";
    const author = await runEffect(store.getPerson(authorPersonId));
    if (!author) {
      await runEffect(store.addPerson({ personId: authorPersonId, displayName: authorPersonId }));
    }
    await runEffect(
      store.ingestItem({
        itemId: item.itemId,
        threadId: item.threadId,
        space: item.space,
        kind: item.kind,
        sourceId: item.sourceId,
        sourceSeq: item.sourceSeq,
        blobSha256: item.blobSha256,
        authorPersonId,
        title: item.title,
        body: item.body,
        logicalPath: item.logicalPath,
        sensitivity: item.space === "PersonalComms" ? "PersonalLevel" : "StandardLevel",
        createdAt: item.timestampMs,
        metadata: { ...item.metadata, isFromMe: item.isFromMe },
      }),
    );
    itemsIngested += 1;
  }

  const currentCursor = await runEffect(store.getCursor(batch.sourceId));
  if (batch.nextCursor > currentCursor) {
    await runEffect(store.advanceCursor(batch.sourceId, batch.nextCursor));
  }

  return {
    sourceId: batch.sourceId,
    blobsStored,
    peopleAdded,
    identitiesLinked,
    itemsIngested,
    nextCursor: Math.max(currentCursor, batch.nextCursor),
  };
}

export function splitCsv(raw: string | undefined): readonly string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}
