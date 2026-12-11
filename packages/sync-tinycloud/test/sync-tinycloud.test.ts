// spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"; spec/sync/index.md, "Story: Merge out-of-order and duplicated peer capsules deterministically"
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import {
  SyncSpec,
  createSyncNode,
  createTinyCloudSyncTransport,
  generateDeviceIdentity as generateSyncDeviceIdentity,
  openDeltaCapsule as openSyncDeltaCapsule,
  sealDeltaCapsule as sealSyncDeltaCapsule,
  toPublicDeviceKey as toSyncPublicDeviceKey,
} from "@nubstack/sync";
import { Effect, Exit } from "effect";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_CAPSULE_PREFIX,
  PACKAGE_VERSION,
  TinyCloudClientError,
  type CapsulePlaintext,
  type CliIo,
  type SealedCapsuleEnvelope,
  type TinyCloudBlobClientHandle,
  type TinyCloudClientErrorCode,
  type TinyCloudSdkKvLike,
  type TinyCloudSdkNodeHandle,
  assertValidTinyCloudKey,
  capsuleKeyFor,
  computeEnvelopeSha256,
  connectSdkTinyCloudBlobClient,
  createCliTinyCloudBlobClient,
  createSdkTinyCloudBlobClient,
  createStandaloneCapsuleStore,
  decodeDidKeyEd25519,
  didKeyFromEd25519Raw,
  extractCapsuleHashes,
  generateDeviceIdentity,
  joinTinyCloudKey,
  normalizeListedKeys,
  normalizeOuterPrefix,
  openDeltaCapsule,
  parseSealedCapsuleEnvelope,
  runCli,
  sealDeltaCapsule,
  signDidBytes,
  toPublicDeviceKey,
  verifyDidSignature,
} from "../src/index.ts";

function expectTinyCloudErrorSync(
  fn: () => unknown,
  expectedCode: TinyCloudClientErrorCode,
): TinyCloudClientError {
  try {
    fn();
  } catch (err: unknown) {
    expect(err).toBeInstanceOf(TinyCloudClientError);
    const tcErr = err as TinyCloudClientError;
    expect(tcErr.code).toBe(expectedCode);
    return tcErr;
  }
  throw new Error(`Expected TinyCloudClientError(${expectedCode}) but function did not throw`);
}

async function expectTinyCloudErrorAsync(
  fn: () => Promise<unknown>,
  expectedCode: TinyCloudClientErrorCode,
): Promise<TinyCloudClientError> {
  try {
    await fn();
  } catch (err: unknown) {
    expect(err).toBeInstanceOf(TinyCloudClientError);
    const tcErr = err as TinyCloudClientError;
    expect(tcErr.code).toBe(expectedCode);
    return tcErr;
  }
  throw new Error(`Expected TinyCloudClientError(${expectedCode}) but promise resolved`);
}

function flipFirstBase64Byte(b64: string): string {
  const buf = Buffer.from(b64, "base64");
  expect(buf.length).toBeGreaterThan(0);
  const first = buf[0] ?? 0;
  buf[0] = (first ^ 0xff) & 0xff;
  return buf.toString("base64");
}

function flipFirstHexByte(hex: string): string {
  const buf = Buffer.from(hex, "hex");
  expect(buf.length).toBeGreaterThan(0);
  const first = buf[0] ?? 0;
  buf[0] = (first ^ 0xff) & 0xff;
  return buf.toString("hex");
}

function rehashAndResign(
  author: ReturnType<typeof generateDeviceIdentity>,
  mutated: Omit<SealedCapsuleEnvelope, "sha256" | "signatureB64Url">,
): SealedCapsuleEnvelope {
  const sha256 = computeEnvelopeSha256(mutated);
  const signatureB64Url = signDidBytes(author, Buffer.from(sha256, "utf8"));
  return {
    ...mutated,
    sha256,
    signatureB64Url,
  };
}

function makeMemorySyncMachine(): Promise<SyncSpec.Machine.Shape> {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* SyncSpec.Machine;
    }).pipe(Effect.provide(SyncSpec.machine())),
  );
}

interface FakeCliState {
  kv: Record<string, string>;
  calls: Array<{ argv: string[]; tcHome?: string; tcLogs?: string; customEnv?: string }>;
}

async function createFakeTinyCloudCli(): Promise<{
  readonly dir: string;
  readonly binPath: string;
  readonly statePath: string;
  readState(): Promise<FakeCliState>;
}> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fake-tc-cli-"));
  const statePath = path.join(dir, "store.json");
  const binPath = path.join(dir, "fake-tinycloud");

  await fs.writeFile(statePath, JSON.stringify({ kv: {}, calls: [] }), "utf8");

  const script = `#!/usr/bin/env node
const fs = require("node:fs");
const statePath = ${JSON.stringify(statePath)};
const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
const argv = process.argv.slice(2);
state.calls.push({
  argv,
  tcHome: process.env.TC_HOME,
  tcLogs: process.env.TINYCLOUD_CLI_LOGS,
  customEnv: process.env.CUSTOM_TEST_FLAG,
});

const save = () => fs.writeFileSync(statePath, JSON.stringify(state), "utf8");

const rest = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--json" || a === "--no-diagnostic-logs" || a === "--no-retry" || a === "--no-cache") continue;
  if (a === "--profile" || a === "-p" || a === "--host" || a === "-H") { i++; continue; }
  rest.push(a);
}

const [group, cmd, ...cmdArgs] = rest;
if (group !== "kv") {
  process.stderr.write(JSON.stringify({ error: { code: "USAGE_ERROR", message: "Expected kv" } }));
  save();
  process.exit(2);
}

if (process.env.FAKE_TC_MODE === "sleep") {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
  process.exit(0);
}

if (process.env.FAKE_TC_MODE === "auth_error") {
  save();
  process.stdout.write(JSON.stringify({ error: { code: "AUTH_REQUIRED", message: "Session expired" } }));
  process.exit(3);
}

if (cmd === "put") {
  let ifNoneMatch;
  let key;
  for (let i = 0; i < cmdArgs.length; i++) {
    if (cmdArgs[i] === "--stdin") continue;
    if (cmdArgs[i] === "--space") { i++; continue; }
    if (cmdArgs[i] === "--if-none-match") { ifNoneMatch = cmdArgs[++i]; continue; }
    key = cmdArgs[i];
  }
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    if (process.env.FAKE_TC_MODE === "precondition_failed") {
      save();
      process.stdout.write(JSON.stringify({ error: { code: "KV_PRECONDITION_FAILED", message: "precondition failed" } }));
      process.exit(5);
    }
    if (process.env.FAKE_TC_MODE === "already_exists") {
      save();
      process.stdout.write(JSON.stringify({ error: { code: "KV_ALREADY_EXISTS", message: "exists" } }));
      process.exit(5);
    }
    if (ifNoneMatch === "*" && Object.prototype.hasOwnProperty.call(state.kv, key)) {
      save();
      process.stdout.write(JSON.stringify({ error: { code: "KV_ALREADY_EXISTS", message: "exists" } }));
      process.exit(5);
    }
    state.kv[key] = body;
    save();
    process.stdout.write(JSON.stringify({ key, written: true }));
    process.exit(0);
  });
  return;
}

if (cmd === "get") {
  let key;
  for (let i = 0; i < cmdArgs.length; i++) {
    if (cmdArgs[i] === "--raw") continue;
    if (cmdArgs[i] === "--space") { i++; continue; }
    key = cmdArgs[i];
  }
  save();
  if (process.env.FAKE_TC_MODE === "kv_not_found_exit1") {
    process.stderr.write(JSON.stringify({ code: "KV_NOT_FOUND", message: "missing" }));
    process.exit(1);
  }
  if (process.env.FAKE_TC_MODE === "plain_not_found_exit1") {
    process.stderr.write("Error: KV_NOT_FOUND for requested key\\n");
    process.exit(1);
  }
  if (!Object.prototype.hasOwnProperty.call(state.kv, key)) {
    process.stdout.write(JSON.stringify({ error: { code: "NOT_FOUND", message: 'Key "' + key + '" not found' } }));
    process.exit(4);
  }
  process.stdout.write(state.kv[key]);
  process.exit(0);
}

if (cmd === "delete") {
  let key;
  for (let i = 0; i < cmdArgs.length; i++) {
    if (cmdArgs[i] === "--space") { i++; continue; }
    key = cmdArgs[i];
  }
  const existed = Object.prototype.hasOwnProperty.call(state.kv, key);
  delete state.kv[key];
  save();
  if (!existed && process.env.FAKE_TC_DELETE_404 === "1") {
    process.stdout.write(JSON.stringify({ error: { code: "NOT_FOUND", message: "not found" } }));
    process.exit(4);
  }
  process.stdout.write(JSON.stringify({ key, deleted: true }));
  process.exit(0);
}

if (cmd === "list") {
  let prefix = "";
  let cursor;
  let limit = 1000;
  let all = false;
  for (let i = 0; i < cmdArgs.length; i++) {
    if (cmdArgs[i] === "--prefix") { prefix = cmdArgs[++i]; continue; }
    if (cmdArgs[i] === "--cursor") { cursor = cmdArgs[++i]; continue; }
    if (cmdArgs[i] === "--limit") { limit = Number(cmdArgs[++i]); continue; }
    if (cmdArgs[i] === "--space") { i++; continue; }
    if (cmdArgs[i] === "--all") { all = true; continue; }
  }
  save();
  if (process.env.FAKE_TC_MODE === "stalled_cursor") {
    process.stdout.write(JSON.stringify({ keys: ["a.json"], truncated: true, nextCursor: "same-cursor" }));
    process.exit(0);
  }
  if (process.env.FAKE_TC_MODE === "missing_cursor") {
    process.stdout.write(JSON.stringify({ keys: ["a.json"], truncated: true, nextCursor: null }));
    process.exit(0);
  }
  if (process.env.FAKE_TC_MODE === "infinite_pages") {
    const next = String((cursor ? Number(cursor) : 0) + 1);
    process.stdout.write(JSON.stringify({ keys: ["p" + next + ".json"], truncated: true, nextCursor: next }));
    process.exit(0);
  }
  if (process.env.FAKE_TC_MODE === "bad_json") {
    process.stdout.write("not-valid-json-output");
    process.exit(0);
  }
  if (process.env.FAKE_TC_MODE === "object_keys_with_banner") {
    process.stdout.write("Connecting to node...\\n" + JSON.stringify({
      keys: [{ key: "/apps/nubstack/nubstack/capsules/obj1.json" }],
      truncated: false,
    }));
    process.exit(0);
  }
  if (process.env.FAKE_TC_MODE === "bare_array") {
    process.stdout.write(JSON.stringify(["/nubstack/capsules/arr1.json"]));
    process.exit(0);
  }
  const matched = Object.keys(state.kv)
    .filter((k) => k.startsWith(prefix))
    .sort()
    .map((k) => "/" + k);

  if (all && process.env.FAKE_TC_FORCE_PAGINATE !== "1") {
    process.stdout.write(JSON.stringify({ keys: matched, count: matched.length, prefix, truncated: false, nextCursor: null }));
    process.exit(0);
  }
  const offset = cursor ? Number(cursor) : 0;
  const pageSize = Math.min(limit, 1);
  const page = matched.slice(offset, offset + pageSize);
  const nextOffset = offset + page.length;
  const truncated = nextOffset < matched.length;
  process.stdout.write(JSON.stringify({
    keys: page,
    count: page.length,
    prefix,
    truncated,
    nextCursor: truncated ? String(nextOffset) : null,
  }));
  process.exit(0);
}
`;
  await fs.writeFile(binPath, script, { mode: 0o755 });
  return {
    dir,
    binPath,
    statePath,
    async readState(): Promise<FakeCliState> {
      return JSON.parse(await fs.readFile(statePath, "utf8")) as FakeCliState;
    },
  };
}

