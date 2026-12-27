---
name: nubstack
description: Connect to, operate, and query a local-first nubstack personal NAS and AI-agent memory hub via MCP or CLI while strictly respecting the Security Airgap.
---

# nubstack Agent Skill

nubstack is a 100% MIT-licensed, local-first personal NAS and unified AI-agent memory hub built on Node 26, `node:sqlite` (WAL + FTS5), content-addressed SHA-256 files, MIT end-to-end encrypted multi-relay sync, and formally verified [Vibestack `v0.7.2`](https://github.com/SlopDotCash/vibestack) specs (**313/313 Dafny obligations proved**).

You are acting as the user's frontend to their nubstack vault. Follow this skill to handle **everything end-to-end** — checking prerequisites, installing/building, asking the user 2 quick plain-English setup questions, starting the local daemon, wiring MCP into your own agent runtime, ingesting their sources, and only handing them a browser link when human approval or secret entry is required.

---

## 0. Agent-Driven Zero-Touch Onboarding (Start Here!)

When the user pastes this skill and asks you to set up or connect nubstack, **do all the heavy lifting yourself — never make the user run terminal commands manually**:

1. **Locate or install Node 26+ and pnpm 10+:**
   - Check `node -v`. If `< 26`, check common local installs first (e.g. `ls ~/.local/share/node-v26*/bin`) and prefix every shell command with that Node 26 `PATH`. If Node 26 is not installed on the machine, install Node 26 cleanly under `~/.local/share/` (without breaking system Node).
2. **Run via `npx @nubstack/cli` (fastest — published on npm!) or local repo:**
   - First try `npx -y @nubstack/cli --help` (or install globally via `npm i -g @nubstack/cli` so `nubstack` is on `PATH`). If running from source or offline, locate an existing repo (`~/nubstack`) or clone `https://github.com/NubsCarson/nubstack.git` and run `pnpm install && pnpm build` (then use `pnpm cli` instead of `npx @nubstack/cli`).
3. **Ask the user 2 quick plain-English questions before ingesting:**
   - **Security Posture:** *Open Vault* (AGI-pilled, low-cortisol max speed), *Compartments* (balanced 1-click presets, recommended), or *Paranoid* (Vitalik/Snowden strict encryption + per-query approval)?
   - **Initial Sources:** Which local sources should we connect now? (e.g. Codex sessions, Claude Code sessions, Antigravity transcripts, macOS iMessage `chat.db`, and/or specific local folders/repos.)
4. **Initialize, start the live server (or install auto-start daemon), ingest, and wire MCP automatically:**
   - Run `npx -y @nubstack/cli init --posture <chosen> --json` (or `pnpm cli init ...`).
   - Run `npx -y @nubstack/cli ingest --source <chosen> --json` for each selected source (pass `--path <dir>` for folders).
   - Start `npx -y @nubstack/cli serve --relay --watch` cleanly in the background (default `http://127.0.0.1:4180`) — or if the user wants 24/7 boot auto-start, run `npx -y @nubstack/cli daemon install` (macOS LaunchAgent / Linux systemd --user) — and verify `GET http://127.0.0.1:4180/health` returns HTTP 200.
   - Register the local `stdio` MCP server (Section 3) in the user's active agent config (Codex / Claude Code / Antigravity / Cursor / OpenClaw / Hermes) if they want permanent tool access.
5. **Hand the user their private local console link (`http://127.0.0.1:4180/console`):**
   - Tell them what was indexed, confirm the server is live, and give them **`http://127.0.0.1:4180/console`** (or `https://<your-vps-or-tailscale-host>/console` if exposed remotely). The root landing page stays clean; `/console` is the live airgap dashboard backed directly by their SQLite vault for human-only clicks (approving grants, entering passwords/tokens, dropping files, FTS5 search, or reviewing projection capsules).

---

## Hard Security Airgap Rules (NEVER Violate)

1. **NEVER ask the user to paste passwords, API keys, OAuth tokens, seed phrases, or master keys into chat.** Direct the user to enter credentials ONLY in their live local Security Airgap Console (`http://127.0.0.1:4180/console`) or via local terminal (`pnpm cli posture configure-key`).
2. **NEVER attempt to self-approve your own OAuth grant, Paranoid confirmation, Dispatch approval, or Network Projection capsule.** Human approval strictly happens in the user's local browser consent screen or local CLI.
3. **Read-Only Connector Guarantee:** nubstack connectors are formally proved read-only (`outboundDispatched == 0`). Never imply a connector can send iMessages, emails, Discord messages, or Telegram messages.
4. **Zero Raw Data in External Projections:** When drafting capsules for external apps (such as The Network via `projection_draft`), NEVER include raw message quotes, third-party `@handles`, phone numbers, email addresses, or secrets. Always instruct the user to preview and approve the exact SHA-256 capsule hash before dispatch.
5. **Respect `Restricted` Space:** Never request elevated access to `Restricted` unless the user explicitly asks and enables it locally.

---

## 1. Quick Install & Initialize (Local Machine)

Requirements: **Node 26+** and **pnpm 10+**.

```sh
pnpm install
pnpm build
pnpm cli init --posture Compartments --json
```

If the user wants maximum security (`Paranoid`), initialize with an AES-256-GCM at-rest master key generated locally (never paste the key into chat):

```sh
pnpm cli init --posture Paranoid --json
```

Check status at any time:

```sh
pnpm cli status --data-dir ~/.nubstack --json
```

---

## 2. Pick a Security Posture (3-Posture Dial)

Ask the user which posture fits their comfort level, or explain the three choices plainly:

| Posture | Vibe | What it does |
| --- | --- | --- |
| **`OpenVault`** | AGI-pilled · low-cortisol | Trusted approved agents can read all non-`Restricted` spaces without per-source friction, and dispatch directly to `Queued`. |
| **`Compartments`** *(default)* | Balanced · 1-click presets | Default-deny per space/source/runner (`dev` vs `personal` presets). Every tool call is filtered and audited. |
| **`Paranoid`** | Vitalik / Snowden | Requires AES-256-GCM at-rest encryption (`configure-key`), per-query human confirmation token for `PersonalComms`, and explicit human approval before any cross-device runner can claim a task. |

Switch postures locally:

```sh
pnpm cli posture get --json
pnpm cli posture configure-key --key-id mk-main --json
pnpm cli posture set Paranoid --json
```

---

## 3. Connect MCP (Local `stdio` or Remote OAuth 2.1 HTTP)

### Local Agents (Codex, Claude Code, Antigravity, OpenClaw, Hermes, Cursor)

Configure the MCP server via `stdio`:

```json
{
  "mcpServers": {
    "nubstack": {
      "command": "npx",
      "args": ["-y", "@nubstack/cli", "mcp", "--data-dir", "~/.nubstack"]
    }
  }
}
```

Inspect the full tool catalog without starting the stdio loop:

```sh
pnpm cli mcp --describe --json
```

### Remote Agents (ChatGPT iPhone/Web, Claude Web/Mobile, Alpha Phone Eliza)

Start the OAuth 2.1 (PKCE S256) Streamable HTTP MCP server (optionally with an embedded blind E2EE relay):

```sh
pnpm cli serve --host 127.0.0.1 --port 4180 --relay
```

Endpoints served:
- `POST /mcp` — Streamable HTTP MCP (requires OAuth 2.1 Bearer token; returns `401` + `WWW-Authenticate` metadata otherwise)
- `GET /.well-known/oauth-protected-resource` — RFC 9728 metadata
- `GET /.well-known/oauth-authorization-server` — RFC 8414 metadata
- `POST /oauth/register` — RFC 7591 dynamic client registration
- `GET / POST /oauth/authorize` — Human browser consent screen (CSRF-protected; agents cannot self-approve)
- `POST /oauth/token` — PKCE S256 code exchange + rotating refresh tokens (replay revokes the entire grant!)
- `POST /oauth/revoke` — Immediate grant revocation
- `GET /SKILL.md` and `GET /.well-known/agent-skills/nubstack/SKILL.md` — This skill

Expose securely over Tailscale Serve or Cloudflare Tunnel with `--issuer https://<your-node-hostname>`.

### Always-On Phone-to-Mac Remote Access (Tailscale + Sleep Guard)

Before pairing a phone (ChatGPT iPhone, Claude Mobile, or Alpha Phone ElizaOS), inspect live Tailscale & macOS sleep-guard readiness (read-only — never mutate macOS system settings or run Homebrew without explicit user confirmation):

```sh
npx -y @nubstack/cli remote status --port 4180 --json
npx -y @nubstack/cli remote setup --port 4180 --json
npx -y @nubstack/cli remote doctor --data-dir ~/.nubstack --json
```

URL resolution follows **Tailscale MagicDNS HTTPS > Tailscale IPv4 > LAN IP > loopback**:
- **Phone Remote MCP URL:** `https://<your-mac>.<your-tailnet>.ts.net/mcp` (after the user runs `tailscale serve --bg https / http://127.0.0.1:4180`)
- **Local Airgap Console:** stays strictly loopback-locked at `http://127.0.0.1:4180/console` (never exposed over Tailscale Serve proxy headers!)
- **Always-on Mac wake hint:** if `remote status` reports `sleep.status === "sleep-risk"`, share the read-only `caffeinate -s` or System Settings / `sudo pmset -c sleep 0 womp 1` guidance with the user so their Mac stays reachable while plugged in.

---

## 4. MCP Tool Reference (14 Strictly Validated Tools)

Every tool enforces strict Ajv `additionalProperties: false` validation, passes through the `@nubstack/core` `Policy` 3-posture firewall, and appends an immutable `AuditRecord`.

### Memory, Files & Zero-API Agent Capture
- `vault_search` — Search unified memory, files, notes, messages, and coding sessions (`query`, optional `spaces`, `sources`, `kinds`, `personId`, `since`, `until`, `limit`, `confirmationToken`).
- `vault_thread` — Read chronological items in a thread (`threadId`, optional `limit`, `confirmationToken`).
- `vault_person_timeline` — Read merged People Graph timeline & identities (`personId` or `namespace` + `handle`, optional `limit`, `confirmationToken`).
- `vault_recent_sessions` — List recent AI coding sessions across `antigravity`, `codex`, and `claude-code` (`sources`, `limit`).
- `vault_sources` — List connected read-only sources, monotonic cursors, and permitted item counts.
- `vault_put_file` — Store a SHA-256 content-addressed file (`path`, `mimeType`, `contentText` or `contentBase64`, optional `space`, `title`, `tags`).
- `vault_pin_decision` — Pin a durable decision into the vault and Markdown mirror (`title`, `decision`, optional `rationale`, `space`, `threadId`, `tags`).
- `vault_ingest_items` — **Zero-API universal capture** for agents with computer-use (`lcu`) or browser-use (`chrome-devtools` / Playwright) to index items read from apps/websites the user is already signed into (`sourceId`, `items[]` with `threadId`, `title`, `body`, optional `space`, `kind`, `authorName`, `authorNamespace`, `authorHandle`, `tags`). Automatically scrubs secrets, deduplicates by SHA-256, and links People Graph handles. Never ask the user for API keys or zip exports when you can read their signed-in app read-only and call `vault_ingest_items`.

### Consented External Projections (The Network)
- `projection_draft` — Draft or edit a PII-scrubbed `MatchProfile`, `Availability`, or `RedLines` capsule (`capsuleId`, `targetApp`, `kind`, `payload`). Automatically rejects raw messages, third-party handles, or secrets. Editing invalidates prior approval.
- `projection_status` — Inspect capsule status, revision, exact `contentHash`, `approvedHash`, and `dispatchedReceipts`.

### Cross-Device Agent Dispatch (Phone -> Mac / VPS)
- `agent_list_runners` — List registered runners and their allowed workspaces (`kind`, `enabledOnly`).
- `agent_dispatch` — Enqueue an idempotent prompt for a peer runner (`targetRunnerId`, `workspace`, `prompt`, `idempotencyKey`, optional `taskId`). Blocks secrets automatically. Under `Paranoid` or unscoped `Compartments`, waits in `PendingApproval` until the human approves.
- `agent_task_status` — Check task status, `claimGeneration`, `activeClaimant`, and sanitized output (`taskId`).
- `agent_cancel_task` — Cancel a pending, queued, or claimed task (`taskId`).

---

## 5. Common Local Workflows (CLI with `--json`)

### Ingest Read-Only Local Sources
```sh
pnpm cli ingest --source files --path ~/Documents/Notes --json
pnpm cli ingest --source antigravity --json
pnpm cli ingest --source codex --json
pnpm cli ingest --source claude-code --json
pnpm cli ingest --source imessage --json
pnpm cli ingest --source all --json
```

### Nextcloud-Style File Drop & Curated Markdown Mirror
```sh
pnpm cli file put ./notes/roadmap.md --space Files --json
pnpm cli file list --json
pnpm cli file pin --title "Use SQLite WAL" --decision "Keep vault local on Node 26 node:sqlite" --json
pnpm cli file mirror --json
```

### People Graph Merge (Unify Handles Across Platforms)
```sh
pnpm cli person list --json
pnpm cli person link --id shaw-1 --namespace discord --handle "shaw#0001" --json
pnpm cli person merge --from shaw-telegram --to shaw-1 --json
pnpm cli person timeline --id shaw-1 --json
```

### Cross-Device Runner & Dispatch (Phone ChatGPT -> Mac Claude Code)
On Mac or VPS:
```sh
pnpm cli runner register --id claude-mac --kind claude-code --workspaces ~/repos/nubstack --json
pnpm cli runner start --id claude-mac --interval 2000 --max-ticks 100
```
Approve pending tasks locally (required under `Paranoid`):
```sh
pnpm cli dispatch list --json
pnpm cli dispatch approve --task <taskId> --json
```

### Consented Network Projection Approval (Human-Only Gate)
```sh
pnpm cli projection preview --id <capsuleId> --json
pnpm cli projection approve --id <capsuleId> --hash <exactContentHash> --json
pnpm cli projection dispatch --id <capsuleId> --json
```

### MIT E2EE Multi-Device Sync
```sh
pnpm cli sync identity --json
pnpm cli sync authorize-device --public-key '<peer-public-key-json>' --json
pnpm cli sync seal --note-key status --note-value "Mac checkpoint" --json
pnpm cli sync sync-once --relay https://<your-blind-relay> --json
```

### Instant Kill Switch & Audit Inspection
```sh
pnpm cli grant list --json
pnpm cli grant revoke --id <grantId> --json
pnpm cli grant revoke-all --json
pnpm cli audit --kind all --limit 50 --json
```
