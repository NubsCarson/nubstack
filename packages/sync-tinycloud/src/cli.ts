#!/usr/bin/env node
// spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CAPSULE_PREFIX,
  type CapsulePlaintext,
  type HlcStamp,
  capsuleKeyFor,
  computeEnvelopeSha256,
  createStandaloneCapsuleStore,
  extractCapsuleHashes,
  generateDeviceIdentity,
  openDeltaCapsule,
  parseSealedCapsuleEnvelope,
  sealDeltaCapsule,
  toPublicDeviceKey,
  verifyDidSignature,
} from "./capsule.ts";
import { createCliTinyCloudBlobClient } from "./cli-client.ts";
import { connectSdkTinyCloudBlobClient } from "./sdk-client.ts";
import {
  PACKAGE_VERSION,
  type TinyCloudBlobClientHandle,
  TinyCloudClientError,
  assertValidTinyCloudKey,
  normalizeOuterPrefix,
} from "./types.ts";

export type CliMode = "cli" | "sdk";
export type CliCommandName = "doctor" | "list" | "inspect" | "verify-e2ee";

export interface CliClientFactoryContext {
  readonly command: CliCommandName;
  readonly mode: CliMode;
  readonly profile?: string;
  readonly host?: string;
  readonly tcBin?: string;
  readonly tcHome?: string;
  readonly space?: string;
  readonly keyPrefix?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export interface CliClientHandleResult {
  readonly client: TinyCloudBlobClientHandle;
  readonly resolvedHost?: string;
  readonly resolvedProfile?: string;
  readonly cleanup?: () => Promise<void>;
}

export interface CliCommandExecResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: Error;
}

export interface CliIo {
  readonly stdout?: (chunk: string) => void;
  readonly stderr?: (chunk: string) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: typeof globalThis.fetch;
  readonly execCli?: (
    bin: string,
    args: readonly string[],
    options: { readonly env: Readonly<Record<string, string | undefined>>; readonly timeoutMs: number },
  ) => Promise<CliCommandExecResult>;
  readonly createClient?: (
    ctx: CliClientFactoryContext,
  ) => Promise<CliClientHandleResult> | CliClientHandleResult;
  readonly sdkModuleLoader?: () => Promise<unknown>;
  readonly now?: () => number;
}

interface ParsedCommonOptions {
  readonly mode: CliMode;
  readonly explicitMode: boolean;
  readonly profile?: string;
  readonly host?: string;
  readonly tcBin?: string;
  readonly tcHome?: string;
  readonly space?: string;
  readonly prefix?: string;
  readonly keyPrefix?: string;
  readonly json: boolean;
}

interface MutableCommonOptions {
  mode: CliMode;
  explicitMode: boolean;
  profile?: string;
  host?: string;
  tcBin?: string;
  tcHome?: string;
  space?: string;
  prefix?: string;
  keyPrefix?: string;
  json: boolean;
}

type ParsedCliInvocation =
  | { readonly kind: "help"; readonly command?: CliCommandName }
  | { readonly kind: "version" }
  | { readonly kind: "command"; readonly command: "doctor"; readonly options: ParsedCommonOptions }
  | { readonly kind: "command"; readonly command: "list"; readonly options: ParsedCommonOptions }
  | {
      readonly kind: "command";
      readonly command: "inspect";
      readonly sha256: string;
      readonly options: ParsedCommonOptions;
    }
  | {
      readonly kind: "command";
      readonly command: "verify-e2ee";
      readonly options: ParsedCommonOptions;
    };

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

const DEFAULT_VERIFY_PREFIX = "nubstack/verify-e2ee/";
const DEFAULT_CLI_TIMEOUT_MS = 30_000;
const DEFAULT_HTTP_TIMEOUT_MS = 10_000;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const TINYCLOUD_NODE_SDK_SPECIFIER = "@tinycloud/node-sdk";

const COMMAND_NAMES: readonly CliCommandName[] = ["doctor", "list", "inspect", "verify-e2ee"];

function isCommandName(value: string): value is CliCommandName {
  return COMMAND_NAMES.some((cmd) => cmd === value);
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (typeof err === "number" || typeof err === "boolean") return String(err);
  return "Unexpected error";
}

function sanitizeErrorMessage(message: string): string {
  return message
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      "[REDACTED_PRIVATE_KEY]",
    )
    .replace(/\b0x[0-9a-fA-F]{64}\b/g, "0x[REDACTED_HEX64]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED_TOKEN]")
    .replace(/\b(private[_-]?key\s*[:=]\s*)\S+/gi, "$1[REDACTED]");
}

function sanitizeHostUrl(rawHost: string): string {
  try {
    const parsed = new URL(rawHost);
    parsed.username = "";
    parsed.password = "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return rawHost.replace(/\/+$/, "");
  }
}

function parseHttpUrl(value: string, flagName: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new CliUsageError(`Invalid URL for ${flagName}: ${value}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CliUsageError(`${flagName} must use http:// or https://: ${value}`);
  }
  return value.replace(/\/+$/, "");
}

function validateSafeCliValue(
  value: string,
  flagName: string,
  opts?: { readonly disallowLeadingDash?: boolean },
): string {
  if (value.length === 0) {
    throw new CliUsageError(`${flagName} must not be empty`);
  }
  if (value.includes("\0")) {
    throw new CliUsageError(`${flagName} must not contain NUL characters`);
  }
  if (opts?.disallowLeadingDash && value.startsWith("-")) {
    throw new CliUsageError(`${flagName} must not start with '-': ${value}`);
  }
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) {
      throw new CliUsageError(`${flagName} must not contain control characters`);
    }
  }
  return value;
}

function normalizeCapsulePrefix(rawPrefix: string): string {
  const cleaned = rawPrefix.replace(/^\/+/, "");
  if (cleaned === "") return "";
  assertValidTinyCloudKey(cleaned);
  return cleaned.endsWith("/") ? cleaned : `${cleaned}/`;
}

function formatGeneralHelp(): string {
  return [
    `nubstack-sync-tinycloud v${PACKAGE_VERSION}`,
    "",
    "Client-side E2EE Nub Stack capsule CLI for TinyCloud KV.",
    "",
    "Usage:",
    "  nubstack-sync-tinycloud <command> [options]",
    "  nubstack-sync-tinycloud --help | -h",
    "  nubstack-sync-tinycloud --version | -v",
    "",
    "Commands:",
    "  doctor        Check CLI/SDK readiness, auth expiry, node /healthz + /version, and KV probe",
    "  list          List sealed Nub Stack capsule SHA-256 hashes under a KV prefix",
    "  inspect       Fetch a sealed capsule and verify its SHA-256 digest & Ed25519 signature",
    "  verify-e2ee   Run a self-cleaning 2-device + unauthorized-3rd-device E2EE round-trip",
    "",
    "Common Options:",
    "  --mode <cli|sdk>       Adapter mode (default: cli)",
    "  --profile, -p <name>   TinyCloud CLI profile name",
    "  --host, -H <url>       TinyCloud node URL (e.g. http://127.0.0.1:8787)",
    "  --tc-bin <path>        Path to TinyCloud CLI binary (env: TC_BIN)",
    "  --tc-home <dir>        Isolated TC_HOME directory (env: TC_HOME)",
    "  --space <space>        Target TinyCloud space name or URI",
    "  --prefix <prefix>      Capsule KV prefix (default: nubstack/capsules/)",
    "  --key-prefix <outer>   Outer namespace prefix stripped on list()",
    "  --json                 Emit machine-readable JSON output",
    "  -h, --help             Show help (global or per command)",
    "  -v, --version          Show package version",
    "",
    "Exit Codes:",
    "  0  Success",
    "  1  Runtime, probe, or cryptographic verification error",
    "  2  Usage or argument error",
    "",
    "Run `nubstack-sync-tinycloud <command> --help` for command-specific details.",
    "",
  ].join("\n");
}