function createMemoryBlobClient(initialEntries?: Record<string, string>): {
  readonly client: TinyCloudBlobClientHandle;
  readonly map: Map<string, string>;
  readonly deletedKeys: string[];
} {
  const map = new Map<string, string>(Object.entries(initialEntries ?? {}));
  const deletedKeys: string[] = [];

  const client: TinyCloudBlobClientHandle = {
    put(key: string, body: string): Promise<void> {
      map.set(key, body);
      return Promise.resolve();
    },
    get(key: string): Promise<string | undefined> {
      return Promise.resolve(map.get(key));
    },
    list(prefix: string): Promise<readonly string[]> {
      return Promise.resolve([...map.keys()].filter((k) => k.startsWith(prefix)).sort());
    },
    delete(key: string): Promise<void> {
      deletedKeys.push(key);
      map.delete(key);
      return Promise.resolve();
    },
  };

  return { client, map, deletedKeys };
}

async function captureCli(
  argv: readonly string[],
  io: Omit<CliIo, "stdout" | "stderr"> = {},
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    ...io,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { code, stdout, stderr };
}

function spawnBin(
  binPath: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, [...args], {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: env ?? process.env,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer | string) => {
      stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

function createSignedSampleEnvelope(secretCanary = "SUPER_SECRET_INSPECT_BODY_98765") {
  const mac = generateDeviceIdentity("MacDevice");
  const vps = generateDeviceIdentity("VpsDevice");
  const plaintext = {
    vaultId: "vault:cli-inspect-test",
    authorDid: mac.did,
    hlc: { wallTime: 1_764_633_600_000, logical: 7 },
    operations: [{ op: "note" as const, key: "secret", value: secretCanary }],
  };
  const envelope = sealDeltaCapsule(mac, [toPublicDeviceKey(vps)], plaintext);
  return { mac, vps, plaintext, envelope, secretCanary };
}

function createInMemorySdkKv(): {
  readonly kv: TinyCloudSdkKvLike;
  readonly store: Map<string, Uint8Array>;
} {
  const store = new Map<string, Uint8Array>();
  const kv: TinyCloudSdkKvLike = {
    put(key, value, opts) {
      if (opts?.ifNoneMatch === "*" && store.has(key)) {
        return Promise.resolve({
          ok: false,
          error: { code: "KV_PRECONDITION_FAILED", message: "already exists" },
        });
      }
      const bytes = value instanceof Uint8Array ? value : Buffer.from(String(value), "utf8");
      store.set(key, bytes);
      return Promise.resolve({ ok: true });
    },
    get<T>(key: string) {
      const found = store.get(key);
      if (found === undefined) {
        return Promise.resolve({
          ok: false as const,
          error: { code: "KV_NOT_FOUND", message: "not found" },
        });
      }
      return Promise.resolve({ ok: true as const, data: { data: found as unknown as T } });
    },
    list(opts) {
      const prefix = opts?.prefix ?? "";
      const limit = opts?.limit ?? 1000;
      const offset = opts?.cursor !== undefined ? Number(opts.cursor) : 0;
      const matched = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const slice = matched.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const truncated = nextOffset < matched.length;
      return Promise.resolve({
        ok: true,
        data: {
          keys: slice.map((k) => `/${k}`),
          truncated,
          nextCursor: truncated ? String(nextOffset) : undefined,
        },
      });
    },
    delete(key) {
      if (!store.has(key)) {
        return Promise.resolve({
          ok: false,
          error: { code: "NOT_FOUND", meta: { status: 404 } },
        });
      }
      store.delete(key);
      return Promise.resolve({ ok: true });
    },
  };
  return { kv, store };
}

describe('@nubstack/sync-tinycloud root barrel exports (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
  test('exposes all adapter, capsule, and CLI APIs from root barrel at version 0.1.2 (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
    expect(PACKAGE_VERSION).toBe("0.1.2");
    expect(typeof TinyCloudClientError).toBe("function");
    expect(typeof assertValidTinyCloudKey).toBe("function");
    expect(typeof joinTinyCloudKey).toBe("function");
    expect(typeof normalizeListedKeys).toBe("function");
    expect(typeof normalizeOuterPrefix).toBe("function");
    expect(typeof createCliTinyCloudBlobClient).toBe("function");
    expect(typeof createSdkTinyCloudBlobClient).toBe("function");
    expect(typeof connectSdkTinyCloudBlobClient).toBe("function");
    expect(typeof DEFAULT_CAPSULE_PREFIX).toBe("string");
    expect(typeof capsuleKeyFor).toBe("function");
    expect(typeof computeEnvelopeSha256).toBe("function");
    expect(typeof createStandaloneCapsuleStore).toBe("function");
    expect(typeof decodeDidKeyEd25519).toBe("function");
    expect(typeof didKeyFromEd25519Raw).toBe("function");
    expect(typeof extractCapsuleHashes).toBe("function");
    expect(typeof generateDeviceIdentity).toBe("function");
    expect(typeof openDeltaCapsule).toBe("function");
    expect(typeof parseSealedCapsuleEnvelope).toBe("function");
    expect(typeof sealDeltaCapsule).toBe("function");
    expect(typeof signDidBytes).toBe("function");
    expect(typeof toPublicDeviceKey).toBe("function");
    expect(typeof verifyDidSignature).toBe("function");
    expect(typeof runCli).toBe("function");
  });
});

describe('Key validation, injection safety, and prefix normalization (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
  test('rejects empty keys, leading hyphens, traversal segments, spaces, control chars, NUL, DEL, and non-strings (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
    const badKeys = [
      "",
      "-",
      "-flag",
      "--help",
      "-p",
      "..",
      "../etc/passwd",
      "a/../b",
      "a/..",
      "bad key",
      " leading",
      "trailing ",
      "bad\tkey",
      "bad\nkey",
      "bad\rkey",
      "bad\0key",
      "bad\x07key",
      "bad\x1bkey",
      "bad\x7fkey",
    ];
    for (const bad of badKeys) {
      expectTinyCloudErrorSync(() => assertValidTinyCloudKey(bad), "INVALID_KEY");
    }
    expectTinyCloudErrorSync(() => assertValidTinyCloudKey(null as unknown as string), "INVALID_KEY");
    expect(() => assertValidTinyCloudKey("", { allowEmpty: true })).not.toThrow();
    expect(() => assertValidTinyCloudKey("nubstack/capsules/abc..123_v1-ok.json")).not.toThrow();
  });

  test('normalizes outer keyPrefix and rejects unsafe prefixes or joined keys (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
    expect(normalizeOuterPrefix(undefined)).toBe("");
    expect(normalizeOuterPrefix("")).toBe("");
    expect(normalizeOuterPrefix("/")).toBe("");
    expect(normalizeOuterPrefix("///")).toBe("");
    expect(normalizeOuterPrefix("apps/nubstack")).toBe("apps/nubstack/");
    expect(normalizeOuterPrefix("/apps/nubstack/")).toBe("apps/nubstack/");
    expect(normalizeOuterPrefix("///apps/nubstack///")).toBe("apps/nubstack/");

    for (const badPrefix of ["-opt", "/-opt", "apps/../escape", "apps/has space", "apps/nul\0x"]) {
      expectTinyCloudErrorSync(() => normalizeOuterPrefix(badPrefix), "INVALID_KEY");
    }

    expect(joinTinyCloudKey("apps/nubstack/", "/nubstack/capsules/k.json")).toBe(
      "apps/nubstack/nubstack/capsules/k.json",
    );
    expect(joinTinyCloudKey("apps/nubstack/", "", true)).toBe("apps/nubstack/");
    expectTinyCloudErrorSync(
      () => joinTinyCloudKey("apps/nubstack/", "/-injected"),
      "INVALID_KEY",
    );
  });

  test('strips leading slashes, outer keyPrefix, and optional requested prefix with deduplication and sort (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
    const normalized = normalizeListedKeys(
      [
        "/apps/nubstack/nubstack/capsules/bbb.json",
        "/apps/nubstack/nubstack/capsules/aaa.json",
        "apps/nubstack/nubstack/capsules/aaa.json",
        "/apps/nubstack/",
      ],
      "apps/nubstack/",
      "nubstack/capsules/",
      false,
    );
    expect(normalized).toEqual(["nubstack/capsules/aaa.json", "nubstack/capsules/bbb.json"]);

    const stripped = normalizeListedKeys(
      ["/nubstack/capsules/bbb.json", "/nubstack/capsules/aaa.json"],
      "",
      "/nubstack/capsules/",
      true,
    );
    expect(stripped).toEqual(["aaa.json", "bbb.json"]);
  });
});

