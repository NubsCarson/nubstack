# Nub Stack

**Your local-first personal NAS & unified AI-agent memory hub — where your agents ARE the frontend.**

Store files, photos, Markdown notes, iMessages (including your own sent messages), Discord, Telegram, Email, and coding sessions from Antigravity, Codex, and Claude Code in one Node 26 SQLite vault. Connect any local or mobile agent over **MCP (stdio + OAuth 2.1 PKCE S256 Streamable HTTP)**, dispatch prompts from **ChatGPT on your phone to Claude Code on your Mac or VPS**, sync end-to-end encrypted across all your hardware over blind relays, and share scrubbed capsules with external apps like **The Network** — all backed by **313/313 formally proved Dafny obligations** and a **100% MIT license**.

### Launch Nub Stack in Your Favorite Agent

<p>
  <a href="https://antigravity.google.com/remote"><img src="https://img.shields.io/badge/Launch-Antigravity-111827?style=for-the-badge" alt="Launch in Antigravity" /></a>
  <a href="https://claude.ai/code/new?q=Read%20skills%2Fnubstack%2FSKILL.md%20and%20help%20me%20initialize%20and%20connect%20my%20local%20Nub%20Stack%20personal%20NAS%20vault."><img src="https://img.shields.io/badge/Launch-Claude%20Code-D97757?style=for-the-badge" alt="Launch in Claude Code" /></a>
  <a href="https://chatgpt.com/codex"><img src="https://img.shields.io/badge/Launch-Codex-10A37F?style=for-the-badge" alt="Launch in Codex" /></a>
  <a href="https://chatgpt.com/?q=Read%20http%3A%2F%2F127.0.0.1%3A4180%2FSKILL.md%20and%20connect%20to%20my%20Nub%20Stack%20MCP%20server.&disable_auto_send=1&no_universal_links=1"><img src="https://img.shields.io/badge/Launch-ChatGPT-0F766E?style=for-the-badge" alt="Launch in ChatGPT" /></a>
  <a href="https://claude.ai/new?q=Read%20http%3A%2F%2F127.0.0.1%3A4180%2FSKILL.md%20and%20connect%20to%20my%20Nub%20Stack%20vault."><img src="https://img.shields.io/badge/Launch-Claude-B45309?style=for-the-badge" alt="Launch in Claude" /></a>
  <a href="https://cursor.com/link/prompt?text=Read%20skills%2Fnubstack%2FSKILL.md%20and%20connect%20my%20local%20Nub%20Stack%20vault%20via%20MCP."><img src="https://img.shields.io/badge/Launch-Cursor-1D4ED8?style=for-the-badge" alt="Launch in Cursor" /></a>
</p>

> Open the local browser Console (`pnpm dev`) for native desktop/mobile `agent-deeplinks` buttons (`claude://`, `cursor://`, `codex://`, `openclaw://`, `hermes://`) and 1-click `/SKILL.md` copy.

---

## 10-Second TL;DR

```sh
pnpm install && pnpm build
pnpm cli init --posture Compartments --json
pnpm cli ingest --source files --path ~/Notes --json
pnpm cli search "architecture" --json
pnpm cli serve --port 4180 --relay
```

- **Zero Docker, zero cloud lock-in, zero proprietary dependencies:** pure Node 26 (`node:sqlite` WAL + FTS5 + `node:crypto`), pnpm workspaces, VibeLang (Effect 4), React + Tailwind v4 + shadcn/ui.
- **Agents ARE the frontend:** talk to your memory and files from Antigravity, Claude Code, Codex, ChatGPT, Claude, Cursor, OpenClaw, Hermes, or ElizaOS v4.
- **Tiny High-Trust Local Airgap Console (`apps/console`):** enter secrets locally without pasting them into chat, flip the 3-posture Security Dial, approve/revoke agent grants (with instant Kill Switch), drag-and-drop SHA-256 files, approve cross-device prompts, and review scrubbed Network capsules.

---

## Architecture

