import { CoreSpec, Policy } from "@nubstack/core";
import { generateMasterKey } from "@nubstack/storage";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import {
  parseVaultPosture,
  readNodeMetadata,
  resolveDataDir,
  withVaultStore,
  writeNodeMetadata,
  writePersistedMasterKey,
} from "../vault-context.ts";

export const postureCommand = defineCommand({
  name: "posture",
  summary: "Inspect or change the 3-posture Security Dial (OpenVault / Compartments / Paranoid)",
  usage: "nubstack posture <get|set|configure-key> [OpenVault|Compartments|Paranoid] [--key-id <id>] [--master-key <hex>] [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    posture: { kind: "string", description: "Target posture (OpenVault, Compartments, Paranoid)" },
    "key-id": { kind: "string", description: "Master key identifier" },
    "master-key": { kind: "string", description: "Optional 64-hex AES-256-GCM master key" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "get").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withVaultStore(dataDir, async (store) => {
      switch (action) {
        case "get": {
          const policy = await Effect.runPromise(store.policyMachine.get());
          const dispatch = await Effect.runPromise(store.dispatchMachine.get());
          return {
            ok: true,
            data: {
              posture: policy.posture,
              dispatchPosture: dispatch.posture,
              encryptionAtRest: policy.encryptionAtRest,
              masterKeyId: policy.masterKeyId,
            },
            lines: [
              `posture: ${policy.posture} (dispatch: ${dispatch.posture}, encryptionAtRest: ${String(policy.encryptionAtRest)})`,
            ],
          };
        }
        case "configure-key": {
          const keyId = flags["key-id"] ?? `mk-${String(Date.now())}`;
          const masterKeyHex = flags["master-key"] ?? (await Effect.runPromise(generateMasterKey()));
          const configured = await Effect.runPromise(store.configureMasterKey(keyId, masterKeyHex));
          writePersistedMasterKey(dataDir, configured.masterKeyHex);
          const meta = readNodeMetadata(dataDir);
          if (meta) {
            writeNodeMetadata(dataDir, { ...meta, masterKeyId: configured.keyId });
          }
          return {
            ok: true,
            data: {
              keyId: configured.keyId,
              encryptionAtRest: true,
            },
            lines: [`Configured master key "${configured.keyId}" for AES-256-GCM at-rest encryption`],
          };
        }
        case "set": {
          const targetRaw = flags.posture ?? positionals[1];
          const nextPosture = parseVaultPosture(targetRaw);
          if (!nextPosture) {
            return {
              ok: false,
              message: `Invalid posture "${targetRaw ?? ""}". Use OpenVault, Compartments, or Paranoid.`,
              exitCode: 2,
            };
          }
          const currentPolicy = await Effect.runPromise(store.policyMachine.get());
          if (!Policy.canSetPosture(currentPolicy, nextPosture)) {
            return {
              ok: false,
              message: "Paranoid posture requires an active at-rest encryption master key. Run `nubstack posture configure-key` first.",
              exitCode: 1,
            };
          }
          const nextPolicyState = await Effect.runPromise(store.policyMachine.send({ type: "setPosture", nextPosture }));
          const nextDispatchPosture = CoreSpec.dispatchPostureOf(nextPosture);
          const currentDispatch = await Effect.runPromise(store.dispatchMachine.get());
          const nextDispatchState = currentDispatch.posture === nextDispatchPosture
            ? currentDispatch
            : await Effect.runPromise(
                store.dispatchMachine.send({ type: "setDispatchPosture", nextPosture: nextDispatchPosture }),
              );
          await Effect.runPromise(
            store.appendAudit({
              category: "policy",
              actorId: "local-cli",
              action: "setPosture",
              detail: { posture: nextPolicyState.posture },
            }),
          );
          return {
            ok: true,
            data: {
              posture: nextPolicyState.posture,
              dispatchPosture: nextDispatchState.posture,
              encryptionAtRest: nextPolicyState.encryptionAtRest,
              masterKeyId: nextPolicyState.masterKeyId,
            },
            lines: [`Posture set to ${nextPolicyState.posture} (dispatch: ${nextDispatchState.posture})`],
          };
        }
        default:
          return {
            ok: false,
            message: `Unknown posture action "${action}". Use get, set, or configure-key.`,
            exitCode: 2,
          };
      }
    });
  },
});
