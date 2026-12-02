// spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"
import * as crypto from "node:crypto";
import { type TinyCloudBlobClient } from "./types.ts";

export type DevicePlatform =
  | "MacDevice"
  | "VpsDevice"
  | "PiDevice"
  | "LinuxDevice"
  | "WindowsDevice"
  | "PhoneDevice";

export interface HlcStamp {
  readonly wallTime: number;
  readonly logical: number;
}

export type DeltaOperation =
  | {
      readonly op: "putItem";
      readonly itemId: string;
      readonly threadId: string;
      readonly space: string;
      readonly kind: string;
      readonly sourceId: string;
      readonly sourceSeq: number;
      readonly title: string;
      readonly body: string;
      readonly authorPersonId: string;
      readonly createdAt: number;
    }
  | {
      readonly op: "putBlobMeta";
      readonly sha256: string;
      readonly byteSize: number;
      readonly mimeKind: string;
      readonly logicalPath: string;
    }
  | {
      readonly op: "upsertPerson";
      readonly personId: string;
      readonly displayName: string;
    }
  | {
      readonly op: "linkIdentity";
      readonly namespace: string;
      readonly handle: string;
      readonly personId: string;
    }
  | {
      readonly op: "note";
      readonly key: string;
      readonly value: string;
    };

export interface CapsulePlaintext {
  readonly vaultId: string;
  readonly authorDid: string;
  readonly hlc: HlcStamp;
  readonly operations: readonly DeltaOperation[];
}

export interface DeviceKeypair {
  readonly did: string;
  readonly platform: DevicePlatform;
  readonly ed25519PublicKeyHex: string;
  readonly ed25519PrivateKeyPem: string;
  readonly ed25519PublicKeyPem: string;
  readonly x25519PublicKeyHex: string;
  readonly x25519PrivateKeyPem: string;
  readonly x25519PublicKeyPem: string;
}

export interface PublicDeviceKey {
  readonly did: string;
  readonly platform: DevicePlatform;
  readonly ed25519PublicKeyHex: string;
  readonly x25519PublicKeyHex: string;
}

export interface RecipientKeyWrap {
  readonly recipientDid: string;
  readonly ephemeralX25519PublicHex: string;
  readonly ivHex: string;
  readonly tagHex: string;
  readonly wrappedKeyB64: string;
}

export interface SealedCapsuleEnvelope {
  readonly version: 1;
  readonly sha256: string;
  readonly authorDid: string;
  readonly hlc: HlcStamp;
  readonly ivHex: string;
  readonly ciphertextTag: string;
  readonly ciphertextB64: string;
  readonly recipients: readonly RecipientKeyWrap[];
  readonly signatureB64Url: string;
}

export interface OpenCapsuleOptions {
  readonly authorizedDids?: readonly string[];
}

export const DEFAULT_CAPSULE_PREFIX = "nubstack/capsules/";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

function sha256Hex(data: Uint8Array | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function base58Encode(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits: number[] = [0];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i] ?? 0;
    for (let j = 0; j < digits.length; j++) {
      carry += (digits[j] ?? 0) << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--) {
    out += BASE58_ALPHABET[digits[i] ?? 0] ?? "";
  }
  return out;
}

function base58Decode(encoded: string): Uint8Array {
  if (encoded.length === 0) return new Uint8Array(0);
  let zeros = 0;
  while (zeros < encoded.length && encoded[zeros] === "1") zeros++;
  const bytes: number[] = [0];
  for (let i = zeros; i < encoded.length; i++) {
    const ch = encoded[i] ?? "";
    const val = BASE58_ALPHABET.indexOf(ch);
    if (val < 0) throw new Error(`Invalid base58 character: ${ch}`);
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += (bytes[j] ?? 0) * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const result = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    result[zeros + i] = bytes[bytes.length - 1 - i] ?? 0;
  }
  return result;
}

export function didKeyFromEd25519Raw(rawPub32: Uint8Array): string {
  const multicodec = new Uint8Array(2 + rawPub32.length);
  multicodec[0] = 0xed;
  multicodec[1] = 0x01;
  multicodec.set(rawPub32, 2);
  return `did:key:z${base58Encode(multicodec)}`;
}

