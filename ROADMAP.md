# Spareglass Roadmap

Where Spareglass is headed next. Everything here follows the core rules in [`docs/ontology.md`](docs/ontology.md): local-only, no account/cloud/telemetry, zero-dependency Node server, and ES2017 web pages that keep working on old phones and TVs.

## How items are ranked (0–100%)

Every initiative is scored `1–10` on five weighted criteria (RICE + Strategic Alignment), giving a `0–100%` priority score:

- **Reach (20%)** — share of Spareglass users who feel it daily
- **Impact (25%)** — how much better it makes the glanceable screen experience
- **Confidence (15%)** — how sure we are of scope, feasibility, and value
- **Ease (15%)** — inverse effort (`10` = small/quick win, `6–7` = medium, `2–4` = large)
- **Strategic Alignment (25%)** — fit with Spareglass's core wedge (spare phones & TVs you already own, local-only, safe by default)

```text
Score = (Reach × 2.0) + (Impact × 2.5) + (Confidence × 1.5) + (Ease × 1.5) + (Alignment × 2.5)
```

## Ranked backlog

| Rank | Phase | Initiative | R | I | C | Ease | Align | Score |
|---:|---|---|---:|---:|---:|---:|---:|---:|
| 1 | **Now** | **Needs-you page + stable grid slots** — fixed server-assigned spots across phone, TV, and browser; shows only working, asking, and finished-unseen agents | 10 | 10 | 9 | 7 | 10 | **94%** |
| 2 | **Now** | **Finished-unseen state** — striped tile until focused or tasked; persists in `data/` across restarts | 9 | 8 | 10 | 10 | 10 | **93%** |
| 3 | **Now** | **Context %, cost, turns & last prompt on card** — filling bar/ring (orange at 85%), session tokens, estimated cost labelled | 9 | 8 | 9 | 9 | 10 | **90%** |
| 4 | **Next** | **Pairing scopes (`view`/`act`/`admin`) + audit log** — per-screen named pairing replacing the single shared token & global Away switch; TV is `view`, desk phone is `act`, desktop browser is `admin` | 9 | 10 | 8 | 6 | 10 | **89%** |
| 5 | **Next** | **Surface tuning** — dedicated landscape desk panel (ES2017), view-only big-type TV board, full browser admin view | 9 | 8 | 9 | 7 | 10 | **87%** |
| 6 | **Next** | **Answer questions & permissions** — exact options + free text on phone, prompt-id conflict check to refuse stale answers, gated behind `act` scope | 8 | 10 | 8 | 6 | 10 | **87%** |
| 7 | **Now** | **Activity states** — clear text/icon activity (thinking, reading, editing, running, searching, planning, delegating, compacting, error) | 9 | 6 | 9 | 10 | 10 | **87%** |
| 8 | **Now** | **Demo fleet simulator** — scripted fleet fixture driving every state (working, asking, unseen, error, subagents) with made-up data and no keys | 8 | 6 | 10 | 10 | 10 | **86%** |
| 9 | **Now** | **Project identity by folder** — stable color/shape hash per working directory (with per-folder override) so same-project agents match across the room | 8 | 6 | 10 | 10 | 8 | **81%** |
| 10 | **Soon** | **Harness adapter contract** — pluggable interface per tool (list agents, state, transcript, screen text, send keys, focus terminal) with fake harness tests | 7 | 8 | 8 | 6 | 10 | **80%** |
| 11 | **Soon** | **Subagents visibility** — count badge, subagent task list, background subagents keep parent working, subagent questions surface | 7 | 8 | 8 | 7 | 8 | **77%** |
| 12 | **Soon** | **Interrupt (`Esc`) & Stop session** — separate actions with stop confirmation, `act` scope, audit logged | 7 | 8 | 8 | 7 | 8 | **77%** |
| 13 | **Soon** | **Jump to terminal / editor** — focus the right terminal tab (iTerm/Terminal first) and clear unseen | 7 | 6 | 8 | 8 | 8 | **73%** |
| 14 | **Soon** | **Hide agent tile** — hide a tile until its state changes while the session keeps running | 6 | 4 | 10 | 10 | 8 | **72%** |
| 15 | **Later** | **Crash / reboot restore** — persist board/slots, list lost agents after reboot, ask to resume Claude conversations in folder and slot | 5 | 8 | 7 | 6 | 8 | **70%** |
| 16 | **Later** | **Opt-in notifications** — needs-you only by default (off until enabled), click opens agent card | 6 | 6 | 8 | 8 | 6 | **66%** |
| 17 | **Later** | **TLS device identity** — per-device cert/key where old browsers support it, loopback admin only, reject foreign `Host`/`Origin` | 5 | 8 | 6 | 4 | 8 | **65%** |
| 18 | **Later** | **Prompt & prompt queue** — send a prompt to an idle agent, queue one per turn while working, never auto-answer questions to drain the queue | 5 | 8 | 6 | 3 | 6 | **59%** |
| 19 | **Icebox** | **Local MCP endpoint for orchestrators** — scoped hashed token, list/answer/prompt/interrupt with same scopes & audit as screens | 3 | 8 | 6 | 4 | 6 | **56%** |
| 20 | **Icebox** | **Multi-machine federation** — watch agents across other hosts over Tailscale | 3 | 8 | 5 | 2 | 6 | **52%** |
| 21 | **Icebox** | **Native Mac menu bar deck** — compact macOS menu bar mirror of tiles | 5 | 6 | 8 | 3 | 4 | **52%** |
| 22 | **Icebox** | **Multiple Claude accounts + handoff** — color-coded accounts and conversation handoff when usage runs out | 3 | 6 | 6 | 4 | 6 | **51%** |
| 23 | **Icebox** | **Optional token-level skins & web-only agent map** — cosmetic skins from existing token counts; desktop-only link graph | 3 | 4 | 8 | 5 | 2 | **41%** |