```mermaid
flowchart LR
  subgraph Sources["Read-Only Connectors (outboundDispatched = 0)"]
    S1["Local Files & Repos"]
    S2["Antigravity / Codex / Claude Code"]
    S3["macOS iMessage (in + sent)"]
    S4["Discord / Telegram / Email"]
  end

  subgraph Core["Nub Stack Node (Node 26 + Verified Core: 313/313 Dafny)"]
    DB["@nubstack/storage\nSQLite WAL + FTS5 + Vectors\nSHA-256 Blobs + Markdown Mirror"]
    FW["@nubstack/core\nVault · Policy · Projection · Dispatch · Sync"]
    MCP["@nubstack/mcp\nstdio + OAuth 2.1 PKCE HTTP\n13 Ajv-validated Tools + Runner"]
    UI["apps/console\nLocal Airgap + File Drop + /SKILL.md"]
  end

  subgraph Agents["Agents (The Frontend)"]
    A1["Local: Antigravity, Codex, Claude Code, Cursor, OpenClaw, Hermes"]
    A2["Mobile/Web: ChatGPT iPhone, Claude, Alpha Phone ElizaOS v4"]
  end

  subgraph Sync["MIT E2EE Multi-Relay Sync"]
    R1["Blind HTTP Relay (LAN / Tailscale / VPS)"]
    R2["S3 / R2 / MinIO (SigV4) · Nostr Blossom · TinyCloud Adapter"]
  end

  Sources --> DB
  DB <--> FW
  FW <--> MCP
  FW <--> UI
  MCP <--> A1
  MCP <--> A2
  DB <--> Sync
```

---

## 3-Posture Security Dial & Formal Verification

Every security boundary in Nub Stack is formally modeled in Quint (`spec/*/index.md`) and **100% mathematically proved in Dafny 4.11** (no `sorry`, no trusted skips):

| Security Posture | Who It's For | Enforcement Guarantees |
| --- | --- | --- |
| **Open Vault** | AGI-pilled · low-cortisol max speed | Trusted active grants read all non-`Restricted` spaces and enqueue cross-device tasks directly to `Queued`. Secrets and `Restricted` still stay locked. |
| **Compartments** *(default)* | Balanced daily driver | Default-deny per space, source, sensitivity ceiling, and runner (`dev` vs `personal` 1-click presets). |
| **Paranoid** | Vitalik / Snowden mode | Formally requires AES-256-GCM at-rest encryption backed by a local master key, per-query human confirmation for `PersonalComms`, and explicit human approval before any runner can claim a dispatched task. |

### Formal Verification Summary (**313 / 313 Obligations Proved**)

| Formal Spec | Proved Obligations | Key Proved Invariants |
| --- | --- | --- |
| `spec/vault/index.md` | **55 / 55** | SHA-256 content-addressed blob dedup, cycle/orphan-free People Graph merges, monotonic non-regressing cursors, idempotent ingest, read-only `outboundDispatched == 0` (`SendOutboundMessage` forbidden). |
| `spec/policy/index.md` | **69 / 69** | `SecretCredential` / `SecretMasterKey` zero-declassification, Paranoid at-rest encryption + PersonalComms human confirmation, immediate revocation & terminal expiration, append-only audit log. |
| `spec/projection/index.md` | **39 / 39** | PII-scrubbed drafts only (no raw messages, third-party handles, or secrets), exact-hash human approval, edits invalidate prior approval, at-most-once dispatch, permanent revocation. |
| `spec/dispatch/index.md` | **109 / 109** | Posture/grant gating, unique `idempotencyKey`, single active claim + monotonically increasing `claimGeneration`, terminal finality, append-only dispatch audit. |
| `spec/sync/index.md` | **37 / 37** | Permanent device DID revocation, immutable SHA-256 E2EE HLC capsules, commutative / associative / idempotent CRDT join-semilattice merge across out-of-order and duplicate relays. |
| `spec/core/index.md` | **4 / 4** | Cross-machine alignment across spaces, postures, and platform targets. |

---

## Phone ChatGPT -> Mac Claude Code Cross-Device Dispatch

Dispatch a coding task from your phone (ChatGPT Remote MCP or Alpha Phone ElizaOS) directly to Claude Code or Codex running on your Mac or Linux VPS:

1. **On your Mac**, initialize, register a runner bound to allowed workspaces, and start serving:
   ```sh
   pnpm cli init --posture Paranoid --json
   pnpm cli runner register --id claude-mac --kind claude-code --workspaces ~/repos/nubstack --json
   pnpm cli serve --port 4180 --issuer https://mac.your-tailnet.ts.net
   ```
2. **Start the local runner daemon** in another terminal:
   ```sh
   pnpm cli runner start --id claude-mac --interval 2000 --max-ticks 1000
   ```
3. **Connect ChatGPT on iPhone** to `https://mac.your-tailnet.ts.net/mcp` — complete the OAuth 2.1 PKCE S256 consent screen in your browser (agents never approve their own grants, and Nub Stack stores only SHA-256 hashes of tokens with rotating refresh tokens).
4. **From your phone**, ask ChatGPT to dispatch a task (`agent_dispatch` -> `claude-mac`). Under `Paranoid`, the task lands in `PendingApproval`.
5. **Approve locally** in the Console (`apps/console`) or CLI:
   ```sh
   pnpm cli dispatch list --json
   pnpm cli dispatch approve --task <taskId> --json
   ```
