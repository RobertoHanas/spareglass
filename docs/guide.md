# Spareglass guide

Everything about setting up and running Spareglass. For the overview, see the [README](../README.md).

## 1. Run it

It runs on macOS, Windows or Linux. Same server, same screens; only the way it starts at login and the Mac-control buttons differ (see [Platforms](#platforms) at the end).

```bash
cp .env.example .env                 # PostHog key, optional Paddle / Stripe / Supabase / GitHub...
cp config.example.json config.json   # optional: projects, tickers, macro pages, integrations
npm test
npm run install-agent                # starts at login, restarts on crash, prints device links
npm run install-hooks                # Agent Watcher hooks (or double-click "Install Agent Hooks.command")
```

`npm start` runs it in the foreground instead. `npm run url` prints the device links again at any time.

- **macOS:** double-click **Start Spareglass.command**. Logs go to `data/spareglass.log`. After changing `.env` or `config.json`, run it again or `launchctl kickstart -k gui/$(id -u)/com.spareglass.server`.
- **Windows:** double-click **Start Spareglass.cmd**. Logs go to `data\spareglass.log`. After changing `.env` or `config.json`, run `npm run install-agent` again (or restart the task in Task Scheduler).
- **Linux:** `bash ./start-spareglass.sh`. Logs go to `data/spareglass.log`, or `journalctl --user -u spareglass -f` with the systemd unit. After changing `.env` or `config.json`, `systemctl --user restart spareglass`. If `.env` sets `SPAREGLASS_PORT`, use the same port in the unit.

`.env`, `config.json` and `data/` (token, settings, history) are git-ignored, so your keys and choices never end up in the repo.

**Updating:** run Spareglass straight from your clone. To update, `git pull`, then restart it the way you started it (see above). Your `.env`, `config.json` and `data/` aren't touched by updates, so screens keep their token and settings.

---

## 2. Agent Watcher

`npm run install-hooks` adds Spareglass's hooks to `~/.claude/settings.json` and a `notify` program to `~/.codex/config.toml`. It backs up both files first, leaves your own hooks alone, and is safe to run twice. Codex runs only one `notify` program, so if another tool already has it, Spareglass runs first and then calls that program with the same details, and both keep working. `npm run uninstall-hooks` removes exactly what it added and puts the original `notify` line back. Restart running agent sessions afterwards.

What each screen shows:

- **Working**: what the agent just did (`Edit src/pages/blog/[slug].astro`)
- **Needs you**: Claude is waiting for input or permission. The screen chimes and flashes, jumps to the Agents page, and the header shows "1 agent needs you" on every page.
- **Done**: finished and waiting for your next prompt (Claude Code `Stop`, Codex turn complete)

Each session has **Open** (brings your terminal forward, or Codex), **Editor** (opens the project folder in your editor) and **Dismiss**. **Open** is macOS-only (it needs `open -a`); on Windows and Linux **Editor** opens the folder in your default app and **Open** says why it cannot.

`Esc`, **Stop** and prompts (macOS) type only into the session's own tab. iTerm is matched on the exact folder path; Terminal on a tab or window title that names the folder. The tab must also be running something other than a shell, so a prompt is never typed at a shell prompt after the agent has exited. If no such tab or more than one matches, or the session has ended or was lost in a restart, nothing is sent and the screen says why. They are not available for Codex, and are refused when the terminal is Ghostty or Warp.

A prompt sent while a session is working is queued (one per session) and typed when the turn finishes and no subagent is still running. It is tried once: if it cannot be delivered it stays on the tile with the reason until you cancel it. The queue does not survive a server restart.

### Away mode: approve from the screen

Turn on **Away mode** on the Agents page. When Claude Code asks permission for a tool, the request shows on every screen with **Allow** and **Deny** and a countdown. If nobody answers within the wait time (30 to 115 s, set in Options), the request falls back to the normal terminal prompt. With Away mode off, the hook answers instantly and the terminal behaves exactly as before.

Only Claude Code exposes a permission hook, so Codex sessions show status only. This uses Claude Code's `PermissionRequest` hook. If your Claude Code version doesn't send it, requests still show up as "needs you" through the Notification hook, just without the buttons.

`npm run install-hooks` subscribes to `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PreCompact`, `SubagentStart`, `SubagentStop`, `Notification`, `Stop`, `SessionEnd` and `PermissionRequest`. Run it again after updating so new events are added. Questions Claude asks you are answered in the terminal.

### Budget

The **Budget** card compares the estimated API cost of the last 5 hours and 7 days with caps you set yourself. It is not your provider's usage limit, which local logs do not contain. Set the caps in `config.json` (the older key `usageLimits` still works):

```json
"budgets": { "claude": { "h5": 20, "d7": 150 } }
```

### Options

Every screen has an **Options** sheet (Agents page, or "Screen options" on the Mac page):

- *Every screen*: Away mode, wait time, quiet "finished" alerts during focus, how long finished sessions stay listed, which terminal and editor to open
- *This screen*: sound for "needs you", sound for "finished", sound for ticker increases, screen flash, jump to Agents, full-screen focus display, ticker crawl (TV)
- *Pages on this screen*: choose which pages this device shows

---

## 3. Focus display (optional, Ikuna)

Off by default. If you use the [Ikuna](https://ikuna.app) macOS app, turn it on with `"ikuna": { "enabled": true }` in `config.json`. Spareglass then adds a Focus page and a Focus row to the macro pad.

Spareglass starts Ikuna's own MCP helper (`npx -y ikuna-mcp`, the same bridge Claude uses) and reads today's sessions and focus blocks plus your recent focus score. Ikuna must be running. If Ikuna asks you to approve a new client, allow **spareglass** in Ikuna > Settings > AI Connections.

States, worked out from the last few minutes of activity:

| State | When |
|---|---|
| **Deep focus** (blue) | Focus Shield is armed, or an Ikuna deep-work block is live |
| **Drifting** (amber) | 8+ app switches in 15 minutes, or an entertainment app in front during focus |
| **Working** (green) | Active, not in a deep block |
| **On a break** (violet) | Inactive for under 15 minutes |
| **Away** (gray) | Longer than that |

The page shows a ring (Focus Shield time left, time in the current block, or progress toward your daily goal), deep work today vs `goalMinutes` (default 4h), focus score, switches, attention span, and today's timeline coloured by category with deep-work blocks underlined. **Focus 25 / 50 / 90** arm Ikuna's Focus Shield; **End focus** cancels it.

**Takeover:** while Focus Shield runs or you're in a deep block, phones switch to a full-screen view: big countdown, "Back at 11:58", a red DO NOT DISTURB sign for anyone walking in, and a gentle "8 switches in 15 min. Back to it?" if you drift. Tap to peek at the normal pages for a minute. The takeover steps aside whenever an agent needs you. During focus, "finished" agent alerts arrive silently; "needs you" alerts always come through.

Tune it in `config.json`: `"ikuna": { "enabled": true, "goalMinutes": 240, "driftSwitches": 8, "pollSeconds": 60 }`.

---

## 4. PostHog projects and dashboards

With only `POSTHOG_PERSONAL_API_KEY` in `.env`, Spareglass lists your PostHog projects itself. Open **Options** on any screen:

- **PostHog projects**: tap projects on or off. Each one becomes an Analytics page.
- **PostHog dashboards**: choose a project, then tap up to 4 of its dashboards. Each becomes one or more Dashboard pages (4 tiles per page on phones, 6 on the TV).

Choices apply to every screen and are saved on the Mac. Until you choose, Spareglass uses `posthog.projects` and `posthog.dashboards` from `config.json`, or every project that has events.

Dashboard tiles run each insight's own query, so they're current even if nobody has opened the dashboard in PostHog. Trends show the total, the latest value and a sparkline; funnels show conversion and steps; breakdowns (pie, bar value) show the top values; SQL insights show a line or a small table; retention shows the average next-period return. Other chart types (paths, maps) link out to PostHog.

The personal API key needs these read scopes: **Project, Dashboard, Insight, Query**.

`config.json` can add a display name and key events per project:

```json
"posthog": {
  "projects": [{ "id": "10001", "name": "Main", "events": ["app_launched"] }],
  "dashboards": [{ "project": "10001", "id": "20001" }]
}
```

Tickers can name a project instead of using its id (`"project": "Main"`), and `"unique": true` counts people instead of events.

---

## 5. Macro pad

The defaults have three pages: **Media** (previous, play/pause, next, volume, mute), **Apps** (iTerm, Antigravity, Claude, Codex, Chrome, PostHog) and **Mac** (Mission Control, screenshot, lock screen, sleep display). With the focus source on, a **Focus** page (Shield 25/50/90, end) comes first. Replace them with `macro.pages` in `config.json` (see `config.example.json`).

| type | does | fields |
|---|---|---|
| `focus` | arms Ikuna Focus Shield | `minutes` |
| `focus-cancel` | ends Focus Shield | |
| `shortcut` | runs a macOS Shortcut (macOS only) | `value` (name) |
| `open` | opens an app (`args: ["-a", "Notes"]`, macOS only) or a folder | `args`, e.g. `["-a", "Notes"]` |
| `url` | opens a URL in the default browser | `value` |
| `keys` | presses a key combo (macOS only) | `key` (`"k"`, `"space"`, `"return"`, `"up"`…), `modifiers` (`command`, `shift`, `option`, `control`) |
| `http` | calls a webhook (Home Assistant, n8n, Zapier…) | `url`, `method`, `headers`, `body` |
| `exec` | runs a program | `cmd`, `args` |

`icon` is any short text or symbol, `color` is `blue`, `green`, `amber`, `red`, `violet` or `gray`.
`keys` needs Accessibility permission for node: System Settings > Privacy & Security > Accessibility.

On Windows and Linux, `keys`, `shortcut` and `open` with `-a` cannot run: those buttons show greyed out with "macOS only" under the label. `http`, `url` and `exec` work everywhere, so that is where your portable buttons go. See [Platforms](#platforms).

**Dedicated macro pad:** open a screen with `&pages=macro,agents` and it shows only those pages. An old Android phone makes a good stand-alone macro pad and agent pager this way. `&pages=all` resets it.

---

## 6. Business tickers

Add tickers in `config.json` (`tickers`, see `config.example.json`). Secrets live in `.env` and can be referenced as `${NAME}`.

| type | value | needs |
|---|---|---|
| `posthog-event` | count of an event today (or `"period": "7d"`), compared with yesterday; `"unique": true` counts people | PostHog key, `project` (id or name), `event` |
| `paddle` | `metric`: `mrr`, `revenue_today` (excl. tax), `active_subscriptions`; `currency` filters to one currency | `PADDLE_API_KEY` (read-only key; `pdl_sdbx_` keys use the sandbox API) |
| `stripe` | `metric`: `mrr`, `revenue_today`, `customers_today` | `STRIPE_SECRET_KEY` (a restricted read key is fine) |
| `supabase` | rows in `table`, optional `since`: `today` or `24h` (`column`, default `created_at`), `filter` | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` |
| `json` | a number at `path` in any JSON API | `url`, `headers`, `path` |
| `command` | stdout of a local program: a number, or `{"value": 4, "sub": "unread"}` | `cmd`, `args` |

Each tile shows the value, change vs its comparison, and a sparkline of recent samples. When a value goes up during the day, every screen gets a toast and a soft chime (set `"alert": false` to silence one ticker). On the TV, the tickers also crawl along the bottom.

For tools without a public API, point a `command` ticker at a small script that prints the number.

---

## 7. Ops integrations

Configured under `integrations` in `config.json` (see `config.example.json` for the full block). Secrets go in `.env`. Each page shows exactly which `.env` key is still missing.

| Integration | `.env` | Notes |
|---|---|---|
| Search Console | `GSC_SERVICE_ACCOUNT_FILE` (path to the service account JSON) | Add the service account's email as a user on each property. `properties` takes host names; Spareglass finds the matching domain or URL-prefix property. Data runs through yesterday. |
| App Store Connect | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_FILE` (path to the `.p8`), `ASC_VENDOR_NUMBER` | Installs and updates come from the daily Sales reports (vendor number: Payments and Financial Reports). Ratings come from the public App Store lookup for the `countries` you list. Crash-free rate is not exposed by the API, so it shows "unread". |
| Apple release blockers | none | The Developer ID certificate is read from the Mac's keychain (`security find-certificate`); on Windows and Linux set `integrations.apple.developerIdCert.pem` to a certificate file instead, or the row stays "unread" and says why. Membership expiry has no API: it shows "unread" next to your expected date, or the date you set as `membership.verified` after checking developer.apple.com/account. A pending agreement is detected from App Store Connect's "required agreement" error. Days remaining turn amber at 45 and red at 14. |
| GitHub | `GITHUB_TOKEN` | A fine-grained token with read access to pull requests, contents and commit statuses. Alerts when a new review is requested or a PR's checks start failing. |
| Sparkle | none | Reads each appcast and alerts when a new build is published. `adoption` counts people per `app_build` on `app_launched` in PostHog over 7 days and shows the share on the newest build. |

Refresh cadence: GitHub every 5 minutes, Sparkle every 15, the rest every 30.

---

## 8. The screens

**Away from home, or if the Wi-Fi link doesn't connect:** install Tailscale on the phone, sign in with the same account as the computer running Spareglass, and use the Tailscale link `npm run url` prints. Spareglass prints it automatically when Tailscale is running there. If that machine uses a Tailscale exit node, turn on "Allow Local Network Access" or the home Wi-Fi link stops working.

**Full screen:** iPhone: open Spareglass from its home-screen icon. Android and TV browsers: Options > Full screen (on phones it also locks to landscape where the browser allows).

**Keep the screen on:** Options > Keep screen on (on by default). It uses the Screen Wake Lock API on HTTPS pages, and a hidden silent looping video on plain HTTP, where browsers don't offer the API. Browsers only start the video after a tap, so tap once after opening Spareglass. Options shows which method is active.

**HTTPS and installing as an app:** Chrome on Android only installs a real app from an `https://` page; on `http://` it adds a shortcut. Run `npm run https` (on macOS that is also **Enable HTTPS.command**; on Windows and Linux it finds `tailscale` for you, or run `tailscale serve --bg 8787` by hand) to give Spareglass a private `https://<mac>.<tailnet>.ts.net` address through Tailscale Serve. Only devices on your tailnet can open it; nothing is public. `npm run url` lists it first once it's set up. Undo with `tailscale serve reset`.

### iPhone
1. Same Wi-Fi as the Mac. Open the printed `http://<name>.local:8787/?t=...` link in **Safari**.
2. Share > **Add to Home Screen**, and open it from the icon (full screen).
3. Settings > Display & Brightness > **Auto-Lock: Never**. Optional: **Guided Access** to lock the phone to it.
4. Tap once after opening so sounds can play (iOS needs one tap before audio).

### Android
Open the **IP address** link (or the HTTPS link above) (older Android doesn't resolve `.local`), add it to the home screen, and turn on Developer options > **Stay awake**. Give the Mac a fixed IP in your router.

### Samsung TV
- **No install:** open `http://<mac-ip>:8787/?t=<token>&mode=tv` in the TV's Internet app and bookmark it.
- **TV app:** `npm run tizen` builds `tizen/build/`, a small Tizen app that waits for your Mac and then opens the TV layout. Install it with Tizen Studio (Developer mode on the TV: Apps, type `1 2 3 4 5`, enter the Mac's IP):

```bash
TIZEN=~/tizen-studio/tools/ide/bin/tizen
~/tizen-studio/tools/sdb connect <tv-ip>
$TIZEN package -t wgt -s <your-certificate-profile> -- tizen/build
$TIZEN install -n Spareglass.wgt -- tizen/build
```

The TV shows every page as a card, with the ticker crawl along the bottom. The remote's arrows move between buttons, OK presses, Back closes Options.

Phones rotate through the pages every 15 s, skipping Control and skipping Agents unless a session is active. Rotation pauses for a minute after you touch the screen.

---

## Screen care
Pure black, a few pixels of shift every 2 minutes against burn-in, 40% dimming from 23:00 to 07:00. When the Mac sleeps, screens keep the clock and last data and show "Mac offline", then reconnect by themselves.

## Security
- Listens on your LAN; `SPAREGLASS_HOST=127.0.0.1` keeps it local.
- Every `/api/` route except `/api/health` and `/api/pair/claim` needs a token (timing-safe compare). Delete `data/token` and restart to rotate the host token.
- Failed pairing claims are capped per address and over all addresses; hitting a cap cancels the live codes and pauses pairing for 5 minutes.
- Browsers on other origins are rejected. The Tizen/file app (Origin `null`) is allowed on `/api/` and still needs a token.
- Actions and macro buttons are defined only in config and run with `execFile` (no shell). Screens send an id, never a command.
- Away mode lets any screen with the token approve agent tool calls. Keep the token to your own devices, and leave Away mode off when you don't need it.
- Plain HTTP on your home network. Don't expose the port to the internet; use Tailscale for remote access.

## API

| route | |
|---|---|
| `GET /api/health` | liveness (no auth) |
| `GET /api/data` | everything the UI shows |
| `GET /api/stream` | SSE: `agents`, `focus`, `tickers`, `settings`, `alert`, `refreshed` |
| `POST /api/refresh` | refresh all sources now |
| `POST /api/action/:id` | run an action or macro button |
| `GET/POST /api/settings` | shared settings (Agent Watcher, PostHog projects and dashboards) |
| `GET /api/posthog/catalog` | your PostHog projects |
| `GET /api/posthog/dashboards?project=ID` | a project's dashboards |
| `POST /api/hooks/claude`, `/api/hooks/codex` | used by the hook script |
| `POST /api/agents/:id/decide` | `{requestId, behavior: "allow" \| "deny"}` |
| `POST /api/agents/:id/open` | `{target: "app" \| "editor"}` |
| `POST /api/agents/:id/dismiss` | |
| `POST /api/agents/:id/interrupt`, `/stop`, `/resume` | stop needs `{confirm: true}` |
| `POST /api/agents/:id/prompt`, `/prompt/cancel` | admin; `{prompt}` |
| `POST /api/pair/claim` | `{code}` from a new screen (no token) |
| `POST /api/focus/start`, `/api/focus/stop` | `{minutes}` |
| `POST /api/client-error` | screens report display errors to `data/spareglass.log` |

Token goes in `X-Spareglass-Token` or `?t=`.

## Layout

```
server.js              entry, --urls prints device links
src/app.js             HTTP server, routes, scheduling
src/events.js          SSE hub and alert feed
src/agents.js          Agent Watcher state, Away mode decisions
src/ikuna.js           MCP stdio client, focus state
src/tickers.js         business ticker sources and change alerts
src/actions.js         actions and the macro pad: which ones this platform can run
src/platform.js        platform adapters: keystrokes, open, battery, keychain, login service
src/integrations.js    Search Console, App Store Connect, Apple release blockers, GitHub, Sparkle
src/usage.js           Claude Code, Codex and Antigravity token logs; Cursor and Grok activity
src/posthog.js         HogQL queries
src/store.js           settings and ticker history in data/
src/system.js          battery / load / memory
hooks/spareglass-hook.mjs  Claude Code hook + Codex notify bridge (never blocks an agent if Spareglass is down)
scripts/               login service (LaunchAgent / systemd / Task Scheduler) and hook installers
public/                screen UI (ES2017, flexbox only, for old TV and Android browsers)
tizen/                 Samsung TV app
demo/run.mjs           demo mode with made-up data (npm run demo)
test/                  node:test suites
```

## License

AGPL-3.0-only, see [LICENSE](../LICENSE). Options on every screen shows the version, the license and a link to the source code. If you run a modified copy that other people use, point that link at your own source with `"sourceUrl": "https://github.com/you/your-fork"` in `config.json`.

---

## Platforms

One server, three operating systems. The screens are browsers, so they are the same everywhere.

| Feature | macOS | Windows | Linux |
|---|---|---|---|
| Dashboard, agents, costs, analytics, tickers, GitHub, Sparkle | yes | yes | yes |
| Agent Watcher hooks and Away mode | yes | yes | yes |
| Macro pad: webhooks, links, `exec` commands | yes | yes | yes |
| Macro pad: keystrokes (`keys`), Shortcuts (`shortcut`), open an app by name (`open` with `-a`) | yes | no | no |
| Opening a folder (session "Editor") | in the app you choose | in the default app | in the default app |
| Battery on the host page | `pmset` | WMI | `/sys/class/power_supply` |
| Load average | yes | no (shows a dash) | yes |
| Developer ID certificate | keychain | certificate file | certificate file |
| Start at login | LaunchAgent | Task Scheduler | systemd user unit |

**What "no" looks like.** A button this machine cannot run still appears on the pad, greyed out, with the reason under its label (`macOS only`, or `not installed here` when an `exec` command is missing). Pressing one returns that same sentence instead of a server error, and nothing is spawned. The `/api/data` payload carries the same information (`platform.features`, and `unsupported` on the affected actions and macro buttons), so a screen can always explain itself.

**Defaults per platform.** macOS starts with the AppleScript macro pad and its `pmset` actions. Windows starts with a portable pad plus a **Lock screen** button (`rundll32.exe user32.dll,LockWorkStation`, the nearest thing to the Mac's "Sleep display"), and Linux with the portable pad alone, because the macOS defaults would be dead buttons there. Add your own `exec`, `http` and `url` buttons in `config.json`. A `config.json` written on a Mac still works everywhere: the Mac-only buttons simply show as unavailable.

**Windows notes.** `npm run install-agent` creates a Task Scheduler entry that runs `Start Spareglass.cmd` at logon; remove it with `npm run uninstall-agent`. Allow Node through Windows Firewall on the private network the first time Windows asks, or phones can't reach it. `data\token` holds the screen token as on macOS, but Windows ignores the file mode it is written with, so its protection is the folder's ACL: keep the checkout under your user profile if that matters to you. The agent hooks are Node scripts and work the same, so `npm run install-hooks` is all the Agent Watcher needs.

**Linux notes.** `npm run install-agent` writes `~/.config/systemd/user/spareglass.service` and enables it. It restarts on a crash; to survive logout, `sudo loginctl enable-linger $USER`. Without systemd, `bash ./start-spareglass.sh` runs it in the background with `nohup`.