## Execution phases

### Phase 1 — Now (read-only glanceability, zero new security risk)
Ships items **#1, #2, #3, #7, #8, #9**:
- Needs-you page (first page left of Agents) with server-assigned stable slots across phone, TV, and browser.
- Full read-only state model: activity states, finished-unseen persisted in `data/`, context % bar (orange at 85%), tokens, estimated cost, turns, and project identity by folder.
- Scripted demo fleet so `npm run demo` exercises every state with zero keys.

**Phase 1 acceptance criteria:**
- The same agent keeps the same slot on phone, TV, and browser while other sessions come and go.
- Finished-unseen stays striped until focused or given a new task, surviving server restarts.
- Needs-you page contains only working, asking, and finished-unseen sessions (resolved ones leave after 5s).
- Context percent, activity, and subagent count are legible from across the room on TV.
- Demo fleet demonstrates every state with made-up data, `npm test` is green, and `public/` remains ES2017.

### Phase 2 — Next (per-screen security & safe control)
Ships items **#4, #5, #6**:
- Per-screen pairing with scopes (`view`, `act`, `admin`), screen naming/revocation, and an audit log. TV defaults to `view`.
- Answer permission requests and questions from `act`-scoped screens with prompt-id staleness checks.
- Tuned layouts for landscape desk phones, view-only TV boards, and desktop browser admin.

### Phase 3 — Soon (deeper control & extensibility)
Ships items **#10–#14**:
- Harness adapter contract (preferring documented CLIs, sockets, or state files over window scraping) for Claude Code and Codex first, then Antigravity, Cursor, Grok.
- Subagent visibility, `Esc` interrupt / stop session (`act` scope), jump to terminal, and hide tile.

### Phase 4 — Later
Ships items **#15–#18**:
- Crash/reboot restore (ask before resuming), opt-in notifications, TLS device identity, and `admin`-scoped prompt queueing (only after scopes and audit are proven).

## Non-goals

- **Custom hardware / ESP32 / firmware / Bluetooth pairing.** Spareglass's wedge is screens people already own.
- **Rewriting the stack in Go, Flutter, or a bundler.** Spareglass stays zero-dependency Node + plain ES2017 HTML/CSS/JS for old Android and Samsung TV browsers.
- **Cloud accounts, hosted sync, or telemetry.** Local-only stays the promise.
- **Remote prompting or MCP control before pairing scopes and audit exist.** A spare TV must never be an unauthenticated terminal remote.
- **Owning or spawning every agent session.** Spareglass watches sessions you already run (with opt-in restore/resume only).
