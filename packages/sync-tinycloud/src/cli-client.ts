// spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"
import { spawn } from "node:child_process";
import {
  type KeyNormalizationOptions,
  type TinyCloudBlobClientHandle,
  TinyCloudClientError,
  joinTinyCloudKey,
  normalizeListedKeys,
  normalizeOuterPrefix,
} from "./types.ts";

export interface CliTinyCloudBlobClientOptions extends KeyNormalizationOptions {
  readonly tcBin?: string;
  readonly profile?: string;
  readonly space?: string;
  readonly host?: string;
  readonly tcHome?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
  readonly noDiagnosticLogs?: boolean;
  readonly noRetry?: boolean;
  readonly noCache?: boolean;
  readonly ifNoneMatch?: "*";
  readonly listPageLimit?: number;
  readonly useAllFlag?: boolean;
  readonly maxListPages?: number;
}

interface SpawnResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
}

interface ParsedCliError {
  readonly code?: string;
  readonly message?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_LIST_PAGES = 200;
const CLI_EXIT_NOT_FOUND = 4;

function runCliCommand(
  bin: string,
  args: readonly string[],
  options: {
    readonly stdin?: Buffer;
    readonly env: NodeJS.ProcessEnv;
    readonly timeoutMs: number;
  },
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(options.timeoutMs);
    const child = spawn(bin, [...args], {
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      env: options.env,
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
      reject(
        new TinyCloudClientError(`Failed to spawn TinyCloud CLI (${bin}): ${err.message}`, {
          code: "CLI_SPAWN_FAILED",
          cause: err,
        }),
      );
    });

    child.on("close", (exitCode, termSignal) => {
      if (settled) return;
      settled = true;
      const stdout = Buffer.concat(stdoutChunks);
      const stderr = Buffer.concat(stderrChunks);
      if (timedOut || (signal.aborted && exitCode === null)) {
        reject(
          new TinyCloudClientError(
            `TinyCloud CLI timed out after ${options.timeoutMs}ms (${args.join(" ")})`,
            {
              code: "CLI_TIMEOUT",
              exitCode,
              stdout: stdout.toString("utf8"),
              stderr: stderr.toString("utf8"),
            },
          ),
        );
        return;
      }
      resolve({ exitCode, signal: termSignal, stdout, stderr });
    });

    child.stdin.on("error", () => {});

    if (options.stdin !== undefined) {
      child.stdin.end(options.stdin);
    } else {
      child.stdin.end();
    }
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

function extractCliError(res: SpawnResult): ParsedCliError {
  for (const raw of [res.stdout.toString("utf8"), res.stderr.toString("utf8")]) {
    const parsed = tryParseJson(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      const nested = obj["error"];
      if (typeof nested === "object" && nested !== null) {
        const errObj = nested as Record<string, unknown>;
        return {
          code: typeof errObj["code"] === "string" ? errObj["code"] : undefined,
          message: typeof errObj["message"] === "string" ? errObj["message"] : undefined,
        };
      }
      if (typeof obj["code"] === "string") {
        return {
          code: obj["code"],
          message: typeof obj["message"] === "string" ? obj["message"] : undefined,
        };
      }
    }
  }
  const combined = `${res.stderr.toString("utf8")}\n${res.stdout.toString("utf8")}`.trim();
  return { message: combined || undefined };
}

function isNotFoundResult(res: SpawnResult, parsed: ParsedCliError): boolean {
  if (res.exitCode === CLI_EXIT_NOT_FOUND) return true;
  if (parsed.code === "NOT_FOUND" || parsed.code === "KV_NOT_FOUND") return true;
  if (
    parsed.code === undefined &&
    parsed.message !== undefined &&
    /\b(KV_NOT_FOUND|NOT_FOUND)\b/i.test(parsed.message)
  ) {
    return true;
  }
  return false;
}

function parseListPageOutput(stdoutText: string): {
  readonly keys: readonly string[];
  readonly truncated: boolean;
  readonly nextCursor?: string;
} {
  const parsed = tryParseJson(stdoutText);
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    const rawKeys = obj["keys"];
    if (Array.isArray(rawKeys)) {
      const keys: string[] = [];
      for (const item of rawKeys) {
        if (typeof item === "string") {
          keys.push(item);
        } else if (typeof item === "object" && item !== null) {
          const itemKey = (item as Record<string, unknown>)["key"];
          if (typeof itemKey === "string") {
            keys.push(itemKey);
          }
        }
      }
      const truncated = obj["truncated"] === true;
      const nextCursor =
        typeof obj["nextCursor"] === "string" && obj["nextCursor"] !== ""
          ? obj["nextCursor"]
          : undefined;
      return { keys, truncated, nextCursor };
    }
  }
  if (Array.isArray(parsed) && parsed.every((k): k is string => typeof k === "string")) {
    return { keys: parsed, truncated: false };
  }
  throw new TinyCloudClientError("Unable to parse JSON output from `tinycloud kv list`", {
    code: "CLI_PARSE_ERROR",
    stdout: stdoutText,
  });
}

function buildCliProcessEnv(
  options: CliTinyCloudBlobClientOptions,
  noDiagnosticLogs: boolean,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (options.env !== undefined) {
    for (const [k, v] of Object.entries(options.env)) {
      if (v === undefined) {
        delete env[k];
      } else {
        env[k] = v;
      }
    }
  }
  if (options.tcHome !== undefined) {
    env["TC_HOME"] = options.tcHome;
  }
  if (noDiagnosticLogs) {
    env["TINYCLOUD_CLI_LOGS"] = "0";
  }
  return env;
}

function buildCliGlobalArgs(
  options: CliTinyCloudBlobClientOptions,
  flags: {
    readonly noDiagnosticLogs: boolean;
    readonly noRetry: boolean;
    readonly noCache: boolean;
  },
): string[] {
  const args: string[] = ["--json"];
  if (flags.noDiagnosticLogs) args.push("--no-diagnostic-logs");
  if (flags.noRetry) args.push("--no-retry");
  if (flags.noCache) args.push("--no-cache");
  if (options.profile !== undefined && options.profile !== "") {
    args.push("--profile", options.profile);
  }
  if (options.host !== undefined && options.host !== "") {
    args.push("--host", options.host);
  }
  return args;
}

export function createCliTinyCloudBlobClient(
  options: CliTinyCloudBlobClientOptions = {},
): TinyCloudBlobClientHandle {
  const tcBin = options.tcBin ?? process.env["TC_BIN"] ?? "tinycloud";
  const outerPrefix = normalizeOuterPrefix(options.keyPrefix);
  const stripListPrefix = options.stripListPrefix ?? false;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const noDiagnosticLogs = options.noDiagnosticLogs ?? true;
  const noRetry = options.noRetry ?? false;
  const noCache = options.noCache ?? false;
  const useAllFlag = options.useAllFlag ?? true;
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
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TinyCloudClientError("timeoutMs must be a positive number", {
      code: "INVALID_KEY",
    });
  }
  if (!Number.isInteger(maxListPages) || maxListPages < 1) {
    throw new TinyCloudClientError("maxListPages must be a positive integer", {
      code: "INVALID_KEY",
    });
  }