6. Your Mac runner claims the task exclusively (`claimGeneration = 1`), runs Claude Code inside the allowed workspace, scrubs any secret patterns from output, marks the task `Completed`, and indexes the summary back into your Vault memory!

---

## Unified Read-Only Connectors (`@nubstack/connectors`)

All 8 connectors enforce monotonic cursors, SHA-256 blob deduplication, secret redaction, People Graph handle normalization, and zero outbound capability:

| Connector (`--source`) | What It Indexes | Notes |
| --- | --- | --- |
| `files` | Local folders, Markdown notes, code repos, PDFs/images | Nextcloud-style logical paths + SHA-256 CAS dedup |
| `antigravity` | `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl` + artifacts | Searchable session threads & markdown outputs |
| `codex` | `~/.codex/sessions/**/*.jsonl` | CLI & Desktop session rollout logs |
| `claude-code` | `~/.claude/projects/**/*.jsonl` | Cross-platform Mac + Linux VPS sessions |
| `imessage` | `~/Library/Messages/chat.db` (macOS, `{ readOnly: true }`) | Indexes **both incoming AND `is_from_me = 1` self-authored messages** with Apple Cocoa epoch conversion |
| `discord` | Discord JSON exports / bot history snapshots | 64-bit snowflake cursors + `discord` identity claims |
| `telegram` | Telegram Desktop JSON exports / Bot API `getUpdates` snapshots | `update_id` cursors + `telegram` identity claims |
| `email` | RFC-5322 `.eml`, `.mbox`, and IMAP/Gmail JSON snapshots | Threading + `email` identity claims |

---

## Nextcloud-Style File Drop & Curated Markdown Mirror

Drop any file into content-addressed SHA-256 storage (with automatic AES-256-GCM at-rest encryption when enabled) and keep a clean human-readable Markdown mirror (`mirror/MEMORY.md`, `mirror/people/<slug>.md`, `mirror/notes/<slug>.md`, `mirror/decisions/<slug>.md`):

```sh
pnpm cli file put ./specs/notes.md --space Files --json
pnpm cli file list --json
pnpm cli file get --sha256 <64-char-sha256> --json
pnpm cli file pin --title "MIT E2EE Sync" --decision "Use X25519 + AES-256-GCM HLC capsules" --json
pnpm cli file mirror --json
```

---

## MIT E2EE Multi-Relay Sync (`@nubstack/sync`)

Sync across Mac, Linux, Windows, Raspberry Pi, VPS, and Phone with zero plaintext ever touching a relay:
- **Local `did:key` identity** (Ed25519 + X25519) and offline-verifiable, attenuated **UCAN** delegations.
- **Immutable SHA-256 E2EE HLC Delta Capsules** (`X25519` ephemeral ECDH + HKDF-SHA256 + `AES-256-GCM`, Ed25519-signed).
- **100% MIT Pluggable Transports:**
  - `HttpBlindRelayTransport` + `startBlindRelayServer` (self-hosted LAN / Tailscale / VPS blind relay)
  - `S3BlindTransport` (zero-dependency AWS SigV4 for S3 / Cloudflare R2 / MinIO)
  - `BlossomTransport` (Nostr Blossom BUD-01/02 content-addressed relays)
  - `TinyCloudSyncAdapter` (clean optional plugin seam with zero EGPL dependency)

```sh
pnpm cli sync identity --json
pnpm cli sync authorize-device --public-key '<peer-public-key-json>' --json
pnpm cli sync seal --note-key checkpoint --note-value "Mac synced" --json
pnpm cli sync sync-once --relay http://127.0.0.1:4190 --json
```

---

## ElizaOS v4 & The Network Integration

- **ElizaOS v4 Bridge (`@elizaos/plugin-nubstack`):** Thin, zero-bloat VibeLang plugin with zero runtime dependency on `@elizaos/core` — mounts `NUBSTACK_MEMORY` & `NUBSTACK_FILES` providers plus `SEARCH_NUBSTACK`, `PIN_TO_NUBSTACK`, `DISPATCH_TO_PEER`, and `DRAFT_NETWORK_CAPSULE` actions (works both in-process and remotely over OAuth 2.1 HTTP `/mcp` for Alpha Phone).
- **The Network Projection Gate (`spec/projection/index.md`):** Agents can draft scrubbed `MatchProfile`, `Availability`, or `RedLines` capsules via `projection_draft`, but raw messages, third-party handles, and secrets are automatically blocked, edits invalidate prior approval, and only explicit human approval of the exact SHA-256 hash can dispatch once.

---

## Verified CLI & MCP Quick Reference

Every CLI subcommand supports `--json` and `--help`:

