# Proposed: more agentic Spareglass, patterns from agents-deck

Status: PROPOSED, not adopted, not merged. Checked 2026-12-21.
Source: https://www.instagram.com/reel/De2Tcj1ieD6/ and repo https://github.com/brushknight/agents-deck
Target: https://github.com/RobertoHanas/spareglass

## Licence verdict

agents-deck root has no LICENSE, LICENSE.md or COPYING file when checked
2026-12-21 (487 stars, 66 forks, created 2026-10-08, updated same day).
Public on GitHub is not a licence to reuse code. Treat it as a competitor
product to learn patterns from: reimplement ideas in Spareglass own code,
copy no code, assets, critter art, firmware or text. Its roadmap even lists
getting an open source licence as future work for signing. Spareglass is MIT;
nothing here changes that. If a licence appears later, recheck before any
code reuse.

## Where Spareglass already is

Spareglass already shows Claude Code, Codex, Antigravity, Cursor and Grok
sessions from local logs, working / needs you / done with hooks, allow or deny
Claude Code permission in Away mode, tokens and cost today and 7 days, plus
analytics, revenue, releases and a macro pad on spare phones and TVs, local
only, no account, no cloud, no telemetry, screens send button ids not
commands.

Its own README limitations name the gaps this proposal fills: read only
except Claude permission, cannot prompt or stop or answer a question, one
shared token and Away switch for every screen, sessions in memory only,
8 sessions on phone and 5 on TV, nothing is a link, token in URL history.

agents-deck is the inverse product: one Go daemon owns agent state, tiles in
menu bar, browser, desk panel and flashed ESP32 boards, answer question or
permission, interrupt, stop, jump to terminal, prompt and queue prompts,
harness adapters, pairing scopes and TLS device certificates. It has no
analytics, revenue, macro pad or spare phone story. So steal the agent
control layer, keep Spareglass screens and numbers.

## Top 5 takes

1. Needs-you page with stable spots. One page holding only working, asking
   and finished-unseen agents. Server assigns each a fixed spot, same on
   phone, TV and browser, spot kept while others come and go, finished
   unseen stays until checked, others leave 5 seconds after they stop
   needing you. Priority P0, effort M, risk low. This is the glanceable
   core Roberto asked for and fixes sessions reshuffling under your eyes.
2. Full agent state model. Working with current activity (thinking, reading,
   editing, running, searching, planning, delegating), asking with exact
   question and options, finished unseen distinct from done seen, error,
   compacting, subagents count and background subagents keep parent working
   until last one ends. Context as a filling border or bar, orange from 85
   percent, tokens, cost, turns, last prompt on the card. P0, M, low.
   Spareglass has working/needs/done; unseen and activity are the upgrade.
3. Answer, interrupt, jump. Answer permission and question options from the
   phone with prompt id check so a stale answer is refused with conflict,
   free text answer in browser, interrupt sends Esc, stop ends session,
   open in terminal focuses the right tab and clears unseen. P0, M to L,
   risk medium: typing into terminals is the dangerous part, gate it behind
   act scope below and only for harnesses that document how.
4. Pairing scopes view, act, admin, per screen. Replace one shared token
   and global Away switch: TV is view only, desk phone is act, Mac browser
   is admin. Pair a screen once, name it, revoke it, audit log of who
   answered what. Local network only, TLS where the old browser supports
   it, Tailscale for away. P0, M, risk medium. Directly fixes README
   limitation that any screen with the token can approve a tool call.
5. Harness adapter contract. One small interface per tool: list agents
   with stable id, state, session or transcript for tokens/context/cost,
   screen text for the question, send text and keys, focus terminal. Prefer
   documented CLI, socket or state file over scraping windows. Read only
   adapter is still worth shipping, labelled as such. Claude Code and Codex
   first, then Antigravity, Cursor, Grok, tmux, cmux, herdr, Orca if users
   ask. P1, M per harness, risk medium.

## Full steal list, mapped to spare phone and TV