  const buildEnv = (): NodeJS.ProcessEnv => buildCliProcessEnv(options, noDiagnosticLogs);
  const globalArgs = (): string[] =>
    buildCliGlobalArgs(options, { noDiagnosticLogs, noRetry, noCache });
  const spaceArgs = (): string[] =>
    options.space !== undefined && options.space !== "" ? ["--space", options.space] : [];

  return {
    async put(key: string, body: string): Promise<void> {
      const fullKey = joinTinyCloudKey(outerPrefix, key);
      const args = [
        ...globalArgs(),
        "kv",
        "put",
        "--stdin",
        ...spaceArgs(),
        ...(options.ifNoneMatch === "*" ? ["--if-none-match", "*"] : []),
        fullKey,
      ];
      const res = await runCliCommand(tcBin, args, {
        stdin: Buffer.from(body, "utf8"),
        env: buildEnv(),
        timeoutMs,
      });
      if (res.exitCode === 0) return;

      const parsedErr = extractCliError(res);
      if (
        options.ifNoneMatch === "*" &&
        (parsedErr.code === "KV_ALREADY_EXISTS" || parsedErr.code === "KV_PRECONDITION_FAILED")
      ) {
        return;
      }
      throw new TinyCloudClientError(
        `TinyCloud CLI kv put failed for "${fullKey}": ${parsedErr.message ?? `exit code ${String(res.exitCode)}`}`,
        {
          code: "CLI_ERROR",
          exitCode: res.exitCode,
          serviceCode: parsedErr.code,
          stdout: res.stdout.toString("utf8"),
          stderr: res.stderr.toString("utf8"),
        },
      );
    },

    async get(key: string): Promise<string | undefined> {
      const fullKey = joinTinyCloudKey(outerPrefix, key);
      const args = [...globalArgs(), "kv", "get", "--raw", ...spaceArgs(), fullKey];
      const res = await runCliCommand(tcBin, args, {
        env: buildEnv(),
        timeoutMs,
      });
      if (res.exitCode === 0) {
        return res.stdout.toString("utf8");
      }
      const parsedErr = extractCliError(res);
      if (isNotFoundResult(res, parsedErr)) {
        return undefined;
      }
      throw new TinyCloudClientError(
        `TinyCloud CLI kv get failed for "${fullKey}": ${parsedErr.message ?? `exit code ${String(res.exitCode)}`}`,
        {
          code: "CLI_ERROR",
          exitCode: res.exitCode,
          serviceCode: parsedErr.code,
          stdout: res.stdout.toString("utf8"),
          stderr: res.stderr.toString("utf8"),
        },
      );
    },

    async list(prefix: string): Promise<readonly string[]> {
      const fullPrefix = joinTinyCloudKey(outerPrefix, prefix, true);
      const collected: string[] = [];
      let cursor: string | undefined;
      const seenCursors = new Set<string>();

      for (let page = 0; page < maxListPages; page++) {
        const args = [...globalArgs(), "kv", "list", ...spaceArgs()];
        if (fullPrefix !== "") {
          args.push("--prefix", fullPrefix);
        }
        if (options.listPageLimit !== undefined) {
          args.push("--limit", String(options.listPageLimit));
        }
        if (useAllFlag && cursor === undefined) {
          args.push("--all");
        }
        if (cursor !== undefined) {
          args.push("--cursor", cursor);
        }

        const res = await runCliCommand(tcBin, args, {
          env: buildEnv(),
          timeoutMs,
        });
        if (res.exitCode !== 0) {
          const parsedErr = extractCliError(res);
          throw new TinyCloudClientError(
            `TinyCloud CLI kv list failed for prefix "${fullPrefix}": ${parsedErr.message ?? `exit code ${String(res.exitCode)}`}`,
            {
              code: "CLI_ERROR",
              exitCode: res.exitCode,
              serviceCode: parsedErr.code,
              stdout: res.stdout.toString("utf8"),
              stderr: res.stderr.toString("utf8"),
            },
          );
        }

        const parsedPage = parseListPageOutput(res.stdout.toString("utf8"));
        collected.push(...parsedPage.keys);

        if (!parsedPage.truncated) {
          return normalizeListedKeys(collected, outerPrefix, prefix, stripListPrefix);
        }
        if (parsedPage.nextCursor === undefined) {
          throw new TinyCloudClientError(
            `TinyCloud CLI kv list for "${fullPrefix}" reported truncated=true without nextCursor`,
            { code: "PAGINATION_ERROR" },
          );
        }
        if (seenCursors.has(parsedPage.nextCursor)) {
          throw new TinyCloudClientError(
            `TinyCloud CLI kv list stalled on repeated cursor "${parsedPage.nextCursor}"`,
            { code: "PAGINATION_ERROR" },
          );
        }
        seenCursors.add(parsedPage.nextCursor);
        cursor = parsedPage.nextCursor;
      }

      throw new TinyCloudClientError(
        `TinyCloud CLI kv list exceeded maxListPages (${maxListPages}) for "${fullPrefix}"`,
        { code: "PAGINATION_ERROR" },
      );
    },

    async delete(key: string): Promise<void> {
      const fullKey = joinTinyCloudKey(outerPrefix, key);
      const args = [...globalArgs(), "kv", "delete", ...spaceArgs(), fullKey];
      const res = await runCliCommand(tcBin, args, {
        env: buildEnv(),
        timeoutMs,
      });
      if (res.exitCode === 0) return;

      const parsedErr = extractCliError(res);
      if (isNotFoundResult(res, parsedErr)) return;

      throw new TinyCloudClientError(
        `TinyCloud CLI kv delete failed for "${fullKey}": ${parsedErr.message ?? `exit code ${String(res.exitCode)}`}`,
        {
          code: "CLI_ERROR",
          exitCode: res.exitCode,
          serviceCode: parsedErr.code,
          stdout: res.stdout.toString("utf8"),
          stderr: res.stderr.toString("utf8"),
        },
      );
    },
  };
}
