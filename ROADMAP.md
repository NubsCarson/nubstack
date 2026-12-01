# Nub Stack Roadmap

**North Star:** *Agents ARE the frontend. Zero API-key hell. Zero manual export zips. Formally verified local security boundaries. 100% MIT open source.*

Nub Stack is your local-first personal NAS and unified AI-agent memory hub — built on **Node 26 (`node:sqlite` WAL + FTS5)**, **VibeLang (Effect 4)**, **OAuth 2.1 PKCE S256 MCP**, **MIT E2EE HLC sync**, and **313/313 formally proved Dafny 4.11 obligations**.

---

## Shipped in v1 (Live Today)

Everything in v1 is implemented, tested, formally verified (`pnpm check` → `next: all green`), and verified live at scale (`47,116+` items, multi-GB streaming JSONL in $O(1)$ RAM):

- **Verified Core (`@nubstack/core` — 313/313 Dafny proofs):** `Vault` (55), `Policy` (69), `Projection` (39), `Dispatch` (109), `Sync` (37), `Core` (4).
- **Local Vault & File NAS (`@nubstack/storage`):** Concurrent SQLite WAL + FTS5 BM25 + optional OpenAI-compatible/Ollama vector embeddings, SHA-256 content-addressed file dedup, AES-256-GCM at-rest encryption, isolated `SecretVault`, cycle-free People Graph merges, and Markdown mirror (`MEMORY.md`, `people/`, `notes/`, `decisions/`).
- **8 Read-Only Connectors (`@nubstack/connectors`, `outboundDispatched == 0`):** Local files/repos, Antigravity, Codex (streams `1.2 GB+` rollout `.jsonl`), Claude Code, macOS iMessage (`chat.db` incoming + `is_from_me=1` sent), plus export/snapshot parsers for Discord, Telegram, and Email.
- **MCP Server + OAuth 2.1 + Cross-Device Dispatch (`@nubstack/mcp`, `@nubstack/cli`):** Local `stdio` + OAuth 2.1 PKCE S256 Streamable HTTP `/mcp` (`0o600` hashed token persistence), Ajv-strict audited tools, local runner daemon (`claude-code`, `codex`, `eliza`, `openclaw`, `hermes`), 15 `--json` CLI subcommands, and live CSRF-guarded Console API.
- **MIT E2EE Multi-Relay Sync & ElizaOS v4 (`@nubstack/sync`, `@elizaos/plugin-nubstack`):** Local `did:key` (Ed25519 + X25519), UCAN delegations, immutable SHA-256 E2EE HLC capsules over Blind HTTP Relay, zero-dep S3/R2/MinIO SigV4, Nostr Blossom, and optional TinyCloud seam + zero-bloat ElizaOS v4 bridge.
- **Local Airgap Console & `nubstack.dev` (`apps/console`, `skills/nubstack/SKILL.md`):** 8-agent `agent-deeplinks` launcher, 1-click Copy `/SKILL.md` prompt, 3-Posture Dial (`OpenVault` / `Compartments` / `Paranoid`), and interactive browser Sandbox Mode.

---

## v2 Architecture & Phased Plan (Building in Public)

The overarching goal of **v2** is to make Nub Stack feel **completely effortless for everyday users** — no manual export/import files, no manual CLI sync commands, and no developer-portal API-key obstacle course.

### Phase 2.0 — One-Daemon Autopilot ([Issue #1](https://github.com/NubsCarson/nubstack/issues/1))
*Status: Shipping now*

- **Single unified background daemon (`pnpm cli serve --watch`):**
  - Runs HTTP MCP + Live Console API + optional Blind E2EE Relay **and** a non-overlapping background scheduler in one process.
  - `--watch-sources <csv>` + `--watch-path <dir>` + `--poll-ms <ms>`: continuously ingests Tier 0 local sources (Files, Codex, Claude Code, Antigravity, macOS iMessage) with monotonic cursors and updates the Markdown mirror automatically.
  - `--sync-relay <url>`: automatically seals newly ingested vault deltas into immutable E2EE HLC capsules and pushes/pulls against your blind relay on every cycle.
  - `--runner <id>`: automatically polls and claims approved cross-device dispatch tasks (e.g. Phone ChatGPT → Mac Claude Code) inside the same daemon.