describe('createCliTinyCloudBlobClient (isolated fake CLI) (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
  test('rejects invalid config and blocks unsafe keys before spawning CLI (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const fake = await createFakeTinyCloudCli();
    try {
      for (const badLimit of [0, -1, 1001, 1.5, Number.NaN]) {
        expectTinyCloudErrorSync(
          () => createCliTinyCloudBlobClient({ tcBin: fake.binPath, listPageLimit: badLimit }),
          "INVALID_KEY",
        );
      }
      expectTinyCloudErrorSync(
        () => createCliTinyCloudBlobClient({ tcBin: fake.binPath, keyPrefix: "a/../b" }),
        "INVALID_KEY",
      );
      expectTinyCloudErrorSync(
        () => createCliTinyCloudBlobClient({ tcBin: fake.binPath, timeoutMs: 0 }),
        "INVALID_KEY",
      );
      for (const badMaxPages of [0, -1, 1.5, Number.NaN]) {
        expectTinyCloudErrorSync(
          () => createCliTinyCloudBlobClient({ tcBin: fake.binPath, maxListPages: badMaxPages }),
          "INVALID_KEY",
        );
      }

      const client = createCliTinyCloudBlobClient({ tcBin: fake.binPath });
      await expectTinyCloudErrorAsync(() => client.put("-leading-dash", "body"), "INVALID_KEY");
      await expectTinyCloudErrorAsync(() => client.get("a/../escape"), "INVALID_KEY");
      await expectTinyCloudErrorAsync(() => client.list("bad\0prefix"), "INVALID_KEY");
      await expectTinyCloudErrorAsync(() => client.delete("bad key"), "INVALID_KEY");

      const state = await fake.readState();
      expect(state.calls.length).toBe(0);
    } finally {
      await fs.rm(fake.dir, { recursive: true, force: true });
    }
  });

  test('handles stdin put with shell metacharacters, --if-none-match idempotency, raw get, NOT_FOUND -> undefined, pagination, and keyPrefix stripping (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const fake = await createFakeTinyCloudCli();
    try {
      const client = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        profile: "test-prof",
        host: "http://127.0.0.1:8787",
        space: "default",
        tcHome: path.join(fake.dir, "isolated-home"),
        keyPrefix: "/apps/nubstack/",
        ifNoneMatch: "*",
        noRetry: true,
        noCache: true,
        useAllFlag: false,
        listPageLimit: 1,
        env: {
          TC_HOME: "/ambient/should-not-override-tc-home",
          TINYCLOUD_CLI_LOGS: "1",
          FAKE_TC_FORCE_PAGINATE: "1",
          CUSTOM_TEST_FLAG: "yes",
        },
      });

      const payloadWithShellChars = JSON.stringify({
        dangerous: "$(rm -rf /); `id` 'single' \"double\" $HOME | && > /tmp/nope",
        unicode: "🔐 日本語 — zero-shell-interpolation",
      });

      await client.put("nubstack/capsules/1.json", payloadWithShellChars);
      await client.put("nubstack/capsules/1.json", payloadWithShellChars);
      await client.put("nubstack/capsules/2.json", JSON.stringify({ second: true }));

      expect(await client.get("nubstack/capsules/1.json")).toBe(payloadWithShellChars);
      expect(await client.get("nubstack/capsules/does-not-exist.json")).toBeUndefined();
      expect(await client.list("nubstack/capsules/")).toEqual([
        "nubstack/capsules/1.json",
        "nubstack/capsules/2.json",
      ]);

      await client.delete("nubstack/capsules/1.json");
      expect(await client.get("nubstack/capsules/1.json")).toBeUndefined();

      const state = await fake.readState();
      const firstCall = state.calls[0];
      expect(firstCall).toBeDefined();
      expect(firstCall?.tcHome).toBe(path.join(fake.dir, "isolated-home"));
      expect(firstCall?.tcLogs).toBe("0");
      expect(firstCall?.customEnv).toBe("yes");
      expect(firstCall?.argv).toContain("--no-retry");
      expect(firstCall?.argv).toContain("--no-cache");
      expect(firstCall?.argv).toContain("--if-none-match");
      expect(firstCall?.argv).toContain("*");
      expect(firstCall?.argv).toContain("--stdin");

      const precondClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        ifNoneMatch: "*",
        env: { FAKE_TC_MODE: "precondition_failed" },
      });
      await expect(precondClient.put("nubstack/capsules/x.json", "{}")).resolves.toBeUndefined();

      const strictPutClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        env: { FAKE_TC_MODE: "already_exists" },
      });
      const alreadyErr = await expectTinyCloudErrorAsync(
        () => strictPutClient.put("nubstack/capsules/x.json", "{}"),
        "CLI_ERROR",
      );
      expect(alreadyErr.serviceCode).toBe("KV_ALREADY_EXISTS");

      for (const mode of ["kv_not_found_exit1", "plain_not_found_exit1"]) {
        const nfClient = createCliTinyCloudBlobClient({
          tcBin: fake.binPath,
          env: { FAKE_TC_MODE: mode },
        });
        expect(await nfClient.get("nubstack/capsules/missing.json")).toBeUndefined();
      }

      const del404Client = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        env: { FAKE_TC_DELETE_404: "1" },
      });
      await expect(
        del404Client.delete("nubstack/capsules/already-gone.json"),
      ).resolves.toBeUndefined();

      const bannerListClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        keyPrefix: "apps/nubstack",
        env: { FAKE_TC_MODE: "object_keys_with_banner" },
      });
      expect(await bannerListClient.list("nubstack/capsules/")).toEqual([
        "nubstack/capsules/obj1.json",
      ]);

      const bareArrayClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        stripListPrefix: true,
        env: { FAKE_TC_MODE: "bare_array" },
      });
      expect(await bareArrayClient.list("nubstack/capsules/")).toEqual(["arr1.json"]);
    } finally {
      await fs.rm(fake.dir, { recursive: true, force: true });
    }
  });

  test('propagates auth errors, stalled/missing/excessive pagination, parse errors, spawn failures, and timeouts (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const fake = await createFakeTinyCloudCli();
    try {
      const authFailClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        env: { FAKE_TC_MODE: "auth_error" },
      });
      const getErr = await expectTinyCloudErrorAsync(
        () => authFailClient.get("nubstack/capsules/a.json"),
        "CLI_ERROR",
      );
      expect(getErr.serviceCode).toBe("AUTH_REQUIRED");
      expect(getErr.exitCode).toBe(3);

      const listErr = await expectTinyCloudErrorAsync(
        () => authFailClient.list("nubstack/capsules/"),
        "CLI_ERROR",
      );
      expect(listErr.serviceCode).toBe("AUTH_REQUIRED");

      const delErr = await expectTinyCloudErrorAsync(
        () => authFailClient.delete("nubstack/capsules/a.json"),
        "CLI_ERROR",
      );
      expect(delErr.serviceCode).toBe("AUTH_REQUIRED");

      const stalledClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        useAllFlag: false,
        env: { FAKE_TC_MODE: "stalled_cursor" },
      });
      await expectTinyCloudErrorAsync(
        () => stalledClient.list("nubstack/capsules/"),
        "PAGINATION_ERROR",
      );

      const missingCursorClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        useAllFlag: false,
        env: { FAKE_TC_MODE: "missing_cursor" },
      });
      await expectTinyCloudErrorAsync(
        () => missingCursorClient.list("nubstack/capsules/"),
        "PAGINATION_ERROR",
      );

      const maxPagesClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        useAllFlag: false,
        maxListPages: 3,
        env: { FAKE_TC_MODE: "infinite_pages" },
      });
      const maxPagesErr = await expectTinyCloudErrorAsync(
        () => maxPagesClient.list("nubstack/capsules/"),
        "PAGINATION_ERROR",
      );
      expect(maxPagesErr.message).toContain("maxListPages");

      const badJsonClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        env: { FAKE_TC_MODE: "bad_json" },
      });
      await expectTinyCloudErrorAsync(
        () => badJsonClient.list("nubstack/capsules/"),
        "CLI_PARSE_ERROR",
      );

      const spawnFailClient = createCliTinyCloudBlobClient({
        tcBin: path.join(fake.dir, "does-not-exist-binary"),
      });
      await expectTinyCloudErrorAsync(
        () => spawnFailClient.get("nubstack/capsules/a.json"),
        "CLI_SPAWN_FAILED",
      );

      const timeoutClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        timeoutMs: 150,
        env: { FAKE_TC_MODE: "sleep" },
      });
      await expectTinyCloudErrorAsync(
        () => timeoutClient.get("nubstack/capsules/a.json"),
        "CLI_TIMEOUT",
      );
    } finally {
      await fs.rm(fake.dir, { recursive: true, force: true });
    }
  });
});

describe('createSdkTinyCloudBlobClient & connectSdkTinyCloudBlobClient (structural/offline) (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
  test('supports structural { kv } without live SDK: pagination, Uint8Array/ArrayBuffer/string decoding, NOT_FOUND, idempotency, and guards (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const { kv: mockKv } = createInMemorySdkKv();
    const client = createSdkTinyCloudBlobClient({
      kv: mockKv,
      keyPrefix: "vault-sync",
      listPageLimit: 1,
      ifNoneMatch: "*",
    });

    await client.put("nubstack/capsules/k1.json", '{"v":1}');
    await client.put("nubstack/capsules/k1.json", '{"v":1}');
    await client.put("nubstack/capsules/k2.json", '{"v":2}');
    await client.put("nubstack/capsules/k3.json", '{"v":3}');

    expect(await client.get("nubstack/capsules/k2.json")).toBe('{"v":2}');
    expect(await client.get("nubstack/capsules/missing.json")).toBeUndefined();
    expect(await client.list("nubstack/capsules/")).toEqual([
      "nubstack/capsules/k1.json",
      "nubstack/capsules/k2.json",
      "nubstack/capsules/k3.json",
    ]);

    await expectTinyCloudErrorAsync(() => client.put("-bad", "{}"), "INVALID_KEY");

    await client.delete("nubstack/capsules/k2.json");
    expect(await client.get("nubstack/capsules/k2.json")).toBeUndefined();
    await expect(client.delete("nubstack/capsules/k2.json")).resolves.toBeUndefined();

    const variantKv: TinyCloudSdkKvLike = {
      put() {
        return Promise.resolve({
          ok: false,
          error: { code: "KV_QUOTA_EXCEEDED", message: "quota full" },
        });
      },
      get<T>(key: string) {
        if (key === "buf") {
          const ab = new TextEncoder().encode("from-arraybuffer").buffer;
          return Promise.resolve({ ok: true as const, data: { data: ab as unknown as T } });
        }
        if (key === "str") {
          return Promise.resolve({ ok: true as const, data: { data: "from-string" as unknown as T } });
        }
        if (key === "obj") {
          return Promise.resolve({
            ok: true as const,
            data: { data: { hello: "world" } as unknown as T },
          });
        }
        if (key === "http404") {
          return Promise.resolve({
            ok: false as const,
            error: { code: "HTTP_ERROR", meta: { status: 404 } },
          });
        }
        return Promise.resolve({
          ok: false as const,
          error: { code: "INTERNAL", message: "boom" },
        });
      },
      list() {
        return Promise.resolve({ ok: false, error: { code: "FORBIDDEN", message: "denied" } });
      },
    };
    const variantClient = createSdkTinyCloudBlobClient({ kv: variantKv });
    expect(await variantClient.get("buf")).toBe("from-arraybuffer");
    expect(await variantClient.get("str")).toBe("from-string");
    expect(await variantClient.get("obj")).toBe('{"hello":"world"}');
    expect(await variantClient.get("http404")).toBeUndefined();

    const putErr = await expectTinyCloudErrorAsync(() => variantClient.put("x", "y"), "SDK_ERROR");
    expect(putErr.serviceCode).toBe("KV_QUOTA_EXCEEDED");
    const getErr = await expectTinyCloudErrorAsync(() => variantClient.get("err"), "SDK_ERROR");
    expect(getErr.serviceCode).toBe("INTERNAL");
    const listErr = await expectTinyCloudErrorAsync(() => variantClient.list("p/"), "SDK_ERROR");
    expect(listErr.serviceCode).toBe("FORBIDDEN");
    const delErr = await expectTinyCloudErrorAsync(() => variantClient.delete("x"), "SDK_ERROR");
    expect(delErr.message).toContain("delete()");

    let capturedListOpts: Readonly<Record<string, unknown>> | undefined;
    const prefixedKv: TinyCloudSdkKvLike = {
      ...mockKv,
      prefix: "/tenant-a",
      list(opts) {
        capturedListOpts = opts;
        return Promise.resolve({
          ok: true,
          data: {
            keys: ["/nubstack/capsules/a.json", "/other/ignore.json"],
            truncated: false,
          },
        });
      },
    };
    const prefixedClient = createSdkTinyCloudBlobClient({ kv: prefixedKv });
    expect(await prefixedClient.list("nubstack/capsules/")).toEqual(["nubstack/capsules/a.json"]);
    expect(capturedListOpts?.["removePrefix"]).toBe(true);
    expect(capturedListOpts?.["prefix"]).toBeUndefined();

    const stalledClient = createSdkTinyCloudBlobClient({
      kv: {
        ...mockKv,
        list() {
          return Promise.resolve({
            ok: true,
            data: { keys: ["a"], truncated: true, nextCursor: "loop" },
          });
        },
      },
    });
    await expectTinyCloudErrorAsync(() => stalledClient.list("nubstack/"), "PAGINATION_ERROR");

    const missingCursorClient = createSdkTinyCloudBlobClient({
      kv: {
        ...mockKv,
        list() {
          return Promise.resolve({
            ok: true,
            data: { keys: ["a"], truncated: true, nextCursor: "" },
          });
        },
      },
    });
    await expectTinyCloudErrorAsync(
      () => missingCursorClient.list("nubstack/"),
      "PAGINATION_ERROR",
    );

    let seq = 0;
    const maxPagesClient = createSdkTinyCloudBlobClient({
      maxListPages: 2,
      kv: {
        ...mockKv,
        list() {
          seq++;
          return Promise.resolve({
            ok: true,
            data: { keys: [`k${seq}`], truncated: true, nextCursor: `c${seq}` },
          });
        },
      },
    });
    const maxPagesErr = await expectTinyCloudErrorAsync(
      () => maxPagesClient.list("nubstack/"),
      "PAGINATION_ERROR",
    );
    expect(maxPagesErr.message).toContain("maxListPages");
  });

  test('resolves structural { node, space } handles and validates options cleanly (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const makeTaggedKv = (tag: string): TinyCloudSdkKvLike => ({
      put() {
        return Promise.resolve({ ok: true });
      },
      get<T>() {
        return Promise.resolve({ ok: true as const, data: { data: tag as unknown as T } });
      },
      list() {
        return Promise.resolve({ ok: true, data: { keys: [] } });
      },
    });

    const node: TinyCloudSdkNodeHandle = {
      kv: makeTaggedKv("primary"),
      space(name) {
        return { kv: makeTaggedKv(`space:${name}`) };
      },
      kvForSpace(uri) {
        return makeTaggedKv(`uri:${uri}`);
      },
    };

    expect(await createSdkTinyCloudBlobClient({ node }).get("k")).toBe("primary");
    expect(await createSdkTinyCloudBlobClient({ node, space: "notes" }).get("k")).toBe(
      "space:notes",
    );
    expect(
      await createSdkTinyCloudBlobClient({
        node,
        space: "tinycloud:did:pkh:eip155:1:0xabc/s",
      }).get("k"),
    ).toBe("uri:tinycloud:did:pkh:eip155:1:0xabc/s");

    expectTinyCloudErrorSync(() => createSdkTinyCloudBlobClient({}), "SDK_ERROR");
    const minimalNode: TinyCloudSdkNodeHandle = { kv: makeTaggedKv("minimal") };
    expectTinyCloudErrorSync(
      () => createSdkTinyCloudBlobClient({ node: minimalNode, space: "secondary" }),
      "SDK_ERROR",
    );
    expectTinyCloudErrorSync(
      () => createSdkTinyCloudBlobClient({ node: minimalNode, space: "tinycloud:abc/1" }),
      "SDK_ERROR",
    );
    expectTinyCloudErrorSync(
      () => createSdkTinyCloudBlobClient({ kv: makeTaggedKv("x"), listPageLimit: 0 }),
      "INVALID_KEY",
    );
    expectTinyCloudErrorSync(
      () => createSdkTinyCloudBlobClient({ kv: makeTaggedKv("x"), maxListPages: 0 }),
      "INVALID_KEY",
    );
  });

  test('returns typed errors for invalid connectSdkTinyCloudBlobClient config, missing optional peer, and malformed module (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    await expectTinyCloudErrorAsync(
      () =>
        connectSdkTinyCloudBlobClient({
          host: "   ",
          privateKey: "0x" + "11".repeat(32),
        }),
      "SDK_ERROR",
    );

    await expectTinyCloudErrorAsync(
      () => connectSdkTinyCloudBlobClient({ host: "http://127.0.0.1:8787" }),
      "SDK_ERROR",
    );
    await expectTinyCloudErrorAsync(
      () => connectSdkTinyCloudBlobClient({ host: "http://127.0.0.1:8787", privateKey: "   " }),
      "SDK_ERROR",
    );

    let loaderInvoked = false;
    for (const invalidOpts of [
      { listPageLimit: 1001 },
      { keyPrefix: "a/../b" },
      { maxListPages: 0 },
      { maxListPages: -2 },
      { maxListPages: 1.5 },
      { maxListPages: Number.NaN },
    ]) {
      await expectTinyCloudErrorAsync(
        () =>
          connectSdkTinyCloudBlobClient({
            host: "http://127.0.0.1:8787",
            privateKey: "0x" + "11".repeat(32),
            ...invalidOpts,
            sdkModuleLoader: () => {
              loaderInvoked = true;
              return Promise.resolve({});
            },
          }),
        "INVALID_KEY",
      );
    }
    expect(loaderInvoked).toBe(false);

    const missingPeerRealErr = await expectTinyCloudErrorAsync(
      () =>
        connectSdkTinyCloudBlobClient({
          host: "http://127.0.0.1:8787",
          privateKey: "0x" + "11".repeat(32),
        }),
      "SDK_NOT_INSTALLED",
    );
    expect(missingPeerRealErr.message).toContain("@tinycloud/node-sdk");

    const missingPeerInjectedErr = await expectTinyCloudErrorAsync(
      () =>
        connectSdkTinyCloudBlobClient({
          host: "http://127.0.0.1:8787",
          privateKey: "0x" + "11".repeat(32),
          sdkModuleLoader: () => Promise.reject(new Error("Cannot find package '@tinycloud/node-sdk'")),
        }),
      "SDK_NOT_INSTALLED",
    );
    expect(missingPeerInjectedErr.message).toContain("@tinycloud/node-sdk");

    await expectTinyCloudErrorAsync(
      () =>
        connectSdkTinyCloudBlobClient({
          host: "http://127.0.0.1:8787",
          privateKey: "0x" + "11".repeat(32),
          sdkModuleLoader: () => Promise.resolve({ unexpected: true }),
        }),
      "SDK_ERROR",
    );

    let signedIn = false;
    let signedOut = false;
    let constructedConfig: Record<string, unknown> | undefined;
    const { kv } = createInMemorySdkKv();

    class FakeTinyCloudNode {
      readonly address = "0x1234567890abcdef1234567890abcdef12345678";
      readonly did = "did:pkh:eip155:1:0x1234567890abcdef1234567890abcdef12345678";
      readonly spaceId = "tinycloud:did:pkh:eip155:1:0x1234/custom-space";
      readonly kv = kv;
      constructor(cfg: Record<string, unknown>) {
        constructedConfig = cfg;
      }
      space() {
        return { kv: this.kv };
      }
      kvForSpace() {
        return this.kv;
      }
      signIn() {
        signedIn = true;
        return Promise.resolve();
      }
      signOut() {
        signedOut = true;
        return Promise.resolve();
      }
    }

    const connected = await connectSdkTinyCloudBlobClient({
      host: "http://127.0.0.1:8787",
      privateKey: "0x" + "22".repeat(32),
      spacePrefix: "custom-space",
      sdkModuleLoader: () =>
        Promise.resolve({
          TinyCloudNode: FakeTinyCloudNode,
          ownerFullAccess: (prefix?: string) => ({ __ownerPrefix: prefix }),
        }),
    });

    expect(signedIn).toBe(true);
    expect(constructedConfig?.["host"]).toBe("http://127.0.0.1:8787");
    expect(constructedConfig?.["__ownerPrefix"]).toBe("custom-space");
    await connected.client.put("nubstack/capsules/test.json", '{"ok":true}');
    expect(await connected.client.get("nubstack/capsules/test.json")).toBe('{"ok":true}');
    await connected.close();
    expect(signedOut).toBe(true);
  });
});

