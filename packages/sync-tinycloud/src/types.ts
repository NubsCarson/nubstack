// spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"
export interface TinyCloudBlobClient {
  put(key: string, body: string): Promise<void>;
  get(key: string): Promise<string | undefined>;
  list(prefix: string): Promise<readonly string[]>;
}

export interface TinyCloudBlobClientHandle extends TinyCloudBlobClient {
  delete(key: string): Promise<void>;
}

export const PACKAGE_VERSION = "0.1.2";

export type TinyCloudClientErrorCode =
  | "INVALID_KEY"
  | "CLI_SPAWN_FAILED"
  | "CLI_TIMEOUT"
  | "CLI_ERROR"
  | "CLI_PARSE_ERROR"
  | "SDK_NOT_INSTALLED"
  | "SDK_ERROR"
  | "PAGINATION_ERROR";

export interface TinyCloudClientErrorDetails {
  readonly code: TinyCloudClientErrorCode;
  readonly exitCode?: number | null;
  readonly stderr?: string;
  readonly stdout?: string;
  readonly serviceCode?: string;
  readonly cause?: unknown;
}

export class TinyCloudClientError extends Error {
  readonly code: TinyCloudClientErrorCode;
  readonly exitCode?: number | null;
  readonly stderr?: string;
  readonly stdout?: string;
  readonly serviceCode?: string;

  constructor(message: string, details: TinyCloudClientErrorDetails) {
    super(message, details.cause !== undefined ? { cause: details.cause } : undefined);
    this.name = "TinyCloudClientError";
    this.code = details.code;
    this.exitCode = details.exitCode;
    this.stderr = details.stderr;
    this.stdout = details.stdout;
    this.serviceCode = details.serviceCode;
  }
}

export interface KeyNormalizationOptions {
  readonly keyPrefix?: string;
  readonly stripListPrefix?: boolean;
}

export function assertValidTinyCloudKey(
  key: string,
  options?: { readonly allowEmpty?: boolean },
): void {
  if (typeof key !== "string") {
    throw new TinyCloudClientError("TinyCloud KV key must be a string", { code: "INVALID_KEY" });
  }
  if (!options?.allowEmpty && key.length === 0) {
    throw new TinyCloudClientError("TinyCloud KV key must not be empty", { code: "INVALID_KEY" });
  }
  if (key.startsWith("-")) {
    throw new TinyCloudClientError(`TinyCloud KV key must not start with '-': ${key}`, {
      code: "INVALID_KEY",
    });
  }
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    if (code <= 32 || code === 127) {
      throw new TinyCloudClientError(
        `TinyCloud KV key contains whitespace or control character at index ${i}`,
        { code: "INVALID_KEY" },
      );
    }
  }
  const segments = key.split("/");
  if (segments.some((seg) => seg === "..")) {
    throw new TinyCloudClientError(`TinyCloud KV key must not contain '..' path segments: ${key}`, {
      code: "INVALID_KEY",
    });
  }
}

export function normalizeOuterPrefix(keyPrefix?: string): string {
  if (keyPrefix === undefined || keyPrefix === "") return "";
  const stripped = keyPrefix.replace(/^\/+/, "").replace(/\/+$/, "");
  if (stripped === "") return "";
  assertValidTinyCloudKey(stripped);
  return `${stripped}/`;
}

export function joinTinyCloudKey(outerPrefix: string, key: string, allowEmptyKey = false): string {
  const cleaned = key.replace(/^\/+/, "");
  assertValidTinyCloudKey(cleaned, { allowEmpty: allowEmptyKey });
  return `${outerPrefix}${cleaned}`;
}

export function normalizeListedKeys(
  rawKeys: readonly string[],
  outerPrefix: string,
  requestedPrefix: string,
  stripListPrefix: boolean,
): readonly string[] {
  const cleanRequested = requestedPrefix.replace(/^\/+/, "");
  const out = new Set<string>();
  for (const rawKey of rawKeys) {
    let key = rawKey.replace(/^\/+/, "");
    if (outerPrefix !== "" && key.startsWith(outerPrefix)) {
      key = key.slice(outerPrefix.length);
    }
    if (stripListPrefix && cleanRequested !== "" && key.startsWith(cleanRequested)) {
      key = key.slice(cleanRequested.length);
    }
    if (key.length > 0) {
      out.add(key);
    }
  }
  return [...out].sort();
}
