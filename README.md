# Glance

An ambient dashboard and control surface that runs on your Mac and shows up on any screen in the house: an old iPhone on a charger, a retired Android phone, a Samsung TV.

It watches your AI coding agents (token use, cost, sessions, permission requests you can approve from across the room), your product analytics, revenue tickers, search traffic, app releases and GitHub, and turns spare screens into a macro pad for the Mac.

![Glance on a phone in landscape](docs/screenshots/phone-agents.png)

- No dependencies. Node 18 or newer, macOS for the Mac-side features.
- Everything stays on your machine: the server reads local agent logs and calls the APIs you configure with your own keys.
- Screens are plain web pages (ES2017, flexbox), so a 2018 Android browser or a Samsung TV runs them.

## Quick start

```bash
git clone https://github.com/RobertoHanas/glance.git
cd glance
npm run demo        # made-up data, no keys needed: http://localhost:8787/?t=demo
```

For real data:

```bash
cp .env.example .env                 # API keys (all optional)
cp config.example.json config.json   # projects, tickers, macro pages (optional)
npm test
npm run install-agent                # starts at login, restarts on crash, prints device links
```

Or double-click **Start Glance.command** in Finder.

| Page | What it does |
|---|---|
| **Agent tokens** | Today, 7 days and a 14-day trend for Claude Code, Codex and Antigravity from their local logs, with a cost estimate per model; Cursor and Grok activity |
| **Analytics** | PostHog per project: live visitors, today vs yesterday, trend, top pages, key events. Pick projects in Options |
| **Dashboards** | Any PostHog dashboard (up to 4) as tiles: numbers, trend lines, funnels, breakdowns, SQL tables |
| **Business** | Tickers for Paddle or Stripe MRR, revenue, signups, diagnostics, replies, anything with a number. They alert when a value goes up |
| **Focus** | Live Ikuna focus state, Focus Shield countdown, deep work vs goal, context switches, today's timeline. Takes over the whole screen while you're in deep work |
| **Search Console** | Per property: clicks and impressions over 7 and 28 days, change vs the previous week, average position, daily clicks, top queries |
| **Apps** | App Store Connect installs and updates (7 days), rating, live version; Sparkle feeds (version, build, publish date); update adoption from PostHog |
| **Release** | What breaks a release: Developer ID certificate expiry (from the keychain), membership expiry, App Store review status, pending agreements, with days remaining |
| **GitHub** | Open PRs per repo, PRs waiting for your review, PRs with failing checks, latest release per repo |
| **Costs** | Estimated spend per tool (Claude Code, Codex, Gemini via Antigravity) today and over 7 days, plus the top models by cost |
| **Agents** | Every Claude Code, Codex, Antigravity, Cursor and Grok session from the last 12 hours, read from their logs. With the hooks installed, Claude Code and Codex sessions also show working / needs you / done live, and **Away mode** lets you allow or deny permission requests from the screen |
| **Macro pad** | Pages of big buttons that run things on the Mac: Focus Shield, media, apps, keystrokes, Shortcuts, webhooks |
| **Mac** | Battery, load, memory, quick actions, screen options |

Pages are grouped into sections: **Now** (focus, agents, tokens, costs), **Growth** (PostHog analytics and dashboards, Search Console), **Business** (tickers), **Ship** (apps and releases, Apple release blockers, GitHub) and **Control** (macro pad, Mac). Tap a section name to jump to it; the dots show the pages inside the current section. Phones rotate through every section except Control, and include Agents whenever a session is active. The TV shows one section at a time as cards and moves to the next every 30 seconds.

Updates arrive instantly over Server-Sent Events. Heavy sources refresh every 5 minutes, tickers every 2, the focus source every minute.

Every page has an Options button (the gear): keep the screen on, full screen, sounds, which pages this screen shows, and the shared Agent Watcher and PostHog settings.

| | |
|---|---|
| ![Costs](docs/screenshots/phone-costs.png) | ![Dashboards](docs/screenshots/phone-dashboard.png) |
| ![TV](docs/screenshots/tv.png) | ![Options](docs/screenshots/phone-options.png) |

---

## 1. Run it on the Mac

```bash
cp .env.example .env                 # PostHog key, optional Paddle / Stripe / Supabase / GitHub...
cp config.example.json config.json   # optional: projects, tickers, macro pages, integrations
npm test
npm run install-agent                # starts at login, restarts on crash, prints device links
npm run install-hooks                # Agent Watcher hooks (or double-click "Install Agent Hooks.command")
```

