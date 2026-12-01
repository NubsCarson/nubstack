import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { build } from "vite";

const rootDir = path.resolve(import.meta.dirname, "../../..");
const outDir = path.join(rootDir, "dist/npm-nubstack");
const consoleDistDir = path.join(rootDir, "apps/console/dist");
const skillSrc = path.join(rootDir, "skills/nubstack/SKILL.md");
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")) as {
  readonly version: string;
};

const RUNTIME_DEPS: Readonly<Record<string, string>> = {
  "@modelcontextprotocol/sdk": "^1.32.2",
  ajv: "^8.20.0",
  effect: "4.1.1",
  "vibelang-runtime": "0.0.13",
};

const EXTERNAL_PREFIXES = [
  ...Object.keys(RUNTIME_DEPS),
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`),
];

function isExternal(id: string): boolean {
  if (id.startsWith("node:")) return true;
  return EXTERNAL_PREFIXES.some((prefix) => id === prefix || id.startsWith(`${prefix}/`));
}

if (!fs.existsSync(path.join(consoleDistDir, "index.html"))) {
  throw new Error("apps/console/dist is missing — run `pnpm build` before `pnpm pack:npm`.");
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "dist"), { recursive: true });

await build({
  root: rootDir,
  logLevel: "warn",
  resolve: {
    conditions: ["node", "import", "default"],
  },
  ssr: {
    noExternal: [/^@nubstack\//],
  },
  build: {
    outDir: path.join(outDir, "dist"),
    emptyOutDir: true,
    target: "node22",
    ssr: path.join(rootDir, "packages/cli/src/main.ts"),
    minify: false,
    rolldownOptions: {
      external: isExternal,
      output: {
        format: "esm",
        entryFileNames: "cli.mjs",
      },
    },
  },
});

const cliPath = path.join(outDir, "dist/cli.mjs");
const rawCli = fs.readFileSync(cliPath, "utf8").replace(/^#!.*\n/, "");
fs.writeFileSync(cliPath, `#!/usr/bin/env node\n${rawCli}`, "utf8");
fs.chmodSync(cliPath, 0o755);

fs.cpSync(consoleDistDir, path.join(outDir, "console"), {
  recursive: true,
  filter: (src) => path.basename(src) !== "demo.mp4",
});
fs.copyFileSync(skillSrc, path.join(outDir, "SKILL.md"));
fs.copyFileSync(path.join(rootDir, "README.md"), path.join(outDir, "README.md"));
fs.copyFileSync(path.join(rootDir, "LICENSE"), path.join(outDir, "LICENSE"));

const publishManifest = {
  name: "@nubstack/cli",
  version: rootPkg.version,
  description:
    "100% MIT local-first personal NAS & unified AI-agent memory hub (Node 26 SQLite FTS5, OAuth 2.1 MCP, E2EE sync, 313/313 Dafny proofs).",
  license: "MIT",
  type: "module",
  homepage: "https://nubstack.dev",
  repository: {
    type: "git",
    url: "git+https://github.com/NubsCarson/nubstack.git",
  },
  bugs: {
    url: "https://github.com/NubsCarson/nubstack/issues",
  },
  keywords: [
    "nubstack",
    "mcp",
    "ai-agents",
    "local-first",
    "sqlite",
    "personal-nas",
    "oauth2",
    "e2ee",
    "memory",
    "elizaos",
  ],
  engines: {
    node: ">=26",
  },
  bin: {
    nubstack: "dist/cli.mjs",
  },
  publishConfig: {
    access: "public",
  },
  files: ["dist", "console", "SKILL.md", "README.md", "LICENSE"],
  dependencies: RUNTIME_DEPS,
};

fs.writeFileSync(path.join(outDir, "package.json"), `${JSON.stringify(publishManifest, null, 2)}\n`, "utf8");

const cliSizeKb = (fs.statSync(cliPath).size / 1024).toFixed(1);
process.stdout.write(`Built standalone npm package at ${outDir}\n`);
process.stdout.write(`  dist/cli.mjs: ${cliSizeKb} KB\n`);
process.stdout.write(`  console/:     ${fs.readdirSync(path.join(outDir, "console")).join(", ")}\n`);
process.stdout.write(`  SKILL.md:     bundled\n`);
