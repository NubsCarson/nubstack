# Nub Stack Roadmap

**North Star:** *Agents ARE the frontend. Zero API-key hell. Zero manual export zips. Zero mock slop. Formally verified local security boundaries. 100% MIT open source.*

Nub Stack is your local-first personal NAS and unified AI-agent memory hub — built on **Node 26 (`node:sqlite` WAL + FTS5)**, **VibeLang (Effect 4)**, **OAuth 2.1 PKCE S256 MCP**, **MIT E2EE HLC sync**, and **313/313 formally proved Dafny 4.11 obligations**.

---

## Shipped in v1 (Live Today)

Everything in v1 is implemented, tested, formally verified (`pnpm check` → `next: all green`), and verified live at scale (`47,116+` items, multi-GB streaming JSONL in $O(1)$ RAM):

- **Verified Core (`@nubstack/core` — 313/313 Dafny proofs):** `Vault` (55), `Policy` (69), `Projection` (39), `Dispatch` (109), `Sync` (37), `Core` (4).
- **Local Vault & File NAS (`@nubstack/storage`):** Concurrent SQLite WAL + FTS5 BM25 + optional OpenAI-compatible/Ollama vector embeddings, SHA-256 content-addressed file dedup, AES-256-GCM at-rest encryption, isolated `SecretVault`, cycle-free People Graph merges, and Markdown mirror (`MEMORY.md`, `people/`, `notes/`, `decisions/`).
- **8 Read-Only Connectors (`@nubstack/connectors`, `outboundDispatched == 0`):** Local files/repos, Antigravity, Codex (streams `1.2 GB+` rollout `.jsonl`), Claude Code, macOS iMessage (`chat.db` incoming + `is_from_me=1` sent), plus export/snapshot parsers for Discord, Telegram, and Email.
- **MCP Server + OAuth 2.1 + Cross-Device Dispatch (`@nubstack/mcp`, `@nubstack/cli`):** Local `stdio` + OAuth 2.1 PKCE S256 Streamable HTTP `/mcp` (`0o600` hashed token persistence, RFC 9728/8414/7591 discovery), 14 Ajv-strict audited tools (including zero-API `vault_ingest_items`), unified `serve --watch` autopilot daemon, local runner daemon (`claude-code`, `codex`, `eliza`, `openclaw`, `hermes`), 15 `--json` CLI subcommands, and live CSRF-guarded `/api/console/{snapshot,search,action}` API.
- **MIT E2EE Multi-Relay Sync & ElizaOS v4 (`@nubstack/sync`, `@elizaos/plugin-nubstack`):** Local `did:key` (Ed25519 + X25519), UCAN delegations, immutable SHA-256 E2EE HLC capsules over Blind HTTP Relay, zero-dep S3/R2/MinIO SigV4, Nostr Blossom, and optional TinyCloud seam + zero-bloat ElizaOS v4 bridge.
- **Clean `nubstack.dev` + Hidden Live `/console` (`apps/console`, `skills/nubstack/SKILL.md`):** Zero-mock obsidian skill launcher on `/` (`agent-deeplinks` 8-agent bar + 1080p walkthrough), while `/console` is served strictly by your live local/VPS node with real SQLite FTS5 search and 3-Posture Airgap controls.

---

## Works Today: Remote VPS, Outside-LAN Access & ChatGPT / Claude Mobile

You don't have to stay on home Wi-Fi to use Nub Stack:

1. **Always-On VPS or Home Server + Mac Mesh (works today):**
   - Run `pnpm cli serve --relay --watch --host 127.0.0.1 --port 4180 --issuer https://<your-domain>` behind **Cloudflare Tunnel** (`cloudflared`), **Tailscale Funnel/Serve**, or **Caddy/Nginx TLS** on any Linux VPS, Mac mini, or Raspberry Pi.
   - Your Mac and VPS sync over encrypted SHA-256 HLC capsules (`pnpm cli serve --watch --sync-relay https://<your-vps>`): even if your Mac sleeps, your VPS stays online 24/7 with your synced vault AND can hold blind E2EE capsules until your Mac wakes up.