`npm start` runs it in the foreground instead. `npm run url` prints the device links again at any time. Logs go to `data/glance.log`.
After changing `.env` or `config.json`, double-click **Start Glance.command** or run `launchctl kickstart -k gui/$(id -u)/com.glance.server`.

`.env`, `config.json` and `data/` (token, settings, history) are git-ignored, so your keys and choices never end up in the repo.

**Updating:** run Glance straight from your clone. To update, `git pull`, then double-click **Start Glance.command** (or run the `launchctl kickstart` line above). Your `.env`, `config.json` and `data/` aren't touched by updates, so screens keep their token and settings.

---

## 2. Agent Watcher

`npm run install-hooks` adds Glance's hooks to `~/.claude/settings.json` and a `notify` program to `~/.codex/config.toml`. It backs up both files first, leaves your own hooks alone, and is safe to run twice. `npm run uninstall-hooks` removes exactly what it added. Restart running agent sessions afterwards.

What each screen shows:

- **Working**: what the agent just did (`Edit src/pages/blog/[slug].astro`)
- **Needs you**: Claude is waiting for input or permission. The screen chimes and flashes, jumps to the Agents page, and the header shows "1 agent needs you" on every page.
- **Done**: finished and waiting for your next prompt (Claude Code `Stop`, Codex turn complete)

Each session has **Open** (brings your terminal forward, or Codex), **Editor** (opens the project folder in your editor) and **Dismiss**.

### Away mode: approve from the screen

Turn on **Away mode** on the Agents page. When Claude Code asks permission for a tool, the request shows on every screen with **Allow** and **Deny** and a countdown. If nobody answers within the wait time (30 to 115 s, set in Options), the request falls back to the normal terminal prompt. With Away mode off, the hook answers instantly and the terminal behaves exactly as before.

Only Claude Code exposes a permission hook, so Codex sessions show status only. This uses Claude Code's `PermissionRequest` hook. If your Claude Code version doesn't send it, requests still show up as "needs you" through the Notification hook, just without the buttons.

### Options

Every screen has an **Options** sheet (Agents page, or "Screen options" on the Mac page):

- *Every screen*: Away mode, wait time, quiet "finished" alerts during focus, how long finished sessions stay listed, which terminal and editor to open
- *This screen*: sound for "needs you", sound for "finished", sound for ticker increases, screen flash, jump to Agents, full-screen focus display, ticker crawl (TV)
- *Pages on this screen*: choose which pages this device shows

---

## 3. Focus display (optional, Ikuna)

