// spec/vault/index.md, "Story: Ingest items across read-only connectors with monotonic cursors"; spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/projection/index.md, "Story: Require exact hash human approval before single external dispatch"; spec/dispatch/index.md, "Story: Enforce posture-gated enqueue, idempotent dispatch, and single-execution claims"; spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays"
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { makeVaultStoreMcpLayer, startHttpMcpServer } from "@nubstack/mcp";
import { openVaultStore } from "@nubstack/storage";
import { createBlindRelayHandler, generateDeviceIdentity, issueUcan, startBlindRelayServer } from "@nubstack/sync";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import {
  buildOpenSslSanConfig,
  commands,
  createLiveConsoleApiHandler,
  defineCommand,
  generateSelfSignedLanCert,
  provisionTailscaleCert,
  runCli,
  type CliIo,
  type LiveConsoleSnapshot,
} from "../src/index.ts";

const templateRoot = path.resolve(import.meta.dirname, "../../..");
const mainPath = path.resolve(import.meta.dirname, "../src/main.ts");

function createRecorder(): { readonly io: CliIo; readonly out: () => string; readonly err: () => string } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      writeOut: (text) => {
        stdout.push(text);
      },
      writeErr: (text) => {
        stderr.push(text);
      },
    },
    out: () => stdout.join(""),
    err: () => stderr.join(""),
  };
}

function sendRawHttp(port: number, rawRequest: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const chunks: Buffer[] = [];
    socket.on("connect", () => {
      socket.write(rawRequest);
    });
    socket.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });
    socket.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    socket.on("error", reject);
  });
}

function parseJson(raw: string): Record<string, unknown> {
  return JSON.parse(raw) as Record<string, unknown>;
}

async function runJson(argv: readonly string[]): Promise<{ readonly code: number; readonly json: Record<string, unknown> }> {
  const rec = createRecorder();
  const code = await runCli({
    argv: [...argv, "--json"],
    commands,
    rootDir: templateRoot,
    cwd: templateRoot,
    io: rec.io,
  });
  return { code, json: parseJson(rec.out()) };
}

