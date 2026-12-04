// spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"
export {
  PACKAGE_VERSION,
  TinyCloudClientError,
  assertValidTinyCloudKey,
  joinTinyCloudKey,
  normalizeListedKeys,
  normalizeOuterPrefix,
  type KeyNormalizationOptions,
  type TinyCloudBlobClient,
  type TinyCloudBlobClientHandle,
  type TinyCloudClientErrorCode,
  type TinyCloudClientErrorDetails,
} from "./types.ts";

export {
  createCliTinyCloudBlobClient,
  type CliTinyCloudBlobClientOptions,
} from "./cli-client.ts";

export {
  connectSdkTinyCloudBlobClient,
  createSdkTinyCloudBlobClient,
  type ConnectSdkTinyCloudOptions,
  type ConnectedSdkTinyCloudClient,
  type SdkTinyCloudBlobClientOptions,
  type TinyCloudSdkErrorLike,
  type TinyCloudSdkKvLike,
  type TinyCloudSdkNodeConfigLike,
  type TinyCloudSdkNodeHandle,
  type TinyCloudSdkNodeLike,
  type TinyCloudSdkSignerLike,
} from "./sdk-client.ts";

export {
  DEFAULT_CAPSULE_PREFIX,
  capsuleKeyFor,
  computeEnvelopeSha256,
  createStandaloneCapsuleStore,
  decodeDidKeyEd25519,
  didKeyFromEd25519Raw,
  extractCapsuleHashes,
  generateDeviceIdentity,
  openDeltaCapsule,
  parseSealedCapsuleEnvelope,
  sealDeltaCapsule,
  signDidBytes,
  toPublicDeviceKey,
  verifyDidSignature,
  type CapsulePlaintext,
  type DeltaOperation,
  type DeviceKeypair,
  type DevicePlatform,
  type HlcStamp,
  type OpenCapsuleOptions,
  type PublicDeviceKey,
  type RecipientKeyWrap,
  type SealedCapsuleEnvelope,
  type StandaloneCapsuleStore,
} from "./capsule.ts";

export {
  runCli,
  type CliClientFactoryContext,
  type CliClientHandleResult,
  type CliCommandExecResult,
  type CliCommandName,
  type CliIo,
  type CliMode,
} from "./cli.ts";
