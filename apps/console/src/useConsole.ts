import { Effect, Stream, SubscriptionRef, type ManagedRuntime } from "effect";
import { Dispatch, Policy, Projection, Vault } from "@nubstack/core";
import { useMemo, useSyncExternalStore } from "react";
import {
  advanceDispatchTask,
  approveAndDispatchCapsule,
  approveDispatchTask,
  approveGrantWithPreset,
  cancelDispatchTask,
  configureLocalMasterKey,
  ConsoleMetaStore,
  createConsoleRuntime,
  dropFileToVault,
  editProjectionCapsule,
  enqueueDispatchTask,
  issueCustomGrant,
  linkPersonIdentity,
  mergeDuplicatePerson,
  readSnapshot,
  revokeProjectionCapsule,
  revokeSingleGrant,
  runAuditedVaultQuery,
  storeIsolatedCredential,
  switchVaultPosture,
  toggleDispatchRunner,
  triggerKillSwitch,
  type ConsoleServices,
  type ConsoleSnapshot,
  type CustomGrantSpec,
  type DropFileInput,
  type EnqueueTaskInput,
  type GrantPresetId,
} from "./runtime.vibe";

type ConsoleRuntime = ManagedRuntime.ManagedRuntime<ConsoleServices, never>;

interface ConsoleStore {
  readonly get: () => ConsoleSnapshot;
  readonly publish: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

const stores = new WeakMap<ConsoleRuntime, ConsoleStore>();

function storeFor(runtime: ConsoleRuntime): ConsoleStore {
  const existing = stores.get(runtime);
  if (existing) return existing;

  let current = runtime.runSync(readSnapshot());
  const listeners = new Set<() => void>();
  let active: object | undefined;
  let stop: (() => void) | undefined;

  const publish = () => {
    const next = runtime.runSync(readSnapshot());
    if (
      Object.is(current.policy, next.policy) &&
      Object.is(current.vault, next.vault) &&
      Object.is(current.dispatch, next.dispatch) &&
      Object.is(current.projection, next.projection) &&
      Object.is(current.metadata, next.metadata)
    ) {
      return;
    }
    current = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const store: ConsoleStore = {
    get: () => current,
    publish,
    subscribe: (listener) => {
      listeners.add(listener);
      if (!active) {
        const token = {};
        active = token;
        const watchProgram = Effect.gen(function* () {
          const policyMachine = yield* Policy.Machine;
          const vaultMachine = yield* Vault.Machine;
          const dispatchMachine = yield* Dispatch.Machine;
          const projectionMachine = yield* Projection.Machine;
          const metaStore = yield* ConsoleMetaStore;
          const merged = Stream.mergeAll(
            [
              Stream.map(policyMachine.changes, () => undefined),
              Stream.map(vaultMachine.changes, () => undefined),
              Stream.map(dispatchMachine.changes, () => undefined),
              Stream.map(projectionMachine.changes, () => undefined),
              Stream.map(SubscriptionRef.changes(metaStore.ref), () => undefined),
            ],
            { concurrency: "unbounded" },
          );
          yield* Stream.runForEach(merged, () =>
            Effect.sync(() => {
              if (active === token) publish();
            }),
          );
        });
        const fiber = runtime.runFork(watchProgram);
        stop = () => {
          fiber.interruptUnsafe();
        };
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          active = undefined;
          stop?.();
          stop = undefined;
        }
      };
    },
  };

  stores.set(runtime, store);
  return store;
}

export const defaultConsoleRuntime: ConsoleRuntime = createConsoleRuntime();

export interface ConsoleActions {
  readonly setPosture: (nextPosture: Policy.VaultPosture) => void;
  readonly approveGrant: (grantId: string, preset: GrantPresetId) => void;
  readonly issueGrant: (spec: CustomGrantSpec) => void;
  readonly revokeGrant: (grantId: string) => void;
  readonly killSwitch: () => void;
  readonly storeCredential: (credId: string, provider: string, secretToken: string) => void;
  readonly configureMasterKey: (keyId: string, secretKey: string) => void;
  readonly runQuery: (grantId: string, queryText: string, humanConfirmed: boolean) => void;
  readonly dropFile: (input: DropFileInput) => void;
  readonly mergePerson: (sourcePersonId: string, targetPersonId: string) => void;
  readonly linkIdentity: (personId: string, namespace: string, handle: string) => void;
  readonly setRunnerEnabled: (runnerId: string, isEnabled: boolean) => void;
  readonly enqueueTask: (input: EnqueueTaskInput) => void;
  readonly approveTask: (taskId: string) => void;
  readonly advanceTask: (taskId: string) => void;
  readonly cancelTask: (taskId: string) => void;
  readonly editCapsule: (capsuleId: string, nextPayloadJson: string) => void;
  readonly approveAndDispatch: (capsuleId: string) => void;
  readonly revokeCapsule: (capsuleId: string) => void;
}

export function useConsole(runtime: ConsoleRuntime = defaultConsoleRuntime): {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
} {
  const store = storeFor(runtime);
  const snapshot = useSyncExternalStore(store.subscribe, store.get, store.get);

  const actions = useMemo<ConsoleActions>(() => {
    const dispatchEffect = (program: Effect.Effect<ConsoleSnapshot, never, ConsoleServices>) => {
      runtime.runSync(program);
      store.publish();
    };

    return {
      setPosture: (nextPosture) => dispatchEffect(switchVaultPosture(nextPosture)),
      approveGrant: (grantId, preset) => dispatchEffect(approveGrantWithPreset(grantId, preset)),
      issueGrant: (spec) => dispatchEffect(issueCustomGrant(spec)),
      revokeGrant: (grantId) => dispatchEffect(revokeSingleGrant(grantId)),
      killSwitch: () => dispatchEffect(triggerKillSwitch()),
      storeCredential: (credId, provider, secretToken) =>
        dispatchEffect(storeIsolatedCredential(credId, provider, secretToken)),
      configureMasterKey: (keyId, secretKey) => dispatchEffect(configureLocalMasterKey(keyId, secretKey)),
      runQuery: (grantId, queryText, humanConfirmed) =>
        dispatchEffect(runAuditedVaultQuery(grantId, queryText, humanConfirmed)),
      dropFile: (input) => dispatchEffect(dropFileToVault(input)),
      mergePerson: (sourcePersonId, targetPersonId) =>
        dispatchEffect(mergeDuplicatePerson(sourcePersonId, targetPersonId)),
      linkIdentity: (personId, namespace, handle) =>
        dispatchEffect(linkPersonIdentity(personId, namespace, handle)),
      setRunnerEnabled: (runnerId, isEnabled) => dispatchEffect(toggleDispatchRunner(runnerId, isEnabled)),
      enqueueTask: (input) => dispatchEffect(enqueueDispatchTask(input)),
      approveTask: (taskId) => dispatchEffect(approveDispatchTask(taskId)),
      advanceTask: (taskId) => dispatchEffect(advanceDispatchTask(taskId)),
      cancelTask: (taskId) => dispatchEffect(cancelDispatchTask(taskId)),
      editCapsule: (capsuleId, nextPayloadJson) => dispatchEffect(editProjectionCapsule(capsuleId, nextPayloadJson)),
      approveAndDispatch: (capsuleId) => dispatchEffect(approveAndDispatchCapsule(capsuleId)),
      revokeCapsule: (capsuleId) => dispatchEffect(revokeProjectionCapsule(capsuleId)),
    };
  }, [runtime, store]);

  return { snapshot, actions };
}
