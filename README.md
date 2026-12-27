<p align="center"><img src="docs/icon.png" width="128" alt="Spareglass icon"></p>

<h1 align="center">Spareglass</h1>

<p align="center">Turn the old phones and TVs in your drawer into always-on screens for your computer:<br>your AI agents, your numbers, and a remote control, at a glance from across the room.</p>

<p align="center"><img src="docs/screenshots/phone-agents.png" width="720" alt="Spareglass on a phone in landscape: agent sessions, with a permission request you can allow or deny"></p>

## Why

You run Claude Code, Codex and Antigravity all day, ship apps, and watch analytics and revenue. All of that lives in terminals and browser tabs that are hidden behind whatever you're working on. Meanwhile there's an iPhone in a drawer, an Android from 2018, and a TV on the wall.

Spareglass runs a small server on your Mac, PC or Linux box and gives every spare screen a job:

- **See and control your agents.** A fixed-slot **Needs you** Optical Lens tile grid for Claude Code, Codex, Antigravity, Cursor and Grok: live activity glyphs (`thinking`, `editing`, `running`, `searching`, `compacting`, `delegating`, `error`), perimeter context % ring (orange at 85%+), subagent counts & lists by type, striped **finished-unseen** tiles that survive restarts, crash-restore prompts, and scoped remote controls (allow/deny permissions, `Esc` interrupt, confirmed stop, jump to terminal, and admin prompt queue).
- **Know what they cost.** Tokens and estimated spend per tool and per model, today and over 7 days, read straight from the agents' local logs.
- **Keep your numbers in view.** PostHog analytics and whole dashboards, Paddle or Stripe MRR and revenue, signups, Search Console, App Store installs and ratings, Sparkle update adoption.
- **Catch what breaks a release.** Developer ID certificate and membership expiry, App Store review state, pending agreements, GitHub PRs waiting for you or failing checks.
- **Control the computer.** A macro pad with pages of big buttons: media, apps, keystrokes, Shortcuts, webhooks. Keystrokes, Shortcuts and opening an app by name are macOS-only; webhooks, links and your own commands work everywhere.

## Screenshots

| | |
|---|---|
| ![Costs per tool and model](docs/screenshots/phone-costs.png) | ![A PostHog dashboard as tiles](docs/screenshots/phone-dashboard.png) |
| ![The TV layout](docs/screenshots/tv.png) | ![Options, on every page](docs/screenshots/phone-options.png) |

## What's new in v2.0

- **60-second onboarding:** Zero-dep **QR code screen pairing** (scan from Options or `node server.js --urls --qr` to pair with `view`/`act`/`admin` scope), interactive **Setup & Integrations Wizard** (masked `.env` editor + live connection tests), 1-command installers (`scripts/install.sh` / `scripts/install.ps1` / `npx spareglass`), and safe in-UI self-update checks.
- **Modular zero-build Plugin SDK:** Drop-in widgets in `modules/<id>/` and `data/modules/<id>/` (`manifest.json` + `server.js` + ES2017 `card.js`), scaffolded in 1 second with `node scripts/module.mjs init <id>`. See [`docs/plugins.md`](docs/plugins.md).
- **Visual Editors & Role Presets:** Edit Macro Pad buttons & Business tickers directly in Options, pin/unpin up to 24 installed Mac apps with **`+ Apps`**, and switch screens in one tap (**Wall TV**, **Desk Phone**, **Macro Pad Only**, **Founder Brief**, **Minimal**).
- **Founder Pulse Routines & Starter Modules:** **Auto-Caffeine while AI agents work**, one-tap **Call Mode**, zero-OAuth **Calendar ICS** (next meeting + Join link), **Weather** (Open-Meteo, no key), **Linear**, **Vercel Deployments**, and **Home Assistant** — all hidden until configured.
- **Multi-Host Mesh, Local MCP & OLED Standby:** Aggregate peer Spareglass hosts over LAN/Tailscale (`config.peers`), connect AI agents via the local MCP stdio server ([`docs/mcp.md`](docs/mcp.md)), enable ultra-dim **OLED/TV Ambient Standby** with burn-in pixel shift, or deploy headless with `Dockerfile` / `docker-compose.yml`.

