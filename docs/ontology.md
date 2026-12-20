# Spareglass ontology

Status: proposed. This document names the things Spareglass already
shows and controls, how they relate, and the rules that keep it local.
It is a reading map for humans and for AI agents working in this repo,
not a new runtime, schema registry, or service.

Source of the idea: https://www.instagram.com/reel/DhGOsiVI1r_/

Grounded in the current repo: `README.md`, `docs/guide.md`,
`config.example.json`, `package.json`, and `src/` (`agents.js`,
`integrations.js`, `posthog.js`, `ikuna.js`, `actions.js`, `config.js`,
`events.js`, `store.js`, `system.js`, `app.js`), plus `public/`,
`hooks/`, `demo/`, and `tizen/`.

## 1. What Spareglass is, in one line

A small server on your Mac gives every spare phone and TV a job:
see your AI agent sessions and approve or deny requests, know what
they cost, keep analytics, revenue and release numbers in view, and
control the Mac from a macro pad. No account, no cloud, no telemetry.
Demo in 30 seconds with made up data and no keys: `npm run demo`.

## 2. How an agent should use this file first

1. Read this file before adding a page, integration, ticker, macro
   type, or agent source. Find the entity you are touching.
2. Reuse the names below in code, config keys, API payloads, and UI
   labels. Do not invent a synonym for an existing entity (for
   example, do not add a second word for Session or Ticker).
3. Check the relations and rules in sections 4 and 5. Most mistakes
   here are rule breaks, not naming breaks: sending data out, putting
   a key in the wrong place, or letting a screen send a command
   instead of a button id.
4. If your change needs a new entity, add it here in the same pull
   request, with its source, its owner, and what may leave the Mac.
5. Keep the demo honest: every new entity needs a made up demo value
   that needs no keys, so `npm run demo` still works in 30 seconds.

Benefit: an agent that reads this first can place a new feature in
the right section, wire it to the right source, and respect the
local only rules without re-deriving the whole product from the
README, the guide, and the config example each time. Fewer duplicate
concepts, fewer privacy regressions, faster review.

## 3. Entities

### Mac Host
The one Mac running the Spareglass server (Node 18 or newer).
Owns config, keys, local logs, hooks, and macro execution.
Attributes: battery, load, memory, sleep state.
Source: `server.js`, `src/app.js`, `src/system.js`.

### Display Device
A spare screen that shows pages and sends taps back.
Kinds: iPhone (Safari, Add to Home Screen), Android phone (Chrome,
installable with HTTPS and Tailscale), Samsung TV (browser with
`mode=tv`, or the Tizen app from `npm run tizen`), any old browser.
Attributes: mode (phone or tv), pages shown, keep awake, full
screen, sounds, night dimming, burn in shift.
A Display Device is a viewer and a remote. It holds no keys and
runs no commands of its own.

### Layout / Mode
How pages are arranged on a Display Device.
Phone mode rotates through pages. TV mode shows one Section at a
time as cards. Focus takes over the whole screen during deep work.
Away mode is the state where permission requests can be allowed or
denied from the screen.

### Section
A group of Pages: Now, Growth, Business, Ship, Control.
Sections organise attention, they hold no data of their own.

### Page
One screen of one kind of thing. Current pages: Agent tokens,
Analytics, Dashboards, Business, Focus, Search Console, Apps,
Release, GitHub, Costs, Agents, Macro pad, Mac.
Every Page has Options (keep on, full screen, sounds, which pages
this screen shows).

### Agent
An AI coding tool whose sessions and usage Spareglass reads.
Current agents: Claude Code, Codex, Antigravity, Cursor, Grok.
Attributes: name, local log location, hooks supported or not.
Claude Code and Codex support live hooks. Others are read from logs.

### Session
One run of one Agent, seen in the last 12 hours, read from its logs.
Attributes: agent, project or working directory if known, model,
started and last activity, state.
States: working, needs you, done. Live states need the hooks
installed (`npm run install-hooks`, removable with
`npm run uninstall-hooks`, settings backed up first).

### Approval Request
A permission request from a Session that a person must allow or deny.
Attributes: session, agent, what is being asked, created time,
decision (pending, allowed, denied), decided from which device.
Only shown for agents with hooks. Deciding from a screen is the
Away mode job. A request that nobody decides stays pending; it is
never auto allowed by Spareglass.

### Cost
Estimated spend for agent usage, read from the agents' own local
logs. Attributes: agent or tool, model, tokens, estimated amount,
window (today, 7 days, 14 day trend).
Costs are estimates per tool and per model, not invoices. Say
estimated wherever a cost is shown.

