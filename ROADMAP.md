# Spareglass Roadmap (v2.0)

> **Core principles** ([`docs/ontology.md`](docs/ontology.md)): local-only · no account/cloud/telemetry · zero-dependency Node · ES2017 web UI for old phones & Smart TVs · modular & effortless to set up.

## 1. Where Spareglass Stands Today

All **v1.0 foundation phases** (Phases 1–4) are **shipped on `main`** (`126/126` tests passing, `0` open bugs):
- Optical Lens **Agent deck**, **5h/7d Usage limits**, per-screen **pairing scopes** (`view`/`act`/`admin`) + audit log, harness adapters, crash restore, prompt queue, Smart TV auto-detect.
- **Growth & Ship** cards: PostHog analytics + app-badged dashboards with clickable detail sheets, Google Search Console, App Store Connect, Sparkle, Release blockers, interactive GitHub PR/repo/release sheets.
- **Control**: Live Mac Power/CPU/Memory meters, live **Mic ON/OFF**, **Volume % / Muted**, **Keep Awake (Caffeine)**, and built-in searchable **`+ Apps`** launcher.

**What holds Spareglass back for new users & contributors right now:**
1. **Onboarding friction:** First-time setup still requires cloning git, copying `.env.example` / `config.example.json`, hand-editing JSON, and typing a LAN URL on a phone or TV.
2. **Codebase modularity:** `public/app.js` is ~2,425 lines in a single file and `src/integrations.js` (516 lines) hardcodes 5 integrations instead of a pluggable module contract.

---

## 2. Competitor Landscape & Positioning

| Competitor | Category | What they do well | Where they fall short vs Spareglass |
|---|---|---|---|
| **`dockly`** (`Dharma-09/dockly`) | Desk dashboard + PC deck | One-line install, Claude Code monitor, GitHub PRs, CPU/RAM, calendars, touch macros | Python stack, desk-phone only (no Smart TV mode, no business/revenue/release ops) |
| **`phonebox`** (`ersinkoc/phonebox`) | Old phone/tablet desk panel | 160+ widgets, 35 templates, USB/Wi-Fi pairing, Allow/Deny for Claude Code | Heavy widget runtime, no Smart TV / 2018-browser ES2017 support, no founder ship/release stack |
| **`agents-deck`** (`brushknight/agents-deck`) | AI agent mission control | Strong agent status glanceability, token costs, permission prompts, menu bar | Agent-only (no analytics, revenue, GitHub/App Store release ops, or Mac macro deck) |
| **`Klikor` / `Macro Deck` / `Touch Portal`** | Wireless macro deck | QR-code pairing, visual button/profile editor, unlimited custom macros | Macro pad only — no live AI agent monitoring, costs, or business/ship telemetry |
| **`TRMNL` / `Tesserae` / `Glance` / `Homepage`** | Modular ambient dashboards | Clean pluggable widget architecture, YAML/UI layouts, calm ambient displays | Read-only displays — no interactive agent approvals, terminal jumps, or Mac controls |

### Strategic Positioning (Spareglass's Moat)
Spareglass is the **only zero-dependency, local-only, old-device-native (2018 Android + Smart TVs) "AI Founder Mission Control"** unifying **AI Agents + Business/Growth + Ship/Release + Live Mac Control** in one modular server.

---

## 3. Feature Matrix: Must-Have · Nice-to-Have · Unique Differentiation

### Must-Have (Table Stakes for Easy Setup & Modularity)
- **QR Code Screen Pairing** — Scan on phone/TV to pair in 2 seconds with chosen scope (`view`/`act`/`admin`).
- **Interactive First-Run Setup & Integrations Wizard** — Configure `.env` keys (with live "Test" button), pick a starter preset, and install agent hooks in the browser — zero hand-edited JSON on day 1.
- **Modular Widget & Integration Architecture (`modules/`)** — Split `public/app.js` and `src/integrations.js` into self-contained, zero-dep modules (`server.js` + `card.js` + `manifest.json`).
- **One-Command Install & Safe Self-Update** — `npx spareglass` / `curl` installer + in-UI update notice that preserves `.env`, `config.json`, and `data/`.
- **Visual Macro Pad & Ticker Editor** — Create, reorder, icon-pick, color-code, and test macro buttons & business tickers in the UI.