```sh
pnpm cli --help
pnpm cli init [--data-dir <dir>] [--posture <OpenVault|Compartments|Paranoid>] [--json]
pnpm cli status [--package <name|path>] [--data-dir <dir>] [--json]
pnpm cli serve [--data-dir <dir>] [--host <host>] [--port <port>] [--issuer <url>] [--relay] [--smoke] [--json]
pnpm cli mcp [--data-dir <dir>] [--grant <id>] [--actor <name>] [--human-confirmed] [--describe] [--json]
pnpm cli ingest --source <files|antigravity|codex|claude-code|imessage|discord|telegram|email|all> [--path <path>] [--json]
pnpm cli search <query> [--space <csv>] [--source <csv>] [--kind <csv>] [--person <id>] [--grant <id>] [--human-confirmed] [--json]
pnpm cli person <list|add|link|merge|timeline> [--id <id>] [--name <name>] [--namespace <ns>] [--handle <h>] [--from <id>] [--to <id>] [--json]
pnpm cli file <put|get|list|mirror|pin> [--path <file>] [--sha256 <hash>] [--title <t>] [--decision <d>] [--json]
pnpm cli posture <get|set|configure-key> [OpenVault|Compartments|Paranoid] [--key-id <id>] [--json]
pnpm cli grant <list|create|request|approve|activate|revoke|revoke-all> [--id <id>] [--actor <name>] [--preset <dev|personal>] [--dispatch] [--json]
pnpm cli projection <list|draft|preview|approve|dispatch|revoke> [--id <id>] [--app <app>] [--kind <MatchProfile|Availability|RedLines>] [--summary <text>] [--hash <sha256>] [--json]
pnpm cli dispatch <list|send|approve|status|cancel> [--task <id>] [--grant <id>] [--runner <id>] [--workspace <dir>] [--prompt <text>] [--idempotency-key <key>] [--json]
pnpm cli runner <list|register|enable|disable|run-once|start> [--id <id>] [--kind <claude-code|codex|eliza|openclaw|hermes|custom>] [--workspaces <csv>] [--json]
pnpm cli sync <identity|status|authorize-device|revoke-device|seal|push|pull|sync-once|relay> [--relay <url>] [--did <did>] [--public-key <json>] [--json]
pnpm cli audit [--kind <all|policy|dispatch|storage>] [--limit <n>] [--json]
```

**MCP Tools (13 total, strict Ajv `additionalProperties: false`):**
`vault_search` · `vault_thread` · `vault_person_timeline` · `vault_recent_sessions` · `vault_sources` · `vault_put_file` · `vault_pin_decision` · `projection_draft` · `projection_status` · `agent_list_runners` · `agent_dispatch` · `agent_task_status` · `agent_cancel_task`

---

## Workspace Layout & Verification

| Path | Package | Role |
| --- | --- | --- |
| `spec/` | Formal Specs | Quint + Dafny specs (313/313 proved) for `vault`, `policy`, `projection`, `dispatch`, `sync`, `core`, `console` |
| `packages/core` | `@nubstack/core` | Generated Effect 4 / VibeLang state machines & guards |
| `packages/storage` | `@nubstack/storage` | Node 26 `node:sqlite` WAL/FTS5/vectors, SHA-256 blobs, AES-256-GCM secret vault, Markdown mirror |
| `packages/connectors` | `@nubstack/connectors` | 8 strictly read-only source connectors with monotonic cursors & OKF manifests |
| `packages/sync` | `@nubstack/sync` | MIT `did:key` + UCAN + E2EE HLC capsules + HTTP/S3/Blossom/TinyCloud transports |
| `packages/mcp` | `@nubstack/mcp` | Local `stdio` + OAuth 2.1 PKCE S256 Streamable HTTP MCP server, 13 Ajv-validated tools, local runner daemon |
| `packages/cli` | `@nubstack/cli` | 15 typed CLI subcommands (`pnpm cli <cmd> --json` / `nubstack`) |
| `packages/eliza-bridge` | `@elizaos/plugin-nubstack` | Thin ElizaOS v4 Memory/File provider & Actions bridge |
| `apps/console` | `@nubstack/console` | Local browser Security Airgap, `agent-deeplinks` launcher, File Drop, People Graph, Dispatch & Projection UI |
| `skills/nubstack/SKILL.md` | Agent Skill | Canonical skill served at `/SKILL.md` and `/.well-known/agent-skills/nubstack/SKILL.md` |

Run verification locally (requires Node 26+, pnpm 10+, and Dafny 4.11 via `pnpm doctor --install-dafny`):

```sh
pnpm build
pnpm quick
pnpm check
```

## License

MIT — see [LICENSE](LICENSE).