export function decodeDidKeyEd25519(did: string): Uint8Array {
  if (!did.startsWith("did:key:z")) {
    throw new Error(`Unsupported DID format: ${did}`);
  }
  const decoded = base58Decode(did.slice("did:key:z".length));
  if (decoded.length !== 34 || decoded[0] !== 0xed || decoded[1] !== 0x01) {
    throw new Error("DID does not encode an Ed25519 multicodec public key");
  }
  return decoded.slice(2);
}

export function generateDeviceIdentity(platform: DevicePlatform): DeviceKeypair {
  const ed = crypto.generateKeyPairSync("ed25519");
  const x = crypto.generateKeyPairSync("x25519");
  const edSpkiDer = ed.publicKey.export({ type: "spki", format: "der" });
  const edRaw = new Uint8Array(edSpkiDer.subarray(edSpkiDer.length - 32));
  const xSpkiDer = x.publicKey.export({ type: "spki", format: "der" });
  const xRaw = new Uint8Array(xSpkiDer.subarray(xSpkiDer.length - 32));
  return {
    did: didKeyFromEd25519Raw(edRaw),
    platform,
    ed25519PublicKeyHex: Buffer.from(edRaw).toString("hex"),
    ed25519PrivateKeyPem: ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    ed25519PublicKeyPem: ed.publicKey.export({ type: "spki", format: "pem" }).toString(),
    x25519PublicKeyHex: Buffer.from(xRaw).toString("hex"),
    x25519PrivateKeyPem: x.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    x25519PublicKeyPem: x.publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

export function toPublicDeviceKey(identity: DeviceKeypair): PublicDeviceKey {
  return {
    did: identity.did,
    platform: identity.platform,
    ed25519PublicKeyHex: identity.ed25519PublicKeyHex,
    x25519PublicKeyHex: identity.x25519PublicKeyHex,
  };
}

export function signDidBytes(identity: DeviceKeypair, payload: Uint8Array): string {
  const sig = crypto.sign(null, payload, crypto.createPrivateKey(identity.ed25519PrivateKeyPem));
  return sig.toString("base64url");
}

export function verifyDidSignature(
  did: string,
  payload: Uint8Array,
  signatureB64Url: string,
): boolean {
  const rawPub = decodeDidKeyEd25519(did);
  const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(rawPub)]);
  const pubKey = crypto.createPublicKey({ key: spkiDer, format: "der", type: "spki" });
  const sig = Buffer.from(signatureB64Url, "base64url");
  return crypto.verify(null, payload, pubKey, sig);
}

function deriveX25519Kek(
  privateKey: crypto.KeyObject,
  peerPublicHex: string,
  recipientDid: string,
): Uint8Array {
  const peerRaw = Buffer.from(peerPublicHex, "hex");
  if (peerRaw.length !== 32) {
    throw new Error("Invalid X25519 public key length (expected 32 bytes)");
  }
  const peerSpki = Buffer.concat([X25519_SPKI_PREFIX, peerRaw]);
  const peerPub = crypto.createPublicKey({ key: peerSpki, format: "der", type: "spki" });
  const shared = crypto.diffieHellman({ privateKey, publicKey: peerPub });
  return new Uint8Array(
    crypto.hkdfSync(
      "sha256",
      shared,
      Buffer.from("nubstack-sync-wrap-v1", "utf8"),
      Buffer.from(recipientDid, "utf8"),
      32,
    ),
  );
}

function aesGcmSeal(
  plaintext: Uint8Array,
  cek: Uint8Array,
  aad: string,
): { readonly ivHex: string; readonly tagHex: string; readonly ciphertextB64: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", cek, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    ivHex: iv.toString("hex"),
    tagHex: cipher.getAuthTag().toString("hex"),
    ciphertextB64: encrypted.toString("base64"),
  };
}

function aesGcmOpen(
  ciphertextB64: string,
  cek: Uint8Array,
  ivHex: string,
  tagHex: string,
  aad: string,
): Uint8Array {
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  if (iv.length !== 12) {
    throw new Error("Invalid AES-GCM IV length (expected 12 bytes)");
  }
  if (tag.length !== 16) {
    throw new Error("Invalid AES-GCM auth tag length (expected 16 bytes)");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", cek, iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, "base64")),
    decipher.final(),
  ]);
  return new Uint8Array(plain);
}