### Nice-to-Have (High Delight & Broader Adoption)
- **Per-Screen Layout Profiles & Role Presets** — One-tap presets (`Wall TV`, `Desk Phone`, `Macro Pad`, `Founder Brief`, `Minimal Clock`) + card ordering per screen.
- **Calendar & Next-Meeting Ambient Card (ICS)** — Zero-OAuth private `.ics` URL showing next meeting countdown + Join link + quick Mic Mute.
- **Community Integration Modules** — Weather (Open-Meteo, no key), Linear issues, Vercel/Cloudflare deploys, Sentry/uptime, Home Assistant webhooks.
- **OLED / TV Ambient Screensaver Mode** — Ultra-low-glare standby clock with subtle agent pulse dot & next meeting.
- **Docker & Headless Linux / Raspberry Pi Package** — Official `Dockerfile` + `docker-compose.yml` for homelabs & Pis.

### Unique Differentiation (Category-Defining)
- **Cross-Signal "Founder Pulse" Routines** — Automations only Spareglass can run because it sees Agents + Focus + Ship + Audio + Revenue together (e.g. *auto-arm Caffeine while an agent is working*, *one-tap Call Mode*, *alert TV on failing PR or MRR jump*).
- **Zero-Build Local Plugin SDK** — Drop a folder into `modules/` (or `spareglass module add <repo>`) and automatically get config validation, SSE updates, ES2017 TV/phone rendering, and Options toggles — zero bundler.
- **Multi-Host Agent & Machine Mesh (Tailscale)** — Watch agents, costs, and vitals across multiple Macs/Linux boxes on one wall TV.
- **Local MCP Server (`spareglass mcp`)** — Let Claude Code / Antigravity / Codex push custom status cards, ask structured questions on your phone, or alert your TV via a scoped local MCP endpoint.

---

## 4. v2.0 Phased Roadmap

> Scoring: **Reach (20%)** + **Impact (25%)** + **Confidence (15%)** + **Ease (15%)** + **Strategic Alignment (25%)** = **0–100%**.

### Phase 5 — Effortless Onboarding (Pick Up in 60 Seconds) · `3/3 Done`
- [x] **QR Code Screen Pairing** (`priority 96/100` · *Must-Have*) — Pure zero-dep inline SVG QR code in Options, `/setup`, and startup CLI; pick `view`/`act`/`admin` scope and scan to pair a phone or TV instantly.
- [x] **Interactive First-Run Setup & Integrations Wizard** (`priority 94/100` · *Must-Have*) — Browser wizard at `/setup` for starter presets (AI Coder, Indie Founder, Desk Deck), `.env` secret entry with live "Test connection" buttons, and 1-click agent hook setup.
- [x] **One-Command Install & Safe Self-Update** (`priority 88/100` · *Must-Have*) — Single-line install (`npx` / shell script) and non-destructive update check in Options that never touches `.env`, `config.json`, or `data/`.

### Phase 6 — Modular Architecture & Visual Builders · `3/3 Done`
- [x] **Modular Widget & Integration Architecture (`modules/`)** (`priority 92/100` · *Must-Have*) — Extract hardcoded integrations (`src/integrations.js`) and card renderers (`public/app.js`) into clean, auto-discovered `modules/<id>/` folders with a tiny ES2017 client registry.
- [x] **Visual Macro Pad & Ticker Editor** (`priority 86/100` · *Must-Have*) — In-browser editor to add, edit, reorder, icon/color-pick, and test macro buttons & business tickers without editing `config.json` (builds on [`docs/proposed-macro-onboarding.md`](docs/proposed-macro-onboarding.md)).
- [x] **Zero-Build Local Plugin SDK & Module Loader** (`priority 85/100` · *Differentiator*) — Documented module contract (`manifest.json`, `collect()`, `routes()`, `render()`) + `modules/` drop-in folder so third-party widgets work with zero npm/bundler step.

### Phase 7 — Cross-Signal Intelligence & Daily Utility · `4/4 Done`
- [x] **Cross-Signal "Founder Pulse" Routines** (`priority 89/100` · *Differentiator*) — Built-in & configurable local routines: auto-Caffeine while agents work, one-tap Call Mode (mute music + mic toggle + meeting app), and cross-card alert rules.
- [x] **Per-Screen Layout Profiles & Role Presets** (`priority 82/100` · *Nice-to-Have*) — One-tap screen roles (`Wall TV`, `Desk Phone`, `Macro Pad`, `Founder Brief`, `Minimal`) with per-screen card ordering.
- [x] **Calendar & Next-Meeting Ambient Card (ICS)** (`priority 80/100` · *Nice-to-Have*) — Zero-OAuth private `.ics` feed showing today's schedule, "Next meeting in Xm" countdown, Join link, and quick Mic Mute.
- [x] **Starter Community Modules Pack** (`priority 78/100` · *Nice-to-Have*) — First modular plugins using the new SDK: Weather (Open-Meteo, zero API key), Linear issues, Vercel/Cloudflare deploy status, and Home Assistant webhooks.

