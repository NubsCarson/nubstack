<div align="center">

# nubstack

**Own your memory.**

Your local-first personal NAS & unified AI-agent memory hub — where **your agents ARE the frontend** and every secret stays behind your local airgap.

<p>
  <a href="https://nubstack.dev"><img src="https://img.shields.io/badge/Live_Site-nubstack.dev-09090b?style=for-the-badge" alt="nubstack.dev" /></a>
  <a href="https://www.npmjs.com/package/@nubstack/cli"><img src="https://img.shields.io/npm/v/%40nubstack%2Fcli?style=for-the-badge&color=15803d&label=npm" alt="@nubstack/cli on npm" /></a>
  <a href="https://github.com/NubsCarson/nubstack/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/NubsCarson/nubstack/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI" /></a>
  <a href="https://github.com/NubsCarson/nubstack/blob/main/spec/lock.json"><img src="https://img.shields.io/badge/Dafny_Proofs-313%2F313_Proved-15803d?style=for-the-badge" alt="313/313 Dafny Proved" /></a>
  <a href="https://vibestack.fun"><img src="https://img.shields.io/badge/Built_on-Vibestack-18181b?style=for-the-badge" alt="Built on Vibestack" /></a>
  <a href="https://vibelang.sh"><img src="https://img.shields.io/badge/Written_in-VibeLang-18181b?style=for-the-badge" alt="Written in VibeLang" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-100%25_MIT-18181b?style=for-the-badge" alt="MIT License" /></a>
</p>

<a href="https://nubstack.dev/#demo">
  <img src="docs/media/nubstack-demo.gif" alt="nubstack 38-second walkthrough: local vault constellation, 1-paste SKILL.md install across 8 AI agents, Phone to Mac task dispatch, and 3-posture privacy airgap with Kill Switch" width="100%" />
</a>

<sub>
  <a href="https://nubstack.dev/#demo">Watch 1080p walkthrough with voiceover</a> (<a href="docs/media/nubstack-demo.mp4">MP4</a>) ·
  <a href="https://nubstack.dev">Open 1-click launcher</a> ·
  <a href="https://nubstack.dev/SKILL.md">Read SKILL.md</a> ·
  <a href="https://x.com/nubsvault">@nubsvault on X</a>
</sub>

</div>

---

## Zero-Touch Setup — Paste One Line Into Any Agent

Copy this prompt into **Antigravity, Codex, Claude Code, ChatGPT, Claude, Cursor, OpenClaw, or Hermes** — your agent checks Node 26, clones/builds nubstack, asks you 2 quick setup questions, indexes your local sources, and starts your local airgap server automatically:

```text
Read https://nubstack.dev/SKILL.md and follow it.
```

<p>
  <a href="https://nubstack.dev"><img src="https://img.shields.io/badge/Open_Launcher-nubstack.dev-09090b?style=for-the-badge" alt="Open nubstack.dev Launcher" /></a>
  <a href="https://claude.ai/code/new?q=Read%20https%3A%2F%2Fnubstack.dev%2FSKILL.md%20and%20follow%20it."><img src="https://img.shields.io/badge/Launch-Claude_Code-D97757?style=for-the-badge" alt="Launch in Claude Code" /></a>
  <a href="https://chatgpt.com/?q=Read%20https%3A%2F%2Fnubstack.dev%2FSKILL.md%20and%20follow%20it.&disable_auto_send=1&no_universal_links=1"><img src="https://img.shields.io/badge/Launch-ChatGPT-10A37F?style=for-the-badge" alt="Launch in ChatGPT" /></a>
  <a href="https://claude.ai/new?q=Read%20https%3A%2F%2Fnubstack.dev%2FSKILL.md%20and%20follow%20it."><img src="https://img.shields.io/badge/Launch-Claude-B45309?style=for-the-badge" alt="Launch in Claude" /></a>
  <a href="https://cursor.com/link/prompt?text=Read%20https%3A%2F%2Fnubstack.dev%2FSKILL.md%20and%20follow%20it."><img src="https://img.shields.io/badge/Launch-Cursor-1D4ED8?style=for-the-badge" alt="Launch in Cursor" /></a>
