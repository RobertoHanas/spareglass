# Contributing to Spareglass

Spareglass is a small server for a Mac, PC or Linux box and a set of plain web pages for old phones and TVs. This file covers how to run it from a checkout, how the code is laid out, and the rules a change has to follow.

## Run it

Node 18.17 or newer (see `engines` in `package.json`). There are no npm dependencies and no build step: the server is plain ES modules, the screen code is plain ES2017 JavaScript.

```bash
git clone https://github.com/RobertoHanas/spareglass.git
cd spareglass
npm run demo
```

Open <http://localhost:8787/?t=demo>. Demo mode makes up all the data (agents, tokens, costs, PostHog, dashboards, tickers, releases, GitHub) and binds to `127.0.0.1`, so it reads none of your logs, calls none of your accounts, and every button only logs what it would run. `npm run demo -- --focus` starts with the focus takeover, `-- --port 9000` moves the port, `-- --lan` binds to your network if you want to look at it on a phone.

To run it for real:

```bash
cp .env.example .env                 # keys, all optional
cp config.example.json config.json   # projects, tickers, macro pages, integrations
npm start                            # or npm run install-agent for a login agent
npm run url                          # print the links for your screens
```

The same commands work on macOS, Windows and Linux. `npm run install-agent` picks the login service for the platform (LaunchAgent, Task Scheduler or a systemd user unit); the double-click launchers are `Start Spareglass.command` on macOS, `Start Spareglass.cmd` on Windows and `bash ./start-spareglass.sh` on Linux.

`.env`, `config.json` and `data/` are git-ignored, and `data/token` is created on first start. Never commit them and never put a real key in a test fixture.

## Test

```bash
npm test
npx -y acorn@8 --ecma2017 --silent public/app.js public/sw.js
```

`npm test` is `node --test test/*.test.js`, no dependencies. CI runs it on Node 18, 20 and 22 and then runs the acorn check (`.github/workflows/test.yml`). Add a test with every behaviour change. The suites in `test/` use fixtures for agent logs, an appcast, a Developer ID certificate and the HTTP app; copy the closest one.

## Layout

| Path | What lives there |
|---|---|
| `server.js` | entry point, `--urls` prints the device links |
| `src/app.js` | HTTP server, routes, refresh scheduling, static files |
| `src/config.js` | defaults, `config.json` and `.env` loading, pricing table, macro pages |
| `src/agents.js` | Agent Watcher state and Away mode decisions |
| `src/usage.js` | token logs for Claude Code, Codex and Antigravity; Cursor and Grok activity |
| `src/posthog.js` | HogQL queries, project and dashboard discovery, tile normalisation |
| `src/tickers.js` | ticker sources (Paddle, Stripe, Supabase, JSON, command, PostHog) |
| `src/integrations.js` | Search Console, App Store Connect, Apple release blockers, GitHub, Sparkle |
| `src/actions.js` | actions and macro buttons: which ones this platform can run, webhooks |
| `src/platform.js` | platform adapters: keystrokes, open, battery, keychain, Tailscale, login service |
| `src/ikuna.js` | Ikuna MCP client and focus state |
| `src/store.js` | settings and ticker history in `data/` |
| `src/events.js` | the SSE hub and the alert feed |
| `src/system.js` | host vitals: battery, load, memory |
| `hooks/` | the Claude Code hook and Codex notify bridge |
| `scripts/` | login service (LaunchAgent / systemd / Task Scheduler) and hook installers |
| `public/` | the screen UI |
| `tizen/` | the Samsung TV app |
| `demo/` | demo mode |
| `docs/guide.md` | the user guide |

## House rules

- **No dependencies.** `package.json` has none and that is a feature: nothing to install, nothing to compile, nothing that breaks on an old machine. Use `node:` builtins, and reach for the OS's own tools (systemd, Task Scheduler, `security`, WMI) rather than a package.
- **`public/` stays ES2017 and flexbox.** It has to run on a 2018 Android browser and a Samsung TV. No optional chaining, no object spread, nothing newer than ES2017, and no layout that only works with CSS grid. The acorn check in CI enforces the syntax; the rest is on you.
- **Nothing runs through a shell.** Actions and command tickers use `execFile` with an argument array, and a screen sends a button id, never a command (`src/actions.js`). Keep it that way, and do not add a `shell: true` anywhere.
- **A dead source must not break a screen.** Collectors catch their own errors and return `{ error }`, and the UI shows that while every other page keeps working. A missing key renders as "add X to .env", not as a crash.
- **The server starts on every platform.** Anything that exists on only one OS belongs in `src/platform.js`, behind a capability, so the rest of the code asks for it instead of spawning it: `plat.actionPlan(def)` returns a command or a 501 that says why this platform cannot run it, and `plat.battery()` / `plat.certificatePem()` do the same for data. A new platform-specific feature means a new entry in `CAPABILITIES` and a test in `test/platform.test.js`, not a `platform === 'darwin'` check in a renderer. A button this machine cannot run must still appear, marked (`unsupported`), so a screen can explain itself.
- **Config, not code.** Anything a user may want to change (pages, projects, tickers, macro buttons, integrations) belongs in `config.json` with a default in `src/config.js`, not hardcoded in a renderer.
- **Docs move with the code.** User-facing behaviour goes in `docs/guide.md`; the README keeps the overview, the limitations and the screenshots.

## Adding things

**A ticker source.** Add an entry to `SOURCES` in `src/tickers.js` (`async name(def, ctx)` returning `{ value, sub?, compare? }`), a row in the guide's ticker table, and a test that feeds it a fake `fetchImpl` or `run`.

**An ops integration.** Write a collector in `src/integrations.js`, register it in `NEEDS`, `EVERY` and the `IntegrationService` collectors, and give it a page in `public/app.js`. Missing `.env` keys have to render as "add X to .env".

**A screen page.** Add a render function, register it in `buildPages` with its section, and add it to the page toggles in `renderSheet`. Check it on a phone in landscape and on the TV layout (`&mode=tv`), and remember the list caps: a page that shows 40 rows is unreadable from across the room.

## Sending a change

- Work on a branch; do not push to `main`.
- One topic per pull request. Say what changed, why, and what you ran (`npm test`, the acorn check, and which screens you looked at).
- Screenshots for anything visual: the phone layout, the TV layout, or the Options sheet.
- If it changes behaviour, say what happens on an old browser, with a missing key, or with a source that is down.

## Reporting a bug

Include the version from `package.json`, your Node version, your OS, the page you were on, what you expected and what happened. Screens report their own JavaScript errors to `data/spareglass.log`, so the end of that file is usually the fastest clue. For a data problem, say which source it came from (PostHog, App Store Connect, GitHub, an agent's log file) and whether the source itself shows the same numbers.