describe('project CLI (spec/vault/index.md, "Story: Ingest items across read-only connectors with monotonic cursors")', () => {
  test('lists all 18 registered commands in human and JSON help output (spec/vault/index.md, "Story: Ingest items across read-only connectors with monotonic cursors")', async () => {
    const human = createRecorder();
    expect(await runCli({ argv: ["--help"], commands, rootDir: templateRoot, cwd: templateRoot, io: human.io })).toBe(0);
    expect(human.out()).toContain("Usage: nubstack <command> [options]");
    expect(human.out()).toContain("status");
    expect(human.out()).toContain("init");
    expect(human.out()).toContain("dispatch");
    expect(human.out()).toContain("daemon");
    expect(human.out()).toContain("tls");
    expect(human.out()).toContain("remote");

    const structured = await runJson(["help"]);
    expect(structured.code).toBe(0);
    expect(structured.json.ok).toBe(true);
    const listed = ((structured.json.data as { readonly commands: readonly { readonly name: string }[] }).commands).map((c) => c.name);
    expect(listed).toEqual([
      "init",
      "status",
      "serve",
      "mcp",
      "ingest",
      "search",
      "person",
      "file",
      "posture",
      "grant",
      "projection",
      "dispatch",
      "runner",
      "sync",
      "audit",
      "daemon",
      "tls",
      "remote",
    ]);

    const single = await runJson(["status", "--help"]);
    expect(single.code).toBe(0);
    expect((single.json.data as { readonly name: string }).name).toBe("status");
  });

  test('status inspects workspace packages and specs and supports filtering (spec/vault/index.md, "Story: Ingest items across read-only connectors with monotonic cursors")', async () => {
    const all = await runJson(["status"]);
    expect(all.code).toBe(0);
    const data = all.json.data as {
      readonly specs: readonly string[];
      readonly packages: readonly { readonly name: string; readonly path: string }[];
    };
    expect(data.specs).toContain("spec/index.md");
    expect(data.packages.map((pkg) => pkg.name)).toContain("@nubstack/cli");
    expect(data.packages.map((pkg) => pkg.name)).toContain("@nubstack/mcp");

    const filtered = await runJson(["status", "-p", "@nubstack/console"]);
    expect(filtered.code).toBe(0);
    const filteredData = filtered.json.data as { readonly packages: readonly { readonly name: string; readonly path: string }[] };
    expect(filteredData.packages.map((pkg) => ({ name: pkg.name, path: pkg.path }))).toEqual([
      { name: "@nubstack/console", path: "apps/console" },
    ]);

    const missing = await runJson(["status", "--package", "@repo/missing"]);
    expect(missing.code).toBe(1);
    expect(missing.json.ok).toBe(false);
    expect(String(missing.json.error)).toContain("@repo/missing");
  });

  test('returns exit code 2 on unknown commands and unknown flags and supports defineCommand (spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures")', async () => {
    const unknownCmd = createRecorder();
    expect(await runCli({ argv: ["nope"], commands, rootDir: templateRoot, cwd: templateRoot, io: unknownCmd.io })).toBe(2);
    expect(unknownCmd.err()).toContain('Unknown command "nope"');

    const unknownFlag = await runJson(["status", "--bogus"]);
    expect(unknownFlag.code).toBe(2);
    expect(unknownFlag.json.ok).toBe(false);

    const failing = defineCommand({
      name: "boom",
      summary: "Throws at runtime",
      run: () => {
        throw new Error("corrupt state");
      },
    });
    const textFailure = createRecorder();
    expect(await runCli({ argv: ["boom"], commands: [failing], rootDir: templateRoot, cwd: templateRoot, io: textFailure.io })).toBe(1);
    expect(textFailure.err()).toBe("error: corrupt state\n");

    expect(() => defineCommand({ name: "help", summary: "Reserved", run: () => ({ ok: true, data: null }) })).toThrow();
  });

  test('executes directly on Node 26 via src/main.ts (spec/vault/index.md, "Story: Ingest items across read-only connectors with monotonic cursors")', () => {
    const stdout = execFileSync(process.execPath, [mainPath, "status", "--json"], {
      cwd: templateRoot,
      encoding: "utf8",
    });
    const parsed = parseJson(stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe("status");
    const pkgs = (parsed.data as { readonly packages: readonly { readonly name: string }[] }).packages;
    expect(pkgs.map((pkg) => pkg.name)).toContain("@nubstack/cli");
  });

  test('runs end-to-end init -> ingest -> search -> person -> file -> posture -> grant -> projection -> dispatch/runner -> sync -> audit -> serve journey (spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/projection/index.md, "Story: Require exact hash human approval before single external dispatch"; spec/dispatch/index.md, "Story: Enforce posture-gated enqueue, idempotent dispatch, and single-execution claims"; spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nubstack-cli-test-"));
    const vaultDir = path.join(tmpRoot, "vault-mac");
    const vpsVaultDir = path.join(tmpRoot, "vault-vps");
    const sourceDir = path.join(tmpRoot, "notes-src");
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.writeFileSync(
      path.join(sourceDir, "architecture.md"),
      "# Nub Stack Personal NAS\nBuilt on Node 26 SQLite WAL, FTS5, and MIT E2EE sync.\n",
      "utf8",
    );
    const dropFilePath = path.join(tmpRoot, "spec-summary.txt");
    fs.writeFileSync(dropFilePath, "313 of 313 Dafny obligations proved for Nub Stack.", "utf8");

    try {
      const initRes = await runJson(["init", "--data-dir", vaultDir, "--posture", "Compartments", "--device-name", "mac-studio", "--platform", "mac"]);
      expect(initRes.code).toBe(0);
      expect(initRes.json.ok).toBe(true);
      expect((initRes.json.data as { readonly posture: string }).posture).toBe("Compartments");

      const statusWithVault = await runJson(["status", "--data-dir", vaultDir]);
      expect(statusWithVault.code).toBe(0);
      expect((statusWithVault.json.data as { readonly vault: { readonly initialized: boolean } }).vault.initialized).toBe(true);

      const ingestRes = await runJson(["ingest", "--data-dir", vaultDir, "--source", "files", "--path", sourceDir]);
      expect(ingestRes.code).toBe(0);
      expect((ingestRes.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(1);

      const ingestSecond = await runJson(["ingest", "--data-dir", vaultDir, "--source", "files", "--path", sourceDir]);
      expect(ingestSecond.code).toBe(0);
      expect((ingestSecond.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(0);

      const filePutRes = await runJson(["file", "put", dropFilePath, "--data-dir", vaultDir, "--space", "Files"]);
      expect(filePutRes.code).toBe(0);
      const putSha = (filePutRes.json.data as { readonly blob: { readonly sha256: string } }).blob.sha256;
      expect(putSha.length).toBe(64);

      const filePinRes = await runJson([
        "file",
        "pin",
        "--title",
        "Keep SQLite WAL",
        "--decision",
        "Keep Nub Stack SQLite WAL local-first.",
        "--data-dir",
        vaultDir,
      ]);
      expect(filePinRes.code).toBe(0);

      const fileGetRes = await runJson(["file", "get", "--sha256", putSha, "--data-dir", vaultDir]);
      expect(fileGetRes.code).toBe(0);
      expect(String((fileGetRes.json.data as { readonly contentText: string }).contentText)).toContain("313 of 313 Dafny");

      const searchRes = await runJson(["search", "SQLite WAL", "--data-dir", vaultDir]);
      expect(searchRes.code).toBe(0);
      expect((searchRes.json.data as { readonly totalReturned: number }).totalReturned).toBeGreaterThanOrEqual(1);

      const grantSearchLocalFiles = await runJson(["search", "SQLite WAL", "--grant", "grant-local-owner", "--data-dir", vaultDir]);
      expect(grantSearchLocalFiles.code).toBe(0);
      expect((grantSearchLocalFiles.json.data as { readonly totalReturned: number; readonly filteredOutCount: number }).totalReturned).toBeGreaterThanOrEqual(2);
      expect((grantSearchLocalFiles.json.data as { readonly filteredOutCount: number }).filteredOutCount).toBe(0);

      const grantSearchFileDrop = await runJson(["search", "313 of 313 Dafny", "--grant", "grant-local-owner", "--data-dir", vaultDir]);
      expect(grantSearchFileDrop.code).toBe(0);
      expect((grantSearchFileDrop.json.data as { readonly totalReturned: number }).totalReturned).toBe(1);

      const personAdd1 = await runJson(["person", "add", "--id", "shaw-1", "--name", "Shaw", "--data-dir", vaultDir]);
      const personAdd2 = await runJson(["person", "add", "--id", "shaw-2", "--name", "Shaw TG", "--data-dir", vaultDir]);
      expect(personAdd1.code).toBe(0);
      expect(personAdd2.code).toBe(0);
      expect((await runJson(["person", "link", "--id", "shaw-2", "--namespace", "telegram", "--handle", "@shaw", "--data-dir", vaultDir])).code).toBe(0);
      const mergeRes = await runJson(["person", "merge", "--from", "shaw-2", "--to", "shaw-1", "--data-dir", vaultDir]);
      expect(mergeRes.code).toBe(0);

      const paranoidBeforeKey = await runJson(["posture", "set", "Paranoid", "--data-dir", vaultDir]);
      expect(paranoidBeforeKey.code).toBe(1);

      const keyCfg = await runJson(["posture", "configure-key", "--key-id", "mk-mac", "--data-dir", vaultDir]);
      expect(keyCfg.code).toBe(0);
      const setParanoid = await runJson(["posture", "set", "Paranoid", "--data-dir", vaultDir]);
      expect(setParanoid.code).toBe(0);
      expect((setParanoid.json.data as { readonly posture: string }).posture).toBe("Paranoid");

      const grantCreate = await runJson([
        "grant",
        "create",
        "--id",
        "grant-phone",
        "--actor",
        "chatgpt-iphone",
        "--preset",
        "personal",
        "--dispatch",
        "--data-dir",
        vaultDir,
      ]);
      expect(grantCreate.code).toBe(0);

      const projDraft = await runJson([
        "projection",
        "draft",
        "--id",
        "cap-cli-1",
        "--app",
        "the-network",
        "--kind",
        "MatchProfile",
        "--summary",
        "Building local-first AI hubs with formal verification.",
        "--topics",
        "local-first,agents",
        "--data-dir",
        vaultDir,
      ]);
      expect(projDraft.code).toBe(0);
      const capHash = (projDraft.json.data as { readonly capsule: { readonly contentHash: string } }).capsule.contentHash;
      expect((await runJson(["projection", "approve", "--id", "cap-cli-1", "--hash", capHash, "--data-dir", vaultDir])).code).toBe(0);
      const projDisp = await runJson(["projection", "dispatch", "--id", "cap-cli-1", "--data-dir", vaultDir]);
      expect(projDisp.code).toBe(0);
      expect((projDisp.json.data as { readonly capsule: { readonly dispatchCount: number } }).capsule.dispatchCount).toBe(1);

      const regRunner = await runJson([
        "runner",
        "register",
        "--id",
        "claude-mac",
        "--kind",
        "claude-code",
        "--workspaces",
        sourceDir,
        "--data-dir",
        vaultDir,
      ]);
      expect(regRunner.code).toBe(0);

      const sendTask = await runJson([
        "dispatch",
        "send",
        "--task",
        "task-cli-1",
        "--grant",
        "grant-phone",
        "--runner",
        "claude-mac",
        "--workspace",
        sourceDir,
        "--prompt",
        "Check repository status",
        "--idempotency-key",
        "idem-cli-1",
        "--data-dir",
        vaultDir,
      ]);
      expect(sendTask.code).toBe(0);
      expect((sendTask.json.data as { readonly task: { readonly status: string } }).task.status).toBe("PendingApproval");

      expect((await runJson(["dispatch", "approve", "--task", "task-cli-1", "--data-dir", vaultDir])).code).toBe(0);

      const runOnce = await runJson([
        "runner",
        "run-once",
        "--id",
        "claude-mac",
        "--echo-output",
        "CLI runner ok",
        "--data-dir",
        vaultDir,
      ]);
      expect(runOnce.code).toBe(0);
      expect((runOnce.json.data as { readonly status: string }).status).toBe("Completed");

      const taskStatus = await runJson(["dispatch", "status", "--task", "task-cli-1", "--grant", "grant-phone", "--data-dir", vaultDir]);
      expect(taskStatus.code).toBe(0);
      expect(String((taskStatus.json.data as { readonly output: string }).output)).toContain("CLI runner ok");

      const vpsInit = await runJson(["init", "--data-dir", vpsVaultDir, "--device-name", "vps-node", "--platform", "vps"]);
      expect(vpsInit.code).toBe(0);
      const vpsIdentity = await runJson(["sync", "identity", "--data-dir", vpsVaultDir]);
      const macIdentity = await runJson(["sync", "identity", "--data-dir", vaultDir]);
      const vpsPub = JSON.stringify((vpsIdentity.json.data as { readonly publicKey: unknown }).publicKey);
      const macPub = JSON.stringify((macIdentity.json.data as { readonly publicKey: unknown }).publicKey);

      expect((await runJson(["sync", "authorize-device", "--public-key", vpsPub, "--data-dir", vaultDir])).code).toBe(0);
      expect((await runJson(["sync", "authorize-device", "--public-key", macPub, "--data-dir", vpsVaultDir])).code).toBe(0);

      const relayHandle = await Effect.runPromise(startBlindRelayServer({ relayId: "test-relay", host: "127.0.0.1", port: 0 }));
      try {
        const sealRes = await runJson(["sync", "seal", "--note-key", "hello", "--note-value", "from-mac", "--data-dir", vaultDir]);
        expect(sealRes.code).toBe(0);
        const pushRes = await runJson(["sync", "push", "--relay", relayHandle.url, "--data-dir", vaultDir]);
        expect(pushRes.code).toBe(0);
        expect((pushRes.json.data as { readonly pushedCount: number }).pushedCount).toBe(1);

        const pullRes = await runJson(["sync", "pull", "--relay", relayHandle.url, "--data-dir", vpsVaultDir]);
        expect(pullRes.code).toBe(0);
        expect((pullRes.json.data as { readonly mergedCount: number }).mergedCount).toBe(1);
      } finally {
        await Effect.runPromise(relayHandle.close());
      }

      const auditRes = await runJson(["audit", "--data-dir", vaultDir]);
      expect(auditRes.code).toBe(0);
      expect(((auditRes.json.data as { readonly policyAudit: unknown[] }).policyAudit).length).toBeGreaterThanOrEqual(1);

      const mcpDescribe = await runJson(["mcp", "--describe"]);
      expect(mcpDescribe.code).toBe(0);
      expect((mcpDescribe.json.data as { readonly toolCount: number }).toolCount).toBe(14);

      const watchDir = path.join(tmpRoot, "watch-files");
      fs.mkdirSync(watchDir, { recursive: true });
      fs.writeFileSync(path.join(watchDir, "autopilot.md"), "Nub Stack v2 autopilot smoke note", "utf8");
      const watchRelay = await Effect.runPromise(startBlindRelayServer({ relayId: "autopilot-test-relay", host: "127.0.0.1", port: 0 }));
      try {
        const serveSmoke = await runJson([
          "serve",
          "--data-dir",
          vaultDir,
          "--port",
          "0",
          "--relay",
          "--watch",
          "--watch-sources",
          "files",
          "--watch-path",
          watchDir,
          "--sync-relay",
          watchRelay.url,
          "--smoke",
        ]);
        expect(serveSmoke.code).toBe(0);
        const smokeData = serveSmoke.json.data as {
          readonly oauthDiscoveryServed: boolean;
          readonly consoleSnapshotLive: boolean;
          readonly watchEnabled: boolean;
          readonly autopilotTick?: { readonly ingestedItems: number; readonly syncedPushed: number };
        };
        expect(smokeData.oauthDiscoveryServed).toBe(true);
        expect(smokeData.consoleSnapshotLive).toBe(true);
        expect(smokeData.watchEnabled).toBe(true);
        expect(smokeData.autopilotTick?.ingestedItems).toBeGreaterThanOrEqual(1);
        expect(smokeData.autopilotTick?.syncedPushed).toBeGreaterThanOrEqual(1);
      } finally {
        await Effect.runPromise(watchRelay.close());
      }

      const relaySmoke = await runJson(["sync", "relay", "--port", "0", "--smoke", "--data-dir", vaultDir]);
      expect(relaySmoke.code).toBe(0);

      const paranoidDir = path.join(tmpRoot, "vault-paranoid");
      const paranoidInit = await runJson(["init", "--data-dir", paranoidDir, "--posture", "Paranoid", "--device-name", "mac-paranoid"]);
      expect(paranoidInit.code).toBe(0);
      expect(fs.statSync(path.join(paranoidDir, ".master.key")).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.join(paranoidDir, "node.json")).mode & 0o777).toBe(0o600);

      const rawParanoidNodeJson = fs.readFileSync(path.join(paranoidDir, "node.json"), "utf8");
      expect(rawParanoidNodeJson).toContain("nubstack-sealed-identity-v1");
      expect(rawParanoidNodeJson).not.toContain("BEGIN PRIVATE KEY");
      expect(rawParanoidNodeJson).toContain("mlKem768PublicKeyB64");
      expect(rawParanoidNodeJson).toContain("mlDsa65PublicKeyB64");

      const paranoidIdentity = await runJson(["sync", "identity", "--data-dir", paranoidDir]);
      expect(paranoidIdentity.code).toBe(0);
      const paranoidSeal = await runJson([
        "sync",
        "seal",
        "--data-dir",
        paranoidDir,
        "--note-key",
        "pqc-cli-test",
        "--note-value",
        "sealed-identity-v2-capsule",
      ]);
      expect(paranoidSeal.code).toBe(0);
      const paranoidEnvelopes = JSON.parse(
        fs.readFileSync(path.join(paranoidDir, "sync-envelopes.json"), "utf8"),
      ) as readonly { readonly version: number; readonly mlDsa65SignatureB64Url?: string }[];
      expect(paranoidEnvelopes[0]?.version).toBe(2);
      expect(typeof paranoidEnvelopes[0]?.mlDsa65SignatureB64Url).toBe("string");

      const paranoidPut = await runJson(["file", "put", dropFilePath, "--data-dir", paranoidDir, "--space", "Files"]);
      expect(paranoidPut.code).toBe(0);
      const paranoidSha = (paranoidPut.json.data as { readonly blob: { readonly sha256: string; readonly encrypted: boolean } }).blob.sha256;
      expect((paranoidPut.json.data as { readonly blob: { readonly encrypted: boolean } }).blob.encrypted).toBe(true);
      const paranoidGet = await runJson(["file", "get", "--sha256", paranoidSha, "--data-dir", paranoidDir]);
      expect(paranoidGet.code).toBe(0);
      expect(String((paranoidGet.json.data as { readonly contentText: string }).contentText)).toContain("313 of 313 Dafny");

      const relayVaultStore = await Effect.runPromise(openVaultStore({ dataDir: vpsVaultDir }));
      try {
        const relayHandler = createBlindRelayHandler({ relayId: "cli-serve-relay-test" });
        const liveServe = await Effect.runPromise(
          Effect.provide(
            startHttpMcpServer({
              host: "127.0.0.1",
              port: 0,
              rawHandler: (req, res, pathname) => {
                if (pathname.startsWith("/capsules")) {
                  relayHandler.handler(req, res);
                  return true;
                }
                return false;
              },
            }),
            makeVaultStoreMcpLayer(relayVaultStore),
          ),
        );
        try {
          const sealedList = JSON.parse(fs.readFileSync(path.join(vaultDir, "sync-envelopes.json"), "utf8")) as readonly { readonly sha256: string }[];
          const sealedEnvelope = sealedList[0];
          expect(sealedEnvelope).toBeDefined();
          if (!sealedEnvelope) {
            throw new Error("Expected sealed envelope");
          }
          const rawEnvelope = JSON.stringify(sealedEnvelope);
          const putCapRes = await fetch(`${liveServe.url}/capsules/${sealedEnvelope.sha256}`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: rawEnvelope,
          });
          expect(putCapRes.status).toBe(200);
          const getCapRes = await fetch(`${liveServe.url}/capsules/${sealedEnvelope.sha256}`);
          expect(getCapRes.status).toBe(200);
          expect(JSON.parse(await getCapRes.text())).toEqual(sealedEnvelope);
        } finally {
          await liveServe.close();
        }
      } finally {
        await Effect.runPromise(relayVaultStore.close());
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('serves live /api/console/snapshot and CSRF-guarded /api/console/action backed by real SQLite persistence (spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/vault/index.md, "Story: Store content-addressed blobs without duplication")', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nubstack-console-api-"));
    const vaultDir = path.join(tmpRoot, "live-vault");
    try {
      const initRes = await runJson(["init", "--data-dir", vaultDir, "--posture", "Compartments", "--device-name", "console-live-mac"]);
      expect(initRes.code).toBe(0);

      const store = await Effect.runPromise(openVaultStore({ dataDir: vaultDir }));
      try {
        const consoleApi = createLiveConsoleApiHandler(store, vaultDir);
        const server = await Effect.runPromise(
          Effect.provide(
            startHttpMcpServer({
              host: "127.0.0.1",
              port: 0,
              extraHandler: (req) => consoleApi(req),
            }),
            makeVaultStoreMcpLayer(store),
          ),
        );
        try {
          const snapRes = await fetch(`${server.url}/api/console/snapshot`, {
            headers: { accept: "application/json" },
          });
          expect(snapRes.status).toBe(200);
          const snap = (await snapRes.json()) as LiveConsoleSnapshot;
          expect(snap.mode).toBe("live");
          expect(snap.dataDir).toBe(vaultDir);
          expect(snap.policy.posture).toBe("Compartments");
          expect(snap.policy.grants.some((g) => g.grantId === "grant-local-owner" && g.status === "GrantActive")).toBe(true);

          const forbiddenRes = await fetch(`${server.url}/api/console/action`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "setPosture", payload: { nextPosture: "OpenVault" } }),
          });
          expect(forbiddenRes.status).toBe(403);

          const proxiedSnapRes = await fetch(`${server.url}/api/console/snapshot`, {
            headers: { accept: "application/json", "x-forwarded-for": "203.0.113.9" },
          });
          expect(proxiedSnapRes.status).toBe(403);

          const crossOriginRes = await fetch(`${server.url}/api/console/action`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-nubstack-console": "1",
              origin: "https://evil.example",
            },
            body: JSON.stringify({ action: "setPosture", payload: { nextPosture: "OpenVault" } }),
          });
          expect(crossOriginRes.status).toBe(403);

          const missingHostRaw = await sendRawHttp(
            server.port,
            "GET /api/console/snapshot HTTP/1.0\r\nAccept: application/json\r\n\r\n",
          );
          expect(missingHostRaw).toMatch(/^HTTP\/1\.[01] 403 /);

          const spoofedHostLocalhost = await sendRawHttp(
            server.port,
            "GET /api/console/snapshot HTTP/1.1\r\nHost: localhost:4180@evil.com\r\nConnection: close\r\n\r\n",
          );
          expect(spoofedHostLocalhost).toMatch(/^HTTP\/1\.[01] 403 /);

          const spoofedHostIp = await sendRawHttp(
            server.port,
            "GET /api/console/snapshot HTTP/1.1\r\nHost: 127.0.0.1:4180@evil.com\r\nConnection: close\r\n\r\n",
          );
          expect(spoofedHostIp).toMatch(/^HTTP\/1\.[01] 403 /);

          const fakeLoopbackIncoming = { socket: { remoteAddress: "::1" } } as unknown as IncomingMessage;
          const fakeRes = {} as unknown as ServerResponse;
          const spoofedIpv6Res = await consoleApi({
            method: "GET",
            url: "/api/console/snapshot",
            pathname: "/api/console/snapshot",
            searchParams: {},
            headers: { host: "[::1].evil.com" },
            rawBody: "",
            incoming: fakeLoopbackIncoming,
            response: fakeRes,
          });
          expect(spoofedIpv6Res?.status).toBe(403);

          const validIpv6Res = await consoleApi({
            method: "GET",
            url: "/api/console/snapshot",
            pathname: "/api/console/snapshot",
            searchParams: {},
            headers: { host: "[::1]:4180" },
            rawBody: "",
            incoming: fakeLoopbackIncoming,
            response: fakeRes,
          });
          expect(validIpv6Res?.status).toBe(200);

          for (const badOrigin of ["file://localhost", "javascript://localhost", "ws://127.0.0.1:4180"]) {
            const badOriginRes = await fetch(`${server.url}/api/console/snapshot`, {
              headers: { accept: "application/json", origin: badOrigin },
            });
            expect(badOriginRes.status).toBe(403);
          }

          for (const [headerName, headerValue] of [
            ["x-forwarded-host", "evil.example"],
            ["x-forwarded-proto", "https"],
            ["via", "1.1 tunnel.example"],
          ] as const) {
            const proxyRes = await fetch(`${server.url}/api/console/snapshot`, {
              headers: { accept: "application/json", [headerName]: headerValue },
            });
            expect(proxyRes.status).toBe(403);
          }

          const fileContent = "Live console dropped architecture brief for SQLite WAL verification.";
          const dropRes = await fetch(`${server.url}/api/console/action`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-nubstack-console": "1" },
            body: JSON.stringify({
              action: "dropFile",
              payload: {
                fileName: "live-brief.md",
                mimeKind: "text/markdown",
                bytes: Array.from(Buffer.from(fileContent, "utf8")),
                snippet: fileContent,
                space: "Files",
                kind: "FileItem",
                sensitivity: "StandardLevel",
              },
            }),
          });
          expect(dropRes.status).toBe(200);
          const afterDrop = (await dropRes.json()) as LiveConsoleSnapshot;
          expect(Object.values(afterDrop.metadata.items).some((item) => item.title === "live-brief.md")).toBe(true);
          expect(afterDrop.stats.totalItems).toBeGreaterThanOrEqual(1);

          const liveSearchRes = await fetch(`${server.url}/api/console/search?q=SQLite%20WAL`, {
            headers: { accept: "application/json" },
          });
          expect(liveSearchRes.status).toBe(200);
          const liveSearchJson = (await liveSearchRes.json()) as {
            readonly totalReturned: number;
            readonly vaultItems: readonly { readonly itemId: string }[];
          };
          expect(liveSearchJson.totalReturned).toBeGreaterThanOrEqual(1);
          expect(liveSearchJson.vaultItems.length).toBeGreaterThanOrEqual(1);

          const secretPlaintext = "sk-live-supersecret-console-token-999999";
          const credRes = await fetch(`${server.url}/api/console/action`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-nubstack-console": "1" },
            body: JSON.stringify({
              action: "storeCredential",
              payload: {
                credId: "cred-live-imessage",
                provider: "iMessage Read-Only",
                secretToken: secretPlaintext,
              },
            }),
          });
          expect(credRes.status).toBe(200);
          const credText = await credRes.text();
          expect(credText.includes(secretPlaintext)).toBe(false);
          const afterCred = JSON.parse(credText) as LiveConsoleSnapshot;
          expect(afterCred.metadata.credentials["cred-live-imessage"]?.provider).toBe("iMessage Read-Only");
          expect(afterCred.policy.credentialIds).toContain("cred-live-imessage");
          expect(fs.statSync(path.join(vaultDir, ".master.key")).mode & 0o777).toBe(0o600);

          const paranoidRes = await fetch(`${server.url}/api/console/action`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-nubstack-console": "1" },
            body: JSON.stringify({ action: "setPosture", payload: { nextPosture: "Paranoid" } }),
          });
          expect(paranoidRes.status).toBe(200);
          const afterParanoid = (await paranoidRes.json()) as LiveConsoleSnapshot;
          expect(afterParanoid.policy.posture).toBe("Paranoid");
          expect(afterParanoid.dispatch.posture).toBe("DispatchParanoid");

          const killRes = await fetch(`${server.url}/api/console/action`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-nubstack-console": "1" },
            body: JSON.stringify({ action: "killSwitch" }),
          });
          expect(killRes.status).toBe(200);
          const afterKill = (await killRes.json()) as LiveConsoleSnapshot;
          expect(afterKill.policy.grants.every((g) => g.status === "GrantRevoked")).toBe(true);
        } finally {
          await server.close();
        }
      } finally {
        await Effect.runPromise(store.close());
      }

      const persistedPosture = await runJson(["posture", "get", "--data-dir", vaultDir]);
      expect(persistedPosture.code).toBe(0);
      expect((persistedPosture.json.data as { readonly posture: string }).posture).toBe("Paranoid");

      const persistedSearch = await runJson(["search", "Live console dropped architecture brief", "--data-dir", vaultDir]);
      expect(persistedSearch.code).toBe(0);
      expect((persistedSearch.json.data as { readonly totalReturned: number }).totalReturned).toBe(1);

      const persistedGrants = await runJson(["grant", "list", "--data-dir", vaultDir]);
      expect(persistedGrants.code).toBe(0);
      const grants = (persistedGrants.json.data as { readonly grants: readonly { readonly status: string }[] }).grants;
      expect(grants.every((g) => g.status === "GrantRevoked")).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('generates, inspects, and removes macOS LaunchAgent and Linux systemd daemon units without touching vault data (spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures")', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nubstack-daemon-test-"));
    const vaultDir = path.join(tmpRoot, "vault");
    const macDir = path.join(tmpRoot, "launch-agents");
    const linuxDir = path.join(tmpRoot, "systemd-user");
    try {
      const macInstall = await runJson([
        "daemon",
        "install",
        "--platform",
        "darwin",
        "--data-dir",
        vaultDir,
        "--out-dir",
        macDir,
        "--port",
        "4189",
        "--sync-relay",
        "https://relay.example.com",
      ]);
      expect(macInstall.code).toBe(0);
      const macData = macInstall.json.data as { readonly servicePath: string; readonly content: string };
      expect(fs.existsSync(macData.servicePath)).toBe(true);
      expect(macData.content).toContain("<string>dev.nubstack.daemon</string>");
      expect(macData.content).toContain("<string>--watch</string>");
      expect(macData.content).toContain("<string>https://relay.example.com</string>");

      const macStatus = await runJson([
        "daemon",
        "status",
        "--platform",
        "darwin",
        "--out-dir",
        macDir,
        "--port",
        "4189",
      ]);
      expect(macStatus.code).toBe(0);
      expect((macStatus.json.data as { readonly installed: boolean }).installed).toBe(true);

      const macUninstall = await runJson(["daemon", "uninstall", "--platform", "darwin", "--out-dir", macDir]);
      expect(macUninstall.code).toBe(0);
      expect(fs.existsSync(macData.servicePath)).toBe(false);

      const linuxInstall = await runJson([
        "daemon",
        "install",
        "--platform",
        "linux",
        "--data-dir",
        vaultDir,
        "--out-dir",
        linuxDir,
        "--port",
        "4190",
      ]);
      expect(linuxInstall.code).toBe(0);
      const linuxData = linuxInstall.json.data as { readonly servicePath: string; readonly content: string };
      expect(fs.existsSync(linuxData.servicePath)).toBe(true);
      expect(linuxData.content).toContain("[Unit]");
      expect(linuxData.content).toContain("ExecStart=");
      expect(linuxData.content).toContain("NoNewPrivileges=yes");
      expect(linuxData.content).toContain("UMask=0077");
      expect(linuxData.content).toContain("--watch");

      const crlfDir = path.join(tmpRoot, "systemd-crlf");
      const lfInject = await runJson([
        "daemon",
        "install",
        "--platform",
        "linux",
        "--data-dir",
        vaultDir,
        "--out-dir",
        crlfDir,
        "--issuer",
        "https://vault.example\nExecStartPre=/bin/evil",
      ]);
      expect(lfInject.code).not.toBe(0);
      expect(lfInject.json.ok).toBe(false);
      expect(fs.existsSync(path.join(crlfDir, "nubstack.service"))).toBe(false);

      const crInject = await runJson([
        "daemon",
        "install",
        "--platform",
        "linux",
        "--data-dir",
        vaultDir,
        "--out-dir",
        crlfDir,
        "--runner",
        "claude-mac\rUser=root",
      ]);
      expect(crInject.code).not.toBe(0);
      expect(crInject.json.ok).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('fails closed on empty --trusted-roots and enforces UCAN root, audience, and capability on sync relay & serve --relay (spec/sync/index.md, "Story: Authorize and revoke device DIDs across personal hardware")', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nubstack-trusted-roots-"));
    const vaultDir = path.join(tmpRoot, "vault");
    try {
      const initRes = await runJson(["init", "--data-dir", vaultDir, "--device-name", "root-mac", "--platform", "mac"]);
      expect(initRes.code).toBe(0);

      const serveHelp = await runJson(["serve", "--help"]);
      expect(String((serveHelp.json.data as { readonly usage: string }).usage)).toContain("--trusted-roots");
      const syncHelp = await runJson(["sync", "--help"]);
      expect(String((syncHelp.json.data as { readonly usage: string }).usage)).toContain("--trusted-roots");

      for (const badRoots of ["", " , ", "not-a-did"]) {
        const badSync = await runJson(["sync", "relay", "--port", "0", "--trusted-roots", badRoots, "--smoke", "--data-dir", vaultDir]);
        expect(badSync.code).toBe(2);
        expect(badSync.json.ok).toBe(false);

        const badServe = await runJson(["serve", "--relay", "--port", "0", "--trusted-roots", badRoots, "--smoke", "--data-dir", vaultDir]);
        expect(badServe.code).toBe(2);
        expect(badServe.json.ok).toBe(false);
      }

      const rootId = await Effect.runPromise(generateDeviceIdentity("MacDevice"));
      const relayId = await Effect.runPromise(generateDeviceIdentity("VpsDevice"));
      const otherId = await Effect.runPromise(generateDeviceIdentity("PhoneDevice"));

      const smokeSync = await runJson([
        "sync",
        "relay",
        "--port",
        "0",
        "--trusted-roots",
        rootId.did,
        "--did",
        relayId.did,
        "--smoke",
        "--data-dir",
        vaultDir,
      ]);
      expect(smokeSync.code).toBe(0);
      expect(smokeSync.json.ok).toBe(true);

      const smokeServe = await runJson([
        "serve",
        "--relay",
        "--port",
        "0",
        "--trusted-roots",
        rootId.did,
        "--smoke",
        "--data-dir",
        vaultDir,
      ]);
      expect(smokeServe.code).toBe(0);
      expect(smokeServe.json.ok).toBe(true);

      const child = spawn(
        process.execPath,
        [mainPath, "sync", "relay", "--host", "127.0.0.1", "--port", "0", "--trusted-roots", rootId.did, "--did", relayId.did, "--data-dir", vaultDir],
        { cwd: templateRoot, stdio: ["ignore", "pipe", "pipe"] },
      );
      try {
        const relayUrl = await new Promise<string>((resolve, reject) => {
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (chunk: Buffer) => {
            stdout += chunk.toString("utf8");
            const match = /listening on (http:\/\/\S+)/.exec(stdout);
            if (match?.[1]) {
              resolve(match[1]);
            }
          });
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
          });
          child.once("exit", (code) => {
            reject(new Error(`Relay exited early (${String(code)}): ${stderr}`));
          });
        });

        const nowSec = Math.floor(Date.now() / 1000);
        const healthRes = await fetch(`${relayUrl}/health`);
        expect(healthRes.status).toBe(200);

        const noAuthRes = await fetch(`${relayUrl}/capsules`);
        expect(noAuthRes.status).toBe(401);

        const emptyCapToken = await Effect.runPromise(
          issueUcan(rootId, {
            audienceDid: relayId.did,
            capabilities: [],
            expiresAtSec: nowSec + 3600,
          }),
        );
        const emptyCapRes = await fetch(`${relayUrl}/capsules`, {
          headers: { authorization: `Bearer ${emptyCapToken}` },
        });
        expect(emptyCapRes.status).toBe(403);

        const wrongAudToken = await Effect.runPromise(
          issueUcan(rootId, {
            audienceDid: otherId.did,
            capabilities: [{ with: "vault/*", can: "sync/*" }],
            expiresAtSec: nowSec + 3600,
          }),
        );
        const wrongAudRes = await fetch(`${relayUrl}/capsules`, {
          headers: { authorization: `Bearer ${wrongAudToken}` },
        });
        expect(wrongAudRes.status).toBe(403);

        const validToken = await Effect.runPromise(
          issueUcan(rootId, {
            audienceDid: relayId.did,
            capabilities: [{ with: "vault/*", can: "sync/*" }],
            expiresAtSec: nowSec + 3600,
          }),
        );
        const validRes = await fetch(`${relayUrl}/capsules`, {
          headers: { authorization: `bearer ${validToken}` },
        });
        expect(validRes.status).toBe(200);
      } finally {
        const closed = new Promise<void>((resolve) => {
          if (child.exitCode !== null) {
            resolve();
            return;
          }
          child.once("close", () => resolve());
        });
        child.kill("SIGTERM");
        await closed;
      }

      const prevEnvRoots = process.env.NUBSTACK_TRUSTED_ROOTS;
      try {
        process.env.NUBSTACK_TRUSTED_ROOTS = "";
        const emptyEnvRes = await runJson(["sync", "relay", "--port", "0", "--smoke", "--data-dir", vaultDir]);
        expect(emptyEnvRes.code).toBe(2);

        process.env.NUBSTACK_TRUSTED_ROOTS = rootId.did;
        const validEnvRes = await runJson(["sync", "relay", "--port", "0", "--smoke", "--data-dir", vaultDir]);
        expect(validEnvRes.code).toBe(0);
      } finally {
        if (prevEnvRoots === undefined) {
          delete process.env.NUBSTACK_TRUSTED_ROOTS;
        } else {
          process.env.NUBSTACK_TRUSTED_ROOTS = prevEnvRoots;
        }
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('provisions local self-signed SAN and Tailscale TLS certs with 0600 keys and serves HTTPS via serve --tls --smoke (spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/sync/index.md, "Story: Stage, seal, and replicate encrypted HLC capsules over blind relays")', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nubstack-tls-test-"));
    const vaultDir = path.join(tmpRoot, "vault");
    try {
      expect((await runJson(["init", "--data-dir", vaultDir, "--posture", "Compartments"])).code).toBe(0);

      const initialStatus = await runJson(["tls", "status", "--data-dir", vaultDir]);
      expect(initialStatus.code).toBe(0);
      expect((initialStatus.json.data as { readonly certExists: boolean }).certExists).toBe(false);

      const missingTlsServe = await runJson(["serve", "--tls", "--port", "0", "--smoke", "--data-dir", vaultDir]);
      expect(missingTlsServe.code).toBe(2);
      expect(missingTlsServe.json.ok).toBe(false);

      expect(() =>
        buildOpenSslSanConfig({
          commonName: "bad\nhost",
          dnsNames: ["localhost"],
          ipAddresses: ["127.0.0.1"],
        }),
      ).toThrow();

      const badDays = await runJson(["tls", "self-signed", "--days", "9999", "--data-dir", vaultDir]);
      expect(badDays.code).toBe(2);

      const genRes = await runJson([
        "tls",
        "self-signed",
        "--hosts",
        "nas.local,mac-studio.lan",
        "--ips",
        "10.0.0.5",
        "--days",
        "90",
        "--data-dir",
        vaultDir,
      ]);
      expect(genRes.code).toBe(0);
      const genData = genRes.json.data as {
        readonly certPath: string;
        readonly keyPath: string;
        readonly keyModeOctal: string;
        readonly keyPermissionsSecure: boolean;
        readonly subjectAltName: string;
        readonly selfSigned: boolean;
        readonly instructions: readonly string[];
      };
      expect(fs.existsSync(genData.certPath)).toBe(true);
      expect(fs.existsSync(genData.keyPath)).toBe(true);
      expect(fs.statSync(genData.keyPath).mode & 0o777).toBe(0o600);
      expect(genData.keyModeOctal).toBe("0600");
      expect(genData.keyPermissionsSecure).toBe(true);
      expect(genData.selfSigned).toBe(true);
      expect(genData.subjectAltName).toContain("DNS:localhost");
      expect(genData.subjectAltName).toContain("DNS:nas.local");
      expect(genData.subjectAltName).toContain("IP Address:127.0.0.1");
      expect(genData.subjectAltName).toContain("IP Address:10.0.0.5");
      expect(genData.instructions.length).toBeGreaterThanOrEqual(3);

      const refuseOverwrite = await runJson(["tls", "self-signed", "--data-dir", vaultDir]);
      expect(refuseOverwrite.code).toBe(1);

      fs.chmodSync(genData.keyPath, 0o644);
      const insecureStatus = await runJson(["tls", "status", "--data-dir", vaultDir]);
      expect(insecureStatus.code).toBe(0);
      expect((insecureStatus.json.data as { readonly keyPermissionsSecure: boolean }).keyPermissionsSecure).toBe(false);
      expect((insecureStatus.json.data as { readonly warnings: readonly string[] }).warnings.length).toBeGreaterThanOrEqual(1);

      const forceOverwrite = await runJson(["tls", "self-signed", "--force", "--data-dir", vaultDir]);
      expect(forceOverwrite.code).toBe(0);
      expect(fs.statSync(genData.keyPath).mode & 0o777).toBe(0o600);

      const httpsSmoke = await runJson(["serve", "--tls", "--port", "0", "--smoke", "--data-dir", vaultDir]);
      expect(httpsSmoke.code).toBe(0);
      const smokeData = httpsSmoke.json.data as {
        readonly url: string;
        readonly tlsEnabled: boolean;
        readonly skillServed: boolean;
        readonly oauthDiscoveryServed: boolean;
        readonly consoleSnapshotLive: boolean;
      };
      expect(smokeData.url.startsWith("https://127.0.0.1:")).toBe(true);
      expect(smokeData.tlsEnabled).toBe(true);
      expect(smokeData.skillServed).toBe(true);
      expect(smokeData.oauthDiscoveryServed).toBe(true);
      expect(smokeData.consoleSnapshotLive).toBe(true);

      const autoTlsVault = path.join(tmpRoot, "vault-auto-tls");
      expect((await runJson(["init", "--data-dir", autoTlsVault])).code).toBe(0);
      const autoTlsSmoke = await runJson(["serve", "--tls-self-signed", "--port", "0", "--smoke", "--data-dir", autoTlsVault]);
      expect(autoTlsSmoke.code).toBe(0);
      expect(String((autoTlsSmoke.json.data as { readonly url: string }).url).startsWith("https://")).toBe(true);
      expect(fs.statSync(path.join(autoTlsVault, "tls/server.key")).mode & 0o777).toBe(0o600);

      const tsVault = path.join(tmpRoot, "vault-tailscale");
      const tsCalls: Array<{ readonly bin: string; readonly args: readonly string[] }> = [];
      const tsResult = provisionTailscaleCert({
        dataDir: tsVault,
        execCmd: (bin, args) => {
          tsCalls.push({ bin, args });
          if (args[0] === "status") {
            return JSON.stringify({ Self: { DNSName: "mac-studio.tail1234.ts.net." } });
          }
          const certOut = args[args.indexOf("--cert-file") + 1] ?? "";
          const keyOut = args[args.indexOf("--key-file") + 1] ?? "";
          generateSelfSignedLanCert({
            dataDir: path.join(tmpRoot, "ts-gen"),
            certPath: certOut,
            keyPath: keyOut,
            hosts: ["mac-studio.tail1234.ts.net"],
            force: true,
          });
          fs.chmodSync(keyOut, 0o644);
          return "";
        },
      });
      expect(tsResult.domain).toBe("mac-studio.tail1234.ts.net");
      expect(tsResult.keyPermissionsSecure).toBe(true);
      expect(fs.statSync(tsResult.keyPath).mode & 0o777).toBe(0o600);
      expect(tsCalls.map((c) => c.args[0])).toEqual(["status", "cert"]);

      const missingTsBin = await runJson([
        "tls",
        "tailscale",
        "--tailscale-bin",
        "/nonexistent/tailscale-binary",
        "--data-dir",
        vaultDir,
      ]);
      expect(missingTsBin.code).toBe(1);
      expect(String(missingTsBin.json.error)).toContain("nubstack tls self-signed");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('runs SecretVault-backed live read-only Discord, Telegram, and Gmail pollers via CLI ingest with zero duplicates and FTS5 indexing (spec/vault/index.md, "Story: Ingest items across read-only connectors with monotonic cursors"; spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures")', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nubstack-live-pollers-cli-"));
    const vaultDir = path.join(tmpRoot, "vault");
    const observedRequests: Array<{ readonly method: string; readonly url: string; readonly auth: string }> = [];

    const mockApi = http.createServer((req: IncomingMessage, res: ServerResponse) => {
      const method = (req.method ?? "GET").toUpperCase();
      const rawUrl = req.url ?? "/";
      observedRequests.push({
        method,
        url: rawUrl,
        auth: String(req.headers.authorization ?? ""),
      });
      const parsed = new URL(rawUrl, "http://127.0.0.1");
      if (parsed.pathname === "/api/v10/channels/555666777888999000/messages") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              id: "1445000000000000001",
              channel_id: "555666777888999000",
              content: "Discord live SecretVault test message about quantum-safe sync",
              timestamp: "2026-12-01T18:00:00.000Z",
              author: { id: "u1", username: "shaw", global_name: "Shaw" },
            },
          ]),
        );
        return;
      }
      if (parsed.pathname === "/bot999:AES_GCM_TG_SECRET/getUpdates") {
        const offset = Number(parsed.searchParams.get("offset") ?? "0");
        const updates = [
          {
            update_id: 901,
            message: {
              message_id: 41,
              date: 1764612000,
              chat: { id: 700, title: "Ops" },
              from: { id: 7, username: "alice", first_name: "Alice" },
              text: "Telegram live SecretVault check for LAN HTTPS",
            },
          },
        ].filter((u) => u.update_id >= offset);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: updates }));
        return;
      }
      if (parsed.pathname === "/gmail/v1/users/me/messages") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ messages: [{ id: "gmail-cli-1", threadId: "th-cli-1" }] }));
        return;
      }
      if (parsed.pathname === "/gmail/v1/users/me/messages/gmail-cli-1") {
        const eml = [
          "From: Bob <bob@example.com>",
          "To: nubs@example.com",
          "Subject: Gmail Live SecretVault Email",
          "Message-ID: <gmail-cli-1@example.com>",
          "Date: Tue, 01 Dec 2026 18:10:00 +0000",
          "",
          "Gmail live SecretVault encrypted credential test body.",
        ].join("\r\n");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "gmail-cli-1",
            threadId: "th-cli-1",
            internalDate: "1764612600000",
            raw: Buffer.from(eml, "utf8").toString("base64url"),
          }),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });

    await new Promise<void>((resolve, reject) => {
      mockApi.once("error", reject);
      mockApi.listen(0, "127.0.0.1", () => {
        mockApi.off("error", reject);
        resolve();
      });
    });

    try {
      const addr = mockApi.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      const baseUrl = `http://127.0.0.1:${String(port)}`;

      expect((await runJson(["init", "--data-dir", vaultDir, "--posture", "Compartments"])).code).toBe(0);
      expect((await runJson(["posture", "configure-key", "--key-id", "mk-live-comms", "--data-dir", vaultDir])).code).toBe(0);

      const masterKeyHex = fs.readFileSync(path.join(vaultDir, ".master.key"), "utf8").trim();
      const store = await Effect.runPromise(openVaultStore({ dataDir: vaultDir, masterKeyHex }));
      try {
        await Effect.runPromise(
          store.storeSecret({
            credId: "cred:discord-ro",
            label: "Discord Read-Only Bot",
            secretValue: "AES_GCM_DISCORD_SECRET",
          }),
        );
        await Effect.runPromise(
          store.storeSecret({
            credId: "cred:telegram-ro",
            label: "Telegram Read-Only Bot",
            secretValue: "999:AES_GCM_TG_SECRET",
          }),
        );
        await Effect.runPromise(
          store.storeSecret({
            credId: "cred:gmail-ro",
            label: "Gmail Read-Only OAuth",
            secretValue: JSON.stringify({ accessToken: "AES_GCM_GMAIL_TOKEN" }),
          }),
        );
      } finally {
        await Effect.runPromise(store.close());
      }

      const missingCredRes = await runJson(["ingest", "--source", "discord-live", "--data-dir", vaultDir]);
      expect(missingCredRes.code).toBe(2);

      const discordRun1 = await runJson([
        "ingest",
        "--source",
        "discord-live",
        "--cred-id",
        "cred:discord-ro",
        "--channels",
        "555666777888999000",
        "--api-base-url",
        baseUrl,
        "--data-dir",
        vaultDir,
      ]);
      expect(discordRun1.code).toBe(0);
      expect((discordRun1.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(1);

      const discordRun2 = await runJson([
        "ingest",
        "--source",
        "discord-live",
        "--cred-id",
        "cred:discord-ro",
        "--channels",
        "555666777888999000",
        "--api-base-url",
        baseUrl,
        "--data-dir",
        vaultDir,
      ]);
      expect(discordRun2.code).toBe(0);
      expect((discordRun2.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(0);

      const tgRun1 = await runJson([
        "ingest",
        "--source",
        "telegram-live",
        "--cred-id",
        "cred:telegram-ro",
        "--api-base-url",
        baseUrl,
        "--data-dir",
        vaultDir,
      ]);
      expect(tgRun1.code).toBe(0);
      expect((tgRun1.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(1);

      const tgRun2 = await runJson([
        "ingest",
        "--source",
        "telegram-live",
        "--cred-id",
        "cred:telegram-ro",
        "--api-base-url",
        baseUrl,
        "--data-dir",
        vaultDir,
      ]);
      expect(tgRun2.code).toBe(0);
      expect((tgRun2.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(0);

      const gmailRun1 = await runJson([
        "ingest",
        "--source",
        "gmail-live",
        "--cred-id",
        "cred:gmail-ro",
        "--api-base-url",
        baseUrl,
        "--data-dir",
        vaultDir,
      ]);
      expect(gmailRun1.code).toBe(0);
      expect((gmailRun1.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(1);

      const gmailRun2 = await runJson([
        "ingest",
        "--source",
        "gmail-live",
        "--cred-id",
        "cred:gmail-ro",
        "--api-base-url",
        baseUrl,
        "--data-dir",
        vaultDir,
      ]);
      expect(gmailRun2.code).toBe(0);
      expect((gmailRun2.json.data as { readonly totalItemsIngested: number }).totalItemsIngested).toBe(0);

      expect(observedRequests.every((r) => r.method === "GET")).toBe(true);
      expect(observedRequests.some((r) => r.auth === "Bot AES_GCM_DISCORD_SECRET")).toBe(true);
      expect(observedRequests.some((r) => r.auth === "Bearer AES_GCM_GMAIL_TOKEN")).toBe(true);

      const ftsSearch = await runJson(["search", "SecretVault", "--data-dir", vaultDir]);
      expect(ftsSearch.code).toBe(0);
      expect((ftsSearch.json.data as { readonly totalReturned: number }).totalReturned).toBe(3);
    } finally {
      await new Promise<void>((resolve) => {
        mockApi.close(() => resolve());
      });
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('runs nubstack remote status, setup, and doctor hermetically and exposes live remoteAccess in Console API (spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/dispatch/index.md, "Story: Register runners and caller grants while keeping credentials airgapped")', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nubstack-remote-cli-"));
    const vaultDir = path.join(tmpRoot, "vault");
    try {
      expect((await runJson(["init", "--data-dir", vaultDir, "--posture", "Compartments"])).code).toBe(0);

      const badPort = await runJson(["remote", "status", "--port", "0"]);
      expect(badPort.code).toBe(2);
      const badAction = await runJson(["remote", "bogus"]);
      expect(badAction.code).toBe(2);

      const statusRes = await runJson([
        "remote",
        "status",
        "--port",
        "4185",
        "--tailscale-bin",
        "/nonexistent/tailscale-binary",
      ]);
      expect(statusRes.code).toBe(0);
      const statusData = statusRes.json.data as {
        readonly readiness: string;
        readonly port: number;
        readonly tailscale: { readonly installed: boolean; readonly backendState: string };
        readonly urls: { readonly localConsoleUrl: string; readonly recommendedMcpUrl: string };
      };
      expect(statusData.readiness).toBe("not-installed");
      expect(statusData.port).toBe(4185);
      expect(statusData.tailscale.installed).toBe(false);
      expect(statusData.tailscale.backendState).toBe("NotInstalled");
      expect(statusData.urls.localConsoleUrl).toBe("http://127.0.0.1:4185/console");
      expect(statusData.urls.recommendedMcpUrl.endsWith("/mcp")).toBe(true);

      const setupRes = await runJson([
        "remote",
        "setup",
        "--port",
        "4185",
        "--tailscale-bin",
        "/nonexistent/tailscale-binary",
      ]);
      expect(setupRes.code).toBe(0);
      const setupData = setupRes.json.data as {
        readonly mutated: boolean;
        readonly commands: {
          readonly installTailscale: string;
          readonly tailscaleServe: string;
          readonly keepAwakeSession: string;
          readonly keepAwakeSystem: string;
        };
      };
      expect(setupData.mutated).toBe(false);
      expect(setupData.commands.installTailscale).toBe("brew install --cask tailscale");
      expect(setupData.commands.tailscaleServe).toBe("tailscale serve --bg https / http://127.0.0.1:4185");
      expect(setupData.commands.keepAwakeSession).toBe("caffeinate -s");
      expect(setupData.commands.keepAwakeSystem).toBe("sudo pmset -c sleep 0 womp 1");

      const doctorRes = await runJson([
        "remote",
        "doctor",
        "--data-dir",
        vaultDir,
        "--port",
        "4185",
        "--tailscale-bin",
        "/nonexistent/tailscale-binary",
      ]);
      expect(doctorRes.code).toBe(0);
      const doctorData = doctorRes.json.data as {
        readonly vaultInitialized: boolean;
        readonly checks: readonly { readonly id: string; readonly ok: boolean }[];
      };
      expect(doctorData.vaultInitialized).toBe(true);
      expect(doctorData.checks.find((c) => c.id === "local-vault")?.ok).toBe(true);
      expect(doctorData.checks.find((c) => c.id === "tailscale-installed")?.ok).toBe(false);

      const smokeRes = await runJson(["serve", "--port", "0", "--smoke", "--data-dir", vaultDir]);
      expect(smokeRes.code).toBe(0);
      const smokeRemote = (smokeRes.json.data as { readonly remote?: { readonly urls?: { readonly recommendedMcpUrl?: string } } }).remote;
      expect(smokeRemote?.urls?.recommendedMcpUrl?.endsWith("/mcp")).toBe(true);

      const store = await Effect.runPromise(openVaultStore({ dataDir: vaultDir }));
      let probeCount = 0;
      try {
        const consoleApi = createLiveConsoleApiHandler(store, vaultDir, {
          getBinding: () => ({ host: "127.0.0.1", port: 4180, tlsEnabled: false }),
          probeRemote: (binding) => {
            probeCount += 1;
            return Promise.resolve({
              probedAt: `2026-12-27T02:00:0${String(probeCount)}.000Z`,
              readiness: "ready",
              port: binding.port,
              host: binding.host,
              tlsEnabled: binding.tlsEnabled,
              phoneReachable: true,
              tailscale: {
                installed: true,
                binary: "tailscale",
                backendState: "Running",
                connected: true,
                dnsName: "mac-studio.tail1234.ts.net",
                magicDnsEnabled: true,
                ipv4: "100.101.102.103",
                httpsCertsEnabled: true,
                serveActive: true,
                serveTargetsPort: true,
                serveHttpsUrl: "https://mac-studio.tail1234.ts.net",
                serveProxyTarget: "http://127.0.0.1:4180",
                serveHandlers: ["https://mac-studio.tail1234.ts.net -> http://127.0.0.1:4180"],
                peerCount: 2,
                onlinePeerCount: 2,
              },
              sleep: {
                platform: "darwin",
                supported: true,
                status: "ready",
                acSleepMinutes: 0,
                acWakeOnLan: true,
                hint: "AC Power sleep is disabled (sleep=0).",
              },
              urls: {
                tier: "tailscale-https",
                recommendedBaseUrl: "https://mac-studio.tail1234.ts.net",
                recommendedMcpUrl: "https://mac-studio.tail1234.ts.net/mcp",
                localConsoleUrl: "http://127.0.0.1:4180/console",
                candidates: [],
              },
              commands: {
                installTailscale: "brew install --cask tailscale",
                tailscaleUp: "tailscale up",
                tailscaleServe: "tailscale serve --bg https / http://127.0.0.1:4180",
                tailscaleServeReset: "tailscale serve reset",
                startServer: "nubstack serve --port 4180 --issuer https://mac-studio.tail1234.ts.net --relay --watch",
                installDaemon: "nubstack daemon install --port 4180 --issuer https://mac-studio.tail1234.ts.net",
                keepAwakeSession: "caffeinate -s",
                keepAwakeSystem: "sudo pmset -c sleep 0 womp 1",
              },
              diagnostics: [],
              nextSteps: [],
            });
          },
        });
        const server = await Effect.runPromise(
          Effect.provide(
            startHttpMcpServer({
              host: "127.0.0.1",
              port: 0,
              extraHandler: (req) => consoleApi(req),
            }),
            makeVaultStoreMcpLayer(store),
          ),
        );
        try {
          const snapRes = await fetch(`${server.url}/api/console/snapshot`, {
            headers: { accept: "application/json" },
          });
          expect(snapRes.status).toBe(200);
          const snap = (await snapRes.json()) as LiveConsoleSnapshot;
          expect(snap.remoteAccess?.readiness).toBe("ready");
          expect(snap.remoteAccess?.urls.recommendedMcpUrl).toBe("https://mac-studio.tail1234.ts.net/mcp");
          expect(probeCount).toBe(1);

          const proxiedRemoteRes = await fetch(`${server.url}/api/console/remote`, {
            headers: { accept: "application/json", "x-forwarded-for": "100.64.1.5" },
          });
          expect(proxiedRemoteRes.status).toBe(403);

          const remoteRes = await fetch(`${server.url}/api/console/remote`, {
            headers: { accept: "application/json" },
          });
          expect(remoteRes.status).toBe(200);
          expect(probeCount).toBe(2);

          const refreshRes = await fetch(`${server.url}/api/console/action`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-nubstack-console": "1" },
            body: JSON.stringify({ action: "refreshRemote" }),
          });
          expect(refreshRes.status).toBe(200);
          expect(probeCount).toBe(3);
        } finally {
          await server.close();
        }
      } finally {
        await Effect.runPromise(store.close());
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