describe('Standalone Nub Stack v1 E2EE capsule security invariants (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
  test('verifies DID encoding, Ed25519 signing, zero plaintext leakage, and multi-recipient round-trip (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const mac = generateDeviceIdentity("MacDevice");
    const vps = generateDeviceIdentity("VpsDevice");
    const linux = generateDeviceIdentity("LinuxDevice");

    const rawEd = decodeDidKeyEd25519(mac.did);
    expect(rawEd.length).toBe(32);
    expect(didKeyFromEd25519Raw(rawEd)).toBe(mac.did);
    expect(() => decodeDidKeyEd25519("did:web:example.com")).toThrow(/Unsupported DID format/);
    expect(() => decodeDidKeyEd25519("did:key:z1111")).toThrow(/Ed25519 multicodec/);

    const msg = Buffer.from("canonical-payload", "utf8");
    const sig = signDidBytes(mac, msg);
    expect(verifyDidSignature(mac.did, msg, sig)).toBe(true);
    expect(verifyDidSignature(mac.did, Buffer.from("tampered", "utf8"), sig)).toBe(false);
    expect(verifyDidSignature(vps.did, msg, sig)).toBe(false);

    const plaintext: CapsulePlaintext = {
      vaultId: "vault:unit-security-test",
      authorDid: mac.did,
      hlc: { wallTime: 1_700_000_000_000, logical: 7 },
      operations: [
        { op: "upsertPerson", personId: "person:secret", displayName: "Secret Display Name" },
        {
          op: "putItem",
          itemId: "item:1",
          threadId: "thread:1",
          space: "PersonalComms",
          kind: "MessageItem",
          sourceId: "unit",
          sourceSeq: 1,
          title: "Confidential Subject Line",
          body: "SUPER_PRIVATE_UNIT_SECRET_999",
          authorPersonId: "person:secret",
          createdAt: 1_700_000_000_000,
        },
        { op: "note", key: "private-note-key", value: "PRIVATE_NOTE_VALUE_777" },
      ],
    };

    expect(() =>
      sealDeltaCapsule(mac, [toPublicDeviceKey(vps)], {
        ...plaintext,
        authorDid: vps.did,
      }),
    ).toThrow(/authorDid must match/i);

    const envelope = sealDeltaCapsule(
      mac,
      [toPublicDeviceKey(vps), toPublicDeviceKey(vps), toPublicDeviceKey(linux)],
      plaintext,
    );
    expect(envelope.recipients.length).toBe(3);
    expect(computeEnvelopeSha256(envelope)).toBe(envelope.sha256);

    const serialized = JSON.stringify(envelope);
    for (const forbidden of [
      "SUPER_PRIVATE_UNIT_SECRET_999",
      "PRIVATE_NOTE_VALUE_777",
      "private-note-key",
      "Confidential Subject Line",
      "Secret Display Name",
      "vault:unit-security-test",
    ]) {
      expect(serialized.includes(forbidden)).toBe(false);
    }

    const reparsed = parseSealedCapsuleEnvelope(JSON.parse(serialized) as unknown);
    expect(openDeltaCapsule(mac, reparsed)).toEqual(plaintext);
    expect(openDeltaCapsule(vps, reparsed, { authorizedDids: [mac.did] })).toEqual(plaintext);
    expect(openDeltaCapsule(linux, reparsed, { authorizedDids: [mac.did] })).toEqual(plaintext);

    const memory = new Map<string, string>();
    const store = createStandaloneCapsuleStore({
      client: {
        put: (k, v) => {
          memory.set(k, v);
          return Promise.resolve();
        },
        get: (k) => Promise.resolve(memory.get(k)),
        list: (p) => Promise.resolve([...memory.keys()].filter((k) => k.startsWith(p))),
      },
    });
    expect(capsuleKeyFor(envelope.sha256)).toBe(`${DEFAULT_CAPSULE_PREFIX}${envelope.sha256}.json`);
    await store.putCapsule(envelope);
    expect(await store.hasCapsule(envelope.sha256)).toBe(true);
    expect(await store.hasCapsule("0".repeat(64))).toBe(false);
    expect(await store.listCapsuleHashes()).toEqual([envelope.sha256]);
    expect(
      extractCapsuleHashes([
        `${DEFAULT_CAPSULE_PREFIX}${envelope.sha256}.json`,
        `${DEFAULT_CAPSULE_PREFIX}not-a-hash.json`,
        `${DEFAULT_CAPSULE_PREFIX}${"A".repeat(64)}.json`,
        "other/file.txt",
      ]),
    ).toEqual([envelope.sha256]);
  });

  test('rejects tampered ciphertext, auth tag, IV, Ed25519 signature, HLC/AAD, wrong recipient key, and unauthorized author (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
    const mac = generateDeviceIdentity("MacDevice");
    const vps = generateDeviceIdentity("VpsDevice");
    const stranger = generateDeviceIdentity("PhoneDevice");

    const plaintext: CapsulePlaintext = {
      vaultId: "vault:tamper-suite",
      authorDid: mac.did,
      hlc: { wallTime: 1_700_000_001_000, logical: 2 },
      operations: [{ op: "note", key: "k", value: "tamper-target-secret" }],
    };

    const envelope = sealDeltaCapsule(mac, [toPublicDeviceKey(vps)], plaintext);
    const { sha256: _s, signatureB64Url: _sig, ...unsigned } = envelope;

    expect(() =>
      openDeltaCapsule(vps, { ...envelope, ciphertextB64: flipFirstBase64Byte(envelope.ciphertextB64) }),
    ).toThrow(/SHA-256 mismatch/i);
    const forgedCiphertext = rehashAndResign(mac, {
      ...unsigned,
      ciphertextB64: flipFirstBase64Byte(envelope.ciphertextB64),
    });
    expect(() => openDeltaCapsule(vps, forgedCiphertext)).toThrow(
      /unable to authenticate|Unsupported state/i,
    );

    expect(() =>
      openDeltaCapsule(vps, { ...envelope, ciphertextTag: flipFirstHexByte(envelope.ciphertextTag) }),
    ).toThrow(/SHA-256 mismatch/i);
    const forgedTag = rehashAndResign(mac, {
      ...unsigned,
      ciphertextTag: flipFirstHexByte(envelope.ciphertextTag),
    });
    expect(() => openDeltaCapsule(vps, forgedTag)).toThrow(
      /unable to authenticate|Unsupported state/i,
    );
    const shortTag = rehashAndResign(mac, {
      ...unsigned,
      ciphertextTag: envelope.ciphertextTag.slice(0, 16),
    });
    expect(() => openDeltaCapsule(vps, shortTag)).toThrow(/Invalid AES-GCM auth tag length/i);

    const forgedIv = rehashAndResign(mac, {
      ...unsigned,
      ivHex: flipFirstHexByte(envelope.ivHex),
    });
    expect(() => openDeltaCapsule(vps, forgedIv)).toThrow(
      /unable to authenticate|Unsupported state/i,
    );
    const shortIv = rehashAndResign(mac, {
      ...unsigned,
      ivHex: envelope.ivHex.slice(0, 8),
    });
    expect(() => openDeltaCapsule(vps, shortIv)).toThrow(/Invalid AES-GCM IV length/i);

    const sigBytes = Buffer.from(envelope.signatureB64Url, "base64url");
    sigBytes[0] = ((sigBytes[0] ?? 0) ^ 0xff) & 0xff;
    expect(() =>
      openDeltaCapsule(vps, { ...envelope, signatureB64Url: sigBytes.toString("base64url") }),
    ).toThrow(/Ed25519 signature invalid/i);
    const wrongSignerSig = signDidBytes(stranger, Buffer.from(envelope.sha256, "utf8"));
    expect(() => openDeltaCapsule(vps, { ...envelope, signatureB64Url: wrongSignerSig })).toThrow(
      /Ed25519 signature invalid/i,
    );

    expect(() =>
      openDeltaCapsule(vps, {
        ...envelope,
        hlc: { wallTime: envelope.hlc.wallTime + 1, logical: envelope.hlc.logical },
      }),
    ).toThrow(/SHA-256 mismatch/i);
    const forgedHlcWall = rehashAndResign(mac, {
      ...unsigned,
      hlc: { wallTime: envelope.hlc.wallTime + 1, logical: envelope.hlc.logical },
    });
    expect(() => openDeltaCapsule(vps, forgedHlcWall)).toThrow(
      /unable to authenticate|Unsupported state/i,
    );
    const forgedHlcLogical = rehashAndResign(mac, {
      ...unsigned,
      hlc: { wallTime: envelope.hlc.wallTime, logical: envelope.hlc.logical + 1 },
    });
    expect(() => openDeltaCapsule(vps, forgedHlcLogical)).toThrow(
      /unable to authenticate|Unsupported state/i,
    );

    expect(() => openDeltaCapsule(stranger, envelope)).toThrow(/not a recipient/i);
    const impersonatedVps = {
      ...vps,
      x25519PrivateKeyPem: stranger.x25519PrivateKeyPem,
    };
    expect(() => openDeltaCapsule(impersonatedVps, envelope)).toThrow(
      /unable to authenticate|Unsupported state/i,
    );
    const tamperedRecipients = envelope.recipients.map((r) =>
      r.recipientDid === vps.did ? { ...r, tagHex: flipFirstHexByte(r.tagHex) } : r,
    );
    const forgedWrap = rehashAndResign(mac, { ...unsigned, recipients: tamperedRecipients });
    expect(() => openDeltaCapsule(vps, forgedWrap)).toThrow(
      /unable to authenticate|Unsupported state/i,
    );

    expect(() => openDeltaCapsule(vps, envelope, { authorizedDids: [stranger.did] })).toThrow(
      /not authorized/i,
    );
  });

  test('rejects malformed serialized capsule envelopes in parseSealedCapsuleEnvelope (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
    const mac = generateDeviceIdentity("MacDevice");
    const vps = generateDeviceIdentity("VpsDevice");
    const valid = sealDeltaCapsule(mac, [toPublicDeviceKey(vps)], {
      vaultId: "vault:parse",
      authorDid: mac.did,
      hlc: { wallTime: 1_700_000_002_000, logical: 0 },
      operations: [],
    });

    expect(() => parseSealedCapsuleEnvelope(null)).toThrow(/must be an object/);
    expect(() => parseSealedCapsuleEnvelope([])).toThrow(/must be an object/);
    expect(() => parseSealedCapsuleEnvelope({ ...valid, version: 2 })).toThrow(/version must be 1/);
    expect(() => parseSealedCapsuleEnvelope({ ...valid, sha256: "" })).toThrow(/Missing required/);
    expect(() =>
      parseSealedCapsuleEnvelope({ ...valid, hlc: { wallTime: 0, logical: 0 } }),
    ).toThrow(/Invalid HLC/);
    expect(() =>
      parseSealedCapsuleEnvelope({ ...valid, hlc: { wallTime: 1000, logical: -1 } }),
    ).toThrow(/Invalid HLC/);
    expect(() => parseSealedCapsuleEnvelope({ ...valid, recipients: [null] })).toThrow(
      /Invalid recipient wrap/,
    );
    expect(() =>
      parseSealedCapsuleEnvelope({ ...valid, recipients: [{ recipientDid: vps.did }] }),
    ).toThrow(/Incomplete recipient key wrap/);
  });
});