### Phase 8 — Mesh, MCP & Ambient Polish · `4/4 Done`
- [x] **Multi-Host Agent & Machine Mesh (Tailscale)** (`priority 76/100` · *Differentiator*) — Aggregate agents, token costs, and vitals from multiple Spareglass nodes over Tailscale onto one screen.
- [x] **Local MCP Server (`spareglass mcp`)** (`priority 75/100` · *Differentiator*) — Scoped local MCP endpoint allowing AI agents to post status cards, send alerts, or ask structured questions on your phone/TV.
- [x] **OLED / TV Ambient Screensaver Mode** (`priority 74/100` · *Nice-to-Have*) — Ultra-dim standby clock with burn-in pixel shift, next meeting, and live agent pulse indicator.
- [x] **Docker & Headless Raspberry Pi / Homelab Image** (`priority 70/100` · *Nice-to-Have*) — Official `Dockerfile` + `docker-compose.yml` for always-on Linux/NAS/Pi deployments.

---

### Phase 9 — Evolution Layer (Templates, Forecast & Auto Rules) · `Done`
- [x] **Role Templates & Template-Scoped QR Pairing** — Five one-tap templates (`AI Coder`, `Indie Founder`, `Desk Control`, `Wall TV`, `Minimal`) with non-destructive merge apply, opt-in ticker suggestions, and QR pairing where the template scope acts as a hard ceiling (`Wall TV` / `Minimal` stay `view`-only).
- [x] **Visual Editor Live Preview & Server Validation** — Faithful pad preview with reorder, duplicate, test-run, icon/color/scope per button, plus strict server-side sanitization (`validateMacroPages`, `validateTickers`).
- [x] **Quota Burn-Rate Forecast** — Pace-based burn/h, projected spend at reset, time-to-cap ETA, and `ok`/`watch`/`critical`/`exceeded` status on the Limits card (`5h` and `7d` windows).
- [x] **Auto Page Rules & Per-Screen Profiles** — Priority-ordered page switching (approval waiting, failing PR, critical quota, focus/meeting, revenue move, idle return) with quiet-hours suppression, per-screen toggle, and `evolution.screens` profiles.
- [x] **Per-Action Scopes & Module Privacy Manifest** — Host-enforced minimum scope per action (`evolution.actionScopes` + audit-logged denials) and `sendsOutsideMac` manifest checks for community modules (`src/evolution.js`, `docs/evolution.md`).

## Non-goals
- **Custom hardware / ESP32 / firmware / Bluetooth pairing** — Spareglass is for screens you already own.
- **Stack rewrites (Go, Flutter, React/Webpack bundlers)** — Stays zero-dependency Node + ES2017 web UI.
- **Cloud accounts, hosted sync, or telemetry** — Local-only stays the promise.
- **Owning or spawning every agent session** — Watches sessions you already run (opt-in resume only).

---

<details>
<summary><strong>Completed v1.0 Archive (Phases 1–4 · 17/18 Done)</strong></summary>

- **Phase 1 — Now (`6/6` Done):** Needs-you Optical Lens grid & stable slots, finished-unseen persistence, context %/cost/turns/last prompt, activity states, demo fleet simulator, deterministic folder identity.
- **Phase 2 — Next (`3/4` Done):** Pairing scopes (`view`/`act`/`admin`) + audit log, surface tuning, permission allow/deny with prompt-id check. *(Remaining: Claude Code `QuestionRequest` hook — upstream hook not yet available.)*
- **Phase 3 — Soon (`5/5` Done):** Harness adapter contract, subagents detail list, `Esc` interrupt & confirmed stop, terminal/editor jump, hide tile until change.
- **Phase 4 — Later (`4/4` Done):** Crash/reboot restore, opt-in notifications, TLS & origin hardening, admin prompt & prompt queue.
- **v1.1 Polish (Done):** Dedicated Agents tab + 5h/7d Usage limits, Websites pulse on Now, Smart TV auto-detect, Dim at night + luminosity slider, PostHog app badges + clickable tile detail sheets, interactive GitHub PR/repo/release sheet, live Mac audio/mic/caffeine controls, built-in searchable `+ Apps` launcher, and all bugs #1–#12 resolved.

</details>
