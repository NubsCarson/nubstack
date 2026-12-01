#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { commands, runCli } from "./index.ts";

function resolveCliRoot(dir: string): string {
  const parent = path.resolve(dir, "..");
  if (fs.existsSync(path.join(parent, "SKILL.md"))) {
    return parent;
  }
  return path.resolve(dir, "../../..");
}

const rootDir = resolveCliRoot(import.meta.dirname);

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  commands,
  rootDir,
  cwd: process.cwd(),
  io: {
    writeOut: (text) => {
      process.stdout.write(text);
    },
    writeErr: (text) => {
      process.stderr.write(text);
    },
  },
});