- **1-Command OS Auto-Start (`nubstack daemon install / uninstall`):** Cross-platform installer for macOS LaunchAgent (`~/Library/LaunchAgents`) and Linux `systemd --user` units.

### Phase 2.1 — Zero-API Universal Agent Capture (Eliminating Manual Import/Export)
*Status: `vault_ingest_items` shipping now; live pollers tracked in [Issue #2](https://github.com/NubsCarson/nubstack/issues/2)*

Most personal-AI tools fail at onboarding because nobody wants to create Discord bots, Gmail OAuth apps, or manual 2 GB zip exports when they are **already signed into every app and website** on their computer. Nub Stack v2 replaces manual import/export with a **3-Tier Zero-Friction Capture** architecture:

| Tier | How It Captures | Best For | Setup Required |
| --- | --- | --- | --- |
| **Tier 0 — Local Direct Readers** | Reads local SQLite / JSONL / files silently 24/7 (`serve --watch`) | Local files/repos, Codex, Claude Code, Antigravity, macOS iMessage, Apple Notes | Zero API keys |
| **Tier 1 — Universal Agent Collector (`vault_ingest_items`)** | User's own agent uses **computer-use** ([`amontlabs/lcu`](https://github.com/amontlabs/lcu)) for desktop apps + **browser-use** (`chrome-devtools` / Playwright) for already-signed-in web apps (Gmail, Discord DMs, Slack, X, Notion, Linear), piping read-only items into `vault_ingest_items` | Everyday Mac/PC users who want full personal coverage with zero developer portals or exports | Already signed in! Strict secret scrubbing + Policy grant + SHA-256 dedup enforced inside Nub Stack |
| **Tier 2 — Optional Headless Live Pollers ([Issue #2](https://github.com/NubsCarson/nubstack/issues/2))** | Official background API pollers reading tokens strictly from the local AES-256-GCM `SecretVault` (Gmail OAuth / IMAP IDLE, Telegram read-only MTProto / Bot API, Discord Bot API) | Headless Linux VPS & Raspberry Pi nodes with no screen | Secrets sealed locally in Airgap Console |

### Phase 2.2 — Frictionless Distribution & Offline Intelligence
- **1-Command npm / `npx` Release:** Publish `@nubstack/cli` (`npx nubstack` / `npm i -g @nubstack/cli`) and update `https://nubstack.dev/SKILL.md` so agents don't need to clone and compile from source.
- **Zero-Key Offline Semantic Search:** Built-in Ollama (`OLLAMA_HOST` / `EMBEDDING_PROVIDER=ollama`, `nomic-embed-text`) alongside OpenAI-compatible embeddings so hybrid FTS5 + vector recall works 100% offline with zero API keys.
- **People Graph Auto-Merge Suggestions:** Surface high-confidence cross-platform identity merge suggestions (`iMessage` + `Discord` + `Email` + `Telegram`) in the Console for 1-click human approval.

### Phase 2.3 — Seamless Multi-Device & External Mesh ([Issue #3](https://github.com/NubsCarson/nubstack/issues/3))
- **Zero-Config LAN HTTPS & P2P Transports:** Optional local TLS (`serve --tls`) + DNS-01 LAN HTTPS helper + optional `tailcat` / `Iroh` P2P sync sidecar so iPhones and LAN devices reach your home node with zero manual proxy setup.
- **Optional TinyCloud Adapter (`@nubstack/sync-tinycloud`):** Separate adapter package implementing the MIT `TinyCloudBlobClient` seam without introducing EGPL-1.5 into Nub Stack core.
- **Live The Network Webhook Target:** Connect the formally verified Projection Gate (`spec/projection/index.md`) to The Network's live external ingestion endpoint once public, keeping exact-hash human approval and zero-raw-data attestation enforced on every capsule.