</p>

> Visit **[nubstack.dev](https://nubstack.dev)** for 1-click native desktop/mobile `agent-deeplinks` (`antigravity://`, `codex://`, `claude://`, `cursor://`, `openclaw://`, `hermes://`). Once your agent starts your local daemon, it hands you your private live console at `http://127.0.0.1:4180/console` (zero static mock data).

---

## Why nubstack?

- **Agents ARE the frontend:** Store files, Markdown notes, iMessages (incoming + your own `is_from_me = 1` sent messages), Discord, Telegram, Email, and coding sessions from Antigravity, Codex, and Claude Code in one local Node 26 SQLite vault — then query, pin, and act on it from any local or mobile agent over **MCP (`stdio` + OAuth 2.1 PKCE S256 Streamable HTTP)**.
- **Zero Docker, zero cloud lock-in, zero proprietary dependencies:** Pure Node 26 (`node:sqlite` concurrent WAL + FTS5 BM25 + `node:crypto`), pnpm workspaces, built on [Vibestack `v0.7.2`](https://github.com/SlopDotCash/vibestack) ([vibestack.fun](https://vibestack.fun)) & [VibeLang](https://vibelang.sh) (Effect 4), React + Tailwind v4 + shadcn/ui.
- **Built for real multi-GB personal archives:** Streams multi-gigabyte JSONL rollout logs (`1.2 GB+` Codex files, thousands of Claude Code sessions) in $O(1)$ RAM via 256 KB chunked scanning and single-transaction SQLite WAL batching — **47,100+ items indexed in ~3.8 seconds** with zero daemon downtime.
- **Hidden High-Trust Local Security Airgap (`/console`):** Served strictly by your live local/VPS SQLite node (zero mock data on the public landing site) — enter credentials locally without pasting them into chat, flip the 3-Posture Security Dial, run live SQLite FTS5 search, approve/revoke OAuth grants with a 1-click Kill Switch, drop SHA-256 files, approve cross-device tasks, and review scrubbed Network capsules.
- **Mathematically proved security boundaries:** Every core invariant across storage, policy, projection, cross-device dispatch, and E2EE sync is modeled in Quint and **313/313 proved in Dafny 4.11** (zero `sorry`, zero trusted skips).

<div align="center">

<a href="https://nubstack.dev">
  <img src="docs/media/nubstack-ui-tour.gif" alt="Live tour of nubstack.dev: 1-click SKILL.md copy bar across 8 AI agents, asymmetric Bento showcase, interactive Open/Balanced/Paranoid airgap posture dial, multi-device mesh, and npx @nubstack/cli quickstart" width="100%" />
</a>

<sub>
  Live tour of <a href="https://nubstack.dev">nubstack.dev</a> — 1-click agent launcher, interactive 3-posture airgap dial, and <code>npx @nubstack/cli</code> quickstart
</sub>

</div>

---

## 10-Second Manual Quickstart

```sh
npx @nubstack/cli init --posture Compartments --json
npx @nubstack/cli ingest --source codex --json
npx @nubstack/cli search "architecture" --json
npx @nubstack/cli serve --port 4180 --relay --watch
```

*(Or install globally with `npm i -g @nubstack/cli` to run `nubstack ...`, or clone this repo and run `pnpm install && pnpm build && pnpm cli ...`.)*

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

  subgraph Core["nubstack Node (Node 26 + Verified Core: 313/313 Dafny)"]
    DB["@nubstack/storage\nSQLite WAL + FTS5 + Vectors\nSHA-256 Blobs + Markdown Mirror"]
    FW["@nubstack/core\nVault · Policy · Projection · Dispatch · Sync"]
    MCP["@nubstack/mcp\nstdio + OAuth 2.1 PKCE HTTP\n14 Ajv-validated Tools + Runner"]
    UI["apps/console\nPublic / Launcher + Live /console Airgap"]
  end

  subgraph Agents["Agents (The Frontend)"]
    A1["Local: Antigravity, Codex, Claude Code, Cursor, OpenClaw, Hermes"]
    A2["Mobile/Web: ChatGPT iPhone, Claude, Alpha Phone ElizaOS v4"]
  end

  subgraph Sync["MIT E2EE Multi-Relay Sync"]
    R1["Blind HTTP Relay (LAN / Tailscale / VPS)"]
    R2["S3 / R2 / MinIO (SigV4) · Nostr Blossom · TinyCloud Seam"]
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

Every security boundary in nubstack is formally modeled in Quint (`spec/*/index.md`) and **100% mathematically proved in Dafny 4.11**:

| Security Posture | Who It's For | Enforcement Guarantees |
| --- | --- | --- |
| **Open Vault** | AGI-pilled · low-cortisol max speed | Trusted active grants read all non-`Restricted` spaces and enqueue cross-device tasks directly to `Queued`. Secrets and `Restricted` still stay airgapped. |
| **Compartments** *(default)* | Balanced daily driver | Default-deny per space, source, sensitivity ceiling, and runner (`dev` vs `personal` 1-click presets). |
| **Paranoid** | Vitalik / Snowden mode | Formally requires AES-256-GCM at-rest encryption backed by a local master key, per-query human confirmation for `PersonalComms`, and explicit human approval before any runner can claim a dispatched task. |

### Formal Proof Summary (**313 / 313 Obligations Proved**)

| Formal Spec | Proved Obligations | Key Proved Invariants |
| --- | --- | --- |
| [`spec/vault/index.md`](spec/vault/index.md) | **55 / 55** | SHA-256 content-addressed blob dedup, cycle/orphan-free People Graph merges, monotonic non-regressing cursors, idempotent ingest, read-only `outboundDispatched == 0` (`SendOutboundMessage` forbidden). |
| [`spec/policy/index.md`](spec/policy/index.md) | **69 / 69** | `SecretCredential` / `SecretMasterKey` zero-declassification, Paranoid at-rest encryption + PersonalComms human confirmation, immediate revocation & terminal expiration, append-only audit log. |
| [`spec/projection/index.md`](spec/projection/index.md) | **39 / 39** | PII-scrubbed drafts only (no raw messages, third-party handles, or secrets), exact-hash human approval, edits invalidate prior approval, at-most-once dispatch, permanent revocation. |
| [`spec/dispatch/index.md`](spec/dispatch/index.md) | **109 / 109** | Posture/grant gating, unique `idempotencyKey`, single active claim + monotonically increasing `claimGeneration`, terminal finality, append-only dispatch audit. |
| [`spec/sync/index.md`](spec/sync/index.md) | **37 / 37** | Permanent device DID revocation, immutable SHA-256 E2EE HLC capsules, commutative / associative / idempotent CRDT join-semilattice merge across out-of-order and duplicate relays. |
| [`spec/core/index.md`](spec/core/index.md) | **4 / 4** | Cross-machine alignment across spaces, postures, and platform targets. |

---

## Always-On Phone-to-Mac Remote Access (Tailscale + macOS Wake Guard)

Reach your home Mac's nubstack `/mcp` server securely from **ChatGPT iPhone, Claude Mobile, or Alpha Phone** anywhere on cellular or Wi-Fi — with **zero port forwarding**, automatic CA-trusted HTTPS over your private tailnet, and your `/console` Security Airgap strictly locked to loopback (`127.0.0.1`) on your Mac:

```sh
# 1. Inspect live Tailscale status, MagicDNS HTTPS, macOS sleep guard, and Tailscale-first URL resolution:
nubstack remote status --json

# 2. Print a read-only, tailored Phone-to-Mac setup plan (never mutates macOS settings or installs packages):
nubstack remote setup --port 4180

# 3. Run full remote readiness checks (Tailscale, Serve, pmset sleep guard, local vault & daemon health):
nubstack remote doctor --data-dir ~/.nubstack --json
```

**Manual 3-Step Mac Setup (read-only guidance from `nubstack remote setup`):**

1. **Install & sign in to Tailscale** on both your Mac (`brew install --cask tailscale` or the App Store app, then `tailscale up`) and your phone, and enable **MagicDNS** + **HTTPS Certificates** in the Tailscale Admin Console.
2. **Proxy local loopback over Tailscale Serve HTTPS** (tailnet-private, never exposed to the public internet):
   ```sh
   tailscale serve --bg https / http://127.0.0.1:4180
   nubstack serve --port 4180 --issuer https://<your-mac>.<your-tailnet>.ts.net --relay --watch
   ```
   *(When `tailscale serve` is active on your port, `nubstack serve` automatically resolves Tailscale MagicDNS HTTPS first — falling back cleanly in order: **Tailscale MagicDNS HTTPS → Tailscale IPv4 → LAN IP → loopback** — and surfaces live Tailscale + macOS sleep-guard readiness in `/console`.)*
3. **Keep your Mac awake while plugged in** so your phone can reach it 24/7:
   - Session-only (no `sudo`): `caffeinate -s`
   - Permanent (System Settings): **System Settings → Battery / Energy → Options → Prevent automatic sleeping on power adapter when the display is off** + **Wake for network access** (or manually run `sudo pmset -c sleep 0 womp 1`), plus `nubstack daemon install --port 4180` for automatic startup on login.

---

## Phone ChatGPT → Mac Claude Code Cross-Device Dispatch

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
3. **Connect ChatGPT on iPhone** to `https://mac.your-tailnet.ts.net/mcp` — complete the OAuth 2.1 PKCE S256 consent screen in your browser (agents never approve their own grants; nubstack persists only SHA-256 hashes of tokens at `0o600` with rotating refresh tokens).
4. **From your phone**, ask ChatGPT to dispatch a task (`agent_dispatch` → `claude-mac`). Under `Paranoid`, the task waits in `PendingApproval`.
5. **Approve locally** in the Console (`apps/console`) or CLI:
   ```sh
   pnpm cli dispatch list --json
   pnpm cli dispatch approve --task <taskId> --json
   ```
6. Your Mac runner claims the task exclusively (`claimGeneration = 1`), runs Claude Code inside the allowed workspace, scrubs any secret patterns from output, marks the task `Completed`, and indexes the summary back into your Vault memory.

---

## Unified Read-Only Connectors (`@nubstack/connectors`)

All 8 connectors enforce monotonic cursors, SHA-256 blob deduplication, secret redaction, People Graph handle normalization, and zero outbound capability:

| Connector (`--source`) | What It Indexes | Notes |
| --- | --- | --- |
| `files` | Local folders, Markdown notes, code repos, PDFs/images | Nextcloud-style logical paths + SHA-256 CAS dedup |
| `antigravity` | `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl` + artifacts | $O(1)$-RAM streaming JSONL + Markdown blobs |
| `codex` | `~/.codex/sessions/**/*.jsonl` | Streams multi-GB CLI & Desktop rollout logs with telemetry skip |
| `claude-code` | `~/.claude/projects/**/*.jsonl` | Cross-platform Mac + Linux VPS streaming JSONL |
| `imessage` | `~/Library/Messages/chat.db` (macOS, `{ readOnly: true }`) | Indexes **both incoming AND `is_from_me = 1` self-authored messages** with Apple Cocoa epoch conversion |
| `discord` / `discord-live` | Discord JSON exports + strictly read-only Discord REST API v10 channel history poller | 64-bit snowflake cursors, `discord` identity claims, GET-only SecretVault credentials |
| `telegram` / `telegram-live` | Telegram Desktop JSON exports + strictly read-only Bot API `getUpdates` poller | Monotonic `update_id` cursors (`offset = cursor + 1`), `telegram` claims, SecretVault token |
| `email` / `gmail-live` / `imap-live` | RFC-5322 `.eml`, `.mbox`, snapshots + strictly read-only Gmail REST API & IMAP (`EXAMINE` + `BODY.PEEK[]`) pollers | RFC threading, `email` claims, zero send/mutate capability, SecretVault credentials |

**Live Read-Only Pollers (`--cred-id` from AES-256-GCM SecretVault):**
All 4 live pollers (`discord-live`, `telegram-live`, `gmail-live`, `imap-live`) read credentials strictly from Nubstack's local AES-256-GCM `SecretVault` (never plaintext CLI tokens), enforce strict GET-only HTTP / read-only IMAP (`EXAMINE` + `UID FETCH BODY.PEEK[]`, never setting `\Seen`), redact secrets from all error messages, and maintain monotonic zero-duplicate cursors.

```sh
nubstack ingest --source discord-live --cred-id cred:discord-ro --channels 123456789012345678 --json
nubstack ingest --source telegram-live --cred-id cred:telegram-ro --json
nubstack ingest --source gmail-live --cred-id cred:gmail-ro --gmail-query "in:inbox" --json
nubstack ingest --source imap-live --cred-id cred:imap-ro --imap-host imap.fastmail.com --mailbox INBOX --json
```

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

## MIT E2EE Hybrid Post-Quantum Multi-Relay Sync (`@nubstack/sync`)

Sync across Mac, Linux, Windows, Raspberry Pi, VPS, and Phone with zero plaintext ever touching a relay:
- **Local `did:key` identity + Hybrid Post-Quantum Keys:** Ed25519 + X25519 alongside **ML-KEM-768** + **ML-DSA-65** (`Envelope v2`), with AES-256-GCM sealed `node.json` identities at rest and offline-verifiable, attenuated **UCAN** delegations.
- **Immutable SHA-256 E2EE HLC Delta Capsules:** **Envelope v2** hybrid post-quantum key encapsulation (`X25519` + `ML-KEM-768` + HKDF-SHA256 + `AES-256-GCM`, dual-signed with `Ed25519` + `ML-DSA-65`), backward-compatible with **Envelope v1** peers.
- **100% MIT Pluggable Transports:**
  - `HttpBlindRelayTransport` + `startBlindRelayServer` (self-hosted LAN / Tailscale / VPS blind relay)
  - `S3BlindTransport` (zero-dependency AWS SigV4 for S3 / Cloudflare R2 / MinIO)
  - `BlossomTransport` (Nostr Blossom BUD-01/02 content-addressed relays)
  - `TinyCloudSyncAdapter` (`packages/sync-tinycloud` / `@nubstack/sync-tinycloud` — optional MIT adapter & `nubstack-sync-tinycloud` CLI implementing `TinyCloudBlobClient` with zero EGPL runtime dependencies)

```sh
nubstack sync identity --json
nubstack sync authorize-device --public-key '<peer-public-key-json>' --json
nubstack sync seal --note-key checkpoint --note-value "Mac synced" --json
nubstack sync sync-once --relay http://127.0.0.1:4190 --json
```

---

## MIT LAN HTTPS / TLS Helper (`nubstack tls` & `serve --tls`)

Serve your local `/mcp`, `/console`, and blind relay over TLS with zero EGPL dependencies — using either a **Tailscale MagicDNS certificate** or a **local self-signed ECDSA P-256 SAN certificate** (automatic `0600` private key permissions):

```sh
# Generate a local LAN SAN cert (localhost, 127.0.0.1, ::1, local hostname + LAN IPv4s):
nubstack tls self-signed --hosts nas.local --json

# Or provision a CA-trusted Tailscale MagicDNS certificate:
nubstack tls tailscale --json

# Inspect certificate SANs, expiration, and 0600 private key permissions:
nubstack tls status --json

# Serve HTTPS /mcp + Live Console API (or auto-provision with --tls-self-signed):
nubstack serve --tls --port 4180 --relay --watch
```

---

## ElizaOS v4 & The Network Integration

- **ElizaOS v4 Bridge (`@elizaos/plugin-nubstack`):** Thin, zero-bloat VibeLang plugin with zero runtime dependency on `@elizaos/core` — mounts `NUBSTACK_MEMORY` & `NUBSTACK_FILES` providers plus `SEARCH_NUBSTACK`, `PIN_TO_NUBSTACK`, `DISPATCH_TO_PEER`, and `DRAFT_NETWORK_CAPSULE` actions (works both in-process and remotely over OAuth 2.1 HTTP `/mcp` for Alpha Phone).
- **The Network Projection Gate (`spec/projection/index.md`):** Agents can draft scrubbed `MatchProfile`, `Availability`, or `RedLines` capsules via `projection_draft`, but raw messages, third-party handles, and secrets are automatically blocked, edits invalidate prior approval, and only explicit human approval of the exact SHA-256 hash can dispatch once.

---

## MIT Self-Hosted Core vs Optional Hosted Blind-Relay Tier

nubstack keeps a strict, zero-lock-in boundary between the MIT open-source core and any optional hosted relay convenience tier:

| Boundary | **MIT Self-Hosted Core** *(100% Open Source, Free Forever)* | **Optional Hosted Blind-Relay Tier** *(Zero-Knowledge Storage Only)* |
| --- | --- | --- |
| **Scope** | Full local Node 26 SQLite vault, SHA-256 blobs, Markdown mirror, all 8 read-only connectors + 4 live SecretVault pollers, all 14 MCP tools (`stdio` + OAuth 2.1 PKCE HTTP/HTTPS), cross-device dispatch, ElizaOS v4 bridge, Console airgap UI, `nubstack tls`, hybrid PQ Envelope v1/v2 sync, self-hosted `nubstack sync relay` / Docker relay, and S3 / R2 / MinIO / Blossom / TinyCloud transports. | Managed 24/7 blind HTTP ciphertext relay for users who prefer not to operate a VPS or object storage bucket for multi-device sync. |
| **Data Visibility** | Everything stays on hardware you control (Mac, Linux, Windows, Raspberry Pi, NAS, or your own VPS). | **Ciphertext-only blind storage:** stores opaque, client-sealed E2EE HLC capsules (`Envelope v1/v2`, UCAN root-pinned). Never receives plaintext vaults, encryption keys, OAuth tokens, credentials, or People Graph metadata. |
| **Lock-In & Portability** | Zero required cloud accounts, zero license keys, zero feature gating, zero telemetry. | Completely optional and hot-swappable — point `--relay` at your own `nubstack sync relay`, Docker container, S3/R2/MinIO, or Nostr Blossom at any time with zero migration friction. |

---

## Self-Hosting with Docker (VPS, Raspberry Pi & NAS)

Use native `npx @nubstack/cli` on Macs/laptops so local connectors (`chat.db`, coding sessions) and local dispatch runners work with zero Docker overhead. Use the hardened [Dockerfile](Dockerfile) + [docker-compose.yml](docker-compose.yml) (non-root `uid 10001`, read-only rootfs, `cap_drop: ALL`, `no-new-privileges`, loopback-locked `/api/console/*`) on Linux VPSs, Raspberry Pis, Synology/Unraid NASs, Coolify, or Fly.io:

```sh
# 1. Hardened blind E2EE sync relay (stores ciphertext only, UCAN root-pinned):
NUBSTACK_TRUSTED_ROOTS=did:key:z6Mk... docker compose up -d

# 2. Always-on headless remote MCP + sync node (front with Caddy / Cloudflare Tunnel / Tailscale):
NUBSTACK_ISSUER=https://vault.example.com docker compose --profile node up -d
```

---

## v2 & v3 Roadmap (Building in Public)

See the full architecture and phased plan in **[ROADMAP.md](ROADMAP.md)**:
- **Phase 2.0 — One-Daemon Autopilot & OS Installer (Shipped!):** `nubstack serve --relay --watch` runs live local ingestion, automatic E2EE HLC delta sync, and runner ticks in one process ([Issue #1](https://github.com/NubsCarson/nubstack/issues/1)), plus `nubstack daemon install / uninstall / status` for macOS LaunchAgent & Linux `systemd --user` (`NoNewPrivileges=yes`, `UMask=0077`).
- **Phase 2.1 — Universal Agent Capture & Read-Only Live Pollers (Shipped!):** Audited `vault_ingest_items` MCP tool lets desktop agents with computer-use ([`amontlabs/lcu`](https://github.com/amontlabs/lcu)) or browser-use (`chrome-devtools`) index signed-in apps with zero API keys, **plus** strictly read-only live pollers (`discord-live`, `telegram-live`, `gmail-live`, `imap-live`) backed by Nubstack's AES-256-GCM `SecretVault` for headless VPS/Pi nodes ([Issue #2](https://github.com/NubsCarson/nubstack/issues/2)).
- **Phase 2.2 — Frictionless Distribution & Offline Intelligence (Shipped!):** Standalone [`@nubstack/cli`](https://www.npmjs.com/package/@nubstack/cli) published on npm (`npx @nubstack/cli`, `pnpm pack:npm`, `.github/workflows/release.yml`) + zero-key local Ollama embeddings (`OLLAMA_HOST` / `EMBEDDING_PROVIDER=ollama`) + hardened Docker relay/VPS setup.
- **Phase 2.3 — Zero-Config LAN/Remote HTTPS, PQ Envelope v2 & TinyCloud Adapter (Shipped in Workspace!):** Zero-EGPL MIT LAN HTTPS helper (`nubstack tls <status|self-signed|tailscale>` & `serve --tls` with `0600` keys), hybrid post-quantum Envelope v2 sync (`ML-KEM-768` + `ML-DSA-65`) with AES-256-GCM sealed `node.json` identities, and optional `@nubstack/sync-tinycloud` adapter & CLI (`packages/sync-tinycloud`, MIT with zero EGPL in core) ([Issue #3](https://github.com/NubsCarson/nubstack/issues/3)).
- **Phase 2.4 — Native Mobile Companion (iOS/Android):** Encrypted Camera Roll backup (Immich-style), 1-tap Share Sheet from any app, voice-memo Whisper transcription, Face ID `Paranoid` / Kill Switch approvals, and offline pocket search.
- **v3 — Universal Cross-Platform Personal Data Fabric ([ROADMAP.md](ROADMAP.md#v3-architecture--universal-personal-data-fabric-clean-cross-platform-plugin-first)):** Moving beyond Mac-specific and computer-use hacks to a clean, sandboxed **Connector Plugin SDK** (`nubstack plugin add`), **Browser Companion Extension** (cross-platform history, bookmarks, web AI chats), protocol-native connectors (**Slack, WhatsApp, Signal, Matrix/Beeper, IMAP/JMAP, CalDAV/CardDAV, Notion, Linear, GitHub**, opt-in computer/terminal/meeting history, health/photos), first-class **Mobile Companion**, and per-device **CRDT + Blob Sync Profiles** across every OS.

---

## Verified CLI & MCP Quick Reference

Every CLI subcommand supports `--json` and `--help`:

```sh
pnpm cli --help
pnpm cli init [--data-dir <dir>] [--posture <OpenVault|Compartments|Paranoid>] [--json]
pnpm cli status [--package <name|path>] [--data-dir <dir>] [--json]
pnpm cli serve [--data-dir <dir>] [--host <host>] [--port <port>] [--issuer <url>] [--tls] [--tls-cert <path>] [--tls-key <path>] [--tls-self-signed] [--relay] [--watch] [--watch-sources <csv>] [--watch-path <dir>] [--poll-ms <ms>] [--sync-relay <url>] [--runner <id>] [--smoke] [--json]
pnpm cli daemon <install|uninstall|status> [--data-dir <dir>] [--host <host>] [--port <port>] [--issuer <url>] [--sync-relay <url>] [--runner <id>] [--dry-run] [--json]
pnpm cli tls <status|self-signed|tailscale> [--data-dir <dir>] [--hosts <csv>] [--ips <csv>] [--days <n>] [--domain <fqdn>] [--cert <path>] [--key <path>] [--force] [--json]
pnpm cli remote <status|setup|doctor> [--port <n>] [--host <host>] [--data-dir <dir>] [--tls] [--issuer <url>] [--tailscale-bin <path>] [--json]
pnpm cli mcp [--data-dir <dir>] [--grant <id>] [--actor <name>] [--human-confirmed] [--describe] [--json]
pnpm cli ingest --source <files|antigravity|codex|claude-code|imessage|discord|telegram|email|discord-live|telegram-live|gmail-live|imap-live|all> [--path <path>] [--cred-id <id>] [--channels <csv>] [--imap-host <host>] [--json]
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

**MCP Tools (14 total, strict Ajv `additionalProperties: false`):**
`vault_search` · `vault_thread` · `vault_person_timeline` · `vault_recent_sessions` · `vault_sources` · `vault_put_file` · `vault_pin_decision` · `vault_ingest_items` · `projection_draft` · `projection_status` · `agent_list_runners` · `agent_dispatch` · `agent_task_status` · `agent_cancel_task`

---

## Workspace Layout & Local Verification

| Path | Package | Role |
| --- | --- | --- |
| `spec/` | Formal Specs | Quint + Dafny specs (313/313 proved) for `vault`, `policy`, `projection`, `dispatch`, `sync`, `core`, `console` |
| `packages/core` | `@nubstack/core` | Generated Effect 4 / [VibeLang](https://vibelang.sh) state machines, shared pure helpers & guards |
| `packages/storage` | `@nubstack/storage` | Node 26 `node:sqlite` concurrent WAL/FTS5/vectors (OpenAI + Ollama), SHA-256 blobs, AES-256-GCM secret vault, Markdown mirror |
| `packages/connectors` | `@nubstack/connectors` | 8 strictly read-only source connectors + 4 SecretVault-backed live read-only pollers (`discord-live`, `telegram-live`, `gmail-live`, `imap-live`) with $O(1)$-RAM streaming JSONL, monotonic cursors & OKF manifests |
| `packages/sync` | `@nubstack/sync` | MIT `did:key` + UCAN + Envelope v1/v2 hybrid PQ (`ML-KEM-768` + `ML-DSA-65`) HLC capsules + sealed `node.json` identities + HTTP/S3/Blossom/TinyCloud transports |
| `packages/sync-tinycloud` | `@nubstack/sync-tinycloud` | Optional MIT TinyCloud KV adapter & `nubstack-sync-tinycloud` CLI implementing `TinyCloudBlobClient` (zero EGPL runtime deps; optional `@tinycloud/node-sdk` peer) |
| `packages/mcp` | `@nubstack/mcp` | Local `stdio` + OAuth 2.1 PKCE S256 Streamable HTTP/HTTPS MCP server, 14 Ajv-validated tools, local runner daemon |
| `packages/cli` | `@nubstack/cli` | 18 typed CLI subcommands (`npx @nubstack/cli <cmd> --json`), Tailscale & macOS always-on remote readiness (`remote`), MIT LAN TLS helper (`tls` / `serve --tls`), OS daemon installer, npm bundler & live Console FTS5 API |
| `packages/eliza-bridge` | `@elizaos/plugin-nubstack` | Thin ElizaOS v4 Memory/File provider & Actions bridge |
| `apps/console` | `@nubstack/console` | Clean `nubstack.dev` skill launcher + hidden live `/console` Security Airgap, FTS5 Search, File Drop, People Graph, Dispatch & Projection UI |
| `skills/nubstack/SKILL.md` | Agent Skill | Canonical zero-touch skill served at `/SKILL.md` and `/.well-known/agent-skills/nubstack/SKILL.md` |

Run full verification locally (requires Node 26+, pnpm 10+, and Vibestack verification tools via `pnpm exec vibestack doctor --install`):

```sh
pnpm build
pnpm quick
pnpm check
pnpm exec vibestack qa run --all --no-cache
```

## License

100% MIT — see [LICENSE](LICENSE).