## Try it in 30 seconds

```bash
git clone https://github.com/RobertoHanas/spareglass.git
cd spareglass
npm run demo
```

Open http://localhost:8787/?t=demo (add `&mode=tv` for the TV layout). The demo uses made-up data and needs no keys; buttons only log what they would run.

## Set it up for real

Needs Node 18 or newer. It runs on macOS, Windows, Linux, and Docker; the screens are just browsers, so nothing changes there.

**One-command install (macOS / Linux):**
```bash
curl -fsSL https://raw.githubusercontent.com/RobertoHanas/spareglass/main/scripts/install.sh | sh
```

**Or from a checkout:**
```bash
cp .env.example .env                 # or configure in Options -> Setup Wizard
cp config.example.json config.json   # projects, tickers, macro pages, integrations
npm test
npm run install-agent                # starts at login, restarts on crash, prints the links for your screens
node server.js --urls --qr           # prints labeled LAN links + a scannable QR code
```

**Docker (Linux / Raspberry Pi / homelab):**
```bash
docker compose up -d
```

Then open the printed link on each screen:

- **iPhone:** open it in Safari, Share > Add to Home Screen, and launch it from the icon for full screen.
- **Android:** open the IP-address link in Chrome. For a real installable app, run `npm run https` and use the `https://` link (needs Tailscale).
- **Samsung & Smart TVs:** Smart TV browsers (Tizen, WebOS, Bravia, Apple TV, etc.) are auto-detected — just open the printed `http://<LAN-IP>:8787` link and it opens in TV mode automatically (you can still force `&mode=tv` or build the Tizen app with `npm run tizen`).

### macOS

Double-click **Start Spareglass.command**, or run `npm run start`. `npm run install-agent` installs a LaunchAgent so it starts at login. Logs go to `data/spareglass.log`.

### Windows

Double-click **Start Spareglass.cmd** (it starts the server in a minimised window and prints the links), or in PowerShell:

```powershell
npm start                            # foreground, Ctrl+C to stop
npm run install-agent                # a Task Scheduler entry that starts it at logon
npm run uninstall-agent              # removes that entry
```

Logs go to `data\spareglass.log`. Opening it from a phone works over the network name or the printed IP link; allow Node through Windows Firewall for the private network the first time it asks.

### Linux

```bash
bash ./start-spareglass.sh            # background, prints the links
npm run install-agent                # a systemd user unit (spareglass.service)
npm run uninstall-agent              # removes it
```

The unit starts with your session and restarts on a crash. `journalctl --user -u spareglass -f` shows the log. To keep it running when you log out: `sudo loginctl enable-linger $USER`. No systemd? `bash ./start-spareglass.sh` writes `data/spareglass.log`.

### What works where

The data pages (agents, tokens, costs, analytics, dashboards, business, apps, GitHub, Sparkle) are plain Node and work the same everywhere. The Mac-control parts degrade to a marked button instead of failing:

| | macOS | Windows | Linux |
|---|---|---|---|
| Dashboard, agents, costs, analytics, tickers | yes | yes | yes |
| Macro pad: webhooks, links, `exec` commands | yes | yes | yes |
| Macro pad: keystrokes, Shortcuts, open an app by name | yes | no | no |
| Agent Watcher hooks (Claude Code, Codex) | yes | yes | yes |
| Battery and load on the host page | yes | battery only | yes |
| Developer ID certificate from the keychain | yes | certificate file only | certificate file only |
| Start at login | LaunchAgent | Task Scheduler | systemd user unit |

A button this machine cannot run still shows on the pad, greyed out with the reason ("macOS only", "not installed here"), so a port never looks like a bug. On Windows and Linux, `integrations.apple.developerIdCert.pem` can point at a certificate file to fill in the Release page without a keychain.

To see agent status live and approve requests from a screen, run `npm run install-hooks` (or double-click **Install Agent Hooks.command**). It adds Spareglass's hooks to Claude Code and Codex, backs up both settings files first, and `npm run uninstall-hooks` removes them again.

Your `.env`, `config.json` and `data/` are git-ignored, so `git pull` updates Spareglass without touching your keys or settings.

