import fs from "node:fs";
import path from "node:path";
import { tryParseJsonRecord } from "@nubstack/mcp";
import type { RemoteAccessReadiness } from "@nubstack/core";
import { Effect } from "effect";
import { probeRemoteAccess } from "../remote-probe.ts";
import { defineCommand } from "../runner.ts";
import { readPublicNodeMetadata, resolveDataDir, withVaultStore } from "../vault-context.ts";

interface PackageSummary {
  readonly name: string;
  readonly path: string;
  readonly scripts: readonly string[];
  readonly hasGen: boolean;
}

interface VaultStatusSummary {
  readonly dataDir: string;
  readonly initialized: boolean;
  readonly vaultId?: string;
  readonly deviceDid?: string;
  readonly posture?: string;
  readonly encryptionAtRest?: boolean;
  readonly itemCount?: number;
  readonly blobCount?: number;
  readonly peopleCount?: number;
  readonly runnerCount?: number;
  readonly activeGrantCount?: number;
}

interface WorkspaceStatus {
  readonly project: string;
  readonly rootGen: boolean;
  readonly specs: readonly string[];
  readonly packages: readonly PackageSummary[];
  readonly vault?: VaultStatusSummary;
  readonly remote?: RemoteAccessReadiness;
}

function readJsonRecord(filePath: string): Readonly<Record<string, unknown>> | undefined {
  if (!fs.existsSync(filePath)) return undefined;
  return tryParseJsonRecord(fs.readFileSync(filePath, "utf8"));
}

function readScriptNames(manifest: Readonly<Record<string, unknown>>): readonly string[] {
  const scripts = manifest.scripts;
  if (typeof scripts !== "object" || scripts === null || Array.isArray(scripts)) return [];
  return Object.keys(scripts).sort();
}

function listSpecs(rootDir: string): readonly string[] {
  const specDir = path.join(rootDir, "spec");
  if (!fs.existsSync(specDir)) return [];
  return fs
    .globSync("**/*.md", { cwd: specDir })
    .map((rel) => `spec/${rel.split(path.sep).join("/")}`)
    .sort();
}

function listWorkspacePackages(rootDir: string): readonly PackageSummary[] {
  const results: PackageSummary[] = [];
  for (const container of ["apps", "packages"] as const) {
    const containerDir = path.join(rootDir, container);
    if (!fs.existsSync(containerDir)) continue;
    const entries = fs
      .readdirSync(containerDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const pkgDir = path.join(containerDir, entry.name);
      const manifest = readJsonRecord(path.join(pkgDir, "package.json"));
      if (!manifest) continue;
      const relPath = `${container}/${entry.name}`;
      const name = typeof manifest.name === "string" && manifest.name.length > 0 ? manifest.name : relPath;
      results.push({
        name,
        path: relPath,
        scripts: readScriptNames(manifest),
        hasGen: fs.existsSync(path.join(pkgDir, "gen")),
      });
    }
  }
  return results;
}

function formatStatus(status: WorkspaceStatus): readonly string[] {
  const nameWidth = Math.max(7, ...status.packages.map((pkg) => pkg.name.length)) + 2;
  const pathWidth = Math.max(4, ...status.packages.map((pkg) => pkg.path.length)) + 2;
  const lines = [
    `${status.project}  specs:${String(status.specs.length)}  packages:${String(status.packages.length)}  gen:${status.rootGen ? "present" : "absent"}`,
  ];
  for (const pkg of status.packages) {
    const scripts = pkg.scripts.length > 0 ? pkg.scripts.join(", ") : "-";
    lines.push(`  ${pkg.name.padEnd(nameWidth)}${pkg.path.padEnd(pathWidth)}[${scripts}]`);
  }
  if (status.vault) {
    lines.push(
      `vault: ${status.vault.dataDir} initialized:${String(status.vault.initialized)} posture:${status.vault.posture ?? "-"} items:${String(status.vault.itemCount ?? 0)} blobs:${String(status.vault.blobCount ?? 0)}`,
    );
  }
  if (status.remote) {
    lines.push(
      `remote: ${status.remote.readiness} phoneMcp:${status.remote.urls.recommendedMcpUrl} [${status.remote.urls.tier}] sleep:${status.remote.sleep.status}`,
    );
  }
  return lines;
}

export const statusCommand = defineCommand({
  name: "status",
  summary: "Inspect workspace packages, specs, generated outputs, and optional local vault state",
  usage: "nubstack status [--package <name|path>] [--data-dir <dir>] [--json]",
  flags: {
    package: {
      kind: "string",
      short: "p",
      description: "Filter to one workspace package by name or relative path",
    },
    "data-dir": {
      kind: "string",
      short: "d",
      description: "Inspect initialized nubstack vault status at this directory",
    },
  },
  run: async ({ flags }, ctx) => {
    const rootManifest = readJsonRecord(path.join(ctx.rootDir, "package.json"));
    const project = typeof rootManifest?.name === "string" ? rootManifest.name : path.basename(ctx.rootDir);
    const allPackages = listWorkspacePackages(ctx.rootDir);
    const packages = flags.package
      ? allPackages.filter((pkg) => pkg.name === flags.package || pkg.path === flags.package)
      : allPackages;

    if (flags.package && packages.length === 0) {
      const available = allPackages.map((pkg) => pkg.name).join(", ") || "none";
      return {
        ok: false,
        message: `Unknown workspace package "${flags.package}". Available: ${available}.`,
      };
    }

    let vault: VaultStatusSummary | undefined;
    let remote: RemoteAccessReadiness | undefined;
    if (flags["data-dir"] || allPackages.length === 0) {
      const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
      const dbExists = fs.existsSync(path.join(dataDir, "nubstack.db"));
      const meta = readPublicNodeMetadata(dataDir);
      remote = await probeRemoteAccess();
      if (!dbExists) {
        vault = { dataDir, initialized: false };
      } else {
        vault = await withVaultStore(dataDir, async (store) => {
          const stats = await Effect.runPromise(store.stats());
          const policy = await Effect.runPromise(store.policyMachine.get());
          const dispatch = await Effect.runPromise(store.dispatchMachine.get());
          return {
            dataDir,
            initialized: true,
            ...(meta?.vaultId ? { vaultId: meta.vaultId } : {}),
            ...(meta?.did ? { deviceDid: meta.did } : {}),
            posture: stats.posture,
            encryptionAtRest: stats.encryptionAtRest,
            itemCount: stats.itemCount,
            blobCount: stats.blobCount,
            peopleCount: stats.peopleCount,
            runnerCount: dispatch.runners.length,
            activeGrantCount: policy.grants.filter((g) => g.status === "GrantActive").length,
          };
        });
      }
    }

    const data: WorkspaceStatus = {
      project,
      rootGen: fs.existsSync(path.join(ctx.rootDir, "gen")),
      specs: listSpecs(ctx.rootDir),
      packages,
      ...(vault !== undefined ? { vault } : {}),
      ...(remote !== undefined ? { remote } : {}),
    };
    return { ok: true, data, lines: formatStatus(data) };
  },
});
