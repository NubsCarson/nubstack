import { ALL_STANDARD_SOURCES, CoreSpec, slugify } from "@nubstack/core";
import { generateMasterKey } from "@nubstack/storage";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import {
  ensureNodeIdentity,
  mapCliPlatform,
  parseVaultPosture,
  resolveDataDir,
  withVaultStore,
  writeNodeMetadata,
  writePersistedMasterKey,
} from "../vault-context.ts";

export const initCommand = defineCommand({
  name: "init",
  summary: "Initialize a local Nub Stack personal NAS vault, DID identity, and security posture",
  usage: "pnpm cli init [--data-dir <dir>] [--posture <OpenVault|Compartments|Paranoid>] [--master-key <hex>] [--device-name <name>] [--platform <mac|linux|windows|vps|pi|phone>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory (default ~/.nubstack)" },
    posture: { kind: "string", description: "Initial security posture: OpenVault, Compartments, or Paranoid" },
    "master-key": { kind: "string", description: "Optional 64-hex AES-256-GCM master key for at-rest encryption" },
    "device-name": { kind: "string", description: "Human-friendly device name" },
    platform: { kind: "string", description: "Device platform: mac, linux, windows, vps, pi, or phone" },
    "vault-id": { kind: "string", description: "Stable vault identifier for multi-device sync" },
  },
  run: async ({ flags }, ctx) => {
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const requestedPosture = flags.posture ? parseVaultPosture(flags.posture) : "Compartments";
    if (!requestedPosture) {
      return {
        ok: false,
        message: `Invalid posture "${flags.posture ?? ""}". Use OpenVault, Compartments, or Paranoid.`,
        exitCode: 2,
      };
    }
    const platform = mapCliPlatform(flags.platform);
    const meta = await ensureNodeIdentity(dataDir, platform, flags["device-name"], flags["vault-id"]);
    const masterKeyHex =
      flags["master-key"] ?? (requestedPosture === "Paranoid" ? await Effect.runPromise(generateMasterKey()) : undefined);

    const summary = await withVaultStore(
      dataDir,
      async (store) => {
        let masterKeyConfigured = false;
        if (masterKeyHex !== undefined) {
          const keyId = `mk-${slugify(meta.deviceName)}`;
          const configured = await Effect.runPromise(store.configureMasterKey(keyId, masterKeyHex));
          writePersistedMasterKey(dataDir, configured.masterKeyHex);
          writeNodeMetadata(dataDir, { ...meta, masterKeyId: keyId });
          masterKeyConfigured = true;
        }

        const currentPolicy = await Effect.runPromise(store.policyMachine.get());
        if (currentPolicy.posture !== requestedPosture) {
          await Effect.runPromise(store.policyMachine.send({ type: "setPosture", nextPosture: requestedPosture }));
        }
        const targetDispatchPosture = CoreSpec.dispatchPostureOf(requestedPosture);
        const currentDispatch = await Effect.runPromise(store.dispatchMachine.get());
        if (currentDispatch.posture !== targetDispatchPosture) {
          await Effect.runPromise(
            store.dispatchMachine.send({ type: "setDispatchPosture", nextPosture: targetDispatchPosture }),
          );
        }

        const syncState = await Effect.runPromise(store.syncMachine.get());
        if (!syncState.deviceDids.includes(meta.identity.did)) {
          await Effect.runPromise(
            store.syncMachine.send({
              type: "authorizeDevice",
              deviceDid: meta.identity.did,
              platform: meta.platform,
            }),
          );
        }

        const policyAfter = await Effect.runPromise(store.policyMachine.get());
        if (!policyAfter.grantIds.includes("grant-local-owner")) {
          await Effect.runPromise(
            store.policyMachine.send({
              type: "requestGrant",
              grantId: "grant-local-owner",
              actorId: "local-owner",
              trustedAgent: true,
              allowedSpaces: ["SpacePersonalComms", "SpaceDev", "SpaceFiles", "SpaceNotes"],
              allowedSources: [...ALL_STANDARD_SOURCES],
              maxSensitivity: "PersonalLevel",
              restrictedElevated: false,
              expiresAt: policyAfter.clock + 86400 * 365,
            }),
          );
          await Effect.runPromise(store.policyMachine.send({ type: "approveGrant", grantId: "grant-local-owner" }));
          await Effect.runPromise(store.policyMachine.send({ type: "activateGrant", grantId: "grant-local-owner" }));
        }

        const dispatchAfter = await Effect.runPromise(store.dispatchMachine.get());
        if (!dispatchAfter.grantIds.includes("grant-local-owner")) {
          await Effect.runPromise(
            store.dispatchMachine.send({
              type: "registerDispatchGrant",
              grantId: "grant-local-owner",
              trusted: true,
              dispatchEnabled: true,
              allowedRunners: dispatchAfter.runnerIds,
            }),
          );
        }

        const mirrorEntries = await Effect.runPromise(store.syncMarkdownMirror());
        const stats = await Effect.runPromise(store.stats());
        return {
          dataDir,
          vaultId: meta.vaultId,
          deviceDid: meta.identity.did,
          platform: meta.platform,
          posture: stats.posture,
          encryptionAtRest: stats.encryptionAtRest,
          masterKeyConfigured,
          defaultGrantId: "grant-local-owner",
          mirrorFiles: mirrorEntries.length,
          schemaVersion: stats.schemaVersion,
        };
      },
      masterKeyHex,
    );

    return {
      ok: true,
      data: summary,
      lines: [
        `Initialized Nub Stack vault at ${summary.dataDir}`,
        `  vaultId: ${summary.vaultId}`,
        `  deviceDid: ${summary.deviceDid}`,
        `  posture: ${summary.posture} (encryptionAtRest: ${String(summary.encryptionAtRest)})`,
        `  defaultGrant: ${summary.defaultGrantId}`,
      ],
    };
  },
});