## Templates, editor, forecast and auto pages

First run is one tap: pick a role template (AI Coder, Indie Founder, Desk
Control, Wall TV, Minimal) in the setup wizard, or pair a screen by QR with
the template baked in. Wall TV and Minimal pair as view-only; the QR can
never mint a stronger scope than the template allows. Applying a template
merges macro pages and keeps your own buttons and tickers. Ticker
suggestions are only added when you opt in, because they need real
endpoints.

The macro and ticker editor now shows a live preview of exactly what the
pad renders, with reorder, duplicate and test-run per button, plus icon,
color and minimum scope per button. A screen only ever sends an action id;
commands, keys and credentials stay on the host, and each action enforces
its minimum scope (view screens run nothing, admin actions stay admin).

Usage limits carry a burn-rate forecast: cost per hour, projected cost by
reset, and time to cap at the current pace. Auto page rules switch the
screen on approval waiting, failing PR, critical quota, focus or meeting,
and fresh revenue moves, then return to numbers when idle. Quiet hours
suppress everything except approvals and failing PRs. Per-screen profiles
(template, role, mode, pages) live under `evolution.screens` in
`config.json`; see `docs/evolution.md`.

## What's on the screens

| Page | What it does |
|---|---|
| **Agent deck** | Fixed-slot Optical Lens tile grid showing active, asking, error, finished-unseen, and recent log sessions (each Antigravity conversation individually). Each tile displays an animated glass-lens activity glyph, perimeter context % ring (orange at 85%+), deterministic per-folder color, subagent badge, and a tap-to-inspect action drawer |
| **Websites** | At-a-glance pulse on **Now** combining PostHog live visitors, today vs yesterday deltas, and sparklines across your sites |
| **Agent tokens** | Today, 7 days and a 14-day trend for Claude Code, Codex and Antigravity from their local logs, with a cost estimate per model; Cursor and Grok activity |
| **Analytics** | PostHog per project: live visitors, today vs yesterday, trend, top pages, key events. Pick projects in Options |
| **Dashboards** | Any PostHog dashboard (up to 4) labeled with its app/project badge. Tap any insight tile to open a detail sheet with full stats (total, latest, avg, peak, low), funnel step-to-step retention, full breakdowns/tables, and a direct **PostHog ↗** link |
| **Business** | Tickers for Paddle or Stripe MRR, revenue, signups, diagnostics, replies, anything with a number. They alert when a value goes up |
| **Focus** | Live Ikuna focus state, Focus Shield countdown, deep work vs goal, context switches, today's timeline. Takes over the whole screen while you're in deep work |
| **Search Console** | Per property: clicks and impressions over 7 and 28 days, change vs the previous week, average position, daily clicks, top queries |
| **Apps** | App Store Connect installs and updates (7 days), rating, live version; Sparkle feeds (version, build, publish date); update adoption from PostHog |
| **Release** | What breaks a release: Developer ID certificate expiry (from the keychain), membership expiry, App Store review status, pending agreements, with days remaining |
| **GitHub** | Color-coded, clickable KPI tiles (**Open PRs**, **Review**, **Failing**), PR rows with repo pills and direct GitHub links, clickable repo chips to filter open PRs per repo in a detail sheet, and latest releases |
| **Budget** | Estimated API cost per tool over 5 hours and 7 days against caps you set yourself (`budgets` in `config.json`). These are not your provider's usage limits |
| **Costs** | Estimated spend per tool (Claude Code, Codex, Gemini via Antigravity) today and over 7 days, plus the top models by cost |
| **Agents** | Dedicated **Agents** section combining the Agent deck, Budget (5h/7d), Agent costs, and Agent tokens — with activity states, context %, estimated cost, turns, expandable subagent lists, striped finished-unseen state, Away mode permission answers (with prompt-id conflict check), `Esc` interrupt, confirmed stop, hide-until-change, terminal/folder jump, crash restore, and admin prompt queue |
| **Macro pad** | Pages of big icon buttons (Focus, Media, Apps, Mac) — including a built-in **+ Apps** picker on macOS that scans `/Applications` so any user can pin/unpin up to 24 installed Mac apps right from the UI without editing JSON |
| **This machine** | Live Power, CPU Load, and Memory meters plus icon control tiles with live state: **Mic ON/OFF**, **Speaker Volume % / Muted**, **Keep Awake (Caffeine)**, **Call Mode**, **Play/Pause**, **Dark/Light Mode**, **Brightness**, **Activity Monitor**, **Lock screen**, **Sleep display**, and **Screen options** |
| **Modules & Mesh** | Built-in zero-dep modules (**Calendar ICS**, **Weather**, **Linear**, **Vercel Deployments**, **Home Assistant**), user plugins in `data/modules/`, and **Mesh · Peers** for multi-host Tailscale setups (all hidden until configured) |