2. **ChatGPT Mobile App & Claude Mobile App (works today via Remote MCP):**
   - ChatGPT (web + iOS/Android) and Claude (web + iOS/Android) both support **Remote MCP Servers with OAuth 2.1 PKCE** — which Nub Stack already implements in `@nubstack/mcp` (`POST /mcp`, `/.well-known/oauth-*`, `/oauth/authorize` human consent screen, `/oauth/token` PKCE S256).
   - Once you connect `https://<your-node>/mcp` in ChatGPT or Claude settings, every chat on your phone can:
     - **Read** your whole vault (`vault_search`, `vault_thread`, `vault_person_timeline`, `vault_recent_sessions`)
     - **Save/Sync anything from mobile chat straight into your vault** (`vault_put_file`, `vault_pin_decision`, `vault_ingest_items`)
     - **Dispatch coding or computer-use jobs to your Mac/VPS** (`agent_dispatch` → Mac `claude-code` / `codex` / `lcu` runner!)
   - **Honest platform limitation on iOS/Android:** Inside the ChatGPT mobile app, ChatGPT can only send Nub Stack things you explicitly discuss, paste, upload, or ask it to remember in that chat — Apple/Google sandboxes prevent ChatGPT from silently reading your iPhone Camera Roll, SMS, or other apps in the background. That's why Phase 2.4 introduces a dedicated lightweight **Nub Stack Mobile Companion**.

---

## v2 Architecture & Phased Plan (Building in Public)

The overarching goal of **v2** is to make Nub Stack feel **completely effortless across every device** — Mac, Linux VPS, Raspberry Pi, browser, and iPhone/Android — with zero manual export/import files and zero API-key obstacle courses.

### Phase 2.0 — One-Daemon Autopilot & OS Installer ([Issue #1](https://github.com/NubsCarson/nubstack/issues/1), [Issue #4](https://github.com/NubsCarson/nubstack/issues/4))
*Status: Shipped (`serve --watch` + `daemon install / uninstall / status`)*

- **Single unified background daemon (`nubstack serve --watch`):**
  - Runs HTTP MCP + Live `/console` API + optional Blind E2EE Relay **and** a non-overlapping Effect fiber scheduler in one process (`--watch-sources`, `--watch-path`, `--poll-ms`, `--sync-relay`, `--runner`).
- **1-Command OS Auto-Start (`nubstack daemon install / uninstall / status`):** Cross-platform installer for macOS LaunchAgent (`~/Library/LaunchAgents/dev.nubstack.daemon.plist`) and Linux `systemd --user` (`~/.config/systemd/user/nubstack.service`).