| Pattern | Spareglass version | Priority | Effort | Risk |
|---|---|---|---|---|
| Tile per agent, stable slot, pages | Fixed grid spots server assigned, drag to rearrange on Mac, phone and TV mirror same spots, page indicator lights when another page needs you | P0 | M | Low |
| Needs-you page | First page left of Agents, working plus asking plus finished unseen only | P0 | M | Low |
| Finished unseen, hungry | Striped tile until terminal focused or new task given, survives restart in data folder | P0 | S | Low |
| Activity poses | Text and icon activity, no copied critter art: thinking, reading, editing, running, searching, planning, delegating, compacting, error | P1 | S | Low |
| Project identity by folder | Stable colour and shape hash of working folder, override per folder, same project agents look alike across room | P1 | S | Low |
| Context border, cost, turns | Context percent ring or bar, warn 85 percent, session tokens and estimated cost, turns, last prompt truncated on card | P0 | S | Low, estimates labelled |
| Subagents | Count badge, card lists each subagent task and type, background subagents keep parent working, question from subagent still needs you | P1 | M | Medium, transcript parsing |
| Answer question and permission | Exact command and options, prompt id, stale answer refused, free text on phone browser | P0 | M | Medium, act scope |
| Interrupt and stop | Esc interrupt separate from stop session, confirm stop, both act scope, audit logged | P0 | M | Medium |
| Jump to terminal | Open in terminal or editor per session, clears unseen, iTerm and Terminal first | P1 | M | Low |
| Prompt and queue | Type a prompt to idle agent, queue while working one per turn, cancel queued, never auto answer a question to drain queue | P2 | L | High, typing into live sessions |
| Hide agent | Hide tile until state changes, session keeps running | P2 | S | Low |
| Restore after crash | Persist board, slots and unseen; after Mac reboot list lost agents, resume Claude conversation in folder and slot, ask by default not auto | P1 | M | Medium |
| Multiple Claude accounts | Name accounts with colour, session shows account, handoff copy conversation to other account when usage runs out | P2 | L | Medium, transcript copying |
| Menu bar surface | Small Mac menu bar deck, icon turns colour when needs you, same tiles, no pairing on same Mac | P1 | L | Low, new native surface |
| Browser surface | Full deck in Mac browser as admin surface, settings, pairing, audit | P0 | M | Low, Spareglass already web |
| Desk panel surface | Spare phone in landscape is the desk panel, keep ES2017 old browser rule | P0 | S | Low |
| TV board surface | TV shows needs-you and working only, big type, view scope, no answer buttons | P0 | S | Low |
| Pairing scopes | View, act, admin per named screen, revoke, audit, pairing code shown on Mac | P0 | M | Medium |
| TLS device identity | Per device certificate or key where browser supports it, local only, nothing on network without auth, loopback admin only, reject foreign Host and Origin | P1 | L | Medium, old TV browsers may not |
| Harness adapters | Contract above, fake harness tests, config switch per harness, never change harness settings from Spareglass | P1 | M each | Medium |
| Simulator and demo fleet | Demo mode already exists; add scripted fleet fixture driving working, asking, unseen, error, subagents so screenshots, tests and video never need real sessions | P1 | S | Low |
| MCP for orchestrator | One agent runs others: local only MCP endpoint with scoped token hashed at rest, list, answer, prompt, interrupt, same scope and audit as a screen | P2 | L | High, powerful surface |
| Notifications opt in | Needs-you only by default off, finished optional, click opens agent card | P2 | M | Low |
| Pets growing on tokens | Optional skin only, never capability: level from tokens already used, no token spend, own art not copied. Engagement earns skins only | P3 | M | Low, scope creep |
| Agent map and links | Web only map of linked agents and traffic, skip for phone and TV | P3 | L | Low |
| Multi machine | Other Macs in workspace with reachability and waiting count, Tailscale first | P3 | L | High |

## Do not take

- ESP32 boards, flashing firmware, PoE, Bluetooth boards, USB pairing.
  Spareglass wedge is screens people already own. Hardware is their moat
  and support burden, not ours.
- Go daemon, Flutter clients, protobuf Deck Link. Spareglass stays Node,
  no build step, ES2017 pages for 2018 Android and Samsung TV.
- Pixel critter, hats and pet art or names. No licence, and brand is theirs.
- Starting agents as the main flow, tmux ownership of every session.
  Spareglass watches sessions people already run; restore and resume only.
- Prompting and MCP before scopes and audit exist. Control without pairing
  scopes turns a spare TV into a remote control for your terminal.
- Cloud sessions, account login, telemetry. Local only stays the promise.

## Build order

1. State model plus unseen plus stable spots plus needs-you page. Read only,
   ships value on existing screens, no new risk.
2. Pairing scopes view and act, named screens, revoke, audit. TV view only.
3. Answer question, interrupt, jump to terminal for Claude Code and Codex
   through documented hooks and terminal control, prompt id stale check.
4. Harness adapter contract with fake tests, simulator fleet fixture.
5. Menu bar surface, restore after reboot, notifications.
6. Only then prompt queue and MCP, admin scoped, local only.

## Acceptance for step 1

- Same agent keeps same spot on phone, TV and browser while others come
  and go.
- Finished unseen stays striped until focused or tasked, across restart.
- Needs-you page contains only working, asking and finished unseen.
- Context percent, activity, subagent count visible from across room on TV.
- Demo fleet shows every state with made up data, no keys, npm test green,
  public code still ES2017.
