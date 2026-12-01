import { Effect } from "effect";
import { defineCommand } from "../runner.ts";
import { resolveDataDir, withVaultStore } from "../vault-context.ts";

export const personCommand = defineCommand({
  name: "person",
  summary: "Inspect and manage the unified People Graph (list, add, link, merge, timeline)",
  usage: "nubstack person <list|add|link|merge|timeline> [options] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory" },
    id: { kind: "string", description: "Person ID" },
    name: { kind: "string", description: "Display name for add" },
    namespace: { kind: "string", description: "Identity namespace (imessage, discord, telegram, email)" },
    handle: { kind: "string", description: "Identity handle" },
    from: { kind: "string", description: "Source personId to retire during merge" },
    to: { kind: "string", description: "Target canonical personId during merge" },
    limit: { kind: "string", short: "l", description: "Max timeline items" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "list").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withVaultStore(dataDir, async (store) => {
      switch (action) {
        case "list": {
          const people = await Effect.runPromise(store.listPeople(false));
          return {
            ok: true,
            data: { people },
            lines: people.map(
              (p) => `  ${p.personId}  ${p.displayName}  identities:${String(p.identities.length)}`,
            ),
          };
        }
        case "add": {
          const personId = flags.id ?? positionals[1];
          const displayName = flags.name ?? personId;
          if (!personId || !displayName) {
            return { ok: false, message: "Provide --id <personId> [--name <displayName>]", exitCode: 2 };
          }
          const person = await Effect.runPromise(store.addPerson({ personId, displayName }));
          await Effect.runPromise(store.syncMarkdownMirror());
          return { ok: true, data: { person }, lines: [`Added person ${person.personId} (${person.displayName})`] };
        }
        case "link": {
          const personId = flags.id;
          const namespace = flags.namespace;
          const handle = flags.handle;
          if (!personId || !namespace || !handle) {
            return { ok: false, message: "Provide --id <personId> --namespace <ns> --handle <handle>", exitCode: 2 };
          }
          const person = await Effect.runPromise(store.linkIdentity({ personId, namespace, handle }));
          await Effect.runPromise(store.syncMarkdownMirror());
          return {
            ok: true,
            data: { person },
            lines: [`Linked ${namespace}:${handle} -> ${person.personId}`],
          };
        }
        case "merge": {
          const sourcePersonId = flags.from ?? positionals[1];
          const targetPersonId = flags.to ?? positionals[2];
          if (!sourcePersonId || !targetPersonId) {
            return { ok: false, message: "Provide --from <sourcePersonId> --to <targetPersonId>", exitCode: 2 };
          }
          const merged = await Effect.runPromise(store.mergePerson({ sourcePersonId, targetPersonId }));
          await Effect.runPromise(store.syncMarkdownMirror());
          return {
            ok: true,
            data: { merged, retiredPersonId: sourcePersonId },
            lines: [`Merged ${sourcePersonId} into ${merged.personId}`],
          };
        }
        case "timeline": {
          let personId: string | undefined = flags.id ?? positionals[1];
          if (!personId && flags.namespace && flags.handle) {
            const resolved = await Effect.runPromise(store.resolvePersonByIdentity(flags.namespace, flags.handle));
            personId = resolved?.personId;
          }
          if (!personId) {
            return { ok: false, message: "Provide --id <personId> or --namespace + --handle", exitCode: 2 };
          }
          const limit = flags.limit ? Number.parseInt(flags.limit, 10) || 50 : 50;
          const person = await Effect.runPromise(store.getPerson(personId));
          const items = await Effect.runPromise(store.getPersonTimeline(personId, limit));
          return {
            ok: true,
            data: { person, items },
            lines: [
              `Timeline for ${person?.displayName ?? personId}: ${String(items.length)} item(s)`,
              ...items.map((item) => `  [${item.sourceId}] ${item.title}`),
            ],
          };
        }
        default:
          return {
            ok: false,
            message: `Unknown person action "${action}". Use list, add, link, merge, or timeline.`,
            exitCode: 2,
          };
      }
    });
  },
});