function wrapKeyForRecipient(
  cek: Uint8Array,
  recipientX25519Hex: string,
  recipientDid: string,
): RecipientKeyWrap {
  const eph = crypto.generateKeyPairSync("x25519");
  const ephSpkiDer = eph.publicKey.export({ type: "spki", format: "der" });
  const ephRaw = new Uint8Array(ephSpkiDer.subarray(ephSpkiDer.length - 32));
  const kek = deriveX25519Kek(eph.privateKey, recipientX25519Hex, recipientDid);
  const sealed = aesGcmSeal(cek, kek, recipientDid);
  return {
    recipientDid,
    ephemeralX25519PublicHex: Buffer.from(ephRaw).toString("hex"),
    ivHex: sealed.ivHex,
    tagHex: sealed.tagHex,
    wrappedKeyB64: sealed.ciphertextB64,
  };
}

function unwrapKeyForRecipient(
  recipientPrivateKeyPem: string,
  recipientDid: string,
  ephemeralX25519PublicHex: string,
  ivHex: string,
  tagHex: string,
  wrappedKeyB64: string,
): Uint8Array {
  const priv = crypto.createPrivateKey(recipientPrivateKeyPem);
  const kek = deriveX25519Kek(priv, ephemeralX25519PublicHex, recipientDid);
  return aesGcmOpen(wrappedKeyB64, kek, ivHex, tagHex, recipientDid);
}

export function computeEnvelopeSha256(envelope: {
  readonly version: 1;
  readonly authorDid: string;
  readonly hlc: HlcStamp;
  readonly ivHex: string;
  readonly ciphertextTag: string;
  readonly ciphertextB64: string;
  readonly recipients: readonly RecipientKeyWrap[];
}): string {
  const sortedRecipients = [...envelope.recipients]
    .sort((a, b) => (a.recipientDid < b.recipientDid ? -1 : a.recipientDid > b.recipientDid ? 1 : 0))
    .map(
      (r) =>
        `${r.recipientDid}:${r.ephemeralX25519PublicHex}:${r.ivHex}:${r.tagHex}:${r.wrappedKeyB64}`,
    )
    .join("|");
  const canonical = [
    String(envelope.version),
    envelope.authorDid,
    `${envelope.hlc.wallTime}:${envelope.hlc.logical}`,
    envelope.ivHex,
    envelope.ciphertextTag,
    envelope.ciphertextB64,
    sortedRecipients,
  ].join("\n");
  return sha256Hex(canonical);
}

export function parseSealedCapsuleEnvelope(raw: unknown): SealedCapsuleEnvelope {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Envelope must be an object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj["version"] !== 1) {
    throw new Error("Envelope version must be 1");
  }
  const sha256 = typeof obj["sha256"] === "string" ? obj["sha256"] : "";
  const authorDid = typeof obj["authorDid"] === "string" ? obj["authorDid"] : "";
  const ivHex = typeof obj["ivHex"] === "string" ? obj["ivHex"] : "";
  const ciphertextTag = typeof obj["ciphertextTag"] === "string" ? obj["ciphertextTag"] : "";
  const ciphertextB64 = typeof obj["ciphertextB64"] === "string" ? obj["ciphertextB64"] : "";
  const signatureB64Url = typeof obj["signatureB64Url"] === "string" ? obj["signatureB64Url"] : "";
  const rawHlc = obj["hlc"];
  const rawRecipients = obj["recipients"];
  if (
    sha256 === "" ||
    authorDid === "" ||
    ivHex === "" ||
    ciphertextTag === "" ||
    ciphertextB64 === "" ||
    signatureB64Url === "" ||
    typeof rawHlc !== "object" ||
    rawHlc === null ||
    !Array.isArray(rawRecipients)
  ) {
    throw new Error("Missing required sealed capsule fields");
  }
  const hlcObj = rawHlc as Record<string, unknown>;
  const wallTime =
    typeof hlcObj["wallTime"] === "number" && Number.isSafeInteger(hlcObj["wallTime"])
      ? hlcObj["wallTime"]
      : 0;
  const logical =
    typeof hlcObj["logical"] === "number" && Number.isSafeInteger(hlcObj["logical"])
      ? hlcObj["logical"]
      : -1;
  if (wallTime <= 0 || logical < 0) {
    throw new Error("Invalid HLC stamp in sealed capsule");
  }
  const recipients: RecipientKeyWrap[] = [];
  for (const item of rawRecipients) {
    if (typeof item !== "object" || item === null) {
      throw new Error("Invalid recipient wrap entry");
    }
    const r = item as Record<string, unknown>;
    if (
      typeof r["recipientDid"] !== "string" ||
      typeof r["ephemeralX25519PublicHex"] !== "string" ||
      typeof r["ivHex"] !== "string" ||
      typeof r["tagHex"] !== "string" ||
      typeof r["wrappedKeyB64"] !== "string"
    ) {
      throw new Error("Incomplete recipient key wrap");
    }
    recipients.push({
      recipientDid: r["recipientDid"],
      ephemeralX25519PublicHex: r["ephemeralX25519PublicHex"],
      ivHex: r["ivHex"],
      tagHex: r["tagHex"],
      wrappedKeyB64: r["wrappedKeyB64"],
    });
  }
  return {
    version: 1,
    sha256,
    authorDid,
    hlc: { wallTime, logical },
    ivHex,
    ciphertextTag,
    ciphertextB64,
    recipients,
    signatureB64Url,
  };
}