describe('@nubstack/sync integration over TinyCloud CLI and structural SDK adapters (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"; spec/sync/index.md, "Story: Merge out-of-order and duplicated peer capsules deterministically")', () => {
  test('converges 2 @nubstack/sync devices with out-of-order duplicates and zero plaintext leakage over mock CLI client (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"; spec/sync/index.md, "Story: Merge out-of-order and duplicated peer capsules deterministically")', async () => {
    const fake = await createFakeTinyCloudCli();
    try {
      const macId = await Effect.runPromise(generateSyncDeviceIdentity("MacDevice"));
      const vpsId = await Effect.runPromise(generateSyncDeviceIdentity("VpsDevice"));

      const macMachine = await makeMemorySyncMachine();
      const vpsMachine = await makeMemorySyncMachine();

      const macNode = await Effect.runPromise(
        createSyncNode({
          vaultId: "vault:tinycloud-cli-mesh",
          identity: macId,
          machine: macMachine,
          knownPeers: [toSyncPublicDeviceKey(vpsId)],
        }),
      );
      const vpsNode = await Effect.runPromise(
        createSyncNode({
          vaultId: "vault:tinycloud-cli-mesh",
          identity: vpsId,
          machine: vpsMachine,
          knownPeers: [toSyncPublicDeviceKey(macId)],
        }),
      );

      const cliClient = createCliTinyCloudBlobClient({
        tcBin: fake.binPath,
        keyPrefix: "tenant-mesh",
        ifNoneMatch: "*",
      });
      const transport = createTinyCloudSyncTransport({
        relayId: "tinycloud-cli-relay",
        prefix: "nubstack/capsules/",
        client: cliClient,
      });

      const secretBody = "ULTRA_PRIVATE_TINYCLOUD_CLI_MESH_SECRET_4419";
      const cap1 = await Effect.runPromise(
        macNode.stageAndSealDelta(
          [
            { op: "upsertPerson", personId: "person:alice", displayName: "Alice Secret" },
            { op: "linkIdentity", namespace: "imessage", handle: "+15550100", personId: "person:alice" },
            {
              op: "putItem",
              itemId: "item:mac-tc-1",
              threadId: "thread:alice",
              space: "PersonalComms",
              kind: "MessageItem",
              sourceId: "imessage",
              sourceSeq: 1,
              title: "Private CLI Mesh Message",
              body: secretBody,
              authorPersonId: "person:alice",
              createdAt: 1_700_100_001_000,
            },
            { op: "note", key: "mesh-checkpoint", value: "v1-from-mac" },
          ],
          1_700_100_001_000,
        ),
      );

      const cap2 = await Effect.runPromise(
        macNode.stageAndSealDelta(
          [
            {
              op: "putBlobMeta",
              sha256: "b".repeat(64),
              byteSize: 8192,
              mimeKind: "image/png",
              logicalPath: "Photos/private-board.png",
            },
          ],
          1_700_100_002_000,
        ),
      );

      const cap3 = await Effect.runPromise(
        vpsNode.stageAndSealDelta(
          [
            {
              op: "putItem",
              itemId: "item:vps-tc-1",
              threadId: "thread:vps-runner",
              space: "Dev",
              kind: "CodingSessionItem",
              sourceId: "claude-code",
              sourceSeq: 1,
              title: "VPS TinyCloud Sync Result",
              body: "All checks green on VPS",
              authorPersonId: "",
              createdAt: 1_700_100_005_000,
            },
            { op: "note", key: "mesh-checkpoint", value: "v2-from-vps" },
          ],
          1_700_100_005_000,
        ),
      );

      const macPush = await Effect.runPromise(macNode.pushToRelay(transport));
      const vpsPush = await Effect.runPromise(vpsNode.pushToRelay(transport));
      expect(macPush.pushed.length).toBe(2);
      expect(vpsPush.pushed.length).toBe(1);

      const state = await fake.readState();
      const rawKvValues = Object.values(state.kv).join("\n");
      expect(Object.keys(state.kv).length).toBe(3);
      for (const forbidden of [
        secretBody,
        "Alice Secret",
        "Private CLI Mesh Message",
        "v1-from-mac",
        "v2-from-vps",
        "All checks green on VPS",
        "vault:tinycloud-cli-mesh",
      ]) {
        expect(rawKvValues.includes(forbidden)).toBe(false);
      }

      const forwardWithDups = [
        cap1.envelope.sha256,
        cap2.envelope.sha256,
        cap3.envelope.sha256,
        cap3.envelope.sha256,
        cap1.envelope.sha256,
      ];
      const reversedWithDups = [
        cap3.envelope.sha256,
        cap2.envelope.sha256,
        cap1.envelope.sha256,
        cap2.envelope.sha256,
        cap3.envelope.sha256,
      ];

      await Effect.runPromise(macNode.pullFromRelay(transport, { order: forwardWithDups }));
      await Effect.runPromise(vpsNode.pullFromRelay(transport, { order: reversedWithDups }));

      const macSnapshot = await Effect.runPromise(macNode.getMergedSnapshot());
      const vpsSnapshot = await Effect.runPromise(vpsNode.getMergedSnapshot());
      const macState = await Effect.runPromise(macNode.getState());
      const vpsState = await Effect.runPromise(vpsNode.getState());

      expect(macSnapshot).toEqual(vpsSnapshot);
      expect(SyncSpec.sameCapsuleSet(macState.capsuleHashes, vpsState.capsuleHashes)).toBe(true);
      expect(macSnapshot.items.length).toBe(2);
      expect(macSnapshot.blobs.length).toBe(1);
      expect(macSnapshot.people.length).toBe(1);
      expect(macSnapshot.identities.length).toBe(1);
      expect(macSnapshot.notes[0]?.value).toBe("v2-from-vps");

      expect(cap1.envelope.version).toBe(2);

      const syncV1Envelope = await Effect.runPromise(
        sealSyncDeltaCapsule(
          macId,
          [toSyncPublicDeviceKey(vpsId)],
          {
            vaultId: "vault:tinycloud-cli-mesh",
            authorDid: macId.did,
            hlc: { wallTime: 1_700_100_008_000, logical: 1 },
            operations: [{ op: "note", key: "interop-v1", value: "sync-to-standalone" }],
          },
          { version: 1 },
        ),
      );
      if (syncV1Envelope.version !== 1) {
        throw new Error(`Expected Envelope v1 for classical wire interop, got v${String(syncV1Envelope.version)}`);
      }
      const openedByStandalone = openDeltaCapsule(vpsId, syncV1Envelope, {
        authorizedDids: [macId.did],
      });
      expect(openedByStandalone.vaultId).toBe("vault:tinycloud-cli-mesh");
      expect(openedByStandalone.operations[0]).toEqual({
        op: "note",
        key: "interop-v1",
        value: "sync-to-standalone",
      });

      const sealedByStandalone = sealDeltaCapsule(macId, [toPublicDeviceKey(vpsId)], {
        vaultId: "vault:wire-interop",
        authorDid: macId.did,
        hlc: { wallTime: 1_700_100_009_000, logical: 1 },
        operations: [{ op: "note", key: "interop", value: "standalone-to-sync" }],
      });
      const openedBySync = await Effect.runPromise(
        openSyncDeltaCapsule(vpsId, sealedByStandalone, { authorizedDids: [macId.did] }),
      );
      expect(openedBySync.operations[0]).toEqual({
        op: "note",
        key: "interop",
        value: "standalone-to-sync",
      });
    } finally {
      await fs.rm(fake.dir, { recursive: true, force: true });
    }
  });

  test('converges 2 @nubstack/sync devices over structural SDK client, leaks zero plaintext bytes, and rejects revoked peer capsules (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"; spec/sync/index.md, "Story: Merge out-of-order and duplicated peer capsules deterministically")', async () => {
    const { kv, store } = createInMemorySdkKv();
    const sdkClient = createSdkTinyCloudBlobClient({
      kv,
      keyPrefix: "sdk-mesh",
      ifNoneMatch: "*",
      listPageLimit: 2,
    });
    const transport = createTinyCloudSyncTransport({
      relayId: "tinycloud-sdk-relay",
      prefix: "nubstack/capsules/",
      client: sdkClient,
    });

    const macId = await Effect.runPromise(generateSyncDeviceIdentity("MacDevice"));
    const vpsId = await Effect.runPromise(generateSyncDeviceIdentity("VpsDevice"));
    const revokedPhoneId = await Effect.runPromise(generateSyncDeviceIdentity("PhoneDevice"));

    const macNode = await Effect.runPromise(
      createSyncNode({
        vaultId: "vault:tinycloud-sdk-mesh",
        identity: macId,
        machine: await makeMemorySyncMachine(),
        knownPeers: [toSyncPublicDeviceKey(vpsId), toSyncPublicDeviceKey(revokedPhoneId)],
      }),
    );
    const vpsNode = await Effect.runPromise(
      createSyncNode({
        vaultId: "vault:tinycloud-sdk-mesh",
        identity: vpsId,
        machine: await makeMemorySyncMachine(),
        knownPeers: [toSyncPublicDeviceKey(macId), toSyncPublicDeviceKey(revokedPhoneId)],
      }),
    );
    const phoneNode = await Effect.runPromise(
      createSyncNode({
        vaultId: "vault:tinycloud-sdk-mesh",
        identity: revokedPhoneId,
        machine: await makeMemorySyncMachine(),
        knownPeers: [toSyncPublicDeviceKey(macId), toSyncPublicDeviceKey(vpsId)],
      }),
    );

    const secretNote = "SDK_MESH_SECRET_CANARY_88210";
    const capA = await Effect.runPromise(
      macNode.stageAndSealDelta(
        [{ op: "note", key: "sync-state", value: secretNote }],
        1_700_200_001_000,
      ),
    );
    const capB = await Effect.runPromise(
      vpsNode.stageAndSealDelta(
        [{ op: "note", key: "sync-state", value: "SDK_MESH_FINAL_V2" }],
        1_700_200_003_000,
      ),
    );

    await Effect.runPromise(macNode.pushToRelay(transport));
    await Effect.runPromise(vpsNode.pushToRelay(transport));

    const rawBytesConcat = Buffer.concat([...store.values()]).toString("utf8");
    expect(store.size).toBe(2);
    expect(rawBytesConcat.includes(secretNote)).toBe(false);
    expect(rawBytesConcat.includes("SDK_MESH_FINAL_V2")).toBe(false);
    expect(rawBytesConcat.includes("vault:tinycloud-sdk-mesh")).toBe(false);

    await Effect.runPromise(
      macNode.pullFromRelay(transport, { order: [capA.envelope.sha256, capB.envelope.sha256, capA.envelope.sha256] }),
    );
    await Effect.runPromise(
      vpsNode.pullFromRelay(transport, { order: [capB.envelope.sha256, capA.envelope.sha256, capB.envelope.sha256] }),
    );

    const macSnap = await Effect.runPromise(macNode.getMergedSnapshot());
    const vpsSnap = await Effect.runPromise(vpsNode.getMergedSnapshot());
    expect(macSnap).toEqual(vpsSnap);
    expect(macSnap.notes[0]?.value).toBe("SDK_MESH_FINAL_V2");

    await Effect.runPromise(vpsNode.revokePeer(revokedPhoneId.did));
    const rogueCap = await Effect.runPromise(
      phoneNode.stageAndSealDelta(
        [{ op: "note", key: "rogue", value: "revoked-write" }],
        1_700_200_009_000,
      ),
    );
    await Effect.runPromise(phoneNode.pushToRelay(transport));

    const rejectedExit = await Effect.runPromiseExit(
      vpsNode.pullFromRelay(transport, { order: [rogueCap.envelope.sha256] }),
    );
    expect(Exit.isFailure(rejectedExit)).toBe(true);

    const syncEnvelope = await Effect.runPromise(
      sealSyncDeltaCapsule(macId, [toSyncPublicDeviceKey(vpsId)], {
        vaultId: "vault:sdk-direct",
        authorDid: macId.did,
        hlc: { wallTime: 1_700_200_010_000, logical: 0 },
        operations: [{ op: "note", key: "k", value: "v" }],
      }),
    );
    await Effect.runPromise(transport.putCapsule(syncEnvelope));
    expect(await Effect.runPromise(transport.hasCapsule(syncEnvelope.sha256))).toBe(true);
    expect(await Effect.runPromise(transport.listCapsuleHashes())).toContain(syncEnvelope.sha256);
  });
});