### Metric
A number worth keeping in view. Kinds include PostHog analytics
(live visitors, today vs yesterday, trend, top pages, key events),
Search Console (clicks, impressions, position, top queries),
App Store installs, updates and rating, and Sparkle version and
update adoption. Attributes: source, project or property, value,
window, change vs previous window.

### Dashboard
A PostHog dashboard shown as tiles: numbers, trend lines, funnels,
breakdowns, SQL tables. Up to 4. A Dashboard is a view over Metrics,
not a new data source.

### Ticker
A single business number on the Business page, defined in
`config.json`. Types in `config.example.json`: paddle, posthog-event,
supabase, command, json. Examples: MRR, revenue today, active
subscriptions, signups, DAU, new accounts, open tickets, open leads.
Attributes: id, label, type, metric or event, currency if money,
alert on increase. Tickers alert when a value goes up.

### Project
A thing being watched: a PostHog project, a Search Console property,
an app, a GitHub repo, a Sparkle feed. Projects are named in
`config.json`; screens pick which projects they show in Options.

### Release
The state of shipping one app, and what could break it.
Attributes: Developer ID certificate expiry (from the keychain),
membership expiry, App Store review state, pending agreements,
live version, days remaining, latest GitHub release per repo,
open PRs, PRs waiting for review, PRs with failing checks.
A Release item with a date is a countdown, not just a status.

### Macro Page and Macro Button
A Macro Page is a page of big buttons (examples: Desk, Keys, Home).
A Macro Button runs one thing on the Mac Host: media, an app, a
keystroke, a Shortcut, a webhook, Focus Shield.
Button types in config: shortcut, exec, keys, http.
Attributes: id, label, icon, color, type, value or cmd and args.
Buttons are defined only in your config. A screen sends a button
id, never a command. Buttons run without a shell.

### Focus State
Live Ikuna state: focus session, Focus Shield countdown, deep work
vs goal, context switches, today's timeline. Source: `src/ikuna.js`.
Focus State can take over a Display Device. It is read, not set,
except through a Macro Button that the owner defined.

### Integration
A configured connection to an outside source the owner chose:
PostHog, Paddle, Stripe, Search Console, App Store Connect,
Sparkle, GitHub, Supabase, a JSON endpoint, a local command.
Attributes: name, config block, key location in `.env`, refresh
interval. An Integration exists only if the owner configured it.
No integration, no calls.

### Config and Keys
`config.json` holds projects, tickers, macro pages, integrations.
`.env` holds API keys, all optional. `data/` holds local state.
All three are git ignored, so `git pull` updates Spareglass without
touching keys or settings. Examples ship as `config.example.json`
and `.env.example` with made up values only.

### Access Token
The random token every API call needs. It is how a Display Device
proves it belongs to this Mac Host. For access away from home, use
Tailscale instead of opening a port.

### Event
Something that just happened and a screen should react to: an agent
needs you, a number went up, the Mac slept or woke.
Delivered live over Server-Sent Events (`src/events.js`), with
sound, screen flash, and toast where the device allows it.
When the Mac sleeps, screens keep the last data and reconnect by
themselves.

### Demo Data
Made up data for `npm run demo`. Needs no keys. Buttons only log
what they would run. Demo Data must never look like real data and
must never call a real Integration.

## 4. Relations

```text
Mac Host 1 to many Display Device        (serves pages, receives taps)
Mac Host 1 to 1 Config and Keys          (owner's own, git ignored)
Display Device 1 to 1 Layout / Mode      (phone rotates, tv shows a Section)
Display Device many to many Page         (picked in Options per screen)
Section 1 to many Page                   (Now, Growth, Business, Ship, Control)
Agent 1 to many Session                  (read from that agent's local logs)
Session 1 to many Approval Request       (hooks only, decided by a person)
Session many to 1 Cost                   (tokens roll up per tool and model)
Project 1 to many Metric                 (analytics, search, installs)
Dashboard many to many Metric            (tiles over PostHog data, up to 4)
Ticker 1 to 1 Metric                     (one number, one source, alert on up)
Project 1 to 1 Release                   (app, cert, review, PRs, feed)
Macro Page 1 to many Macro Button        (defined in config only)
Macro Button many to 1 Mac Host          (runs there, never on the screen)
Integration 1 to many Metric or Ticker   (only if the owner configured it)
Focus State 1 to many Display Device     (can take over the whole screen)
Event many to many Display Device        (SSE push, sound, flash, toast)
Access Token 1 to 1 Mac Host             (every API call needs it)
Demo Data stands in for any entity       (made up, no keys, no real calls)
```

Reading the relations: data flows from local logs and owner
configured Integrations into the Mac Host, out to Display Devices
as Pages. Control flows back only as narrow, named choices: an
approval decision, a macro button id, an Options change.

