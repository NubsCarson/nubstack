import type { VaultStoreHandle } from "@nubstack/storage";
import {
  createHttpBlindRelayTransport,
  createSyncNode,
  startBlindRelayServer,
  toPublicDeviceKey,
  type DeltaOperation,
  type PublicDeviceKey,
  type SyncTransport,
} from "@nubstack/sync";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import {
  appendStoredEnvelope,
  ensureNodeIdentity,
  mapCliPlatform,
  readStoredEnvelopes,
  resolveDataDir,
  splitCsv,
  waitForShutdownSignal,
  withVaultStore,
  writeNodeMetadata,
  type NodeMetadata,
} from "../vault-context.ts";

async function pushStoredEnvelopes(
  store: VaultStoreHandle,
  dataDir: string,
  transport: SyncTransport,
  relayId: string,
): Promise<readonly string[]> {
  const envelopes = readStoredEnvelopes(dataDir);
  const pushed: string[] = [];
  for (const env of envelopes) {
    const res = await Effect.runPromise(transport.putCapsule(env));
    const state = await Effect.runPromise(store.syncMachine.get());
    const cap = state.capsules.find((c) => c.sha256 === env.sha256);
    if (cap && !cap.relaysPushed.includes(relayId)) {
      await Effect.runPromise(store.syncMachine.send({ type: "pushCapsuleToRelay", sha256: env.sha256, relayId }));
    }
    const afterPush = await Effect.runPromise(store.syncMachine.get());
    const capAfter = afterPush.capsules.find((c) => c.sha256 === env.sha256);
    if (res.acked && capAfter && !capAfter.relaysAcked.includes(relayId)) {
      await Effect.runPromise(store.syncMachine.send({ type: "ackCapsuleFromRelay", sha256: env.sha256, relayId }));
    }
    pushed.push(env.sha256);
  }
  return pushed;
}

export async function runSyncPass(
  store: VaultStoreHandle,
  dataDir: string,
  meta: NodeMetadata,
  relayUrl: string,
  relayId: string,
  deltaOps?: readonly DeltaOperation[],
): Promise<{
  readonly relayId: string;
  readonly relayUrl: string;
  readonly sealedSha256?: string;
  readonly pushed: readonly string[];
  readonly received: readonly string[];
  readonly mergedCount: number;
  readonly snapshotNotes: number;
}> {
  const node = await Effect.runPromise(
    createSyncNode({
      vaultId: meta.vaultId,
      identity: meta.identity,
      machine: store.syncMachine as unknown as Parameters<typeof createSyncNode>[0]["machine"],
      knownPeers: meta.knownPeers,
    }),
  );
  let sealedSha256: string | undefined;
  if (deltaOps !== undefined && deltaOps.length > 0) {
    const sealed = await Effect.runPromise(node.stageAndSealDelta(deltaOps));
    appendStoredEnvelope(dataDir, sealed.envelope);
    sealedSha256 = sealed.envelope.sha256;
  }
  const transport = createHttpBlindRelayTransport({ relayId, baseUrl: relayUrl });
  const pushed = await pushStoredEnvelopes(store, dataDir, transport, relayId);
  const pulled = await Effect.runPromise(node.pullFromRelay(transport));
  const snapshot = await Effect.runPromise(node.getMergedSnapshot());
  return {
    relayId,
    relayUrl,
    ...(sealedSha256 !== undefined ? { sealedSha256 } : {}),
    pushed,
    received: pulled.received,
    mergedCount: pulled.mergedCount,
    snapshotNotes: snapshot.notes.length,
  };
}

export const RELAY_REQUIRED_CAPABILITY = { with: "vault/*", can: "sync/*" } as const;

export function parseTrustedRootDids(
  rawFlag: string | undefined,
): { readonly ok: true; readonly trustedRootDids?: readonly string[] } | { readonly ok: false; readonly message: string } {
  const effectiveRaw = rawFlag !== undefined ? rawFlag : process.env.NUBSTACK_TRUSTED_ROOTS;
  if (effectiveRaw === undefined) {
    return { ok: true };
  }
  const dids = splitCsv(effectiveRaw);
  if (dids.length === 0 || dids.some((did) => !did.startsWith("did:"))) {
    return {
      ok: false,
      message: "--trusted-roots (or NUBSTACK_TRUSTED_ROOTS) requires a comma-separated list of valid device DIDs (e.g. did:key:z6Mk...)",
    };
  }
  return { ok: true, trustedRootDids: dids };
}

