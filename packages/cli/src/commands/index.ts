import type { RegisteredCommand } from "../runner.ts";
import { auditCommand } from "./audit.ts";
import { daemonCommand } from "./daemon.ts";
import { dispatchCommand } from "./dispatch.ts";
import { fileCommand } from "./file.ts";
import { grantCommand } from "./grant.ts";
import { ingestCommand } from "./ingest.ts";
import { initCommand } from "./init.ts";
import { mcpCommand } from "./mcp.ts";
import { personCommand } from "./person.ts";
import { postureCommand } from "./posture.ts";
import { projectionCommand } from "./projection.ts";
import { remoteCommand } from "./remote.ts";
import { runnerCommand } from "./runner.ts";
import { searchCommand } from "./search.ts";
import { serveCommand } from "./serve.ts";
import { statusCommand } from "./status.ts";
import { syncCommand } from "./sync.ts";
import { tlsCommand } from "./tls.ts";

export const commands: readonly RegisteredCommand[] = [
  initCommand,
  statusCommand,
  serveCommand,
  mcpCommand,
  ingestCommand,
  searchCommand,
  personCommand,
  fileCommand,
  postureCommand,
  grantCommand,
  projectionCommand,
  dispatchCommand,
  runnerCommand,
  syncCommand,
  auditCommand,
  daemonCommand,
  tlsCommand,
  remoteCommand,
];