function formatCommandHelp(command: CliCommandName): string {
  switch (command) {
    case "doctor":
      return [
        "Usage: nubstack-sync-tinycloud doctor [options]",
        "",
        "Verify TinyCloud CLI/SDK availability, auth profile & session expiry (CLI mode),",
        "node /healthz + /version + latency, and a read-only KV prefix list probe.",
        "Never prints private keys, tokens, or secret values.",
        "",
        "Options:",
        "  --mode <cli|sdk>       Check CLI mode (default) or optional SDK peer mode",
        "  --profile, -p <name>   TinyCloud CLI profile name",
        "  --host, -H <url>       Explicit TinyCloud node URL",
        "  --tc-bin <path>        Path to TinyCloud CLI binary (env: TC_BIN)",
        "  --tc-home <dir>        Isolated TC_HOME directory (env: TC_HOME)",
        "  --space <space>        Target TinyCloud space",
        "  --prefix <prefix>      KV prefix to probe (default: nubstack/capsules/)",
        "  --key-prefix <outer>   Outer namespace prefix",
        "  --json                 Emit machine-readable JSON",
        "  -h, --help             Show this help",
        "",
      ].join("\n");
    case "list":
      return [
        "Usage: nubstack-sync-tinycloud list [options]",
        "",
        "List sealed Nub Stack capsule SHA-256 hashes stored under a TinyCloud KV prefix.",
        "",
        "Options:",
        "  --mode <cli|sdk>       Adapter mode (default: cli; sdk requires TINYCLOUD_PRIVATE_KEY)",
        "  --profile, -p <name>   TinyCloud CLI profile name",
        "  --host, -H <url>       TinyCloud node URL",
        "  --tc-bin <path>        Path to TinyCloud CLI binary (env: TC_BIN)",
        "  --tc-home <dir>        Isolated TC_HOME directory (env: TC_HOME)",
        "  --space <space>        Target TinyCloud space",
        "  --prefix <prefix>      Capsule KV prefix (default: nubstack/capsules/)",
        "  --key-prefix <outer>   Outer namespace prefix",
        "  --json                 Emit machine-readable JSON",
        "  -h, --help             Show this help",
        "",
      ].join("\n");
    case "inspect":
      return [
        "Usage: nubstack-sync-tinycloud inspect <sha256> [options]",
        "",
        "Fetch a sealed Nub Stack capsule envelope from TinyCloud KV, verify its canonical",
        "SHA-256 digest and author Ed25519 signature, and display ONLY safe public header",
        "metadata without decrypting or requiring private keys.",
        "",
        "Arguments:",
        "  <sha256>               64-character hex capsule SHA-256 hash",
        "",
        "Options:",
        "  --mode <cli|sdk>       Adapter mode (default: cli; sdk requires TINYCLOUD_PRIVATE_KEY)",
        "  --profile, -p <name>   TinyCloud CLI profile name",
        "  --host, -H <url>       TinyCloud node URL",
        "  --tc-bin <path>        Path to TinyCloud CLI binary (env: TC_BIN)",
        "  --tc-home <dir>        Isolated TC_HOME directory (env: TC_HOME)",
        "  --space <space>        Target TinyCloud space",
        "  --prefix <prefix>      Capsule KV prefix (default: nubstack/capsules/)",
        "  --key-prefix <outer>   Outer namespace prefix",
        "  --json                 Emit machine-readable JSON",
        "  -h, --help             Show this help",
        "",
      ].join("\n");
    case "verify-e2ee":
      return [
        "Usage: nubstack-sync-tinycloud verify-e2ee [options]",
        "",
        "Run a self-cleaning 2-device + unauthorized-3rd-device E2EE round-trip against",
        "TinyCloud KV: seals with Device A, writes to KV, verifies raw KV value has zero",
        "plaintext leakage, fetches & decrypts with Device B, verifies Device C is rejected,",
        "verifies missing key returns undefined, and deletes the temporary test key in finally.",
        "",
        "Options:",
        "  --mode <cli|sdk>       Adapter mode (default: cli)",
        "  --profile, -p <name>   TinyCloud CLI profile name (omit with --host for ephemeral local profile)",
        "  --host, -H <url>       TinyCloud node URL",
        "  --tc-bin <path>        Path to TinyCloud CLI binary (env: TC_BIN)",
        "  --tc-home <dir>        Isolated TC_HOME directory (env: TC_HOME)",
        "  --space <space>        Target TinyCloud space",
        "  --prefix <prefix>      Temporary KV prefix (default: nubstack/verify-e2ee/)",
        "  --key-prefix <outer>   Outer namespace prefix",
        "  --json                 Emit machine-readable JSON",
        "  -h, --help             Show this help",
        "",
      ].join("\n");
  }
}

function applyCliFlag(
  command: CliCommandName,
  flag: string,
  inlineValue: string | undefined,
  consumeValue: (flagLabel: string) => string,
  opts: MutableCommonOptions,
): void {
  switch (flag) {
    case "--json": {
      if (inlineValue !== undefined) {
        throw new CliUsageError("--json does not accept a value");
      }
      opts.json = true;
      return;
    }
    case "--mode": {
      const val = consumeValue("--mode");
      if (val !== "cli" && val !== "sdk") {
        throw new CliUsageError(`Invalid --mode "${val}". Expected "cli" or "sdk".`);
      }
      opts.mode = val;
      opts.explicitMode = true;
      return;
    }
    case "--profile":
    case "-p": {
      opts.profile = validateSafeCliValue(consumeValue(flag), flag, { disallowLeadingDash: true });
      return;
    }
    case "--host":
    case "-H": {
      opts.host = parseHttpUrl(consumeValue(flag), flag);
      return;
    }
    case "--tc-bin": {
      opts.tcBin = validateSafeCliValue(consumeValue("--tc-bin"), "--tc-bin");
      return;
    }
    case "--tc-home": {
      opts.tcHome = validateSafeCliValue(consumeValue("--tc-home"), "--tc-home");
      return;
    }
    case "--space": {
      opts.space = validateSafeCliValue(consumeValue("--space"), "--space", {
        disallowLeadingDash: true,
      });
      return;
    }
    case "--prefix": {
      const raw = consumeValue("--prefix");
      try {
        opts.prefix = normalizeCapsulePrefix(raw);
      } catch (err) {
        throw new CliUsageError(`Invalid --prefix: ${toErrorMessage(err)}`);
      }
      return;
    }
    case "--key-prefix": {
      const raw = consumeValue("--key-prefix");
      try {
        normalizeOuterPrefix(raw);
      } catch (err) {
        throw new CliUsageError(`Invalid --key-prefix: ${toErrorMessage(err)}`);
      }
      opts.keyPrefix = raw;
      return;
    }
    default:
      throw new CliUsageError(`Unknown option for "${command}": ${flag}`);
  }
}

