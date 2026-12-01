import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { slugify, type Policy, type SyncSpec } from "@nubstack/core";
import type { NormalizedIngestBatch } from "@nubstack/connectors";
import { writeUtf8Atomic } from "@nubstack/mcp";
import { generateMasterKey, openVaultStore, type VaultStoreHandle } from "@nubstack/storage";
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

export function readPersistedMasterKey(dataDir: string): string | undefined {
  const file = path.join(dataDir, ".master.key");
  if (!fs.existsSync(file)) {
    return undefined;
  }
  const raw = fs.readFileSync(file, "utf8").trim();
  return raw.length > 0 ? raw : undefined;
}

export function writePersistedMasterKey(dataDir: string, masterKeyHex: string): void {
  writeUtf8Atomic(path.join(dataDir, ".master.key"), `${masterKeyHex.trim()}\n`);
}

export function readNodeMetadata(dataDir: string): NodeMetadata | undefined {
  const file = path.join(dataDir, "node.json");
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
  writeUtf8Atomic(path.join(dataDir, "node.json"), `${JSON.stringify(meta, null, 2)}\n`);
}

export async function configureAndPersistMasterKey(
  store: VaultStoreHandle,
  dataDir: string,
  keyId: string,
  masterKeyHex?: string,
): Promise<{ readonly keyId: string; readonly masterKeyHex: string }> {
  const effectiveHex = masterKeyHex ?? (await Effect.runPromise(generateMasterKey()));
  const configured = await Effect.runPromise(store.configureMasterKey(keyId, effectiveHex));
  writePersistedMasterKey(dataDir, configured.masterKeyHex);
  const meta = readNodeMetadata(dataDir);
  if (meta) {
    writeNodeMetadata(dataDir, { ...meta, masterKeyId: configured.keyId });
  }
  return configured;
}

export async function ensureLocalOwner(store: VaultStoreHandle): Promise<void> {
  const owner = await Effect.runPromise(store.getPerson("local-owner"));
  if (!owner) {
    await Effect.runPromise(store.addPerson({ personId: "local-owner", displayName: "Owner" }));
  }
}

export function waitForShutdownSignal(includeStdinEnd = false): Promise<void> {
  return new Promise<void>((resolve) => {
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      if (includeStdinEnd) {
        process.stdin.off("end", stop);
      }
      resolve();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    if (includeStdinEnd) {
      process.stdin.on("end", stop);
    }
  });
}

export function readStoredEnvelopes(dataDir: string): readonly SealedCapsuleEnvelope[] {
  const file = path.join(dataDir, "sync-envelopes.json");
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
  fs.writeFileSync(
    path.join(dataDir, "sync-envelopes.json"),
    `${JSON.stringify([...filtered, envelope], null, 2)}\n`,
    "utf8",
  );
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

export async function withVaultStore<T>(
  dataDir: string,
  fn: (store: VaultStoreHandle) => Promise<T>,
  masterKeyHex?: string,
): Promise<T> {
  const effectiveKey = masterKeyHex ?? process.env.NUBSTACK_MASTER_KEY ?? readPersistedMasterKey(dataDir);
  const store = await Effect.runPromise(
    openVaultStore({
      dataDir,
      ...(effectiveKey !== undefined && effectiveKey.length > 0 ? { masterKeyHex: effectiveKey } : {}),
    }),
  );
  try {
    return await fn(store);
  } finally {
    await Effect.runPromise(store.close());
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
  const identity = await Effect.runPromise(generateDeviceIdentity(targetPlatform));
  const created: NodeMetadata = {
    vaultId: vaultId ?? `vault-${slugify(os.hostname())}`,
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
    await Effect.runPromise(
      store.putBlob({
        bytes,
        mimeKind: blob.mimeKind,
        logicalPath: blob.logicalPath,
      }),
    );
    blobsStored += 1;
  }

  const batchResult = await Effect.runPromise(
    store.ingestBatch({
      sourceId: batch.sourceId,
      nextCursor: batch.nextCursor,
      people: batch.people.map((person) => ({
        personId: person.personId,
        displayName: person.displayName,
      })),
      identities: batch.identities.map((identity) => ({
        namespace: identity.namespace,
        handle: identity.handle,
        personId: identity.personId,
      })),
      items: batch.items.map((item) => {
        const authorPersonId = item.authorPersonId.trim().length > 0 ? item.authorPersonId.trim() : "unknown-sender";
        return {
          itemId: item.itemId,
          threadId: item.threadId,
          space: item.space,
          kind: item.kind,
          sourceId: item.sourceId,
          sourceSeq: item.sourceSeq,
          blobSha256: item.blobSha256,
          authorPersonId,
          authorName: "",
          title: item.title,
          body: item.body,
          logicalPath: item.logicalPath,
          sensitivity: item.space === "PersonalComms" ? "PersonalLevel" : "StandardLevel",
          createdAt: item.timestampMs,
          metadataJson: JSON.stringify({ ...item.metadata, isFromMe: item.isFromMe }),
        };
      }),
    }),
  );

  return {
    sourceId: batch.sourceId,
    blobsStored,
    peopleAdded: batchResult.peopleAdded,
    identitiesLinked: batchResult.identitiesLinked,
    itemsIngested: batchResult.itemsIngested,
    nextCursor: batchResult.nextCursor,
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
