<p align="center"><img src="docs/icon.png" width="128" alt="Spareglass icon"></p>

<h1 align="center">Spareglass</h1>

<p align="center">Turn the old phones and TVs in your drawer into always-on screens for your Mac:<br>your AI agents, your numbers, and a remote control, at a glance from across the room.</p>

<p align="center"><img src="docs/screenshots/phone-agents.png" width="720" alt="Spareglass on a phone in landscape: agent sessions, with a permission request you can allow or deny"></p>

## Why

You run Claude Code, Codex and Antigravity all day, ship apps, and watch analytics and revenue. All of that lives in terminals and browser tabs that are hidden behind whatever you're working on. Meanwhile there's an iPhone in a drawer, an Android from 2018, and a TV on the wall.

Spareglass runs a small server on your Mac and gives every spare screen a job:

- **See your agents.** Every Claude Code, Codex, Antigravity, Cursor and Grok session, what it's doing, and which one needs you. Approve or deny a Claude Code permission request from the phone on your desk.
- **Know what they cost.** Tokens and estimated spend per tool and per model, today and over 7 days, read straight from the agents' local logs.
- **Keep your numbers in view.** PostHog analytics and whole dashboards, Paddle or Stripe MRR and revenue, signups, Search Console, App Store installs and ratings, Sparkle update adoption.
- **Catch what breaks a release.** Developer ID certificate and membership expiry, App Store review state, pending agreements, GitHub PRs waiting for you or failing checks.
- **Control the Mac.** A macro pad with pages of big buttons: media, apps, keystrokes, Shortcuts, webhooks.

## Screenshots

| | |
|---|---|
| ![Costs per tool and model](docs/screenshots/phone-costs.png) | ![A PostHog dashboard as tiles](docs/screenshots/phone-dashboard.png) |
| ![The TV layout](docs/screenshots/tv.png) | ![Options, on every page](docs/screenshots/phone-options.png) |

## Try it in 30 seconds

```bash
git clone https://github.com/RobertoHanas/spareglass.git
cd spareglass
npm run demo
```

Open http://localhost:8787/?t=demo (add `&mode=tv` for the TV layout). The demo uses made-up data and needs no keys; buttons only log what they would run.

## Set it up for real

Needs Node 18 or newer. Mac-side features (macro pad, keychain, login agent) need macOS.

```bash
cp .env.example .env                 # your API keys, all optional
cp config.example.json config.json   # projects, tickers, macro pages, integrations
npm test
npm run install-agent                # starts at login, restarts on crash, prints the links for your screens
```

Or double-click **Start Spareglass.command**. Then open the printed link on each screen:

- **iPhone:** open it in Safari, Share > Add to Home Screen, and launch it from the icon for full screen.
- **Android:** open the IP-address link in Chrome. For a real installable app, double-click **Enable HTTPS.command** and use the `https://` link (needs Tailscale).
- **Samsung TV:** open the link with `&mode=tv` in the TV's browser, or build the small Tizen app with `npm run tizen`.

To see agent status live and approve requests from a screen, run `npm run install-hooks` (or double-click **Install Agent Hooks.command**). It adds Spareglass's hooks to Claude Code and Codex, backs up both settings files first, and `npm run uninstall-hooks` removes them again.

Your `.env`, `config.json` and `data/` are git-ignored, so `git pull` updates Spareglass without touching your keys or settings.

## What's on the screens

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

Pages are grouped into sections (Now, Growth, Business, Ship, Control). Phones rotate through them; the TV shows one section at a time as cards. Every page has an Options button for keeping the screen on, full screen, sounds and which pages that screen shows.

## Built for old screens

- Plain web pages (ES2017, flexbox only), so a 2018 Android browser or a Samsung TV runs them. No build step, no dependencies.
- Live updates over Server-Sent Events, with sounds, a screen flash and a toast when an agent needs you or a number goes up.
- Keeps the screen awake, even on plain HTTP where browsers don't offer the wake lock.
- Pure black background, a few pixels of shift every 2 minutes against burn-in, dimmed at night.
- When the Mac sleeps, screens keep the last data and reconnect by themselves.

## Privacy and security

- Runs on your Mac and your home network. No account, no cloud, no telemetry.
- Agent usage comes from the agents' own log files on your Mac. Analytics and business data come from the APIs you configure, with your own keys in `.env`.
- Every API call needs a random access token. Macro buttons are defined only in your config and run without a shell; screens send a button id, never a command.
- For access away from home, use Tailscale instead of opening a port.

## Limitations

What Spareglass does not do, and what it needs around it. Each item below is checked against the code in this repo.

**The Mac side is macOS only.** The server is plain Node and starts anywhere Node 18.17 runs, but everything that touches the Mac is AppleScript or a macOS binary:

