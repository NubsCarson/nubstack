// spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"
import {
  type KeyNormalizationOptions,
  type TinyCloudBlobClientHandle,
  TinyCloudClientError,
  joinTinyCloudKey,
  normalizeListedKeys,
  normalizeOuterPrefix,
} from "./types.ts";

export interface TinyCloudSdkErrorLike {
  readonly code?: string;
  readonly message?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface TinyCloudSdkKvLike {
  put(
    key: string,
    value: unknown,
    options?: { readonly contentType?: string; readonly ifNoneMatch?: string },
  ): Promise<
    | { readonly ok: true; readonly data?: unknown }
    | { readonly ok: false; readonly error: TinyCloudSdkErrorLike }
  >;
  get<T = unknown>(
    key: string,
    options?: { readonly binary?: boolean },
  ): Promise<
    | { readonly ok: true; readonly data: { readonly data: T } }
    | { readonly ok: false; readonly error: TinyCloudSdkErrorLike }
  >;
  list(options?: {
    readonly prefix?: string;
    readonly limit?: number;
    readonly cursor?: string;
    readonly removePrefix?: boolean;
  }): Promise<
    | {
        readonly ok: true;
        readonly data: {
          readonly keys: readonly string[];
          readonly truncated?: boolean;
          readonly nextCursor?: string;
        };
      }
    | { readonly ok: false; readonly error: TinyCloudSdkErrorLike }
  >;
  delete?(key: string): Promise<
    | { readonly ok: true; readonly data?: unknown }
    | { readonly ok: false; readonly error: TinyCloudSdkErrorLike }
  >;
  readonly prefix?: string;
}

export interface TinyCloudSdkNodeHandle {
  readonly kv: TinyCloudSdkKvLike;
  space?(nameOrUri: string): { readonly kv: TinyCloudSdkKvLike };
  kvForSpace?(spaceUri: string): TinyCloudSdkKvLike;
}

export interface TinyCloudSdkNodeLike extends TinyCloudSdkNodeHandle {
  readonly address: string | undefined;
  readonly did: string;
  readonly spaceId: string | undefined;
  space(nameOrUri: string): { readonly kv: TinyCloudSdkKvLike };
  kvForSpace(spaceUri: string): TinyCloudSdkKvLike;
  signIn(): Promise<unknown>;
  signOut(): Promise<void>;
}

export interface TinyCloudSdkSignerLike {
  getAddress(): Promise<string>;
  getChainId(): Promise<number>;
  signMessage(message: Uint8Array | string): Promise<string>;
}

export type TinyCloudSdkNodeConfigLike = Readonly<Record<string, unknown>>;

export interface SdkTinyCloudBlobClientOptions extends KeyNormalizationOptions {
  readonly node?: TinyCloudSdkNodeHandle;
  readonly space?: string;
  readonly kv?: TinyCloudSdkKvLike;
  readonly contentType?: string;
  readonly ifNoneMatch?: "*";
  readonly listPageLimit?: number;
  readonly maxListPages?: number;
}

export interface ConnectSdkTinyCloudOptions extends KeyNormalizationOptions {
  readonly privateKey?: string;
  readonly signer?: TinyCloudSdkSignerLike;
  readonly host: string;
  readonly spacePrefix?: string;
  readonly autoCreateSpace?: boolean;
  readonly autoBootstrapAccount?: boolean;
  readonly enablePublicSpace?: boolean;
  readonly autoDiscoverLocalNode?: boolean;
  readonly tinycloudRegistryUrl?: string;
  readonly nodeConfig?: TinyCloudSdkNodeConfigLike;
  readonly contentType?: string;
  readonly ifNoneMatch?: "*";
  readonly listPageLimit?: number;
  readonly maxListPages?: number;
  readonly sdkModuleLoader?: () => Promise<unknown>;
}

export interface ConnectedSdkTinyCloudClient {
  readonly client: TinyCloudBlobClientHandle;
  readonly node: TinyCloudSdkNodeLike;
  readonly address: string | undefined;
  readonly did: string;
  readonly spaceId: string | undefined;
  readonly host: string;
  close(): Promise<void>;
}

interface DynamicTinyCloudNodeSdkModule {
  readonly TinyCloudNode: new (config: Record<string, unknown>) => TinyCloudSdkNodeLike;
  readonly ownerFullAccess: (spacePrefix?: string) => Record<string, unknown>;
}

const DEFAULT_MAX_LIST_PAGES = 200;
const TINYCLOUD_NODE_SDK_SPECIFIER = "@tinycloud/node-sdk";

function isSdkNotFoundError(error: TinyCloudSdkErrorLike): boolean {
  const status = error.meta?.["status"];
  return error.code === "KV_NOT_FOUND" || error.code === "NOT_FOUND" || status === 404;
}

function decodeKvDataToUtf8(data: unknown): string {
  if (typeof data === "string") return data;
  if (data instanceof Uint8Array) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  return JSON.stringify(data);
}

function resolveKvHandle(options: SdkTinyCloudBlobClientOptions): TinyCloudSdkKvLike {
  if (options.kv !== undefined) {
    return options.kv;
  }
  if (options.node !== undefined) {
    if (options.space !== undefined && options.space !== "") {
      if (options.space.startsWith("tinycloud:")) {
        if (typeof options.node.kvForSpace !== "function") {
          throw new TinyCloudClientError(
            "Provided TinyCloud node handle does not implement kvForSpace()",
            { code: "SDK_ERROR" },
          );
        }
        return options.node.kvForSpace(options.space);
      }
      if (typeof options.node.space !== "function") {
        throw new TinyCloudClientError(
          "Provided TinyCloud node handle does not implement space()",
          { code: "SDK_ERROR" },
        );
      }
      return options.node.space(options.space).kv;
    }
    return options.node.kv;
  }
  throw new TinyCloudClientError(
    "createSdkTinyCloudBlobClient requires either `kv` or a signed-in `node`",
    { code: "SDK_ERROR" },
  );
}

function isPrefixedKv(kv: TinyCloudSdkKvLike): boolean {
  return typeof kv.prefix === "string" && kv.prefix.length > 0;
}

async function loadTinyCloudNodeSdk(
  moduleLoader?: () => Promise<unknown>,
): Promise<DynamicTinyCloudNodeSdkModule> {
  let mod: unknown;
  try {
    const specifier: string = TINYCLOUD_NODE_SDK_SPECIFIER;
    mod = moduleLoader !== undefined ? await moduleLoader() : ((await import(specifier)) as unknown);
  } catch (cause) {
    throw new TinyCloudClientError(
      'Optional peer dependency "@tinycloud/node-sdk" is not installed or failed to load. Install `@tinycloud/node-sdk` (>=3.18.0 <4.0.0) to use connectSdkTinyCloudBlobClient(), or use the zero-EGPL createCliTinyCloudBlobClient() or structural createSdkTinyCloudBlobClient({ kv }) instead.',
      {
        code: "SDK_NOT_INSTALLED",
        cause,
      },
    );
  }

  if (
    typeof mod !== "object" ||
    mod === null ||
    typeof (mod as Record<string, unknown>)["TinyCloudNode"] !== "function" ||
    typeof (mod as Record<string, unknown>)["ownerFullAccess"] !== "function"
  ) {
    throw new TinyCloudClientError(
      'Loaded "@tinycloud/node-sdk" module is missing expected `TinyCloudNode` or `ownerFullAccess` exports',
      {
        code: "SDK_ERROR",
      },
    );
  }

  return mod as DynamicTinyCloudNodeSdkModule;
}

export function createSdkTinyCloudBlobClient(
  options: SdkTinyCloudBlobClientOptions,
): TinyCloudBlobClientHandle {
  const kv = resolveKvHandle(options);
  const outerPrefix = normalizeOuterPrefix(options.keyPrefix);
  const stripListPrefix = options.stripListPrefix ?? false;
  const contentType = options.contentType ?? "application/json";
  const maxListPages = options.maxListPages ?? DEFAULT_MAX_LIST_PAGES;

  if (
    options.listPageLimit !== undefined &&
    (!Number.isInteger(options.listPageLimit) ||
      options.listPageLimit < 1 ||
      options.listPageLimit > 1000)
  ) {
    throw new TinyCloudClientError("listPageLimit must be an integer between 1 and 1000", {
      code: "INVALID_KEY",
    });
  }

  if (!Number.isInteger(maxListPages) || maxListPages < 1) {
    throw new TinyCloudClientError("maxListPages must be a positive integer", {
      code: "INVALID_KEY",
    });
  }

  return {
    async put(key: string, body: string): Promise<void> {
      const fullKey = joinTinyCloudKey(outerPrefix, key);
      const bytes = Buffer.from(body, "utf8");
      const putOpts: { contentType: string; ifNoneMatch?: string } = { contentType };
      if (options.ifNoneMatch === "*") {
        putOpts.ifNoneMatch = "*";
      }
      const res = await kv.put(fullKey, bytes, putOpts);
      if (res.ok) return;

      if (options.ifNoneMatch === "*" && res.error.code === "KV_PRECONDITION_FAILED") {
        return;
      }
      throw new TinyCloudClientError(
        `TinyCloud SDK kv.put failed for "${fullKey}": ${res.error.message ?? res.error.code ?? "unknown error"}`,
        {
          code: "SDK_ERROR",
          serviceCode: res.error.code,
          cause: res.error,
        },
      );
    },

    async get(key: string): Promise<string | undefined> {
      const fullKey = joinTinyCloudKey(outerPrefix, key);
      const res = await kv.get(fullKey, { binary: true });
      if (res.ok) {
        return decodeKvDataToUtf8(res.data.data);
      }
      if (isSdkNotFoundError(res.error)) {
        return undefined;
      }
      throw new TinyCloudClientError(
        `TinyCloud SDK kv.get failed for "${fullKey}": ${res.error.message ?? res.error.code ?? "unknown error"}`,
        {
          code: "SDK_ERROR",
          serviceCode: res.error.code,
          cause: res.error,
        },
      );
    },

    async list(prefix: string): Promise<readonly string[]> {
      const fullPrefix = joinTinyCloudKey(outerPrefix, prefix, true);
      const prefixedService = isPrefixedKv(kv);
      const collected: string[] = [];
      let cursor: string | undefined;
      const seenCursors = new Set<string>();

      for (let page = 0; page < maxListPages; page++) {
        const listOpts: {
          prefix?: string;
          limit?: number;
          cursor?: string;
          removePrefix?: boolean;
        } = {};
        if (!prefixedService && fullPrefix !== "") {
          listOpts.prefix = fullPrefix;
        }
        if (options.listPageLimit !== undefined) {
          listOpts.limit = options.listPageLimit;
        }
        if (cursor !== undefined) {
          listOpts.cursor = cursor;
        }
        if (prefixedService) {
          listOpts.removePrefix = true;
        }

        const res = await kv.list(listOpts);
        if (!res.ok) {
          throw new TinyCloudClientError(
            `TinyCloud SDK kv.list failed for prefix "${fullPrefix}": ${res.error.message ?? res.error.code ?? "unknown error"}`,
            {
              code: "SDK_ERROR",
              serviceCode: res.error.code,
              cause: res.error,
            },
          );
        }

        for (const k of res.data.keys) {
          const normalized = k.replace(/^\/+/, "");
          if (prefixedService && fullPrefix !== "" && !normalized.startsWith(fullPrefix)) {
            continue;
          }
          collected.push(normalized);
        }

        if (res.data.truncated !== true) {
          return normalizeListedKeys(collected, outerPrefix, prefix, stripListPrefix);
        }
        if (res.data.nextCursor === undefined || res.data.nextCursor === "") {
          throw new TinyCloudClientError(
            `TinyCloud SDK kv.list for "${fullPrefix}" reported truncated=true without nextCursor`,
            { code: "PAGINATION_ERROR" },
          );
        }
        if (seenCursors.has(res.data.nextCursor)) {
          throw new TinyCloudClientError(
            `TinyCloud SDK kv.list stalled on repeated cursor "${res.data.nextCursor}"`,
            { code: "PAGINATION_ERROR" },
          );
        }
        seenCursors.add(res.data.nextCursor);
        cursor = res.data.nextCursor;
      }

      throw new TinyCloudClientError(
        `TinyCloud SDK kv.list exceeded maxListPages (${maxListPages}) for "${fullPrefix}"`,
        { code: "PAGINATION_ERROR" },
      );
    },

    async delete(key: string): Promise<void> {
      if (typeof kv.delete !== "function") {
        throw new TinyCloudClientError("Underlying KV service does not support delete()", {
          code: "SDK_ERROR",
        });
      }
      const fullKey = joinTinyCloudKey(outerPrefix, key);
      const res = await kv.delete(fullKey);
      if (res.ok) return;
      if (isSdkNotFoundError(res.error)) return;
      throw new TinyCloudClientError(
        `TinyCloud SDK kv.delete failed for "${fullKey}": ${res.error.message ?? res.error.code ?? "unknown error"}`,
        {
          code: "SDK_ERROR",
          serviceCode: res.error.code,
          cause: res.error,
        },
      );
    },
  };
}

export async function connectSdkTinyCloudBlobClient(
  options: ConnectSdkTinyCloudOptions,
): Promise<ConnectedSdkTinyCloudClient> {
  if (typeof options.host !== "string" || options.host.trim() === "") {
    throw new TinyCloudClientError("connectSdkTinyCloudBlobClient requires a non-empty `host` URL", {
      code: "SDK_ERROR",
    });
  }
  const hasPrivateKey =
    typeof options.privateKey === "string" && options.privateKey.trim().length > 0;
  if (!hasPrivateKey && options.signer === undefined) {
    throw new TinyCloudClientError(
      "connectSdkTinyCloudBlobClient requires either `privateKey` or `signer`",
      { code: "SDK_ERROR" },
    );
  }
  if (
    options.listPageLimit !== undefined &&
    (!Number.isInteger(options.listPageLimit) ||
      options.listPageLimit < 1 ||
      options.listPageLimit > 1000)
  ) {
    throw new TinyCloudClientError("listPageLimit must be an integer between 1 and 1000", {
      code: "INVALID_KEY",
    });
  }
  normalizeOuterPrefix(options.keyPrefix);
  if (
    options.maxListPages !== undefined &&
    (!Number.isInteger(options.maxListPages) || options.maxListPages < 1)
  ) {
    throw new TinyCloudClientError("maxListPages must be a positive integer", {
      code: "INVALID_KEY",
    });
  }

  const { TinyCloudNode, ownerFullAccess } = await loadTinyCloudNodeSdk(options.sdkModuleLoader);

  const spacePrefix = options.spacePrefix ?? "default";
  const node = new TinyCloudNode({
    ...(options.nodeConfig ?? {}),
    ...(hasPrivateKey ? { privateKey: options.privateKey } : {}),
    ...(options.signer !== undefined ? { signer: options.signer } : {}),
    host: options.host,
    autoDiscoverLocalNode: options.autoDiscoverLocalNode ?? false,
    autoCreateSpace: options.autoCreateSpace ?? true,
    autoBootstrapAccount: options.autoBootstrapAccount ?? false,
    enablePublicSpace: options.enablePublicSpace ?? false,
    ...(options.tinycloudRegistryUrl !== undefined
      ? { tinycloudRegistryUrl: options.tinycloudRegistryUrl }
      : {}),
    ...ownerFullAccess(spacePrefix),
  });

  await node.signIn();

  let client: TinyCloudBlobClientHandle;
  try {
    client = createSdkTinyCloudBlobClient({
      node,
      keyPrefix: options.keyPrefix,
      stripListPrefix: options.stripListPrefix,
      contentType: options.contentType,
      ifNoneMatch: options.ifNoneMatch,
      listPageLimit: options.listPageLimit,
      maxListPages: options.maxListPages,
    });
  } catch (err) {
    await node.signOut().catch(() => {});
    throw err;
  }

  return {
    client,
    node,
    address: node.address,
    did: node.did,
    spaceId: node.spaceId,
    host: options.host,
    async close(): Promise<void> {
      await node.signOut();
    },
  };
}