Off by default. If you use the [Ikuna](https://ikuna.app) macOS app, turn it on with `"ikuna": { "enabled": true }` in `config.json`. Glance then adds a Focus page and a Focus row to the macro pad.

Glance starts Ikuna's own MCP helper (`npx -y ikuna-mcp`, the same bridge Claude uses) and reads today's sessions and focus blocks plus your recent focus score. Ikuna must be running. If Ikuna asks you to approve a new client, allow **glance** in Ikuna > Settings > AI Connections.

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

With only `POSTHOG_PERSONAL_API_KEY` in `.env`, Glance lists your PostHog projects itself. Open **Options** on any screen:

- **PostHog projects**: tap projects on or off. Each one becomes an Analytics page.
- **PostHog dashboards**: choose a project, then tap up to 4 of its dashboards. Each becomes one or more Dashboard pages (4 tiles per page on phones, 6 on the TV).

Choices apply to every screen and are saved on the Mac. Until you choose, Glance uses `posthog.projects` and `posthog.dashboards` from `config.json`, or every project that has events.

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
| `shortcut` | runs a macOS Shortcut | `value` (name) |
| `open` | `open …` | `args`, e.g. `["-a", "Notes"]` |
| `url` | opens a URL on the Mac | `value` |
| `keys` | presses a key combo | `key` (`"k"`, `"space"`, `"return"`, `"up"`…), `modifiers` (`command`, `shift`, `option`, `control`) |
| `http` | calls a webhook (Home Assistant, n8n, Zapier…) | `url`, `method`, `headers`, `body` |
| `exec` | runs a program | `cmd`, `args` |

`icon` is any short text or symbol, `color` is `blue`, `green`, `amber`, `red`, `violet` or `gray`.
`keys` needs Accessibility permission for node: System Settings > Privacy & Security > Accessibility.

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
| Search Console | `GSC_SERVICE_ACCOUNT_FILE` (path to the service account JSON) | Add the service account's email as a user on each property. `properties` takes host names; Glance finds the matching domain or URL-prefix property. Data runs through yesterday. |
| App Store Connect | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_FILE` (path to the `.p8`), `ASC_VENDOR_NUMBER` | Installs and updates come from the daily Sales reports (vendor number: Payments and Financial Reports). Ratings come from the public App Store lookup for the `countries` you list. Crash-free rate is not exposed by the API, so it shows "unread". |
| Apple release blockers | none | The Developer ID certificate is read from the Mac's keychain (`security find-certificate`). Membership expiry has no API: it shows "unread" next to your expected date, or the date you set as `membership.verified` after checking developer.apple.com/account. A pending agreement is detected from App Store Connect's "required agreement" error. Days remaining turn amber at 45 and red at 14. |
| GitHub | `GITHUB_TOKEN` | A fine-grained token with read access to pull requests, contents and commit statuses. Alerts when a new review is requested or a PR's checks start failing. |
| Sparkle | none | Reads each appcast and alerts when a new build is published. `adoption` counts people per `app_build` on `app_launched` in PostHog over 7 days and shows the share on the newest build. |

Refresh cadence: GitHub every 5 minutes, Sparkle every 15, the rest every 30.

---

## 8. The screens

**Away from home, or if the Wi-Fi link doesn't connect:** install Tailscale on the phone, sign in with the same account as the Mac, and use the Tailscale link `npm run url` prints. Glance prints it automatically when Tailscale is running on the Mac. If the Mac uses a Tailscale exit node, turn on "Allow Local Network Access" or the home Wi-Fi link stops working.

**Full screen:** iPhone: open Glance from its home-screen icon. Android and TV browsers: Options > Full screen (on phones it also locks to landscape where the browser allows).

**Keep the screen on:** Options > Keep screen on (on by default). It uses the Screen Wake Lock API on HTTPS pages, and a hidden silent looping video on plain HTTP, where browsers don't offer the API. Browsers only start the video after a tap, so tap once after opening Glance. Options shows which method is active.

**HTTPS and installing as an app:** Chrome on Android only installs a real app from an `https://` page; on `http://` it adds a shortcut. Double-click **Enable HTTPS.command** (or run `tailscale serve --bg 8787`) to give Glance a private `https://<mac>.<tailnet>.ts.net` address through Tailscale Serve. Only devices on your tailnet can open it; nothing is public. `npm run url` lists it first once it's set up. Undo with `tailscale serve reset`.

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
$TIZEN install -n Glance.wgt -- tizen/build
```

The TV shows every page as a card, with the ticker crawl along the bottom. The remote's arrows move between buttons, OK presses, Back closes Options.

Phones rotate through the pages every 15 s, skipping Control and skipping Agents unless a session is active. Rotation pauses for a minute after you touch the screen.

---

## Screen care
Pure black, a few pixels of shift every 2 minutes against burn-in, 40% dimming from 23:00 to 07:00. When the Mac sleeps, screens keep the clock and last data and show "Mac offline", then reconnect by themselves.

## Security
- Listens on your LAN; `GLANCE_HOST=127.0.0.1` keeps it local.
- Every `/api/` route except `/api/health` needs the token (timing-safe compare). Delete `data/token` and restart to rotate it.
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
| `POST /api/focus/start`, `/api/focus/stop` | `{minutes}` |
| `POST /api/client-error` | screens report display errors to `data/glance.log` |

Token goes in `X-Glance-Token` or `?t=`.

## Layout

```
server.js              entry, --urls prints device links
src/app.js             HTTP server, routes, scheduling
src/events.js          SSE hub and alert feed
src/agents.js          Agent Watcher state, Away mode decisions
src/ikuna.js           MCP stdio client, focus state
src/tickers.js         business ticker sources and change alerts
src/actions.js         actions, macro pad, key presses, webhooks
src/integrations.js    Search Console, App Store Connect, Apple release blockers, GitHub, Sparkle
src/usage.js           Claude Code, Codex and Antigravity token logs; Cursor and Grok activity
src/posthog.js         HogQL queries
src/store.js           settings and ticker history in data/
src/system.js          battery / load / memory
hooks/glance-hook.mjs  Claude Code hook + Codex notify bridge (never blocks an agent if Glance is down)
scripts/               LaunchAgent and hook installers
public/                screen UI (ES2017, flexbox only, for old TV and Android browsers)
tizen/                 Samsung TV app
demo/run.mjs           demo mode with made-up data (npm run demo)
test/                  node:test suites
```

## Contributing

Issues and pull requests are welcome. Run `npm test` before sending a change; client code must stay ES2017 (`npx acorn --ecma2017 public/app.js` checks it), since it has to run on old TV and phone browsers.

## License

MIT, see [LICENSE](LICENSE).