function parseCliArgs(argv: readonly string[]): ParsedCliInvocation {
  const first = argv[0];
  if (first === undefined) {
    throw new CliUsageError("Missing command. Run with --help to see available commands.");
  }

  if (first === "--help" || first === "-h") {
    const maybeCmd = argv[1];
    if (maybeCmd !== undefined) {
      if (argv.length === 2 && isCommandName(maybeCmd)) {
        return { kind: "help", command: maybeCmd };
      }
      throw new CliUsageError(`Unexpected argument after ${first}: ${maybeCmd}`);
    }
    return { kind: "help" };
  }

  if (first === "help") {
    const target = argv[1];
    if (target === undefined) return { kind: "help" };
    if (argv.length === 2 && isCommandName(target)) {
      return { kind: "help", command: target };
    }
    throw new CliUsageError(`Unknown help topic: ${argv.slice(1).join(" ")}`);
  }

  if (first === "--version" || first === "-v") {
    const extra = argv[1];
    if (extra !== undefined) {
      throw new CliUsageError(`Unexpected argument after ${first}: ${extra}`);
    }
    return { kind: "version" };
  }

  if (first.startsWith("-")) {
    throw new CliUsageError(`Unknown option: ${first}`);
  }
  if (!isCommandName(first)) {
    throw new CliUsageError(
      `Unknown command "${first}". Expected one of: ${COMMAND_NAMES.join(", ")}.`,
    );
  }

  const command: CliCommandName = first;
  const opts: MutableCommonOptions = { mode: "cli", explicitMode: false, json: false };
  const positionals: string[] = [];
  let endOfOptions = false;

  for (let i = 1; i < argv.length; i++) {
    const token = argv[i];
    if (token === undefined) continue;
    if (endOfOptions) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      endOfOptions = true;
      continue;
    }
    if (token === "--help" || token === "-h") {
      return { kind: "help", command };
    }
    if (!token.startsWith("-")) {
      positionals.push(token);
      continue;
    }

    let flag = token;
    let inlineValue: string | undefined;
    const eqIndex = token.indexOf("=");
    if (eqIndex !== -1 && token.startsWith("--")) {
      flag = token.slice(0, eqIndex);
      inlineValue = token.slice(eqIndex + 1);
    }

    const consumeValue = (flagLabel: string): string => {
      if (inlineValue !== undefined) return inlineValue;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        throw new CliUsageError(`Missing value for ${flagLabel}`);
      }
      i += 1;
      return next;
    };

    applyCliFlag(command, flag, inlineValue, consumeValue, opts);
  }

  const options: ParsedCommonOptions = { ...opts };

  if (command === "inspect") {
    const sha256 = positionals[0];
    if (sha256 === undefined) {
      throw new CliUsageError("Missing required <sha256> argument for inspect");
    }
    if (positionals[1] !== undefined) {
      throw new CliUsageError(`Unexpected extra argument for inspect: ${positionals[1]}`);
    }
    if (!SHA256_HEX_RE.test(sha256)) {
      throw new CliUsageError(
        `Invalid capsule SHA-256 "${sha256}". Expected a 64-character hex string.`,
      );
    }
    return { kind: "command", command: "inspect", sha256: sha256.toLowerCase(), options };
  }

  if (positionals[0] !== undefined) {
    throw new CliUsageError(`Unexpected positional argument for "${command}": ${positionals[0]}`);
  }

  return { kind: "command", command, options };
}

function defaultExecCli(
  bin: string,
  args: readonly string[],
  options: { readonly env: Readonly<Record<string, string | undefined>>; readonly timeoutMs: number },
): Promise<CliCommandExecResult> {
  return new Promise((resolve) => {
    const signal = AbortSignal.timeout(options.timeoutMs);
    const child = spawn(bin, [...args], {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...options.env },
      signal,
      killSignal: "SIGTERM",
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;
    let timedOut = false;

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdoutChunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });

    child.on("error", (err) => {
      if (settled) return;
      if (signal.aborted || err.name === "AbortError") {
        timedOut = true;
        return;
      }
      settled = true;
      resolve({
        exitCode: null,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        error: err,
      });
    });

    child.on("close", (exitCode) => {
      if (settled) return;
      settled = true;
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      if (timedOut || (signal.aborted && exitCode === null)) {
        resolve({
          exitCode,
          stdout,
          stderr,
          error: new Error(`CLI command timed out after ${options.timeoutMs}ms`),
        });
        return;
      }
      resolve({ exitCode, stdout, stderr });
    });
  });
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    const opener = trimmed.endsWith("}") ? "{" : trimmed.endsWith("]") ? "[" : undefined;
    if (opener === undefined) return undefined;

    const lineStartCandidates: number[] = [];
    let pos = trimmed.indexOf(opener);
    while (pos !== -1) {
      if (pos === 0 || trimmed.charCodeAt(pos - 1) === 10) {
        lineStartCandidates.push(pos);
      }
      pos = trimmed.indexOf(opener, pos + 1);
    }
    for (const idx of lineStartCandidates) {
      try {
        return JSON.parse(trimmed.slice(idx)) as unknown;
      } catch {
        continue;
      }
    }

    const checked = new Set(lineStartCandidates);
    pos = trimmed.indexOf(opener);
    let attempts = 0;
    while (pos !== -1 && attempts < 128) {
      if (!checked.has(pos)) {
        attempts++;
        try {
          return JSON.parse(trimmed.slice(pos)) as unknown;
        } catch {
          pos = trimmed.indexOf(opener, pos + 1);
          continue;
        }
      }
      pos = trimmed.indexOf(opener, pos + 1);
    }
    return undefined;
  }
}

function extractSafeCliError(res: CliCommandExecResult): string {
  if (res.error !== undefined) {
    return sanitizeErrorMessage(res.error.message);
  }
  for (const raw of [res.stdout, res.stderr]) {
    const parsed = tryParseJson(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      const nested = obj["error"];
      if (typeof nested === "object" && nested !== null) {
        const errObj = nested as Record<string, unknown>;
        const code = typeof errObj["code"] === "string" ? errObj["code"] : undefined;
        const message = typeof errObj["message"] === "string" ? errObj["message"] : undefined;
        if (code !== undefined && message !== undefined) {
          return sanitizeErrorMessage(`${code}: ${message}`);
        }
        if (message !== undefined) return sanitizeErrorMessage(message);
        if (code !== undefined) return sanitizeErrorMessage(code);
      }
      const message = typeof obj["message"] === "string" ? obj["message"] : undefined;
      if (message !== undefined) return sanitizeErrorMessage(message);
    }
  }
  const combined = `${res.stderr.trim()} ${res.stdout.trim()}`.trim();
  if (combined !== "") {
    const firstLine = combined.split(/\r?\n/)[0] ?? combined;
    return sanitizeErrorMessage(firstLine.slice(0, 240));
  }
  return `CLI exited with code ${String(res.exitCode)}`;
}

function buildChildEnv(
  env: Readonly<Record<string, string | undefined>>,
  tcHome?: string,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, TINYCLOUD_CLI_LOGS: "0" };
  if (tcHome !== undefined) {
    out["TC_HOME"] = tcHome;
  }
  return out;
}

function resolveEnvOption(
  explicit: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  envKey: string,
): string | undefined {
  if (explicit !== undefined) return explicit;
  const fromEnv = env[envKey];
  return fromEnv !== undefined && fromEnv !== "" ? fromEnv : undefined;
}

function resolveTcBin(
  explicit: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return resolveEnvOption(explicit, env, "TC_BIN") ?? "tinycloud";
}

async function createSdkCliClient(
  ctx: CliClientFactoryContext,
  sdkModuleLoader?: () => Promise<unknown>,
): Promise<CliClientHandleResult> {
  const host = ctx.host ?? (ctx.command === "verify-e2ee" ? "http://127.0.0.1:8787" : undefined);
  if (host === undefined) {
    throw new TinyCloudClientError(
      `SDK mode for "${ctx.command}" requires --host <url> (or TINYCLOUD_HOST env var)`,
      { code: "SDK_ERROR" },
    );
  }
  const envKey = ctx.env["TINYCLOUD_PRIVATE_KEY"]?.trim();
  const privateKey =
    envKey !== undefined && envKey !== ""
      ? envKey
      : ctx.command === "verify-e2ee"
        ? `0x${crypto.randomBytes(32).toString("hex")}`
        : undefined;
  if (privateKey === undefined) {
    throw new TinyCloudClientError(
      `SDK mode for "${ctx.command}" requires TINYCLOUD_PRIVATE_KEY environment variable`,
      { code: "SDK_ERROR" },
    );
  }
  const connected = await connectSdkTinyCloudBlobClient({
    privateKey,
    host,
    spacePrefix: ctx.space ?? (ctx.command === "verify-e2ee" ? "nubstack-verify" : "default"),
    keyPrefix: ctx.keyPrefix,
    autoCreateSpace: true,
    autoBootstrapAccount: false,
    sdkModuleLoader,
  });
  return {
    client: connected.client,
    resolvedHost: sanitizeHostUrl(connected.host),
    cleanup: async () => {
      await connected.close();
    },
  };
}

