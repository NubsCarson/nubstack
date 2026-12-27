import { execFile } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import AjvImport, { type ValidateFunction } from "ajv";
import { NUBSTACK_VERSION } from "@nubstack/core";

const execFileAsync = promisify(execFile);

interface AjvConstructor {
  new (options?: { readonly allErrors?: boolean; readonly strict?: boolean }): {
    compile(schema: Record<string, unknown>): ValidateFunction;
  };
}

function resolveAjvConstructor(): AjvConstructor {
  const candidate: unknown = AjvImport;
  if (typeof candidate === "function") {
    return candidate as AjvConstructor;
  }
  if (typeof candidate === "object" && candidate !== null && "default" in candidate) {
    const def = (candidate as { readonly default: unknown }).default;
    if (typeof def === "function") {
      return def as AjvConstructor;
    }
  }
  throw new Error("Unable to resolve Ajv constructor");
}

const AjvCtor = resolveAjvConstructor();
const sharedAjv = new AjvCtor({ allErrors: true, strict: false });

export interface ValidationOutcome {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export function compileStrictSchema(schema: Record<string, unknown>): (input: unknown) => ValidationOutcome {
  const validate = sharedAjv.compile(schema);
  return (input: unknown): ValidationOutcome => {
    const valid = validate(input);
    if (valid) {
      return { ok: true, errors: [] };
    }
    const errors = (validate.errors ?? []).map((err) => {
      const pathLabel = err.instancePath ? err.instancePath : "input";
      const detail = err.message ?? "invalid value";
      return `${pathLabel}: ${detail}`;
    });
    return { ok: false, errors };
  };
}

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

export function randomOpaqueToken(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}

export function timingSafeEqualHex(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "utf8");
  const right = Buffer.from(rightHex, "utf8");
  if (left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export function readUtf8IfExists(filePath: string): string | undefined {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }
  return fs.readFileSync(filePath, "utf8");
}

export function writeUtf8Atomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  if (dir.length > 0 && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${randomBytes(8).toString("hex")}.tmp`);
  fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, filePath);
}

/** @throws {never} */
export function tryParseJsonRecord(raw: string): Readonly<Record<string, unknown>> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }
    return parsed as Readonly<Record<string, unknown>>;
  } catch {
    return undefined;
  }
}

/** @throws {never} */
export function safeJsonStringify(value: unknown, space?: number): string {
  try {
    return JSON.stringify(value, null, space) ?? "null";
  } catch {
    return '{"error":"unserializable_value"}';
  }
}

export function tryParseJsonValue(raw: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

export function createMcpSdkServer(
  name: string,
  version: string,
  handler: {
    readonly listTools: () => Promise<readonly Tool[]>;
    readonly callTool: (name: string, args: unknown) => Promise<CallToolResult>;
  },
): Server {
  const server = new Server(
    { name, version },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await handler.listTools();
    return { tools: [...tools] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = request.params.arguments ?? {};
    return handler.callTool(request.params.name, args);
  });

  return server;
}

export async function connectStdioServer(server: Server): Promise<() => Promise<void>> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return async () => {
    await transport.close();
    await server.close();
  };
}

export interface InMemoryMcpPair {
  readonly client: Client;
  readonly close: () => Promise<void>;
}

export async function createInMemoryMcpPair(
  server: Server,
  clientName: string,
): Promise<InMemoryMcpPair> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: NUBSTACK_VERSION });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

export interface RawHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly pathname: string;
  readonly searchParams: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly rawBody: string;
  readonly incoming: IncomingMessage;
  readonly response: ServerResponse;
}

export interface HttpResponseSpec {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly handled?: boolean;
}

/** @throws {never} */
export function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders?: Readonly<Record<string, string>>,
): HttpResponseSpec {
  return {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(extraHeaders ?? {}),
    },
    body: JSON.stringify(body),
  };
}

export interface RunningHttpServer {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly close: () => Promise<void>;
}

const MAX_HTTP_BODY_BYTES = 10 * 1024 * 1024;

class BodyTooLargeError extends Error {
  readonly statusCode = 413;
  constructor() {
    super("Request body exceeds 10 MB limit");
  }
}

async function readIncomingBody(req: IncomingMessage): Promise<string> {
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string"
      ? Buffer.from(chunk, "utf8")
      : chunk instanceof Uint8Array
        ? chunk
        : undefined;
    if (!buf) continue;
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_HTTP_BODY_BYTES) {
      throw new BodyTooLargeError();
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): Readonly<Record<string, string | undefined>> {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Array.isArray(value)) {
      normalized[key.toLowerCase()] = value.join(", ");
    } else {
      normalized[key.toLowerCase()] = value;
    }
  }
  return normalized;
}

export async function handleStreamableHttpMcp(
  server: Server,
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody?: unknown,
): Promise<void> {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    await transport.handleRequest(req, res, parsedBody);
  } finally {
    await transport.close();
    await server.close();
  }
}

export type RawPreBodyHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
) => boolean | Promise<boolean>;

export interface NodeTlsServerOptions {
  readonly certPem: string;
  readonly keyPem: string;
}

export async function startNodeHttpServer(
  host: string,
  port: number,
  handler: (request: RawHttpRequest) => Promise<HttpResponseSpec>,
  rawPreBodyHandler?: RawPreBodyHandler,
  tls?: NodeTlsServerOptions,
): Promise<RunningHttpServer> {
  const scheme = tls ? "https" : "http";
  const onRequest = (req: IncomingMessage, res: ServerResponse): void => {
    void (async () => {
      try {
        const rawUrl = req.url ?? "/";
        const parsedUrl = new URL(rawUrl, `${scheme}://${req.headers.host ?? `${host}:${String(port)}`}`);
        if (rawPreBodyHandler) {
          const handled = await rawPreBodyHandler(req, res, parsedUrl.pathname);
          if (handled || res.writableEnded) {
            return;
          }
        }
        const searchParams: Record<string, string> = {};
        parsedUrl.searchParams.forEach((value, key) => {
          searchParams[key] = value;
        });
        const method = (req.method ?? "GET").toUpperCase();
        const rawBody = method === "GET" || method === "HEAD" ? "" : await readIncomingBody(req);
        const result = await handler({
          method,
          url: rawUrl,
          pathname: parsedUrl.pathname,
          searchParams,
          headers: normalizeHeaders(req.headers),
          rawBody,
          incoming: req,
          response: res,
        });
        if (result.handled === true || res.writableEnded) {
          return;
        }
        const outHeaders: Record<string, string> = {
          "content-type": "application/json; charset=utf-8",
          ...(result.headers ?? {}),
        };
        res.writeHead(result.status, outHeaders);
        res.end(result.body ?? "");
      } catch (error: unknown) {
        if (!res.writableEnded) {
          if (error instanceof BodyTooLargeError) {
            res.writeHead(413, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: "payload_too_large", message: error.message }));
          } else {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: "internal_error", message: "Internal server error" }));
          }
        }
      }
    })();
  };

  const server = tls
    ? https.createServer({ cert: tls.certPem, key: tls.keyPem, minVersion: "TLSv1.2" }, onRequest)
    : http.createServer(onRequest);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address !== null ? address.port : port;
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;

  return {
    host: displayHost,
    port: actualPort,
    url: `${scheme}://${displayHost}:${String(actualPort)}`,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    },
  };
}

export async function execRunnerCommand(
  command: string,
  args: readonly string[],
  cwd: string,
  stdinText?: string,
  timeoutMs = 120_000,
): Promise<{
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}> {
  const result = await execFileAsync(command, [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    timeout: timeoutMs,
    ...(stdinText !== undefined ? { env: { ...process.env, NUBSTACK_PROMPT: stdinText } } : {}),
  });
  return {
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: 0,
  };
}

/** @throws {never} */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