### Phase 2.1 — Zero-API Universal Agent Capture (Eliminating Manual Import/Export)
*Status: Tier 0 & Tier 1 shipped (`vault_ingest_items`); optional headless VPS pollers deferred ([Issue #2](https://github.com/NubsCarson/nubstack/issues/2))*

| Tier | How It Captures | Best For | Setup Required |
| --- | --- | --- | --- |
| **Tier 0 — Local Direct Readers** | Reads local SQLite / JSONL / files silently 24/7 (`serve --watch`) | Mac/desktop files/repos, Codex, Claude Code, Antigravity, macOS iMessage — plus VPS-native Claude Code/Codex CLI sessions & server repos | Zero API keys |
| **Tier 1 — Universal Agent Collector (`vault_ingest_items`)** | User's own desktop agent uses **computer-use** ([`amontlabs/lcu`](https://github.com/amontlabs/lcu)) for desktop apps + **browser-use** (`chrome-devtools` / Playwright) for already-signed-in web apps (Gmail, Discord DMs, Slack, X, Notion, Linear, ChatGPT/Claude web history), piping read-only items into `vault_ingest_items` and replicating them E2EE to your VPS | Mac/PC nodes where you are already signed into personal apps (VPS nodes stay clean and only sync server-native CLI sessions + E2EE capsules from your Mac) | Already signed in! Strict secret scrubbing + Policy grant + SHA-256 dedup enforced inside Nub Stack |
| **Tier 2 — Optional Headless API Pollers *(Deferred)* ([Issue #2](https://github.com/NubsCarson/nubstack/issues/2))** | Optional background API pollers reading tokens strictly from the local AES-256-GCM `SecretVault` (IMAP IDLE, Telegram, Discord) | Only if someone runs 100% headless with no Mac/PC in the mesh | Deferred — Tier 0 + Tier 1 covers everyday workflows with zero API keys |

### Phase 2.2 — Frictionless Distribution & Offline Intelligence ([Issue #4](https://github.com/NubsCarson/nubstack/issues/4))
- **1-Command npm / `npx` Release (`nubstack`):** Standalone bundled npm package (`pnpm pack:npm` + `.github/workflows/release.yml`) shipping `dist/cli.mjs`, `console/`, and `SKILL.md` so agents run `npx nubstack` with zero git clone/build step.
- **Zero-Key Offline Semantic Search:** Built-in Ollama (`OLLAMA_HOST` / `EMBEDDING_PROVIDER=ollama`, `nomic-embed-text`) alongside OpenAI-compatible embeddings (already shipped in `@nubstack/storage`) + local multimodal indexing (EXIF, OCR, CLIP/VLM image captions, Whisper voice transcription).
- **People Graph Auto-Merge Suggestions:** Surface high-confidence cross-platform identity merge suggestions (`iMessage` + `Discord` + `Email` + `Telegram`) in `/console` for 1-click human approval.

### Phase 2.3 — Zero-Config Remote Access & Mesh Sync ([Issue #3](https://github.com/NubsCarson/nubstack/issues/3))
- **1-Command Remote HTTPS Tunnel (`nubstack tunnel`):** Guided wrapper around Tailscale Funnel / Cloudflare Tunnel / Caddy so any Mac or VPS gets an instant `https://<your-node>/mcp` URL for ChatGPT Mobile, Claude Mobile, and remote `/console` access without manual reverse-proxy config.
- **Encrypted Full-Vault Sync + Blob Replication:** Extend HLC capsule sync so both structured items **and** content-addressed media blobs (photos, PDFs, voice memos) replicate E2EE between Mac ↔ VPS ↔ Phone over your blind relay, S3/R2/MinIO, or Nostr Blossom.
- **Optional TinyCloud Adapter (`@nubstack/sync-tinycloud`):** Separate adapter package implementing the MIT `TinyCloudBlobClient` seam without introducing EGPL-1.5 into Nub Stack core.
- **Live The Network Webhook Target:** Connect the formally verified Projection Gate (`spec/projection/index.md`) to The Network's live external ingestion endpoint once public, keeping exact-hash human approval and zero-raw-data attestation enforced on every capsule.

### Phase 2.4 — Nub Stack Mobile Companion (iOS & Android + PWA)
*Why:* ChatGPT/Claude mobile can already query and save notes via Remote MCP, **but** mobile OS sandboxes mean only a native companion (or iOS Share Extension + Shortcut) can capture phone-native data directly into your personal NAS:
- **Camera Roll & Photo Backup (Immich-style Personal NAS):** Background Wi-Fi/cellular SHA-256 deduplicated E2EE photo/video sync to your Mac/VPS node, with local EXIF + on-device/Ollama visual captioning so any agent can search *"that whiteboard photo from Tokyo"*.
- **iOS/Android Share Sheet & Quick Capture:** Share any link, PDF, screenshot, tweet, receipt, or voice memo from any app straight into your vault in 1 tap (works offline, queues encrypted capsules until online).
- **Voice Memos & Instant Transcription:** Hold-to-talk thought capture → local Whisper transcription → auto-linked to People Graph & Markdown mirror.
- **Biometric Airgap Approver (Face ID / Touch ID):** Push notifications for `Paranoid` mode query approvals, new OAuth agent grants, cross-device `agent_dispatch` approvals, and 1-tap **Kill Switch** from your pocket.
- **Offline Pocket Vault & Instant Search:** Local encrypted SQLite index on-device so you can search notes, contacts, and recent threads on an airplane.