export const syncCommand = defineCommand({
  name: "sync",
  summary: "MIT end-to-end encrypted HLC capsule sync across Mac, VPS, Pi, Linux, Windows, and Phone",
  usage: "nubstack sync <identity|status|authorize-device|revoke-device|seal|push|pull|sync-once|relay> [--relay <url>] [--did <did>] [--trusted-roots <csv>] [options] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    relay: { kind: "string", short: "r", description: "Blind relay base URL (e.g. http://127.0.0.1:4190)" },
    "relay-id": { kind: "string", description: "Logical relay identifier (default primary-relay)" },
    did: { kind: "string", description: "Device DID (did:key:z6Mk...)" },
    platform: { kind: "string", description: "Peer platform: mac, linux, windows, vps, pi, phone" },
    "public-key": { kind: "string", description: "JSON-serialized PublicDeviceKey for peer authorization" },
    "note-key": { kind: "string", description: "Note key for seal delta operation" },
    "note-value": { kind: "string", description: "Note value for seal delta operation" },
    host: { kind: "string", description: "Host for blind relay server (default 127.0.0.1)" },
    port: { kind: "string", description: "Port for blind relay server (default 4190)" },
    "trusted-roots": { kind: "string", description: "CSV of trusted root device DIDs required for UCAN auth on relay" },
    smoke: { kind: "boolean", description: "Start relay, verify health, and stop immediately" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "status").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const meta = await ensureNodeIdentity(dataDir);

    if (action === "identity") {
      const publicKey = toPublicDeviceKey(meta.identity);
      return {
        ok: true,
        data: {
          vaultId: meta.vaultId,
          deviceName: meta.deviceName,
          platform: meta.platform,
          did: publicKey.did,
          publicKey,
        },
        lines: [`Device DID: ${publicKey.did} (${meta.platform})`],
      };
    }

    if (action === "relay") {
      const host = flags.host ?? "127.0.0.1";
      const parsedPort = flags.port !== undefined ? Number.parseInt(flags.port, 10) : 4190;
      const port = Number.isNaN(parsedPort) ? 4190 : parsedPort;
      const relayId = flags["relay-id"] ?? "nubstack-blind-relay";
      const parsedRoots = parseTrustedRootDids(flags["trusted-roots"]);
      if (!parsedRoots.ok) {
        return { ok: false, exitCode: 2, message: parsedRoots.message };
      }
      const audienceDid = flags.did?.trim();
      const handle = await Effect.runPromise(
        startBlindRelayServer({
          relayId,
          host,
          port,
          ...(parsedRoots.trustedRootDids !== undefined
            ? {
                trustedRootDids: parsedRoots.trustedRootDids,
                requiredCapability: RELAY_REQUIRED_CAPABILITY,
              }
            : {}),
          ...(audienceDid ? { requireAudienceDid: audienceDid } : {}),
        }),
      );
      if (flags.smoke) {
        const res = await fetch(`${handle.url}/health`);
        await Effect.runPromise(handle.close());
        if (!res.ok) {
          return { ok: false, message: `Relay smoke check returned HTTP ${String(res.status)}` };
        }
        return {
          ok: true,
          data: { relayId: handle.relayId, url: handle.url, port: handle.port, smoke: true },
          lines: [`Blind relay verified at ${handle.url} (${relayId})`],
        };
      }
      ctx.io.writeOut(`nubstack blind E2EE relay listening on ${handle.url}\n`);
      await waitForShutdownSignal();
      await Effect.runPromise(handle.close());
      return { ok: true, data: { relayId: handle.relayId, stopped: true } };
    }

    return withVaultStore(dataDir, async (store) => {
      const node = await Effect.runPromise(
        createSyncNode({
          vaultId: meta.vaultId,
          identity: meta.identity,
          machine: store.syncMachine as unknown as Parameters<typeof createSyncNode>[0]["machine"],
          knownPeers: meta.knownPeers,
        }),
      );

      switch (action) {
        case "status": {
          const state = await Effect.runPromise(node.getState());
          const envelopes = readStoredEnvelopes(dataDir);
          return {
            ok: true,
            data: {
              vaultId: meta.vaultId,
              deviceDid: meta.identity.did,
              devices: state.devices,
              capsules: state.capsules,
              localEnvelopeCount: envelopes.length,
            },
            lines: [
              `Sync status for ${meta.vaultId} (${meta.identity.did}):`,
              `  devices: ${String(state.devices.length)}  capsules: ${String(state.capsules.length)}  envelopes: ${String(envelopes.length)}`,
            ],
          };
        }
        case "authorize-device": {
          if (flags["public-key"]) {
            const peer = JSON.parse(flags["public-key"]) as PublicDeviceKey;
            const state = await Effect.runPromise(node.authorizePeer(peer));
            const nextPeers = [...meta.knownPeers.filter((p) => p.did !== peer.did), peer];
            writeNodeMetadata(dataDir, { ...meta, knownPeers: nextPeers });
            return {
              ok: true,
              data: { authorizedDid: peer.did, devices: state.devices },
              lines: [`Authorized peer device ${peer.did}`],
            };
          }
          const deviceDid = flags.did ?? positionals[1];
          if (!deviceDid) {
            return { ok: false, message: "Provide --public-key <json> or --did <did>", exitCode: 2 };
          }
          const platform = mapCliPlatform(flags.platform);
          const state = await Effect.runPromise(store.syncMachine.send({ type: "authorizeDevice", deviceDid, platform }));
          return {
            ok: true,
            data: { authorizedDid: deviceDid, devices: state.devices },
            lines: [`Authorized device ${deviceDid} (${platform})`],
          };
        }
        case "revoke-device": {
          const deviceDid = flags.did ?? positionals[1];
          if (!deviceDid) {
            return { ok: false, message: "Provide --did <deviceDid>", exitCode: 2 };
          }
          const state = await Effect.runPromise(node.revokePeer(deviceDid));
          return {
            ok: true,
            data: { revokedDid: deviceDid, devices: state.devices },
            lines: [`Permanently revoked device ${deviceDid}`],
          };
        }
        case "seal": {
          const key = flags["note-key"] ?? `sync-${String(Date.now())}`;
          const value = flags["note-value"] ?? `Vault checkpoint at ${new Date().toISOString()}`;
          const ops: readonly DeltaOperation[] = [{ op: "note", key, value }];
          const sealed = await Effect.runPromise(node.stageAndSealDelta(ops));
          appendStoredEnvelope(dataDir, sealed.envelope);
          return {
            ok: true,
            data: {
              sha256: sealed.envelope.sha256,
              authorDid: sealed.envelope.authorDid,
              hlc: sealed.envelope.hlc,
              recipients: sealed.envelope.recipients.length,
            },
            lines: [`Sealed E2EE delta capsule ${sealed.envelope.sha256}`],
          };
        }
        case "sync-once": {
          const relayUrl = flags.relay;
          if (!relayUrl) {
            return { ok: false, message: "Provide --relay <http://host:port>", exitCode: 2 };
          }
          const relayId = flags["relay-id"] ?? "primary-relay";
          const synced = await runSyncPass(store, dataDir, meta, relayUrl, relayId);
          return {
            ok: true,
            data: synced,
            lines: [
              `Synced with ${relayUrl}: pushed=${String(synced.pushed.length)} received=${String(synced.received.length)} merged=${String(synced.mergedCount)}`,
            ],
          };
        }
        case "push":
        case "pull": {
          const relayUrl = flags.relay;
          if (!relayUrl) {
            return { ok: false, message: "Provide --relay <http://host:port>", exitCode: 2 };
          }
          const relayId = flags["relay-id"] ?? "primary-relay";
          const transport = createHttpBlindRelayTransport({ relayId, baseUrl: relayUrl });

          if (action === "push") {
            const pushed = await pushStoredEnvelopes(store, dataDir, transport, relayId);
            return {
              ok: true,
              data: { relayId, relayUrl, pushedCount: pushed.length, pushed },
              lines: [`Pushed ${String(pushed.length)} encrypted capsule(s) to ${relayUrl}`],
            };
          }

          const pulled = await Effect.runPromise(node.pullFromRelay(transport));
          const snapshot = await Effect.runPromise(node.getMergedSnapshot());
          return {
            ok: true,
            data: {
              relayId,
              relayUrl,
              received: pulled.received,
              mergedCount: pulled.mergedCount,
              snapshot,
            },
            lines: [
              `Pulled ${String(pulled.received.length)} encrypted capsule(s) from ${relayUrl} (merged=${String(pulled.mergedCount)})`,
            ],
          };
        }
        default:
          return {
            ok: false,
            message: `Unknown sync action "${action}". Use identity, status, authorize-device, revoke-device, seal, push, pull, sync-once, or relay.`,
            exitCode: 2,
          };
      }
    });
  },
});
