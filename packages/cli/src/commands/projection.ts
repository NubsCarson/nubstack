import { Projection } from "@nubstack/core";
import {
  attestProjectionPayload,
  hashProjectionPayload,
  makeStorageVaultBackend,
  type ProjectionPayload,
} from "@nubstack/mcp";
import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, splitCsv, withVaultStore } from "../vault-context.ts";

export const projectionCommand = defineCommand({
  name: "projection",
  summary: "Consented External App Projection Gate for The Network (list, draft, preview, approve, dispatch, revoke)",
  usage: "nubstack projection <list|draft|preview|approve|dispatch|revoke> [options] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    id: { kind: "string", description: "Capsule ID" },
    app: { kind: "string", description: "Target external app (default the-network)" },
    kind: { kind: "string", description: "Capsule kind: MatchProfile, Availability, or RedLines" },
    summary: { kind: "string", description: "PII-scrubbed capsule summary" },
    topics: { kind: "string", description: "Comma-separated topics" },
    city: { kind: "string", description: "Optional city/region" },
    hash: { kind: "string", description: "Exact contentHash for human approval" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "list").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withVaultStore(dataDir, async (store) => {
      const backend = await Effect.runPromise(makeStorageVaultBackend(store));
      switch (action) {
        case "list": {
          const state = await Effect.runPromise(store.projectionMachine.get());
          return {
            ok: true,
            data: { capsules: state.capsules, dispatchedReceipts: state.dispatchedReceipts },
            lines: state.capsules.map(
              (c) => `  ${c.capsuleId}  ${c.targetApp}  ${c.kind}  ${c.status}  hash:${c.contentHash.slice(0, 12)}`,
            ),
          };
        }
        case "draft": {
          const capsuleId = flags.id ?? `cap-${String(Date.now())}`;
          const targetApp = flags.app ?? "the-network";
          const kind = (flags.kind ?? "MatchProfile") as Projection.CapsuleKind;
          const summary = flags.summary ?? positionals.slice(1).join(" ").trim();
          if (summary.length === 0) {
            return { ok: false, message: "Provide --summary <text>", exitCode: 2 };
          }
          const topics = splitCsv(flags.topics);
          const payload: ProjectionPayload = {
            summary,
            ...(topics.length > 0 ? { topics } : {}),
            ...(flags.city ? { cityRegion: flags.city } : {}),
          };
          const scrub = attestProjectionPayload(payload);
          const contentHash = hashProjectionPayload(targetApp, kind, payload);
          const current = await Effect.runPromise(store.projectionMachine.get());
          const next = current.capsuleIds.includes(capsuleId)
            ? await Effect.runPromise(
                store.projectionMachine.send({
                  type: "editDraft",
                  capsuleId,
                  newContentHash: contentHash,
                  scrub,
                }),
              )
            : await Effect.runPromise(
                store.projectionMachine.send({
                  type: "draftCapsule",
                  capsuleId,
                  targetApp,
                  kind,
                  contentHash,
                  scrub,
                }),
              );
          await Effect.runPromise(
            backend.saveProjectionDraft({
              capsuleId,
              targetApp,
              kind,
              payload,
              contentHash,
              updatedAt: new Date().toISOString(),
            }),
          );
          const capsule = Projection.findCapsule(next.capsules, capsuleId);
          return {
            ok: true,
            data: { capsule, payload },
            lines: [`Drafted ${capsule.capsuleId} (${capsule.kind}) hash=${capsule.contentHash} — awaiting human approval`],
          };
        }
        case "preview": {
          const capsuleId = flags.id ?? positionals[1];
          if (!capsuleId) {
            return { ok: false, message: "Provide --id <capsuleId>", exitCode: 2 };
          }
          const state = await Effect.runPromise(store.projectionMachine.get());
          if (!state.capsuleIds.includes(capsuleId)) {
            return { ok: false, message: `Capsule "${capsuleId}" not found`, exitCode: 1 };
          }
          const capsule = Projection.findCapsule(state.capsules, capsuleId);
          const draft = await Effect.runPromise(backend.getProjectionDraft(capsuleId));
          return {
            ok: true,
            data: { capsule, payload: draft?.payload },
            lines: [`${capsule.capsuleId} [${capsule.status}] hash=${capsule.contentHash}`],
          };
        }
        case "approve": {
          const capsuleId = flags.id ?? positionals[1];
          const previewedHash = flags.hash;
          if (!capsuleId || !previewedHash) {
            return { ok: false, message: "Provide --id <capsuleId> --hash <exactContentHash>", exitCode: 2 };
          }
          const next = await Effect.runPromise(
            store.projectionMachine.send({ type: "approveCapsule", capsuleId, previewedHash }),
          );
          const capsule = Projection.findCapsule(next.capsules, capsuleId);
          return {
            ok: true,
            data: { capsule },
            lines: [`Approved capsule ${capsule.capsuleId} for exact hash ${capsule.approvedHash}`],
          };
        }
        case "dispatch": {
          const capsuleId = flags.id ?? positionals[1];
          if (!capsuleId) {
            return { ok: false, message: "Provide --id <capsuleId>", exitCode: 2 };
          }
          const next = await Effect.runPromise(store.projectionMachine.send({ type: "dispatchCapsule", capsuleId }));
          const capsule = Projection.findCapsule(next.capsules, capsuleId);
          const receipt = next.dispatchedReceipts.find((r) => r.capsuleId === capsuleId);
          return {
            ok: true,
            data: { capsule, receipt },
            lines: [`Dispatched capsule ${capsule.capsuleId} to ${capsule.targetApp} (count=${String(capsule.dispatchCount)})`],
          };
        }
        case "revoke": {
          const capsuleId = flags.id ?? positionals[1];
          if (!capsuleId) {
            return { ok: false, message: "Provide --id <capsuleId>", exitCode: 2 };
          }
          const next = await Effect.runPromise(store.projectionMachine.send({ type: "revokeCapsule", capsuleId }));
          const capsule = Projection.findCapsule(next.capsules, capsuleId);
          return {
            ok: true,
            data: { capsule },
            lines: [`Revoked capsule ${capsule.capsuleId}`],
          };
        }
        default:
          return {
            ok: false,
            message: `Unknown projection action "${action}". Use list, draft, preview, approve, dispatch, or revoke.`,
            exitCode: 2,
          };
      }
    });
  },
});