export function sealDeltaCapsule(
  author: DeviceKeypair,
  recipients: readonly PublicDeviceKey[],
  plaintext: CapsulePlaintext,
): SealedCapsuleEnvelope {
  if (plaintext.authorDid !== author.did) {
    throw new Error("Plaintext authorDid must match authoring DeviceKeypair DID");
  }
  const uniqueRecipients = new Map<string, PublicDeviceKey>();
  uniqueRecipients.set(author.did, toPublicDeviceKey(author));
  for (const peer of recipients) {
    uniqueRecipients.set(peer.did, peer);
  }
  const cek = new Uint8Array(crypto.randomBytes(32));
  const aad = `${author.did}:${plaintext.hlc.wallTime}:${plaintext.hlc.logical}`;
  const sealed = aesGcmSeal(Buffer.from(JSON.stringify(plaintext), "utf8"), cek, aad);

  const wrappedRecipients: RecipientKeyWrap[] = [];
  for (const peer of uniqueRecipients.values()) {
    wrappedRecipients.push(wrapKeyForRecipient(cek, peer.x25519PublicKeyHex, peer.did));
  }

  const unsigned = {
    version: 1 as const,
    authorDid: author.did,
    hlc: plaintext.hlc,
    ivHex: sealed.ivHex,
    ciphertextTag: sealed.tagHex,
    ciphertextB64: sealed.ciphertextB64,
    recipients: wrappedRecipients,
  };
  const sha256 = computeEnvelopeSha256(unsigned);
  const signatureB64Url = signDidBytes(author, Buffer.from(sha256, "utf8"));
  return {
    ...unsigned,
    sha256,
    signatureB64Url,
  };
}

