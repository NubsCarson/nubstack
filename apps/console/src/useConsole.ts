import { Effect, Stream, SubscriptionRef, type ManagedRuntime } from "effect";
import { Dispatch, Policy, Projection, Vault } from "@nubstack/core";
import { useMemo, useSyncExternalStore } from "react";
import {
  ConsoleMetaStore,
  createConsoleRuntime,
  dispatchConsoleAction,
  readSnapshot,
  type ConsoleActionRequest,
  type ConsoleSearchResult,
  type ConsoleServices,
  type ConsoleSnapshot,
  type CustomGrantSpec,
  type DropFileInput,
  type EnqueueTaskInput,
  type GrantPresetId,
} from "./runtime.vibe";

type ConsoleRuntime = ManagedRuntime.ManagedRuntime<ConsoleServices, never>;
type ConsoleConnectionState = "connecting" | "live" | "disconnected";

interface ConsoleStoreState {
  readonly snapshot: ConsoleSnapshot;
  readonly connectionState: ConsoleConnectionState;
  readonly searchResult: ConsoleSearchResult | null;
  readonly isSearching: boolean;
}

interface ConsoleStore {
  readonly get: () => ConsoleStoreState;
  readonly dispatch: (request: ConsoleActionRequest) => void;
  readonly searchVault: (query: string, source: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function isLiveConsoleSnapshot(value: unknown): value is ConsoleSnapshot {
  if (typeof value !== "object" || value === null) return false;
  return (
    "mode" in value &&
    value.mode === "live" &&
    "policy" in value &&
    "vault" in value &&
    "dispatch" in value &&
    "projection" in value &&
    "metadata" in value &&
    "version" in value
  );
}

function isConsoleSearchResult(value: unknown): value is ConsoleSearchResult {
  if (typeof value !== "object" || value === null) return false;
  return (
    "query" in value &&
    "source" in value &&
    "totalReturned" in value &&
    "vaultItems" in value &&
    "items" in value &&
    Array.isArray(value.vaultItems)
  );
}

function canProbeLiveDaemon(): boolean {
  if (typeof fetch !== "function" || typeof window === "undefined") return false;
  const protocol = window.location?.protocol;
  return protocol === "http:" || protocol === "https:";
}

const stores = new WeakMap<ConsoleRuntime, ConsoleStore>();

function storeFor(runtime: ConsoleRuntime): ConsoleStore {
  const existing = stores.get(runtime);
  if (existing) return existing;

  const probeEnabled = canProbeLiveDaemon();
  let state: ConsoleStoreState = {
    snapshot: runtime.runSync(readSnapshot()),
    connectionState: probeEnabled ? "connecting" : "disconnected",
    searchResult: null,
    isSearching: false,
  };
  let liveMode = false;
  let searchSeq = 0;
  const listeners = new Set<() => void>();
  let active: object | undefined;
  let stop: (() => void) | undefined;

  const emit = (next: ConsoleStoreState) => {
    if (
      state.connectionState === next.connectionState &&
      state.isSearching === next.isSearching &&
      Object.is(state.searchResult, next.searchResult) &&
      state.snapshot.mode === next.snapshot.mode &&
      state.snapshot.dataDir === next.snapshot.dataDir &&
      Object.is(state.snapshot.stats, next.snapshot.stats) &&
      Object.is(state.snapshot.remoteAccess, next.snapshot.remoteAccess) &&
      Object.is(state.snapshot.policy, next.snapshot.policy) &&
      Object.is(state.snapshot.vault, next.snapshot.vault) &&
      Object.is(state.snapshot.dispatch, next.snapshot.dispatch) &&
      Object.is(state.snapshot.projection, next.snapshot.projection) &&
      Object.is(state.snapshot.metadata, next.snapshot.metadata)
    ) {
      return;
    }
    state = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const publishLocal = () => {
    if (!liveMode) {
      emit({
        ...state,
        snapshot: runtime.runSync(readSnapshot()),
      });
    }
  };

  const dispatch = (request: ConsoleActionRequest) => {
    if (!liveMode) {
      runtime.runSync(dispatchConsoleAction(request));
      publishLocal();
      return;
    }
    runtime.runFork(
      Effect.tryPromise({
        try: async () => {
          const response = await fetch("/api/console/action", {
            method: "POST",
            headers: { "content-type": "application/json", "x-nubstack-console": "1" },
            body: JSON.stringify(request),
          });
          if (!response.ok) return null;
          return (await response.json()) as unknown;
        },
        catch: () => null,
      }).pipe(
        Effect.tap((payload) =>
          Effect.sync(() => {
            if (isLiveConsoleSnapshot(payload)) {
              emit({ ...state, snapshot: payload, connectionState: "live" });
            }
          }),
        ),
        Effect.ignore,
      ),
    );
  };

  const searchVault = (query: string, source: string) => {
    const cleanQuery = query.trim();
    const cleanSource = source.trim() || "all";
    searchSeq += 1;
    const mySeq = searchSeq;

    if (!liveMode || (cleanQuery === "" && cleanSource === "all")) {
      emit({ ...state, searchResult: null, isSearching: false });
      return;
    }

    emit({ ...state, isSearching: true });
    const params = new URLSearchParams();
    if (cleanQuery !== "") params.set("q", cleanQuery);
    if (cleanSource !== "all") params.set("source", cleanSource);
    params.set("limit", "60");

    runtime.runFork(
      Effect.tryPromise({
        try: async () => {
          const response = await fetch(`/api/console/search?${params.toString()}`, {
            headers: { accept: "application/json" },
          });
          if (!response.ok) return null;
          return (await response.json()) as unknown;
        },
        catch: () => null,
      }).pipe(
        Effect.tap((payload) =>
          Effect.sync(() => {
            if (mySeq !== searchSeq) return;
            if (isConsoleSearchResult(payload)) {
              emit({ ...state, searchResult: payload, isSearching: false });
            } else {
              emit({ ...state, isSearching: false });
            }
          }),
        ),
        Effect.ignore,
      ),
    );
  };

  const store: ConsoleStore = {
    get: () => state,
    dispatch,
    searchVault,
    subscribe: (listener) => {
      listeners.add(listener);
      if (!active) {
        const token = {};
        active = token;
        const watchProgram = Effect.gen(function* () {
          if (probeEnabled) {
            const probed = yield* Effect.tryPromise({
              try: async () => {
                const response = await fetch("/api/console/snapshot", {
                  headers: { accept: "application/json" },
                });
                if (!response.ok) return null;
                return (await response.json()) as unknown;
              },
              catch: () => null,
            }).pipe(Effect.orElseSucceed(() => null));
            if (active === token && isLiveConsoleSnapshot(probed)) {
              liveMode = true;
              emit({ ...state, snapshot: probed, connectionState: "live" });
              return;
            }
            if (active === token) {
              emit({ ...state, connectionState: "disconnected" });
            }
          }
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
              if (active === token) publishLocal();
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

const defaultConsoleRuntime: ConsoleRuntime = createConsoleRuntime();

export interface ConsoleActions {
  readonly setPosture: (nextPosture: Policy.VaultPosture) => void;
  readonly approveGrant: (grantId: string, preset: GrantPresetId) => void;
  readonly issueGrant: (spec: CustomGrantSpec) => void;
  readonly revokeGrant: (grantId: string) => void;
  readonly killSwitch: () => void;
  readonly storeCredential: (credId: string, provider: string, secretToken: string) => void;
  readonly configureMasterKey: (keyId: string, secretKey: string) => void;
  readonly runQuery: (grantId: string, queryText: string, humanConfirmed: boolean) => void;
  readonly searchVault: (queryText: string, source: string) => void;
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
  readonly refreshRemote: () => void;
}

export function useConsole(runtime: ConsoleRuntime = defaultConsoleRuntime): {
  readonly snapshot: ConsoleSnapshot;
  readonly connectionState: ConsoleConnectionState;
  readonly searchResult: ConsoleSearchResult | null;
  readonly isSearching: boolean;
  readonly actions: ConsoleActions;
} {
  const store = storeFor(runtime);
  const storeState = useSyncExternalStore(store.subscribe, store.get, store.get);

  const actions = useMemo<ConsoleActions>(
    () => ({
      setPosture: (nextPosture) => store.dispatch({ action: "setPosture", payload: { nextPosture } }),
      approveGrant: (grantId, preset) => store.dispatch({ action: "approveGrant", payload: { grantId, preset } }),
      issueGrant: (spec) => store.dispatch({ action: "issueGrant", payload: spec }),
      revokeGrant: (grantId) => store.dispatch({ action: "revokeGrant", payload: { grantId } }),
      killSwitch: () => store.dispatch({ action: "killSwitch" }),
      storeCredential: (credId, provider, secretToken) =>
        store.dispatch({ action: "storeCredential", payload: { credId, provider, secretToken } }),
      configureMasterKey: (keyId, secretKey) =>
        store.dispatch({ action: "configureMasterKey", payload: { keyId, secretKey } }),
      runQuery: (grantId, queryText, humanConfirmed) =>
        store.dispatch({ action: "runQuery", payload: { grantId, queryText, humanConfirmed } }),
      searchVault: store.searchVault,
      dropFile: (input) => store.dispatch({ action: "dropFile", payload: input }),
      mergePerson: (sourcePersonId, targetPersonId) =>
        store.dispatch({ action: "mergePerson", payload: { sourcePersonId, targetPersonId } }),
      linkIdentity: (personId, namespace, handle) =>
        store.dispatch({ action: "linkIdentity", payload: { personId, namespace, handle } }),
      setRunnerEnabled: (runnerId, isEnabled) =>
        store.dispatch({ action: "setRunnerEnabled", payload: { runnerId, isEnabled } }),
      enqueueTask: (input) => store.dispatch({ action: "enqueueTask", payload: input }),
      approveTask: (taskId) => store.dispatch({ action: "approveTask", payload: { taskId } }),
      advanceTask: (taskId) => store.dispatch({ action: "advanceTask", payload: { taskId } }),
      cancelTask: (taskId) => store.dispatch({ action: "cancelTask", payload: { taskId } }),
      editCapsule: (capsuleId, nextPayloadJson) =>
        store.dispatch({ action: "editCapsule", payload: { capsuleId, nextPayloadJson } }),
      approveAndDispatch: (capsuleId) => store.dispatch({ action: "approveAndDispatch", payload: { capsuleId } }),
      revokeCapsule: (capsuleId) => store.dispatch({ action: "revokeCapsule", payload: { capsuleId } }),
      refreshRemote: () => store.dispatch({ action: "refreshRemote" }),
    }),
    [store],
  );

  return {
    snapshot: storeState.snapshot,
    connectionState: storeState.connectionState,
    searchResult: storeState.searchResult,
    isSearching: storeState.isSearching,
    actions,
  };
}