async function bootstrapEphemeralVerifyProfile(
  tcBin: string,
  host: string,
  env: Readonly<Record<string, string | undefined>>,
  execCli: NonNullable<CliIo["execCli"]>,
): Promise<{
  readonly tcHome: string;
  readonly profile: string;
  readonly cleanup: () => Promise<void>;
}> {
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), "nubstack-tc-verify-"));
  const profile = "nubstack-verify";
  const childEnv = buildChildEnv(env, tmpHome);
  const cleanup = async (): Promise<void> => {
    await fs.rm(tmpHome, { recursive: true, force: true });
  };
  try {
    const createRes = await execCli(
      tcBin,
      [
        "--json",
        "--no-diagnostic-logs",
        "profile",
        "create",
        profile,
        "--host",
        host,
        "--posture",
        "local-owner-key",
      ],
      { env: childEnv, timeoutMs: DEFAULT_CLI_TIMEOUT_MS },
    );
    if (createRes.error !== undefined || createRes.exitCode !== 0) {
      throw new TinyCloudClientError(
        `Failed to create ephemeral CLI profile: ${extractSafeCliError(createRes)}`,
        { code: createRes.error ? "CLI_SPAWN_FAILED" : "CLI_ERROR", exitCode: createRes.exitCode },
      );
    }

    const loginRes = await execCli(
      tcBin,
      ["--json", "--no-diagnostic-logs", "--profile", profile, "auth", "login", "--method", "local"],
      { env: childEnv, timeoutMs: DEFAULT_CLI_TIMEOUT_MS },
    );
    if (loginRes.error !== undefined || loginRes.exitCode !== 0) {
      throw new TinyCloudClientError(
        `Failed to sign in ephemeral CLI profile: ${extractSafeCliError(loginRes)}`,
        { code: loginRes.error ? "CLI_SPAWN_FAILED" : "CLI_ERROR", exitCode: loginRes.exitCode },
      );
    }
  } catch (err) {
    await cleanup().catch(() => {});
    throw err;
  }
  return { tcHome: tmpHome, profile, cleanup };
}

async function defaultCreateClient(
  ctx: CliClientFactoryContext,
  execCli: NonNullable<CliIo["execCli"]>,
  sdkModuleLoader?: () => Promise<unknown>,
): Promise<CliClientHandleResult> {
  if (ctx.mode === "sdk") {
    return await createSdkCliClient(ctx, sdkModuleLoader);
  }

  const tcBin = ctx.tcBin ?? resolveTcBin(undefined, ctx.env);
  let profile = ctx.profile;
  let tcHome = ctx.tcHome;
  let cleanup: (() => Promise<void>) | undefined;

  if (
    ctx.command === "verify-e2ee" &&
    profile === undefined &&
    ctx.host !== undefined &&
    tcHome === undefined
  ) {
    const bootstrapped = await bootstrapEphemeralVerifyProfile(tcBin, ctx.host, ctx.env, execCli);
    tcHome = bootstrapped.tcHome;
    profile = bootstrapped.profile;
    cleanup = bootstrapped.cleanup;
  }

  const client = createCliTinyCloudBlobClient({
    tcBin,
    profile,
    host: ctx.host,
    space: ctx.space,
    tcHome,
    keyPrefix: ctx.keyPrefix,
    env: ctx.env,
  });

  return {
    client,
    resolvedHost: ctx.host !== undefined ? sanitizeHostUrl(ctx.host) : undefined,
    resolvedProfile: profile,
    cleanup,
  };
}

interface DoctorCliCheck {
  readonly ok: boolean;
  readonly bin: string;
  readonly version?: string;
  readonly error?: string;
}

interface DoctorSdkCheck {
  readonly ok: boolean;
  readonly available: boolean;
  readonly error?: string;
}

interface DoctorAuthCheck {
  readonly ok: boolean;
  readonly skipped?: boolean;
  readonly reason?: string;
  readonly authenticated?: boolean;
  readonly profile?: string;
  readonly host?: string;
  readonly ownerDid?: string;
  readonly spaceId?: string;
  readonly authMethod?: string;
  readonly posture?: string;
  readonly sessionState?: string;
  readonly expiresAt?: string;
  readonly expired?: boolean;
  readonly expiresInMs?: number;
  readonly error?: string;
}

interface DoctorNodeCheck {
  readonly ok: boolean;
  readonly skipped?: boolean;
  readonly reason?: string;
  readonly host?: string;
  readonly healthzOk?: boolean;
  readonly healthzStatus?: number;
  readonly healthzLatencyMs?: number;
  readonly version?: string;
  readonly protocol?: number;
  readonly inTEE?: boolean;
  readonly nodeId?: string;
  readonly featureCount?: number;
  readonly error?: string;
}

interface DoctorKvCheck {
  readonly ok: boolean;
  readonly skipped?: boolean;
  readonly reason?: string;
  readonly prefix: string;
  readonly keyCount?: number;
  readonly capsuleCount?: number;
  readonly latencyMs?: number;
  readonly error?: string;
}

interface DoctorReport {
  readonly ok: boolean;
  readonly command: "doctor";
  readonly mode: CliMode;
  readonly cli?: DoctorCliCheck;
  readonly sdk?: DoctorSdkCheck;
  readonly auth?: DoctorAuthCheck;
  readonly node: DoctorNodeCheck;
  readonly kv: DoctorKvCheck;
}

async function probeNodeHealth(
  host: string,
  fetchFn: typeof globalThis.fetch,
  now: () => number,
): Promise<DoctorNodeCheck> {
  const baseHost = host.replace(/\/+$/, "");
  const safeHost = sanitizeHostUrl(baseHost);
  const start = now();
  try {
    const healthRes = await fetchFn(`${baseHost}/healthz`, {
      method: "GET",
      signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
    });
    const healthzLatencyMs = Math.max(0, now() - start);
    const healthzOk = healthRes.ok;

    let version: string | undefined;
    let protocol: number | undefined;
    let inTEE: boolean | undefined;
    let nodeId: string | undefined;
    let featureCount: number | undefined;

    try {
      const versionRes = await fetchFn(`${baseHost}/version`, {
        method: "GET",
        signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
      });
      if (versionRes.ok) {
        const body = (await versionRes.json()) as unknown;
        if (typeof body === "object" && body !== null && !Array.isArray(body)) {
          const obj = body as Record<string, unknown>;
          if (typeof obj["version"] === "string") version = obj["version"];
          if (typeof obj["protocol"] === "number") protocol = obj["protocol"];
          if (typeof obj["inTEE"] === "boolean") inTEE = obj["inTEE"];
          if (typeof obj["nodeId"] === "string") nodeId = obj["nodeId"];
          if (Array.isArray(obj["features"])) featureCount = obj["features"].length;
        }
      }
    } catch {
      version = undefined;
    }

    return {
      ok: healthzOk,
      host: safeHost,
      healthzOk,
      healthzStatus: healthRes.status,
      healthzLatencyMs,
      version,
      protocol,
      inTEE,
      nodeId,
      featureCount,
      ...(healthzOk ? {} : { error: `Node /healthz returned HTTP ${healthRes.status}` }),
    };
  } catch (err) {
    return {
      ok: false,
      host: safeHost,
      healthzOk: false,
      healthzLatencyMs: Math.max(0, now() - start),
      error: sanitizeErrorMessage(toErrorMessage(err)),
    };
  }
}