describe('nubstack-sync-tinycloud CLI (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', () => {
  test('supports --help, -h, help <command>, and --version / -v (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const helpRes = await captureCli(["--help"]);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stderr).toBe("");
    expect(helpRes.stdout).toMatch(/nubstack-sync-tinycloud/);
    expect(helpRes.stdout).toMatch(/\bdoctor\b/);
    expect(helpRes.stdout).toMatch(/\blist\b/);
    expect(helpRes.stdout).toMatch(/\binspect\b/);
    expect(helpRes.stdout).toMatch(/\bverify-e2ee\b/);

    const shortHelp = await captureCli(["-h"]);
    expect(shortHelp.code).toBe(0);
    expect(shortHelp.stdout).toBe(helpRes.stdout);

    for (const sub of ["doctor", "list", "inspect", "verify-e2ee"] as const) {
      const subHelp = await captureCli([sub, "--help"]);
      expect(subHelp.code).toBe(0);
      expect(subHelp.stdout).toMatch(new RegExp(`Usage: nubstack-sync-tinycloud ${sub}`));

      const viaHelpCmd = await captureCli(["help", sub]);
      expect(viaHelpCmd.code).toBe(0);
      expect(viaHelpCmd.stdout).toBe(subHelp.stdout);
    }

    const verLong = await captureCli(["--version"]);
    expect(verLong.code).toBe(0);
    expect(verLong.stdout).toBe(`${PACKAGE_VERSION}\n`);
    expect(verLong.stderr).toBe("");

    const verShort = await captureCli(["-v"]);
    expect(verShort.code).toBe(0);
    expect(verShort.stdout).toBe(`${PACKAGE_VERSION}\n`);
  });

  test('exits with code 2 on invalid subcommands, unknown flags, and bad arguments (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const badInvocations: readonly (readonly string[])[] = [
      [],
      ["unknown-command"],
      ["--unknown-flag"],
      ["list", "--bogus-flag"],
      ["list", "--mode", "graphql"],
      ["list", "--profile"],
      ["list", "--profile", "--json"],
      ["list", "--profile", "-leading-dash"],
      ["list", "--host", "ftp://example.com"],
      ["list", "--host", "not-a-url"],
      ["list", "--prefix", "../escape"],
      ["list", "--key-prefix", "-bad-prefix"],
      ["list", "--json=true"],
      ["list", "unexpected-positional"],
      ["doctor", "unexpected-positional"],
      ["verify-e2ee", "unexpected-positional"],
      ["inspect"],
      ["inspect", "too-short"],
      ["inspect", "z".repeat(64)],
      ["inspect", "a".repeat(64), "extra-arg"],
      ["--version", "extra"],
      ["help", "nonexistent"],
    ];

    for (const argv of badInvocations) {
      const res = await captureCli(argv);
      expect(res.code).toBe(2);
      expect(res.stdout).toBe("");
      expect(res.stderr).toMatch(/Usage error:/);
    }
  });

  test('lists sorted capsule SHA-256 hashes and ignores non-capsule keys (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const hashA = "a".repeat(64);
    const hashB = "b".repeat(64);
    const mem = createMemoryBlobClient({
      [capsuleKeyFor(hashB, DEFAULT_CAPSULE_PREFIX)]: "{}",
      [capsuleKeyFor(hashA, DEFAULT_CAPSULE_PREFIX)]: "{}",
      [`${DEFAULT_CAPSULE_PREFIX}not-a-sha.json`]: "{}",
      [`${DEFAULT_CAPSULE_PREFIX}readme.txt`]: "hello",
      "other/prefix/ccc.json": "{}",
    });

    const jsonRes = await captureCli(["list", "--json"], {
      createClient: () => ({ client: mem.client }),
    });
    expect(jsonRes.code).toBe(0);
    expect(jsonRes.stderr).toBe("");
    const parsed = JSON.parse(jsonRes.stdout) as {
      ok: boolean;
      command: string;
      prefix: string;
      count: number;
      hashes: string[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe("list");
    expect(parsed.prefix).toBe(DEFAULT_CAPSULE_PREFIX);
    expect(parsed.count).toBe(2);
    expect(parsed.hashes).toEqual([hashA, hashB]);

    const humanRes = await captureCli(["list"], {
      createClient: () => ({ client: mem.client }),
    });
    expect(humanRes.code).toBe(0);
    expect(humanRes.stdout).toMatch(/2 sealed capsules/);
    expect(humanRes.stdout).toContain(hashA);
    expect(humanRes.stdout).toContain(hashB);

    const emptyRes = await captureCli(["list", "--prefix", "empty/capsules", "--json"], {
      createClient: () => ({ client: mem.client }),
    });
    expect(emptyRes.code).toBe(0);
    const emptyParsed = JSON.parse(emptyRes.stdout) as {
      prefix: string;
      count: number;
      hashes: string[];
    };
    expect(emptyParsed.prefix).toBe("empty/capsules/");
    expect(emptyParsed.count).toBe(0);
    expect(emptyParsed.hashes).toEqual([]);

    const fake = await createFakeTinyCloudCli();
    try {
      const explicitTcHome = path.join(fake.dir, "explicit-isolated-home");
      const overrideRes = await captureCli(
        ["list", "--tc-bin", fake.binPath, "--tc-home", explicitTcHome, "--json"],
        {
          env: {
            ...process.env,
            TC_HOME: "/ambient/prod/tc-home",
            TINYCLOUD_CLI_LOGS: "1",
          },
        },
      );
      expect(overrideRes.code).toBe(0);
      const state = await fake.readState();
      expect(state.calls.length).toBe(1);
      expect(state.calls[0]?.tcHome).toBe(explicitTcHome);
      expect(state.calls[0]?.tcLogs).toBe("0");
    } finally {
      await fs.rm(fake.dir, { recursive: true, force: true });
    }
  });

  test('inspects valid envelope and prints only safe public header metadata (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const { mac, envelope, secretCanary } = createSignedSampleEnvelope();
    const key = capsuleKeyFor(envelope.sha256, DEFAULT_CAPSULE_PREFIX);
    const mem = createMemoryBlobClient({
      [key]: JSON.stringify(envelope),
    });

    const jsonRes = await captureCli(["inspect", envelope.sha256.toUpperCase(), "--json"], {
      createClient: () => ({ client: mem.client }),
    });
    expect(jsonRes.code).toBe(0);
    expect(jsonRes.stderr).toBe("");

    const parsed = JSON.parse(jsonRes.stdout) as {
      ok: boolean;
      valid: boolean;
      version: number;
      sha256: string;
      authorDid: string;
      hlc: { wallTime: number; logical: number };
      recipientCount: number;
      ciphertextBytes: number;
      digestValid: boolean;
      requestedSha256Matches: boolean;
      signatureValid: boolean;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.valid).toBe(true);
    expect(parsed.version).toBe(1);
    expect(parsed.sha256).toBe(envelope.sha256);
    expect(parsed.authorDid).toBe(mac.did);
    expect(parsed.hlc).toEqual(envelope.hlc);
    expect(parsed.recipientCount).toBe(2);
    expect(parsed.ciphertextBytes).toBe(Buffer.from(envelope.ciphertextB64, "base64").length);
    expect(parsed.digestValid).toBe(true);
    expect(parsed.requestedSha256Matches).toBe(true);
    expect(parsed.signatureValid).toBe(true);

    expect(jsonRes.stdout.includes(envelope.ciphertextB64)).toBe(false);
    expect(jsonRes.stdout.includes(envelope.signatureB64Url)).toBe(false);
    expect(jsonRes.stdout.includes(envelope.recipients[0]?.wrappedKeyB64 ?? "")).toBe(false);
    expect(jsonRes.stdout.includes(secretCanary)).toBe(false);
    expect(jsonRes.stdout.includes("PRIVATE KEY")).toBe(false);

    const humanRes = await captureCli(["inspect", envelope.sha256], {
      createClient: () => ({ client: mem.client }),
    });
    expect(humanRes.code).toBe(0);
    expect(humanRes.stdout).toMatch(/\(VALID\)/);
    expect(humanRes.stdout).toMatch(/signatureValid:\s+true/);
    expect(humanRes.stdout.includes(envelope.ciphertextB64)).toBe(false);
  });

  test('rejects tampered digest, tampered Ed25519 signature, substituted key, missing capsule, and corrupt JSON in inspect (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const { envelope } = createSignedSampleEnvelope();
    const key = capsuleKeyFor(envelope.sha256, DEFAULT_CAPSULE_PREFIX);

    const rawCipher = Buffer.from(envelope.ciphertextB64, "base64");
    rawCipher[0] = (rawCipher[0] ?? 0) ^ 0xff;
    const tamperedDigestEnvelope = { ...envelope, ciphertextB64: rawCipher.toString("base64") };
    const memDigest = createMemoryBlobClient({ [key]: JSON.stringify(tamperedDigestEnvelope) });

    const digestRes = await captureCli(["inspect", envelope.sha256, "--json"], {
      createClient: () => ({ client: memDigest.client }),
    });
    expect(digestRes.code).toBe(1);
    const digestParsed = JSON.parse(digestRes.stdout) as {
      ok: boolean;
      valid: boolean;
      digestValid: boolean;
      error: string;
    };
    expect(digestParsed.ok).toBe(false);
    expect(digestParsed.valid).toBe(false);
    expect(digestParsed.digestValid).toBe(false);
    expect(digestParsed.error).toMatch(/SHA-256 digest mismatch/);

    const sigBytes = Buffer.from(envelope.signatureB64Url, "base64url");
    sigBytes[0] = (sigBytes[0] ?? 0) ^ 0xff;
    const tamperedSigEnvelope = { ...envelope, signatureB64Url: sigBytes.toString("base64url") };
    const memSig = createMemoryBlobClient({ [key]: JSON.stringify(tamperedSigEnvelope) });

    const sigRes = await captureCli(["inspect", envelope.sha256, "--json"], {
      createClient: () => ({ client: memSig.client }),
    });
    expect(sigRes.code).toBe(1);
    const sigParsed = JSON.parse(sigRes.stdout) as {
      ok: boolean;
      valid: boolean;
      digestValid: boolean;
      signatureValid: boolean;
      error: string;
    };
    expect(sigParsed.ok).toBe(false);
    expect(sigParsed.valid).toBe(false);
    expect(sigParsed.digestValid).toBe(true);
    expect(sigParsed.signatureValid).toBe(false);
    expect(sigParsed.error).toMatch(/Ed25519 signature verification failed/);

    const wrongHash = envelope.sha256 === "f".repeat(64) ? "e".repeat(64) : "f".repeat(64);
    const memWrongKey = createMemoryBlobClient({
      [capsuleKeyFor(wrongHash, DEFAULT_CAPSULE_PREFIX)]: JSON.stringify(envelope),
    });
    const wrongKeyRes = await captureCli(["inspect", wrongHash, "--json"], {
      createClient: () => ({ client: memWrongKey.client }),
    });
    expect(wrongKeyRes.code).toBe(1);
    const wrongKeyParsed = JSON.parse(wrongKeyRes.stdout) as {
      valid: boolean;
      requestedSha256Matches: boolean;
    };
    expect(wrongKeyParsed.valid).toBe(false);
    expect(wrongKeyParsed.requestedSha256Matches).toBe(false);

    const emptyMem = createMemoryBlobClient();
    const missingRes = await captureCli(["inspect", "0".repeat(64), "--json"], {
      createClient: () => ({ client: emptyMem.client }),
    });
    expect(missingRes.code).toBe(1);
    const missingParsed = JSON.parse(missingRes.stdout) as { ok: boolean; found: boolean };
    expect(missingParsed.ok).toBe(false);
    expect(missingParsed.found).toBe(false);

    const corruptHash = "c".repeat(64);
    const corruptMem = createMemoryBlobClient({
      [capsuleKeyFor(corruptHash, DEFAULT_CAPSULE_PREFIX)]: "{not-valid-json",
    });
    const corruptRes = await captureCli(["inspect", corruptHash, "--json"], {
      createClient: () => ({ client: corruptMem.client }),
    });
    expect(corruptRes.code).toBe(1);
    const corruptParsed = JSON.parse(corruptRes.stdout) as {
      ok: boolean;
      error: { message: string };
    };
    expect(corruptParsed.ok).toBe(false);
    expect(corruptParsed.error.message).toMatch(/not valid JSON/);
  });

  test('redacts secret patterns in runtime errors and requires TINYCLOUD_PRIVATE_KEY for SDK list/inspect (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const leakedHexKey = `0x${"de".repeat(32)}`;
    const leakedBearer = "Bearer super.secret.jwt.token";
    const res = await captureCli(["list", "--json"], {
      createClient: () => {
        throw new Error(`auth failed with ${leakedHexKey} and ${leakedBearer}`);
      },
    });
    expect(res.code).toBe(1);
    expect(res.stdout.includes(leakedHexKey)).toBe(false);
    expect(res.stdout.includes("super.secret.jwt.token")).toBe(false);
    expect(res.stdout).toMatch(/\[REDACTED_HEX64\]/);
    expect(res.stdout).toMatch(/\[REDACTED_TOKEN\]/);

    const sdkNoKey = await captureCli(
      ["list", "--mode", "sdk", "--host", "http://127.0.0.1:8787", "--json"],
      { env: {} },
    );
    expect(sdkNoKey.code).toBe(1);
    const sdkNoKeyJson = JSON.parse(sdkNoKey.stdout) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(sdkNoKeyJson.ok).toBe(false);
    expect(sdkNoKeyJson.error.code).toBe("SDK_ERROR");
    expect(sdkNoKeyJson.error.message).toMatch(/TINYCLOUD_PRIVATE_KEY/);
  });

  test('doctor checks CLI version, auth expiry, node /healthz + /version, and KV probe without printing secrets (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const fixedNow = Date.parse("2026-12-01T12:00:00.000Z");
    const fakeSecretToken = "SECRET_BEARER_DO_NOT_PRINT_123456";
    const fakePrivKey = `0x${"ab".repeat(32)}`;
    const hash1 = "1".repeat(64);
    const mem = createMemoryBlobClient({
      [capsuleKeyFor(hash1, DEFAULT_CAPSULE_PREFIX)]: "{}",
    });

    const mockExecCli: NonNullable<CliIo["execCli"]> = (_bin, args) => {
      if (args.includes("--version")) {
        return Promise.resolve({ exitCode: 0, stdout: "1.11.0\n", stderr: "" });
      }
      if (args.includes("auth") && args.includes("status")) {
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({
            authenticated: true,
            profile: "agent-data",
            host: "https://tee.node.tinycloud.xyz",
            ownerDid: "did:pkh:eip155:1:0x1111111111111111111111111111111111111111",
            spaceId: "tinycloud:pkh:eip155:1:0x1111:default",
            authMethod: "openkey",
            posture: "owner-openkey",
            session: { state: "active", expiresAt: "2026-12-31T00:00:00.000Z" },
            sessionToken: fakeSecretToken,
            privateKey: fakePrivKey,
          }),
          stderr: "",
        });
      }
      return Promise.resolve({ exitCode: 1, stdout: "", stderr: "unexpected command" });
    };

    const mockFetch: typeof globalThis.fetch = (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://tee.node.tinycloud.xyz/healthz") {
        return Promise.resolve(new Response("", { status: 200 }));
      }
      if (url === "https://tee.node.tinycloud.xyz/version") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              protocol: 1,
              version: "1.26.25",
              inTEE: true,
              nodeId: "did:key:z6MkTestNode",
              features: ["kv", "tee"],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    };

    const res = await captureCli(["doctor", "--profile", "agent-data", "--json"], {
      now: () => fixedNow,
      execCli: mockExecCli,
      fetchFn: mockFetch,
      createClient: () => ({ client: mem.client }),
    });

    expect(res.code).toBe(0);
    expect(res.stderr).toBe("");
    expect(res.stdout.includes(fakeSecretToken)).toBe(false);
    expect(res.stdout.includes(fakePrivKey)).toBe(false);

    const report = JSON.parse(res.stdout) as {
      ok: boolean;
      cli: { ok: boolean; version: string };
      auth: { ok: boolean; authenticated: boolean; expired: boolean; profile: string };
      node: { ok: boolean; healthzStatus: number; version: string; inTEE: boolean };
      kv: { ok: boolean; keyCount: number; capsuleCount: number };
    };
    expect(report.ok).toBe(true);
    expect(report.cli.ok).toBe(true);
    expect(report.cli.version).toBe("1.11.0");
    expect(report.auth.ok).toBe(true);
    expect(report.auth.authenticated).toBe(true);
    expect(report.auth.expired).toBe(false);
    expect(report.auth.profile).toBe("agent-data");
    expect(report.node.ok).toBe(true);
    expect(report.node.healthzStatus).toBe(200);
    expect(report.node.version).toBe("1.26.25");
    expect(report.node.inTEE).toBe(true);
    expect(report.kv.ok).toBe(true);
    expect(report.kv.keyCount).toBe(1);
    expect(report.kv.capsuleCount).toBe(1);

    const humanRes = await captureCli(["doctor", "--profile", "agent-data"], {
      now: () => fixedNow,
      execCli: mockExecCli,
      fetchFn: mockFetch,
      createClient: () => ({ client: mem.client }),
    });
    expect(humanRes.code).toBe(0);
    expect(humanRes.stdout).toMatch(/doctor \(cli mode\): OK/);
    expect(humanRes.stdout.includes(fakeSecretToken)).toBe(false);
  });

  test('doctor reports exit 1 on expired auth, missing CLI binary, unhealthy node, and missing SDK peer, and skips KV when SDK peer is present without key (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const fixedNow = Date.parse("2026-12-01T12:00:00.000Z");
    const mem = createMemoryBlobClient();

    const expiredRes = await captureCli(["doctor", "--profile", "expired-prof", "--json"], {
      now: () => fixedNow,
      execCli: (_bin, args) => {
        if (args.includes("--version")) {
          return Promise.resolve({ exitCode: 0, stdout: "1.11.0\n", stderr: "" });
        }
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify({
            authenticated: true,
            profile: "expired-prof",
            host: "https://tee.node.tinycloud.xyz",
            session: { state: "expired", expiresAt: "2026-11-19T00:00:00.000Z" },
          }),
          stderr: "",
        });
      },
      fetchFn: () => Promise.resolve(new Response("", { status: 200 })),
      createClient: () => ({ client: mem.client }),
    });
    expect(expiredRes.code).toBe(1);
    const expiredJson = JSON.parse(expiredRes.stdout) as {
      ok: boolean;
      auth: { ok: boolean; expired: boolean };
    };
    expect(expiredJson.ok).toBe(false);
    expect(expiredJson.auth.ok).toBe(false);
    expect(expiredJson.auth.expired).toBe(true);

    const missingBinRes = await captureCli(
      ["doctor", "--tc-bin", "/nonexistent/tinycloud", "--host", "http://127.0.0.1:9999", "--json"],
      {
        execCli: () =>
          Promise.resolve({
            exitCode: null,
            stdout: "",
            stderr: "",
            error: new Error("spawn /nonexistent/tinycloud ENOENT"),
          }),
        fetchFn: () => Promise.resolve(new Response("down", { status: 503 })),
      },
    );
    expect(missingBinRes.code).toBe(1);
    const missingBinJson = JSON.parse(missingBinRes.stdout) as {
      ok: boolean;
      cli: { ok: boolean };
      node: { ok: boolean; healthzStatus: number };
    };
    expect(missingBinJson.ok).toBe(false);
    expect(missingBinJson.cli.ok).toBe(false);
    expect(missingBinJson.node.ok).toBe(false);
    expect(missingBinJson.node.healthzStatus).toBe(503);

    const healthyFetch: typeof globalThis.fetch = (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/healthz")) return Promise.resolve(new Response("", { status: 200 }));
      return Promise.resolve(
        new Response(JSON.stringify({ version: "1.26.25", inTEE: false }), { status: 200 }),
      );
    };

    const sdkMissingRes = await captureCli(
      ["doctor", "--mode", "sdk", "--host", "http://127.0.0.1:8787", "--json"],
      { env: {}, fetchFn: healthyFetch },
    );
    expect(sdkMissingRes.code).toBe(1);
    const sdkMissingJson = JSON.parse(sdkMissingRes.stdout) as {
      ok: boolean;
      sdk: { ok: boolean; available: boolean };
      kv: { skipped: boolean };
    };
    expect(sdkMissingJson.ok).toBe(false);
    expect(sdkMissingJson.sdk.available).toBe(false);
    expect(sdkMissingJson.kv.skipped).toBe(true);

    const sdkAvailableRes = await captureCli(
      ["doctor", "--mode", "sdk", "--host", "http://127.0.0.1:8787", "--json"],
      {
        env: {},
        fetchFn: healthyFetch,
        sdkModuleLoader: () => Promise.resolve({ TinyCloudNode: () => ({}), ownerFullAccess: () => ({}) }),
      },
    );
    expect(sdkAvailableRes.code).toBe(0);
    const sdkAvailableJson = JSON.parse(sdkAvailableRes.stdout) as {
      ok: boolean;
      sdk: { ok: boolean; available: boolean };
      kv: { skipped: boolean };
    };
    expect(sdkAvailableJson.ok).toBe(true);
    expect(sdkAvailableJson.sdk.available).toBe(true);
    expect(sdkAvailableJson.kv.skipped).toBe(true);
  });

  test('verify-e2ee completes 2-device + unauthorized-3rd-device round-trip and cleans up in finally (spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const mem = createMemoryBlobClient();
    let cleanupCalled = false;

    const jsonRes = await captureCli(["verify-e2ee", "--prefix", "test/verify", "--json"], {
      createClient: () => ({
        client: mem.client,
        resolvedHost: "http://127.0.0.1:8787",
        cleanup: () => {
          cleanupCalled = true;
          return Promise.resolve();
        },
      }),
    });

    expect(jsonRes.code).toBe(0);
    expect(jsonRes.stderr).toBe("");
    expect(cleanupCalled).toBe(true);
    expect(mem.map.size).toBe(0);
    expect(mem.deletedKeys.length).toBe(1);
    expect(mem.deletedKeys[0]).toMatch(/^test\/verify\/[0-9a-f]{64}\.json$/);

    const parsed = JSON.parse(jsonRes.stdout) as {
      ok: boolean;
      prefix: string;
      capsuleSha256: string;
      rawPayloadBytes: number;
      checks: {
        putSucceeded: boolean;
        zeroPlaintextLeakage: boolean;
        listedCapsuleFound: boolean;
        deviceBDecryptedMatches: boolean;
        unauthorizedDeviceCRejected: boolean;
        missingKeyReturnedUndefined: boolean;
        cleanupDeleted: boolean;
      };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.prefix).toBe("test/verify/");
    expect(parsed.capsuleSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(parsed.rawPayloadBytes).toBeGreaterThan(100);
    expect(parsed.checks).toEqual({
      putSucceeded: true,
      zeroPlaintextLeakage: true,
      listedCapsuleFound: true,
      deviceBDecryptedMatches: true,
      unauthorizedDeviceCRejected: true,
      missingKeyReturnedUndefined: true,
      cleanupDeleted: true,
    });

    const failingMem = createMemoryBlobClient();
    let failingCleanupCalled = false;
    const failingClient: TinyCloudBlobClientHandle = {
      ...failingMem.client,
      list() {
        return Promise.reject(new Error("simulated list failure after put"));
      },
    };
    const failRes = await captureCli(["verify-e2ee", "--json"], {
      createClient: () => ({
        client: failingClient,
        cleanup: () => {
          failingCleanupCalled = true;
          return Promise.resolve();
        },
      }),
    });
    expect(failRes.code).toBe(1);
    expect(failingCleanupCalled).toBe(true);
    expect(failingMem.map.size).toBe(0);
    expect(failingMem.deletedKeys.length).toBe(1);
  });

  test('compiled dist/cli.js binary works directly, via symlink, and end-to-end with fake tc-bin + HTTP server (spec/sync/index.md, "Story: Merge out-of-order and duplicated peer capsules deterministically")', async () => {
    const cliBin = path.resolve(import.meta.dirname, "../dist/cli.js");
    const stat = await fs.stat(cliBin);
    expect(stat.mode & 0o111).not.toBe(0);

    const firstLine = (await fs.readFile(cliBin, "utf8")).split("\n")[0];
    expect(firstLine).toBe("#!/usr/bin/env node");

    const verRes = await spawnBin(cliBin, ["--version"]);
    expect(verRes.code).toBe(0);
    expect(verRes.stdout).toBe(`${PACKAGE_VERSION}\n`);

    const helpRes = await spawnBin(cliBin, ["--help"]);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toMatch(/nubstack-sync-tinycloud/);

    const badRes = await spawnBin(cliBin, ["does-not-exist"]);
    expect(badRes.code).toBe(2);
    expect(badRes.stderr).toMatch(/Usage error:/);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "nubstack-cli-bin-test-"));
    const server = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.url === "/version") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            protocol: 1,
            version: "1.26.25-test",
            inTEE: false,
            nodeId: "did:key:z6MkLocalTest",
            features: ["kv"],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const symlinkBin = path.join(tmpDir, "nubstack-sync-tinycloud");
      await fs.symlink(cliBin, symlinkBin);

      const symVer = await spawnBin(symlinkBin, ["--version"]);
      expect(symVer.code).toBe(0);
      expect(symVer.stdout).toBe(`${PACKAGE_VERSION}\n`);

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      expect(addr !== null && typeof addr !== "string").toBe(true);
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      const mockHost = `http://127.0.0.1:${port}`;

      const kvDir = path.join(tmpDir, "kv-store");
      await fs.mkdir(kvDir, { recursive: true });
      const fakeTcBin = path.join(tmpDir, "fake-tinycloud");
      const fakeTcScript = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const storeDir = ${JSON.stringify(kvDir)};