## 5. Rules

1. Local only by default. Spareglass runs on your Mac and your home
   network. No account, no cloud, no telemetry. Nothing is sent to
   a Spareglass server because there is none.
2. Keys stay in your own config. API keys live in `.env`, settings
   in `config.json`, state in `data/`, all git ignored. Never commit
   a real key, token, or personal project id. Examples use made up
   values.
3. Agent data comes from local logs. Usage and sessions are read
   from the agents' own log files on the Mac. Hooks are opt in,
   backed up before install, and removable.
4. Outside calls only where configured. Analytics and business data
   come from the APIs the owner configured, with the owner's keys.
   Adding an Integration means naming what it calls, how often, and
   what it sends.
5. Screens send ids, not commands. A Display Device sends a macro
   button id or an approval decision. It never sends a shell command,
   a key, or arbitrary code. Macro buttons run without a shell.
6. Every API call needs the Access Token. Away from home means
   Tailscale, not an open port.
7. Costs are estimates. Token based spend is labelled estimated,
   per tool and per model, with its window (today, 7 days).
8. Old screens must keep working. Plain web pages, ES2017 and
   flexbox only in `public/`, no build step, no dependencies.
   Pure black background, small shift against burn in, dim at night,
   keep awake even without the wake lock.
9. Stale is shown as stale. When the Mac sleeps or a source fails,
   screens keep the last data and reconnect. Do not present old
   numbers as live.
10. Demo stays safe and instant. `npm run demo` needs no keys,
    uses made up data, and buttons only log what they would run.

## 6. YAML schema example

One small instance, using the names above. This is an illustration
for agents and reviewers, not a config file Spareglass reads today.
Real config stays in `config.json` and `.env`.

```yaml
spareglass:
  mac_host:
    name: desk-mac
    access: token_required        # every API call
    away_access: tailscale        # never an open port
    account: none
    cloud: none
    telemetry: none
  display_devices:
    - id: drawer-iphone
      kind: iphone
      mode: phone                 # rotates through pages
      sections: [now, business, control]
      keep_awake: true
      sounds: true
    - id: wall-tv
      kind: samsung_tv
      mode: tv                    # one section at a time, as cards
      sections: [growth, ship]
  agents:
    - name: claude_code
      source: local_logs
      hooks: true                 # live state and approvals
    - name: codex
      source: local_logs
      hooks: true
    - name: antigravity
      source: local_logs
      hooks: false
    - name: cursor
      source: local_logs
      hooks: false
    - name: grok
      source: local_logs
      hooks: false
  session_example:
    agent: claude_code
    state: needs_you              # working | needs_you | done
    window_hours: 12
    approval_request:
      decision: pending           # pending | allowed | denied
      decided_from: drawer-iphone
  costs:
    estimated: true
    windows: [today, 7d, 14d_trend]
    group_by: [tool, model]
  projects:
    - name: Website
      metrics: [live_visitors, signups, top_pages]
    - name: Desktop app
      metrics: [app_launched, installs, rating, update_adoption]
      release:
        certificate_expiry: countdown
        review_state: tracked
        pending_agreements: tracked
  tickers:
    - id: mrr
      label: MRR
      type: paddle
      metric: mrr
      currency: EUR
      alert_on_increase: true
    - id: signups
      label: Website signups
      type: posthog-event
      event: signup_completed
      alert_on_increase: true
  macro_pages:
    - name: Desk
      buttons:
        - id: dnd
          label: Work mode
          type: shortcut
          value: Work Mode On
        - id: sleep
          label: Sleep display
          type: exec
          cmd: pmset
          args: [displaysleepnow]
  # screens send a button id only, never a command
  keys:
    location: .env                # owner's own, git ignored
    config_location: config.json  # owner's own, git ignored
    committed: false
  demo:
    command: npm run demo
    data: made_up
    keys_required: false
    buttons: log_only
```

## 7. Adding something new

Ask, in order:

1. Which entity is this: a new Agent, Metric, Ticker type, Page,
   Macro Button type, Integration, or Release check?
2. Where does its data come from: local log, local state, or an
   owner configured API? What exactly leaves the Mac, if anything?
3. Which Section and Page does it belong to, and does it work in
   both phone and tv mode on an old browser?
4. What is its demo value, with no keys?
5. What does it show when stale, missing, or not configured?
   Not configured must mean hidden or clearly empty, never an error
   wall and never a fake live number.

If the answers need a new entity or break a rule in section 5,
update this file in the same pull request and say so in the
description. That keeps the ontology a true map of the product
instead of a wish list.