function parseSafeAuthStatus(
  rawStdout: string,
  now: () => number,
): Omit<DoctorAuthCheck, "ok" | "skipped" | "reason" | "error"> | undefined {
  const parsed = tryParseJson(rawStdout);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  const obj = parsed as Record<string, unknown>;
  const authenticated = typeof obj["authenticated"] === "boolean" ? obj["authenticated"] : false;
  const profile = typeof obj["profile"] === "string" ? obj["profile"] : undefined;
  const rawHost = typeof obj["host"] === "string" && obj["host"] !== "" ? obj["host"] : undefined;
  const host = rawHost !== undefined ? sanitizeHostUrl(rawHost) : undefined;
  const ownerDid = typeof obj["ownerDid"] === "string" ? obj["ownerDid"] : undefined;
  const spaceId = typeof obj["spaceId"] === "string" ? obj["spaceId"] : undefined;
  const authMethod = typeof obj["authMethod"] === "string" ? obj["authMethod"] : undefined;
  const posture = typeof obj["posture"] === "string" ? obj["posture"] : undefined;

  let sessionState: string | undefined;
  let expiresAt: string | undefined;
  let expired: boolean | undefined;
  let expiresInMs: number | undefined;

  const session = obj["session"];
  if (typeof session === "object" && session !== null && !Array.isArray(session)) {
    const sObj = session as Record<string, unknown>;
    if (typeof sObj["state"] === "string") sessionState = sObj["state"];
    if (typeof sObj["expiresAt"] === "string" && sObj["expiresAt"] !== "") {
      expiresAt = sObj["expiresAt"];
      const parsedExpiry = Date.parse(expiresAt);
      if (Number.isFinite(parsedExpiry)) {
        expiresInMs = parsedExpiry - now();
        expired = expiresInMs <= 0;
      }
    }
  }

  return {
    authenticated,
    profile,
    host,
    ownerDid,
    spaceId,
    authMethod,
    posture,
    sessionState,
    expiresAt,
    expired,
    expiresInMs,
  };
}

async function checkDoctorCliMode(params: {
  readonly tcBin: string;
  readonly tcHome?: string;
  readonly profile?: string;
  readonly explicitHost?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly execCli: NonNullable<CliIo["execCli"]>;
  readonly now: () => number;
}): Promise<{
  readonly cliCheck: DoctorCliCheck;
  readonly authCheck: DoctorAuthCheck;
  readonly discoveredHost?: string;
}> {
  const childEnv = buildChildEnv(params.env, params.tcHome);
  const binDisplay = params.tcBin.includes("/") ? path.resolve(params.tcBin) : params.tcBin;
  const verRes = await params.execCli(params.tcBin, ["--version"], {
    env: childEnv,
    timeoutMs: DEFAULT_CLI_TIMEOUT_MS,
  });
  if (verRes.error !== undefined || verRes.exitCode !== 0) {
    return {
      cliCheck: { ok: false, bin: binDisplay, error: extractSafeCliError(verRes) },
      authCheck: { ok: false, skipped: true, reason: "TinyCloud CLI binary unavailable" },
    };
  }

  const versionLine = verRes.stdout.trim().split(/\r?\n/)[0]?.trim() || "unknown";
  const cliCheck: DoctorCliCheck = { ok: true, bin: binDisplay, version: versionLine };

  const authArgs = ["--json", "--no-diagnostic-logs"];
  if (params.profile !== undefined) authArgs.push("--profile", params.profile);
  if (params.explicitHost !== undefined) authArgs.push("--host", params.explicitHost);
  authArgs.push("auth", "status");

  const authRes = await params.execCli(params.tcBin, authArgs, {
    env: childEnv,
    timeoutMs: DEFAULT_CLI_TIMEOUT_MS,
  });
  if (authRes.error !== undefined || authRes.exitCode !== 0) {
    return {
      cliCheck,
      authCheck: {
        ok: false,
        authenticated: false,
        profile: params.profile,
        error: extractSafeCliError(authRes),
      },
    };
  }

  const safeAuth = parseSafeAuthStatus(authRes.stdout, params.now);
  if (safeAuth === undefined) {
    return {
      cliCheck,
      authCheck: {
        ok: false,
        authenticated: false,
        profile: params.profile,
        error: "Unable to parse JSON output from `tinycloud auth status`",
      },
    };
  }

  const isAuthHealthy = safeAuth.authenticated === true && safeAuth.expired !== true;
  const authCheck: DoctorAuthCheck = {
    ok: isAuthHealthy,
    ...safeAuth,
    ...(!safeAuth.authenticated
      ? { error: "TinyCloud CLI profile is not authenticated" }
      : safeAuth.expired === true
        ? { error: `TinyCloud CLI session expired at ${safeAuth.expiresAt ?? "unknown"}` }
        : {}),
  };
  return { cliCheck, authCheck, discoveredHost: safeAuth.host };
}

async function checkDoctorSdkMode(
  sdkModuleLoader?: () => Promise<unknown>,
): Promise<DoctorSdkCheck> {
  try {
    const specifier: string = TINYCLOUD_NODE_SDK_SPECIFIER;
    if (sdkModuleLoader !== undefined) {
      await sdkModuleLoader();
    } else {
      void ((await import(specifier)) as unknown);
    }
    return { ok: true, available: true };
  } catch {
    return {
      ok: false,
      available: false,
      error: 'Optional peer dependency "@tinycloud/node-sdk" is not installed',
    };
  }
}

async function runDoctorKvProbe(params: {
  readonly options: ParsedCommonOptions;
  readonly prefix: string;
  readonly profile?: string;
  readonly explicitHost?: string;
  readonly effectiveHost?: string;
  readonly tcBin: string;
  readonly tcHome?: string;
  readonly space?: string;
  readonly cliCheck?: DoctorCliCheck;
  readonly sdkCheck?: DoctorSdkCheck;
  readonly authCheck?: DoctorAuthCheck;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly hasInjectedClient: boolean;
  readonly createClient: (ctx: CliClientFactoryContext) => Promise<CliClientHandleResult>;
  readonly now: () => number;
}): Promise<DoctorKvCheck> {
  const shouldSkipCliKv =
    params.options.mode === "cli" &&
    !params.hasInjectedClient &&
    (params.cliCheck?.ok !== true || params.authCheck?.ok !== true);
  const shouldSkipSdkKv =
    params.options.mode === "sdk" &&
    !params.hasInjectedClient &&
    (params.sdkCheck?.ok !== true ||
      params.effectiveHost === undefined ||
      (params.env["TINYCLOUD_PRIVATE_KEY"]?.trim() ?? "") === "");

  if (shouldSkipCliKv) {
    return {
      ok: false,
      skipped: true,
      prefix: params.prefix,
      reason:
        params.cliCheck?.ok !== true
          ? "Skipped because TinyCloud CLI binary is unavailable"
          : (params.authCheck?.error ?? "Skipped because TinyCloud CLI auth is not ready"),
    };
  }
  if (shouldSkipSdkKv) {
    return {
      ok: params.sdkCheck?.ok === true,
      skipped: true,
      prefix: params.prefix,
      reason:
        params.sdkCheck?.ok !== true
          ? "Skipped because @tinycloud/node-sdk is not installed"
          : params.effectiveHost === undefined
            ? "Skipped because --host / TINYCLOUD_HOST is not set"
            : "Skipped because TINYCLOUD_PRIVATE_KEY is not set",
    };
  }

  const kvStart = params.now();
  let handle: CliClientHandleResult | undefined;
  try {
    handle = await params.createClient({
      command: "doctor",
      mode: params.options.mode,
      profile: params.profile,
      host: params.explicitHost,
      tcBin: params.tcBin,
      tcHome: params.tcHome,
      space: params.space,
      keyPrefix: params.options.keyPrefix,
      env: params.env,
    });
    const keys = await handle.client.list(params.prefix);
    const capsules = extractCapsuleHashes(keys, params.prefix);
    return {
      ok: true,
      prefix: params.prefix,
      keyCount: keys.length,
      capsuleCount: capsules.length,
      latencyMs: Math.max(0, params.now() - kvStart),
    };
  } catch (err) {
    return {
      ok: false,
      prefix: params.prefix,
      latencyMs: Math.max(0, params.now() - kvStart),
      error: sanitizeErrorMessage(toErrorMessage(err)),
    };
  } finally {
    if (handle?.cleanup !== undefined) {
      await handle.cleanup().catch(() => {});
    }
  }
}