const host = ${JSON.stringify(mockHost)};
const rawArgs = process.argv.slice(2);
if (rawArgs.includes("--version")) {
  process.stdout.write("1.11.0-fake\\n");
  process.exit(0);
}
const args = [];
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a === "--json" || a === "--no-diagnostic-logs" || a === "--no-retry" || a === "--no-cache" || a === "--all" || a === "--raw" || a === "--stdin") continue;
  if (a === "--profile" || a === "-p" || a === "--host" || a === "-H" || a === "--space" || a === "--if-none-match" || a === "--limit" || a === "--cursor" || a === "--posture" || a === "--method") {
    i++;
    continue;
  }
  args.push(a);
}
function fileForKey(key) {
  return path.join(storeDir, Buffer.from(key, "utf8").toString("hex"));
}
if (args[0] === "profile" && args[1] === "create") {
  process.stdout.write(JSON.stringify({ ok: true, profile: args[2] }) + "\\n");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "login") {
  process.stdout.write(JSON.stringify({ ok: true, authenticated: true }) + "\\n");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  process.stdout.write(JSON.stringify({
    authenticated: true,
    profile: "fake-profile",
    host,
    ownerDid: "did:pkh:eip155:1:0x0000000000000000000000000000000000000001",
    spaceId: "tinycloud:fake:default",
    authMethod: "local",
    posture: "local-owner-key",
    session: { state: "active", expiresAt: "2099-01-01T00:00:00.000Z" }
  }) + "\\n");
  process.exit(0);
}
if (args[0] === "kv" && args[1] === "put") {
  const key = args[args.length - 1];
  const body = fs.readFileSync(0);
  fs.writeFileSync(fileForKey(key), body);
  process.stdout.write(JSON.stringify({ ok: true, key }) + "\\n");
  process.exit(0);
}
if (args[0] === "kv" && args[1] === "get") {
  const key = args[args.length - 1];
  const fp = fileForKey(key);
  if (!fs.existsSync(fp)) {
    process.stderr.write(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }) + "\\n");
    process.exit(4);
  }
  process.stdout.write(fs.readFileSync(fp));
  process.exit(0);
}
if (args[0] === "kv" && args[1] === "list") {
  const prefixIdx = args.indexOf("--prefix");
  const prefix = prefixIdx !== -1 ? args[prefixIdx + 1] : "";
  const keys = fs.readdirSync(storeDir)
    .map((hex) => Buffer.from(hex, "hex").toString("utf8"))
    .filter((k) => k.startsWith(prefix))
    .sort();
  process.stdout.write(JSON.stringify({ keys, count: keys.length, truncated: false, nextCursor: null }) + "\\n");
  process.exit(0);
}
if (args[0] === "kv" && args[1] === "delete") {
  const key = args[args.length - 1];
  const fp = fileForKey(key);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  process.stdout.write(JSON.stringify({ ok: true }) + "\\n");
  process.exit(0);
}
process.stderr.write("Unknown fake tc command: " + args.join(" ") + "\\n");
process.exit(1);
`;
      await fs.writeFile(fakeTcBin, fakeTcScript, { mode: 0o755 });

      const { envelope } = createSignedSampleEnvelope("BINARY_E2E_SECRET");
      const seededKey = capsuleKeyFor(envelope.sha256, DEFAULT_CAPSULE_PREFIX);
      await fs.writeFile(
        path.join(kvDir, Buffer.from(seededKey, "utf8").toString("hex")),
        JSON.stringify(envelope),
      );

      const docBin = await spawnBin(symlinkBin, [
        "doctor",
        "--profile",
        "fake-profile",
        "--tc-bin",
        fakeTcBin,
        "--json",
      ]);
      expect(docBin.code).toBe(0);
      const docJson = JSON.parse(docBin.stdout) as {
        ok: boolean;
        cli: { version: string };
        node: { version: string; healthzOk: boolean };
        kv: { capsuleCount: number };
      };
      expect(docJson.ok).toBe(true);
      expect(docJson.cli.version).toBe("1.11.0-fake");
      expect(docJson.node.healthzOk).toBe(true);
      expect(docJson.node.version).toBe("1.26.25-test");
      expect(docJson.kv.capsuleCount).toBe(1);

      const listBin = await spawnBin(symlinkBin, [
        "list",
        "--profile",
        "fake-profile",
        "--tc-bin",
        fakeTcBin,
        "--json",
      ]);
      expect(listBin.code).toBe(0);
      const listJson = JSON.parse(listBin.stdout) as { count: number; hashes: string[] };
      expect(listJson.count).toBe(1);
      expect(listJson.hashes).toEqual([envelope.sha256]);

      const inspectBin = await spawnBin(symlinkBin, [
        "inspect",
        envelope.sha256,
        "--profile",
        "fake-profile",
        "--tc-bin",
        fakeTcBin,
        "--json",
      ]);
      expect(inspectBin.code).toBe(0);
      const inspectJson = JSON.parse(inspectBin.stdout) as {
        valid: boolean;
        digestValid: boolean;
        signatureValid: boolean;
        recipientCount: number;
      };
      expect(inspectJson.valid).toBe(true);
      expect(inspectJson.digestValid).toBe(true);
      expect(inspectJson.signatureValid).toBe(true);
      expect(inspectJson.recipientCount).toBe(2);
      expect(inspectBin.stdout.includes("BINARY_E2E_SECRET")).toBe(false);

      const verifyBin = await spawnBin(symlinkBin, [
        "verify-e2ee",
        "--mode",
        "cli",
        "--profile",
        "fake-profile",
        "--tc-bin",
        fakeTcBin,
        "--json",
      ]);
      expect(verifyBin.code).toBe(0);
      const verifyJson = JSON.parse(verifyBin.stdout) as {
        ok: boolean;
        checks: {
          zeroPlaintextLeakage: boolean;
          deviceBDecryptedMatches: boolean;
          unauthorizedDeviceCRejected: boolean;
          missingKeyReturnedUndefined: boolean;
          cleanupDeleted: boolean;
        };
      };
      expect(verifyJson.ok).toBe(true);
      expect(verifyJson.checks.zeroPlaintextLeakage).toBe(true);
      expect(verifyJson.checks.deviceBDecryptedMatches).toBe(true);
      expect(verifyJson.checks.unauthorizedDeviceCRejected).toBe(true);
      expect(verifyJson.checks.missingKeyReturnedUndefined).toBe(true);
      expect(verifyJson.checks.cleanupDeleted).toBe(true);

      const verifyEphemeral = await spawnBin(symlinkBin, [
        "verify-e2ee",
        "--mode",
        "cli",
        "--host",
        mockHost,
        "--tc-bin",
        fakeTcBin,
        "--json",
      ]);
      expect(verifyEphemeral.code).toBe(0);
      const verifyEphJson = JSON.parse(verifyEphemeral.stdout) as {
        ok: boolean;
        profile: string;
        checks: { cleanupDeleted: boolean };
      };
      expect(verifyEphJson.ok).toBe(true);
      expect(verifyEphJson.profile).toBe("nubstack-verify");
      expect(verifyEphJson.checks.cleanupDeleted).toBe(true);

      const remainingFiles = await fs.readdir(kvDir);
      expect(remainingFiles.length).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