Pages are grouped into sections (**Now**, **Agents**, **Growth**, **Ship**, **Control**). Phones rotate through them; TVs auto-detect and show one section at a time as cards. Options lets you apply **Role Presets**, toggle **Dim at night**, **OLED Ambient standby**, **Auto-Caffeine while agents work**, adjust the **15%–100% luminosity slider**, pair screens via **QR code**, run the **Setup Wizard**, edit **Macro Pad & Tickers**, and pick which active pages that screen shows (unactivated integrations stay hidden).

## Built for old screens

- Plain web pages (ES2017, flexbox only), so a 2018 Android browser or a Samsung TV runs them. No build step, no dependencies.
- Live updates over Server-Sent Events, with sounds, a screen flash and a toast when an agent needs you or a number goes up.
- Keeps the screen awake, even on plain HTTP where browsers don't offer the wake lock.
- Pure black background, a few pixels of shift every 2 minutes against burn-in, dimmed at night.
- When the Mac sleeps, screens keep the last data and reconnect by themselves.

## Privacy and security

- Runs on your own machine and your home network. No account, no cloud, no telemetry.
- Agent usage comes from the agents' own log files on that machine. Analytics and business data come from the APIs you configure, with your own keys in `.env`.
- Every API call needs a token, except the health check and claiming a pairing code (rate limited). Pair screens once with a 6-digit code to assign **per-screen scopes** (`view` for TVs, `act` for desk phones, `admin` for your desktop browser), revoke any screen, and review the audit log in Options. Paired screen tokens are stored SHA-256 hashed in `data/screens.json` and an API client can bind one to a device key (`X-Spareglass-Device-Key`; the web screens do not send one).
- Foreign browser `Origin` headers are rejected (`403`; the Tizen/file app's `null` origin is allowed and still needs a token), and `adminLoopbackOnly` can restrict admin routes to loopback. Macro buttons are defined only in your config and run without a shell; screens send a button id, never a command.
- Opt-in desktop notifications (off by default, needs-you only) and Tailscale for access away from home instead of opening a port.

## Limitations

What Spareglass does not do, and what it needs around it. Each item below is checked against the code in this repo.

**Some of the controls are macOS only.** The server and every data page run on macOS, Windows and Linux (the "What works where" table above has the matrix). What a port cannot have is the Mac itself, and those pieces say so on the screen instead of failing:

- keystrokes (`osascript`), Shortcuts (`shortcuts run`) and opening an app by name (`open -a`) exist only on macOS: `src/platform.js` answers 501 elsewhere and the button shows greyed out with "macOS only" under it. **Open** on a session is one of those; **Editor** opens the folder in the default app instead.
- the Developer ID certificate comes from the keychain (`security find-certificate`) on macOS only; elsewhere set `integrations.apple.developerIdCert.pem` to a certificate file, or the row stays unread and says why.
- the Focus page needs the Ikuna macOS app (`src/ikuna.js`), so it stays off elsewhere.

**What a screen can show.**

- 4 PostHog dashboards, up to 12 tiles per dashboard (4 per page on phones, 6 on TVs); dashboards with >12 insights display `12 of N tiles` in the header and list omitted insights with an **Open in PostHog ↗** link on the last page. Tap any insight tile for full stats & breakdowns.
- GitHub shows the top 3 PRs per section inline with direct links, plus **`All N ↗`** buttons and clickable KPI tiles / repo chips opening the full scrollable PR & release list in a detail sheet.
- Agents shows 8 sessions, 5 on the TV, and the log reader keeps the newest 16.
- 10 alerts at a time.

**What it needs on the network.**

- It listens on `0.0.0.0:8787` by default, on every interface (`src/config.js`). `SPAREGLASS_HOST=127.0.0.1` keeps it on the machine.
- The phone or TV has to be able to reach that machine: the same Wi-Fi, or Tailscale. Guest Wi-Fi that isolates clients, and separate VLANs, do not work.
- `npm run url` labels each interface (`Wi-Fi (en0)`, `Bonjour (.local)`, `Tailscale`, `Virtual`) and puts Wi-Fi/LAN first; pass `--qr` for a scannable terminal QR code.
- HTTPS comes only from Tailscale Serve. Without it there is no Screen Wake Lock, no service worker and no installable app on Android, because browsers require a secure context; a silent looping video is the fallback for keeping the screen on.
- After reading `?t=` or claiming `?pair=<code>`, the client stores the token in `localStorage` and strips it from the browser address bar with `history.replaceState`.
- The machine has to be awake with the process running. When it sleeps, screens keep the last data and show "<name> offline" until it comes back.

**Integrations are read-only, while agent control is explicitly scoped.** Spareglass reads PostHog, Search Console, App Store Connect, GitHub, Paddle, Stripe, Supabase and tickers without writing back to them. For agents:

- you cannot comment on a PR, mark a GitHub notification read, or change anything in PostHog;
- interactive agent controls (answering permissions, `Esc` interrupt, confirmed stop, resume, jump to terminal) require `act` scope (TVs default to `view`-only) and are audit logged; prompting/queueing requires `admin` scope and never auto-answers a pending permission;
- Antigravity, Cursor and Grok use read-only harness adapters (`501` on interrupt/stop/prompt);
- `Esc`, stop and prompts type into a session only when exactly one iTerm tab (same folder path) or Terminal tab (title names the folder) matches and is running something other than a shell; otherwise, or if the session has ended or was lost, nothing is sent (`409`). They are not offered for Codex, Ghostty or Warp;
- configuration lives in `config.json` and `.env` on the machine running it, so a change means editing the file and restarting; the Options sheet writes `data/settings.json` (`src/store.js:31-40`) and paired screens/audit live in `data/screens.json`;
- agent slots, finished-unseen state, and interrupted (`lost`) sessions persist in `data/agents.json` across restarts (never auto-resumed); live alerts stay in memory.

**The numbers are estimates.**

- Token counts come from the agents' own logs, so a tool that writes no log shows nothing, and Cursor and Grok write no token counts at all, only activity (`src/usage.js:121-127`).
- Costs are API list prices from `DEFAULT_PRICING` (`src/config.js`), not your bill; when any model has no matching price rule, the hero explicitly notes `· N unpriced` alongside the total.
- Both local token/cost pages and PostHog Analytics queries evaluate "today" in the host's local timezone.

## Documentation

- [Guide](docs/guide.md) — Agent Watcher and Away mode, PostHog projects and dashboards, the macro pad, ticker types, ops integrations, each screen type, the API, and code layout.
- [Plugin SDK](docs/plugins.md) — Zero-build local module architecture (`modules/` and `data/modules/`).
- [Local MCP Server](docs/mcp.md) — Connect Claude Code, Antigravity, or Codex to Spareglass over stdio MCP.
- [Roadmap](ROADMAP.md) ([interactive HTML tracker](docs/roadmap.html)) — Competitor analysis, RICE + strategic alignment ranked backlog, and phased plan.
- [Ontology](docs/ontology.md) — entities, relations, and local-only rules (reading map for humans and AI agents).

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers running from a checkout, the house rules, and what a good change looks like. Run `npm test` before sending a change. Code in `public/` must stay ES2017 (`npx acorn --ecma2017 public/app.js` checks it), because it has to run on old TV and phone browsers.

## License

Copyright (C) 2026 Spareglass contributors.

Spareglass is free software under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You can use, change and share it. If you give others a modified version, or let others use a modified version over a network, you have to make your modified source available to them under the same license. Running it unchanged for yourself asks nothing of you.
