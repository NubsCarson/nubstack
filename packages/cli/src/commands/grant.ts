import { ALL_STANDARD_SOURCES, DEV_AND_FILE_SOURCES, Dispatch, Policy } from "@nubstack/core";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, splitCsv, withVaultStore } from "../vault-context.ts";

function presetSpaces(preset: string): readonly Policy.PolicySpace[] {
  if (preset === "personal" || preset === "full") {
    return ["SpacePersonalComms", "SpaceDev", "SpaceFiles", "SpaceNotes"];
  }
  return ["SpaceDev", "SpaceFiles", "SpaceNotes"];
}

function presetSources(preset: string): readonly string[] {
  if (preset === "personal" || preset === "full") {
    return [...ALL_STANDARD_SOURCES];
  }
  return [...DEV_AND_FILE_SOURCES];
}

export const grantCommand = defineCommand({
  name: "grant",
  summary: "Manage zero-trust agent capability grants (list, create, request, approve, activate, revoke, revoke-all)",
  usage: "nubstack grant <list|create|request|approve|activate|revoke|revoke-all> [options] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    id: { kind: "string", description: "Grant ID" },
    actor: { kind: "string", description: "Agent actor ID (e.g. codex-local, chatgpt-iphone)" },
    preset: { kind: "string", description: "Scope preset: dev or personal" },
    spaces: { kind: "string", description: "Allowed PolicySpace CSV override" },
    sources: { kind: "string", description: "Allowed source IDs CSV override" },
    runners: { kind: "string", description: "Allowed Dispatch runner IDs CSV" },
    trusted: { kind: "boolean", description: "Mark agent as trusted under OpenVault" },
    dispatch: { kind: "boolean", description: "Enable cross-device dispatch for this grant" },
    ttl: { kind: "string", description: "Grant TTL in ticks/seconds (default 86400)" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "list").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withVaultStore(dataDir, async (store) => {
      switch (action) {
        case "list": {
          const policy = await Effect.runPromise(store.policyMachine.get());
          const dispatch = await Effect.runPromise(store.dispatchMachine.get());
          return {
            ok: true,
            data: {
              posture: policy.posture,
              clock: policy.clock,
              grants: policy.grants,
              dispatchGrants: dispatch.grants,
            },
            lines: policy.grants.map(
              (g) => `  ${g.grantId}  actor:${g.actorId}  status:${g.status}  spaces:${g.allowedSpaces.join(",")}`,
            ),
          };
        }
        case "create":
        case "request": {
          const grantId = flags.id ?? `grant-${String(Date.now())}`;
          const actorId = flags.actor ?? "local-agent";
          const preset = (flags.preset ?? "dev").toLowerCase();
          const spacesRaw = splitCsv(flags.spaces) as readonly Policy.PolicySpace[];
          const sourcesRaw = splitCsv(flags.sources);
          const spaces = spacesRaw.length > 0 ? spacesRaw : presetSpaces(preset);
          const sources = sourcesRaw.length > 0 ? sourcesRaw : presetSources(preset);
          const maxSensitivity: Policy.Sensitivity = preset === "personal" || preset === "full"
            ? "PersonalLevel"
            : "StandardLevel";
          const policyState = await Effect.runPromise(store.policyMachine.get());
          const ttl = flags.ttl ? Math.max(10, Number.parseInt(flags.ttl, 10) || 86400) : 86400;

          await Effect.runPromise(
            store.policyMachine.send({
              type: "requestGrant",
              grantId,
              actorId,
              trustedAgent: flags.trusted || preset === "personal" || preset === "full",
              allowedSpaces: [...spaces],
              allowedSources: [...sources],
              maxSensitivity,
              restrictedElevated: false,
              expiresAt: policyState.clock + ttl,
            }),
          );

          if (action === "create") {
            await Effect.runPromise(store.policyMachine.send({ type: "approveGrant", grantId }));
            await Effect.runPromise(store.policyMachine.send({ type: "activateGrant", grantId }));
            const dispatchState = await Effect.runPromise(store.dispatchMachine.get());
            if ((flags.dispatch || preset === "personal" || preset === "full") && !dispatchState.grantIds.includes(grantId)) {
              const allowedRunners = splitCsv(flags.runners);
              await Effect.runPromise(
                store.dispatchMachine.send({
                  type: "registerDispatchGrant",
                  grantId,
                  trusted: flags.trusted || preset === "personal" || preset === "full",
                  dispatchEnabled: true,
                  allowedRunners: allowedRunners.length > 0 ? [...allowedRunners] : [...dispatchState.runnerIds],
                }),
              );
            }
          }

          const updated = await Effect.runPromise(store.policyMachine.get());
          const grant = Policy.findGrant(updated.grants, grantId);
          return {
            ok: true,
            data: { grant },
            lines: [`${action === "create" ? "Activated" : "Requested"} grant ${grant.grantId} for ${grant.actorId} (${grant.status})`],
          };
        }
        case "approve": {
          const grantId = flags.id ?? positionals[1];
          if (!grantId) {
            return { ok: false, message: "Provide --id <grantId>", exitCode: 2 };
          }
          const next = await Effect.runPromise(store.policyMachine.send({ type: "approveGrant", grantId }));
          return { ok: true, data: { grant: Policy.findGrant(next.grants, grantId) }, lines: [`Approved grant ${grantId}`] };
        }
        case "activate": {
          const grantId = flags.id ?? positionals[1];
          if (!grantId) {
            return { ok: false, message: "Provide --id <grantId>", exitCode: 2 };
          }
          const next = await Effect.runPromise(store.policyMachine.send({ type: "activateGrant", grantId }));
          return { ok: true, data: { grant: Policy.findGrant(next.grants, grantId) }, lines: [`Activated grant ${grantId}`] };
        }
        case "revoke": {
          const grantId = flags.id ?? positionals[1];
          if (!grantId) {
            return { ok: false, message: "Provide --id <grantId>", exitCode: 2 };
          }
          const nextPolicy = await Effect.runPromise(store.policyMachine.send({ type: "revokeGrant", grantId }));
          const curDispatch = await Effect.runPromise(store.dispatchMachine.get());
          if (Dispatch.canRevokeDispatchGrant(curDispatch, grantId)) {
            await Effect.runPromise(store.dispatchMachine.send({ type: "revokeDispatchGrant", grantId }));
          }
          return {
            ok: true,
            data: { grant: Policy.findGrant(nextPolicy.grants, grantId) },
            lines: [`Revoked grant ${grantId}`],
          };
        }
        case "revoke-all": {
          const current = await Effect.runPromise(store.policyMachine.get());
          const revokedIds: string[] = [];
          for (const g of current.grants) {
            if (Policy.canRevokeGrant(await Effect.runPromise(store.policyMachine.get()), g.grantId)) {
              await Effect.runPromise(store.policyMachine.send({ type: "revokeGrant", grantId: g.grantId }));
              revokedIds.push(g.grantId);
            }
          }
          const curDispatch = await Effect.runPromise(store.dispatchMachine.get());
          for (const dg of curDispatch.grants) {
            if (Dispatch.canRevokeDispatchGrant(await Effect.runPromise(store.dispatchMachine.get()), dg.grantId)) {
              await Effect.runPromise(store.dispatchMachine.send({ type: "revokeDispatchGrant", grantId: dg.grantId }));
            }
          }
          return {
            ok: true,
            data: { revokedCount: revokedIds.length, revokedIds },
            lines: [`Kill switch revoked ${String(revokedIds.length)} grant(s)`],
          };
        }
        default:
          return {
            ok: false,
            message: `Unknown grant action "${action}". Use list, create, request, approve, activate, revoke, or revoke-all.`,
            exitCode: 2,
          };
      }
    });
  },
});