export function openDeltaCapsule(
  recipient: DeviceKeypair,
  envelope: SealedCapsuleEnvelope,
  options?: OpenCapsuleOptions,
): CapsulePlaintext {
  const expectedSha = computeEnvelopeSha256(envelope);
  if (expectedSha !== envelope.sha256) {
    throw new Error(
      `Capsule SHA-256 mismatch: expected ${expectedSha}, got ${envelope.sha256}`,
    );
  }
  if (
    options?.authorizedDids !== undefined &&
    !options.authorizedDids.includes(envelope.authorDid)
  ) {
    throw new Error(`Author DID ${envelope.authorDid} is not authorized`);
  }
  const validSig = verifyDidSignature(
    envelope.authorDid,
    Buffer.from(envelope.sha256, "utf8"),
    envelope.signatureB64Url,
  );
  if (!validSig) {
    throw new Error(`Ed25519 signature invalid for capsule ${envelope.sha256}`);
  }
  const wrap = envelope.recipients.find((r) => r.recipientDid === recipient.did);
  if (wrap === undefined) {
    throw new Error(`Device ${recipient.did} is not a recipient of capsule ${envelope.sha256}`);
  }
  const cek = unwrapKeyForRecipient(
    recipient.x25519PrivateKeyPem,
    recipient.did,
    wrap.ephemeralX25519PublicHex,
    wrap.ivHex,
    wrap.tagHex,
    wrap.wrappedKeyB64,
  );
  const aad = `${envelope.authorDid}:${envelope.hlc.wallTime}:${envelope.hlc.logical}`;
  const plainBytes = aesGcmOpen(
    envelope.ciphertextB64,
    cek,
    envelope.ivHex,
    envelope.ciphertextTag,
    aad,
  );
  const parsedUnknown = JSON.parse(Buffer.from(plainBytes).toString("utf8")) as unknown;
  if (typeof parsedUnknown !== "object" || parsedUnknown === null || Array.isArray(parsedUnknown)) {
    throw new Error("Decrypted capsule payload must be an object");
  }
  const obj = parsedUnknown as Record<string, unknown>;
  const rawHlc = obj["hlc"];
  if (
    typeof obj["vaultId"] !== "string" ||
    obj["vaultId"] === "" ||
    typeof obj["authorDid"] !== "string" ||
    typeof rawHlc !== "object" ||
    rawHlc === null ||
    !Array.isArray(obj["operations"])
  ) {
    throw new Error("Decrypted capsule payload missing required fields");
  }
  const hlc = rawHlc as Record<string, unknown>;
  if (hlc["wallTime"] !== envelope.hlc.wallTime || hlc["logical"] !== envelope.hlc.logical) {
    throw new Error("Decrypted payload HLC does not match envelope HLC");
  }
  if (obj["authorDid"] !== envelope.authorDid) {
    throw new Error("Decrypted payload authorDid does not match envelope authorDid");
  }
  return parsedUnknown as CapsulePlaintext;
}

export function capsuleKeyFor(sha256: string, prefix = DEFAULT_CAPSULE_PREFIX): string {
  return `${prefix}${sha256}.json`;
}

export function extractCapsuleHashes(
  keys: readonly string[],
  prefix = DEFAULT_CAPSULE_PREFIX,
): readonly string[] {
  const hashes: string[] = [];
  for (const key of keys) {
    const trimmed = key.startsWith(prefix) ? key.slice(prefix.length) : key;
    if (trimmed.endsWith(".json")) {
      const sha = trimmed.slice(0, -".json".length);
      if (/^[0-9a-f]{64}$/.test(sha)) hashes.push(sha);
    }
  }
  return hashes.sort();
}

export interface StandaloneCapsuleStore {
  readonly prefix: string;
  keyFor(sha256: string): string;
  putCapsule(envelope: SealedCapsuleEnvelope): Promise<{ readonly sha256: string; readonly acked: true }>;
  getCapsule(sha256: string): Promise<SealedCapsuleEnvelope | undefined>;
  hasCapsule(sha256: string): Promise<boolean>;
  listCapsuleHashes(): Promise<readonly string[]>;
}

export function createStandaloneCapsuleStore(config: {
  readonly client: TinyCloudBlobClient;
  readonly prefix?: string;
}): StandaloneCapsuleStore {
  const prefix = config.prefix ?? DEFAULT_CAPSULE_PREFIX;
  const keyFor = (sha256: string) => capsuleKeyFor(sha256, prefix);

  return {
    prefix,
    keyFor,
    async putCapsule(envelope: SealedCapsuleEnvelope) {
      await config.client.put(keyFor(envelope.sha256), JSON.stringify(envelope));
      return { sha256: envelope.sha256, acked: true as const };
    },
    async getCapsule(sha256: string) {
      const raw = await config.client.get(keyFor(sha256));
      if (raw === undefined) return undefined;
      return parseSealedCapsuleEnvelope(JSON.parse(raw) as unknown);
    },
    async hasCapsule(sha256: string) {
      return (await config.client.get(keyFor(sha256))) !== undefined;
    },
    async listCapsuleHashes() {
      const keys = await config.client.list(prefix);
      return extractCapsuleHashes(keys, prefix);
    },
  };
}