function formatDoctorHuman(report: DoctorReport): string {
  const lines: string[] = [
    `nubstack-sync-tinycloud doctor (${report.mode} mode): ${report.ok ? "OK" : "FAILED"}`,
  ];
  if (report.cli !== undefined) {
    lines.push(
      `  CLI:  ${report.cli.ok ? "ok" : "FAIL"} (${report.cli.bin}${report.cli.version ? ` v${report.cli.version}` : ""})${report.cli.error ? ` — ${report.cli.error}` : ""}`,
    );
  }
  if (report.sdk !== undefined) {
    lines.push(
      `  SDK:  ${report.sdk.ok ? "ok (@tinycloud/node-sdk available)" : `FAIL — ${report.sdk.error ?? "unavailable"}`}`,
    );
  }
  if (report.auth !== undefined) {
    if (report.auth.skipped) {
      lines.push(`  Auth: skipped (${report.auth.reason ?? "unavailable"})`);
    } else {
      const expText =
        report.auth.expiresAt !== undefined
          ? `, expires ${report.auth.expiresAt}${report.auth.expired ? " [EXPIRED]" : ""}`
          : "";
      lines.push(
        `  Auth: ${report.auth.ok ? "ok" : "FAIL"} (profile=${report.auth.profile ?? "default"}, authenticated=${String(report.auth.authenticated ?? false)}${report.auth.authMethod ? `, method=${report.auth.authMethod}` : ""}${expText})${report.auth.error ? ` — ${report.auth.error}` : ""}`,
      );
    }
  }
  if (report.node.skipped) {
    lines.push(`  Node: skipped (${report.node.reason ?? "no host"})`);
  } else {
    lines.push(
      `  Node: ${report.node.ok ? "ok" : "FAIL"} (${report.node.host ?? "unknown"}, healthz=${String(report.node.healthzStatus ?? "err")}, ${String(report.node.healthzLatencyMs ?? 0)}ms${report.node.version ? `, v${report.node.version}` : ""}${report.node.inTEE !== undefined ? `, inTEE=${String(report.node.inTEE)}` : ""})${report.node.error ? ` — ${report.node.error}` : ""}`,
    );
  }
  if (report.kv.skipped) {
    lines.push(`  KV:   skipped (${report.kv.reason ?? "not run"})`);
  } else {
    lines.push(
      `  KV:   ${report.kv.ok ? "ok" : "FAIL"} (prefix=${report.kv.prefix}${report.kv.ok ? `, keys=${String(report.kv.keyCount ?? 0)}, capsules=${String(report.kv.capsuleCount ?? 0)}, ${String(report.kv.latencyMs ?? 0)}ms` : ""})${report.kv.error ? ` — ${report.kv.error}` : ""}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

async function runDoctorCommand(
  options: ParsedCommonOptions,
  runtime: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly fetchFn: typeof globalThis.fetch;
    readonly execCli: NonNullable<CliIo["execCli"]>;
    readonly createClient: (ctx: CliClientFactoryContext) => Promise<CliClientHandleResult>;
    readonly sdkModuleLoader?: () => Promise<unknown>;
    readonly hasInjectedClient: boolean;
    readonly now: () => number;
    readonly writeOut: (text: string) => void;
  },
): Promise<number> {
  const prefix = options.prefix ?? DEFAULT_CAPSULE_PREFIX;
  const profile = resolveEnvOption(options.profile, runtime.env, "TINYCLOUD_PROFILE");
  const explicitHost = resolveEnvOption(options.host, runtime.env, "TINYCLOUD_HOST");
  const tcBin = resolveTcBin(options.tcBin, runtime.env);
  const tcHome = resolveEnvOption(options.tcHome, runtime.env, "TC_HOME");
  const space = resolveEnvOption(options.space, runtime.env, "TINYCLOUD_SPACE");

  let cliCheck: DoctorCliCheck | undefined;
  let sdkCheck: DoctorSdkCheck | undefined;
  let authCheck: DoctorAuthCheck | undefined;
  let discoveredHost: string | undefined;

  if (options.mode === "cli") {
    const cliResult = await checkDoctorCliMode({
      tcBin,
      tcHome,
      profile,
      explicitHost,
      env: runtime.env,
      execCli: runtime.execCli,
      now: runtime.now,
    });
    cliCheck = cliResult.cliCheck;
    authCheck = cliResult.authCheck;
    discoveredHost = cliResult.discoveredHost;
  } else {
    sdkCheck = await checkDoctorSdkMode(runtime.sdkModuleLoader);
  }

  const effectiveHost = explicitHost ?? discoveredHost;
  const nodeCheck: DoctorNodeCheck =
    effectiveHost !== undefined
      ? await probeNodeHealth(effectiveHost, runtime.fetchFn, runtime.now)
      : {
          ok: true,
          skipped: true,
          reason: "No TinyCloud node host configured or discovered",
        };

  const kvCheck = await runDoctorKvProbe({
    options,
    prefix,
    profile,
    explicitHost,
    effectiveHost,
    tcBin,
    tcHome,
    space,
    cliCheck,
    sdkCheck,
    authCheck,
    env: runtime.env,
    hasInjectedClient: runtime.hasInjectedClient,
    createClient: runtime.createClient,
    now: runtime.now,
  });

  const overallOk =
    (cliCheck === undefined || cliCheck.ok) &&
    (sdkCheck === undefined || sdkCheck.ok) &&
    (authCheck === undefined || authCheck.ok) &&
    nodeCheck.ok &&
    kvCheck.ok;

  const report: DoctorReport = {
    ok: overallOk,
    command: "doctor",
    mode: options.mode,
    ...(cliCheck !== undefined ? { cli: cliCheck } : {}),
    ...(sdkCheck !== undefined ? { sdk: sdkCheck } : {}),
    ...(authCheck !== undefined ? { auth: authCheck } : {}),
    node: nodeCheck,
    kv: kvCheck,
  };

  if (options.json) {
    runtime.writeOut(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    runtime.writeOut(formatDoctorHuman(report));
  }

  return overallOk ? 0 : 1;
}

async function runListCommand(
  options: ParsedCommonOptions,
  runtime: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly createClient: (ctx: CliClientFactoryContext) => Promise<CliClientHandleResult>;
    readonly writeOut: (text: string) => void;
  },
): Promise<number> {
  const prefix = options.prefix ?? DEFAULT_CAPSULE_PREFIX;
  const profile = resolveEnvOption(options.profile, runtime.env, "TINYCLOUD_PROFILE");
  const host = resolveEnvOption(options.host, runtime.env, "TINYCLOUD_HOST");
  const tcBin = resolveTcBin(options.tcBin, runtime.env);
  const tcHome = resolveEnvOption(options.tcHome, runtime.env, "TC_HOME");
  const space = resolveEnvOption(options.space, runtime.env, "TINYCLOUD_SPACE");

  const handle = await runtime.createClient({
    command: "list",
    mode: options.mode,
    profile,
    host,
    tcBin,
    tcHome,
    space,
    keyPrefix: options.keyPrefix,
    env: runtime.env,
  });

  try {
    const store = createStandaloneCapsuleStore({ client: handle.client, prefix });
    const hashes = await store.listCapsuleHashes();
    const payload = {
      ok: true as const,
      command: "list" as const,
      mode: options.mode,
      prefix,
      ...(options.keyPrefix !== undefined ? { keyPrefix: options.keyPrefix } : {}),
      count: hashes.length,
      hashes,
    };

    if (options.json) {
      runtime.writeOut(`${JSON.stringify(payload, null, 2)}\n`);
    } else if (hashes.length === 0) {
      runtime.writeOut(`0 sealed capsules under "${prefix}"\n`);
    } else {
      runtime.writeOut(
        `${hashes.length} sealed ${hashes.length === 1 ? "capsule" : "capsules"} under "${prefix}":\n${hashes.join("\n")}\n`,
      );
    }
    return 0;
  } finally {
    if (handle.cleanup !== undefined) {
      await handle.cleanup().catch(() => {});
    }
  }
}

interface InspectResult {
  readonly ok: boolean;
  readonly command: "inspect";
  readonly valid: boolean;
  readonly key: string;
  readonly version: 1;
  readonly sha256: string;
  readonly authorDid: string;
  readonly hlc: HlcStamp;
  readonly recipientCount: number;
  readonly ciphertextBytes: number;
  readonly digestValid: boolean;
  readonly requestedSha256Matches: boolean;
  readonly signatureValid: boolean;
  readonly error?: string;
}

function formatInspectHuman(result: InspectResult): string {
  const lines = [
    `Capsule ${result.sha256} (${result.valid ? "VALID" : "INVALID"}):`,
    `  key:             ${result.key}`,
    `  version:         ${result.version}`,
    `  authorDid:       ${result.authorDid}`,
    `  hlc:             wallTime=${result.hlc.wallTime}, logical=${result.hlc.logical}`,
    `  recipientCount:  ${result.recipientCount}`,
    `  ciphertextBytes: ${result.ciphertextBytes}`,
    `  digestValid:     ${String(result.digestValid)}`,
    `  signatureValid:  ${String(result.signatureValid)}`,
  ];
  if (result.error !== undefined) {
    lines.push(`  error:           ${result.error}`);
  }
  return `${lines.join("\n")}\n`;
}

async function runInspectCommand(
  sha256: string,
  options: ParsedCommonOptions,
  runtime: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly createClient: (ctx: CliClientFactoryContext) => Promise<CliClientHandleResult>;
    readonly writeOut: (text: string) => void;
    readonly writeErr: (text: string) => void;
  },
): Promise<number> {
  const prefix = options.prefix ?? DEFAULT_CAPSULE_PREFIX;
  const profile = resolveEnvOption(options.profile, runtime.env, "TINYCLOUD_PROFILE");
  const host = resolveEnvOption(options.host, runtime.env, "TINYCLOUD_HOST");
  const tcBin = resolveTcBin(options.tcBin, runtime.env);
  const tcHome = resolveEnvOption(options.tcHome, runtime.env, "TC_HOME");
  const space = resolveEnvOption(options.space, runtime.env, "TINYCLOUD_SPACE");

  const handle = await runtime.createClient({
    command: "inspect",
    mode: options.mode,
    profile,
    host,
    tcBin,
    tcHome,
    space,
    keyPrefix: options.keyPrefix,
    env: runtime.env,
  });

  try {
    const key = capsuleKeyFor(sha256, prefix);
    const raw = await handle.client.get(key);
    if (raw === undefined) {
      const message = `Sealed capsule not found at "${key}"`;
      if (options.json) {
        runtime.writeOut(
          `${JSON.stringify({ ok: false, command: "inspect", key, sha256, found: false, error: message }, null, 2)}\n`,
        );
      } else {
        runtime.writeErr(`Error: ${message}\n`);
      }
      return 1;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw) as unknown;
    } catch {
      throw new Error(`Stored value at "${key}" is not valid JSON`);
    }

    const envelope = parseSealedCapsuleEnvelope(parsedJson);
    const computedSha256 = computeEnvelopeSha256(envelope);
    const digestValid = computedSha256 === envelope.sha256;
    const requestedSha256Matches = envelope.sha256.toLowerCase() === sha256;

    let signatureValid = false;
    try {
      signatureValid = verifyDidSignature(
        envelope.authorDid,
        Buffer.from(envelope.sha256, "utf8"),
        envelope.signatureB64Url,
      );
    } catch {
      signatureValid = false;
    }

    const ciphertextBytes = Buffer.from(envelope.ciphertextB64, "base64").length;
    const valid = digestValid && requestedSha256Matches && signatureValid;

    const reasons: string[] = [];
    if (!requestedSha256Matches) {
      reasons.push(`envelope sha256 (${envelope.sha256}) does not match requested ${sha256}`);
    }
    if (!digestValid) {
      reasons.push(`SHA-256 digest mismatch (computed ${computedSha256})`);
    }
    if (!signatureValid) {
      reasons.push("Ed25519 signature verification failed");
    }

    const result: InspectResult = {
      ok: valid,
      command: "inspect",
      valid,
      key,
      version: envelope.version,
      sha256: envelope.sha256,
      authorDid: envelope.authorDid,
      hlc: envelope.hlc,
      recipientCount: envelope.recipients.length,
      ciphertextBytes,
      digestValid,
      requestedSha256Matches,
      signatureValid,
      ...(reasons.length > 0 ? { error: reasons.join("; ") } : {}),
    };

    if (options.json) {
      runtime.writeOut(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      runtime.writeOut(formatInspectHuman(result));
    }

    return valid ? 0 : 1;
  } finally {
    if (handle.cleanup !== undefined) {
      await handle.cleanup().catch(() => {});
    }
  }
}

function buildVerifyCanary(authorDid: string, now: () => number): {
  readonly plaintext: CapsulePlaintext;
  readonly forbiddenSubstrings: readonly string[];
} {
  const canaryNonce = crypto.randomBytes(8).toString("hex");
  const canaryBody = `NUBSTACK_E2EE_CANARY_${canaryNonce}`;
  const canaryVault = `vault:nubstack-verify-${canaryNonce}`;
  const canaryTitle = `Verify E2EE ${canaryNonce}`;
  const canaryNote = `zero-plaintext-leakage-${canaryNonce}`;
  const canaryPerson = `Canary Person ${canaryNonce}`;
  const ts = now();

  const plaintext: CapsulePlaintext = {
    vaultId: canaryVault,
    authorDid,
    hlc: { wallTime: ts, logical: 0 },
    operations: [
      { op: "upsertPerson", personId: "person:verify", displayName: canaryPerson },
      {
        op: "putItem",
        itemId: `item:verify-${canaryNonce}`,
        threadId: "thread:verify-e2ee",
        space: "PersonalComms",
        kind: "MessageItem",
        sourceId: "nubstack-sync-tinycloud-cli",
        sourceSeq: 1,
        title: canaryTitle,
        body: canaryBody,
        authorPersonId: "person:verify",
        createdAt: ts,
      },
      { op: "note", key: "verify-e2ee", value: canaryNote },
    ],
  };

  return {
    plaintext,
    forbiddenSubstrings: [
      canaryBody,
      canaryVault,
      canaryTitle,
      canaryNote,
      canaryPerson,
      canaryNonce,
    ],
  };
}

function formatVerifyE2eeHuman(summary: {
  readonly mode: CliMode;
  readonly prefix: string;
  readonly capsuleSha256: string;
  readonly rawPayloadBytes: number;
  readonly elapsedMs: number;
}): string {
  return (
    [
      `E2EE round-trip verification PASSED (${summary.elapsedMs}ms):`,
      `  mode:            ${summary.mode}`,
      `  prefix:          ${summary.prefix}`,
      `  capsuleSha256:   ${summary.capsuleSha256}`,
      `  rawPayloadBytes: ${summary.rawPayloadBytes}`,
      `  zeroPlaintext:   verified`,
      `  deviceBDecrypt:  verified`,
      `  deviceCRejected: verified`,
      `  missingKey:      undefined`,
      `  cleanupDeleted:  verified`,
    ].join("\n") + "\n"
  );
}

async function runVerifyE2eeCommand(
  options: ParsedCommonOptions,
  runtime: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly createClient: (ctx: CliClientFactoryContext) => Promise<CliClientHandleResult>;
    readonly now: () => number;
    readonly writeOut: (text: string) => void;
    readonly writeErr: (text: string) => void;
  },
): Promise<number> {
  const startedAt = runtime.now();
  const prefix = options.prefix ?? DEFAULT_VERIFY_PREFIX;
  const profile = resolveEnvOption(options.profile, runtime.env, "TINYCLOUD_PROFILE");
  const host = resolveEnvOption(options.host, runtime.env, "TINYCLOUD_HOST");
  const tcBin = resolveTcBin(options.tcBin, runtime.env);
  const tcHome = resolveEnvOption(options.tcHome, runtime.env, "TC_HOME");
  const space = resolveEnvOption(options.space, runtime.env, "TINYCLOUD_SPACE");

  const handle = await runtime.createClient({
    command: "verify-e2ee",
    mode: options.mode,
    profile,
    host,
    tcBin,
    tcHome,
    space,
    keyPrefix: options.keyPrefix,
    env: runtime.env,
  });

  const deviceA = generateDeviceIdentity("MacDevice");
  const deviceB = generateDeviceIdentity("VpsDevice");
  const deviceC = generateDeviceIdentity("PhoneDevice");
  const store = createStandaloneCapsuleStore({ client: handle.client, prefix });
  const { plaintext, forbiddenSubstrings } = buildVerifyCanary(deviceA.did, runtime.now);
  const envelope = sealDeltaCapsule(deviceA, [toPublicDeviceKey(deviceB)], plaintext);
  const kvKey = store.keyFor(envelope.sha256);

  let wroteKey = false;
  let cleanupDeleted = false;
  let cleanupError: string | undefined;
  let primaryError: Error | undefined;
  let rawPayloadBytes = 0;
  let zeroPlaintextLeakage = false;
  let listedCapsuleFound = false;
  let deviceBDecryptedMatches = false;
  let unauthorizedDeviceCRejected = false;
  let missingKeyReturnedUndefined = false;

  try {
    await store.putCapsule(envelope);
    wroteKey = true;

    const rawStored = await handle.client.get(kvKey);
    if (rawStored === undefined) {
      throw new Error(`Expected stored capsule at "${kvKey}" after put()`);
    }
    rawPayloadBytes = Buffer.byteLength(rawStored, "utf8");
    zeroPlaintextLeakage = !forbiddenSubstrings.some((needle) => rawStored.includes(needle));
    if (!zeroPlaintextLeakage) {
      throw new Error("SECURITY FAILURE: Plaintext substring appeared in raw TinyCloud KV payload");
    }

    const hashes = await store.listCapsuleHashes();
    listedCapsuleFound = hashes.includes(envelope.sha256);
    if (!listedCapsuleFound) {
      throw new Error(`Listed capsule hashes under "${prefix}" did not include ${envelope.sha256}`);
    }

    const fetched = await store.getCapsule(envelope.sha256);
    if (fetched === undefined) {
      throw new Error(`Device B could not fetch capsule ${envelope.sha256}`);
    }

    const decrypted = openDeltaCapsule(deviceB, fetched, { authorizedDids: [deviceA.did] });
    deviceBDecryptedMatches = JSON.stringify(decrypted) === JSON.stringify(plaintext);
    if (!deviceBDecryptedMatches) {
      throw new Error("Decrypted Device B payload did not match original plaintext");
    }

    try {
      openDeltaCapsule(deviceC, fetched);
      unauthorizedDeviceCRejected = false;
    } catch {
      unauthorizedDeviceCRejected = true;
    }
    if (!unauthorizedDeviceCRejected) {
      throw new Error("SECURITY FAILURE: Unauthorized Device C was able to open the capsule");
    }

    const missingHash = envelope.sha256 === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
    const missing = await store.getCapsule(missingHash);
    missingKeyReturnedUndefined = missing === undefined;
    if (!missingKeyReturnedUndefined) {
      throw new Error(`Expected undefined for missing capsule hash ${missingHash}`);
    }
  } catch (err) {
    primaryError = err instanceof Error ? err : new Error(toErrorMessage(err));
  } finally {
    if (wroteKey) {
      try {
        await handle.client.delete(kvKey);
        cleanupDeleted = true;
      } catch (err) {
        cleanupDeleted = false;
        cleanupError = sanitizeErrorMessage(toErrorMessage(err));
      }
    }
    if (handle.cleanup !== undefined) {
      await handle.cleanup().catch(() => {});
    }
  }

  const ok =
    primaryError === undefined &&
    zeroPlaintextLeakage &&
    listedCapsuleFound &&
    deviceBDecryptedMatches &&
    unauthorizedDeviceCRejected &&
    missingKeyReturnedUndefined &&
    cleanupDeleted;

  const summary = {
    ok,
    command: "verify-e2ee" as const,
    mode: options.mode,
    ...(handle.resolvedHost !== undefined ? { host: handle.resolvedHost } : {}),
    ...(handle.resolvedProfile !== undefined ? { profile: handle.resolvedProfile } : {}),
    prefix,
    kvKey,
    capsuleSha256: envelope.sha256,
    rawPayloadBytes,
    elapsedMs: Math.max(0, runtime.now() - startedAt),
    authorDid: deviceA.did,
    recipientDid: deviceB.did,
    checks: {
      putSucceeded: wroteKey,
      zeroPlaintextLeakage,
      listedCapsuleFound,
      deviceBDecryptedMatches,
      unauthorizedDeviceCRejected,
      missingKeyReturnedUndefined,
      cleanupDeleted,
    },
    ...(primaryError !== undefined ? { error: sanitizeErrorMessage(primaryError.message) } : {}),
    ...(cleanupError !== undefined ? { cleanupError } : {}),
  };

  if (options.json) {
    runtime.writeOut(`${JSON.stringify(summary, null, 2)}\n`);
  } else if (ok) {
    runtime.writeOut(formatVerifyE2eeHuman(summary));
  } else {
    const errText = summary.error ?? summary.cleanupError ?? "E2EE verification failed";
    runtime.writeErr(`E2EE verification FAILED: ${errText}\n`);
  }

  return ok ? 0 : 1;
}

export async function runCli(argv: readonly string[], io: CliIo = {}): Promise<number> {
  const writeOut = io.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = io.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const env = io.env ?? process.env;
  const fetchFn: typeof globalThis.fetch =
    io.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const execCli = io.execCli ?? defaultExecCli;
  const now = io.now ?? (() => Date.now());
  const hasInjectedClient = io.createClient !== undefined;
  const createClient = async (ctx: CliClientFactoryContext): Promise<CliClientHandleResult> => {
    if (io.createClient !== undefined) {
      return await io.createClient(ctx);
    }
    return await defaultCreateClient(ctx, execCli, io.sdkModuleLoader);
  };

  let parsed: ParsedCliInvocation;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    if (err instanceof CliUsageError) {
      writeErr(`Usage error: ${err.message}\nRun \`nubstack-sync-tinycloud --help\` for usage.\n`);
      return 2;
    }
    writeErr(`Error: ${sanitizeErrorMessage(toErrorMessage(err))}\n`);
    return 1;
  }

  if (parsed.kind === "version") {
    writeOut(`${PACKAGE_VERSION}\n`);
    return 0;
  }

  if (parsed.kind === "help") {
    writeOut(
      parsed.command !== undefined ? formatCommandHelp(parsed.command) : formatGeneralHelp(),
    );
    return 0;
  }

  try {
    switch (parsed.command) {
      case "doctor":
        return await runDoctorCommand(parsed.options, {
          env,
          fetchFn,
          execCli,
          createClient,
          sdkModuleLoader: io.sdkModuleLoader,
          hasInjectedClient,
          now,
          writeOut,
        });
      case "list":
        return await runListCommand(parsed.options, {
          env,
          createClient,
          writeOut,
        });
      case "inspect":
        return await runInspectCommand(parsed.sha256, parsed.options, {
          env,
          createClient,
          writeOut,
          writeErr,
        });
      case "verify-e2ee":
        return await runVerifyE2eeCommand(parsed.options, {
          env,
          createClient,
          now,
          writeOut,
          writeErr,
        });
    }
  } catch (err) {
    const code = err instanceof TinyCloudClientError ? err.code : "RUNTIME_ERROR";
    const message = sanitizeErrorMessage(toErrorMessage(err));
    if (parsed.options.json) {
      writeOut(
        `${JSON.stringify({ ok: false, command: parsed.command, error: { code, message } }, null, 2)}\n`,
      );
    } else {
      writeErr(`Error [${code}]: ${message}\n`);
    }
    return 1;
  }
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined || entry === "") return false;
  try {
    const selfPath = fsSync.realpathSync(fileURLToPath(import.meta.url));
    const argvPath = fsSync.realpathSync(entry);
    return selfPath === argvPath;
  } catch {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(entry);
  }
}

if (isExecutedDirectly()) {
  void runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      const message = sanitizeErrorMessage(toErrorMessage(err));
      process.stderr.write(`Fatal error: ${message}\n`);
      process.exitCode = 1;
    },
  );
}