- media, volume, sleep display, apps, keystrokes and Shortcuts come from `src/config.js` (lines 53-63, plus the default macro pages at 66-91) and run through `src/actions.js` (`shortcuts run`, `open` and `osascript` at 31-40);
- **Open** and **Editor** on a session use `open -a` (`src/app.js:264-273`);
- the Developer ID certificate is read from the keychain with `security find-certificate` (`src/integrations.js:278`);
- battery is `pmset -g batt`, guarded to macOS, so any other platform shows no battery (`src/system.js:19-26`);
- starting at login is a LaunchAgent (`scripts/install-launchd.sh`), and the double-click helpers are `.command` files;
- the Focus page needs the Ikuna macOS app (`src/ikuna.js`), and the Tailscale CLI is looked for inside `/Applications/Tailscale.app` first (`src/app.js:84`).

**Windows is not supported yet.** `node server.js` runs and the agent log readers work, because they go through `os.homedir()`, but there is no login agent, no `.command` helpers, no keychain, no macro buttons, and the `<hostname>.local` link in the printed URLs does not resolve. [#1](https://github.com/RobertoHanas/spareglass/issues/1) is the port plan; none of it is written.

**What a screen can show.**

- 4 PostHog dashboards, 12 tiles per dashboard (`src/posthog.js:239-248`), and 4 tiles on a page on a phone or 6 on the TV (`public/app.js:729`). Tiles past 12 are dropped without a hint.
- An insight draws as a number, a trend line, a funnel, bars or a small table. Other PostHog chart types show "This chart type shows in PostHog only" (`public/app.js:265`), and a trend keeps 4 series and its last 30 points.
- GitHub lists the first 3 PRs of each list (`public/app.js:392-396`) while the counters above them count every one.
- Agents shows 8 sessions, 5 on the TV (`public/app.js:519`), and the log reader keeps the newest 16 (`src/usage.js:296`).
- 10 alerts at a time (`src/app.js:226`).
- Nothing on the board is a link. The server works out the URL of a dashboard, an insight and a PR, but the screens never render it, so you cannot open what you are looking at from the screen.

**What it needs on the network.**

- It listens on `0.0.0.0:8787` by default, on every interface (`src/config.js:138-139`). `SPAREGLASS_HOST=127.0.0.1` keeps it on the Mac.
- The phone or TV has to be able to reach the Mac: the same Wi-Fi, or Tailscale. Guest Wi-Fi that isolates clients, and separate VLANs, do not work.
- The printed links include `<hostname>.local` (`src/app.js:47-48`), which needs mDNS. macOS advertises it; older Android does not resolve it, so use the IP link there.
- HTTPS comes only from Tailscale Serve. Without it there is no Screen Wake Lock, no service worker and no installable app on Android, because browsers require a secure context (`public/app.js:1349`, `1410`); a silent looping video is the fallback for keeping the screen on.
- The agent hooks post to `127.0.0.1`, so they only work on the Mac itself.
- Static files are served without the token; `/api/` needs it (`src/app.js:350-358`). The token rides in the screen URL as `?t=` and is copied into the manifest's `start_url`, so it sits in browser history and in the home-screen install.
- The Mac has to be awake with the process running. When it sleeps, screens keep the last data and show "Mac offline" until it comes back.

**It is read-only, and that shapes the product.** It reads agent logs, PostHog, Search Console, App Store Connect, GitHub, Paddle, Stripe, Supabase and whatever you point a ticker at. It writes back to none of them. So:

- you cannot prompt an agent, stop a session, or answer anything except a Claude Code permission request from a screen;
- you cannot comment on a PR, mark a notification read, or change anything in PostHog;
- configuration lives in `config.json` and `.env` on the Mac, so a change means editing the file and restarting; the Options sheet only writes `data/settings.json` (`src/store.js:31-40`);
- those settings are shared by every screen, so Away mode is one switch for the whole house and any screen holding the token can approve a tool call (`src/agents.js:92-128`);
- sessions and alerts live in memory, so a restart clears them. Only settings and ticker history survive in `data/`.

**The numbers are estimates.**

- Token counts come from the agents' own logs, so a tool that writes no log shows nothing, and Cursor and Grok write no token counts at all, only activity (`src/usage.js:121-127`).
- Costs are API list prices from `DEFAULT_PRICING` (`src/config.js:35-51`), not your bill, and a model with no matching price rule counts as $0 in the total.
- "Today" on the token and cost pages starts at the Mac's local midnight (`src/usage.js:20-25`); "today" on the PostHog pages follows the project's timezone in PostHog (`src/posthog.js:29-34`). On a Mac far from the project's timezone those are different days.

## Documentation

The [guide](docs/guide.md) covers everything in detail: Agent Watcher and Away mode, PostHog projects and dashboards, the macro pad, ticker types, ops integrations, each screen type, the API and the code layout.

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers running from a checkout, the house rules, and what a good change looks like. Run `npm test` before sending a change. Code in `public/` must stay ES2017 (`npx acorn --ecma2017 public/app.js` checks it), because it has to run on old TV and phone browsers.

## License

[MIT](LICENSE)
