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

## Documentation

The [guide](docs/guide.md) covers everything in detail: Agent Watcher and Away mode, PostHog projects and dashboards, the macro pad, ticker types, ops integrations, each screen type, the API and the code layout.

## Contributing

Issues and pull requests are welcome. Run `npm test` before sending a change. Code in `public/` must stay ES2017 (`npx acorn --ecma2017 public/app.js` checks it), because it has to run on old TV and phone browsers.

## License

Copyright (C) 2026 Spareglass contributors.

Spareglass is free software under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You can use, change and share it. If you give others a modified version, or let others use a modified version over a network, you have to make your modified source available to them under the same license. Running it unchanged for yourself asks nothing of you.
