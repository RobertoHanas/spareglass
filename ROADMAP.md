# Spareglass Roadmap

> **Core principles** ([`docs/ontology.md`](docs/ontology.md)): local-only · no account/cloud/telemetry · zero-dependency Node · ES2017 web UI for old phones & TVs.

## Progress at a glance

| Phase | Focus | Status | Progress |
|---|---|---|---|
| **Phase 1 — Now** | Read-only glanceability & stable Needs-you board | **Done** (`feat/phase-1-needs-you`) | `6 / 6` |
| **Phase 2 — Next** | Per-screen pairing scopes & safe remote answers | **Questions open** (`feat/phase-2-pairing-and-control`) | `3 / 4` |
| **Phase 3 — Soon** | Harness adapters, subagents & session control | **Done** (`feat/phase-3-harnesses-and-control`) | `5 / 5` |
| **Phase 4 — Later** | Crash restore, notifications, TLS & prompt queue | **Done** (`feat/phase-4-resilience-and-queue`) | `4 / 4` |
| **Icebox** | Low-priority / reconsider | Parked | `5 items` |

---

## Phase 1 — Now · Read-only glanceability `6/6`

Zero new security surface; immediately upgrades every spare phone and TV.

- [x] **Needs-you page + stable grid slots** (`priority 94/100`) — Fixed server-assigned spots across phone, TV, and browser; shows working, asking, error, and finished-unseen agents (5s grace on clear), plus recent sessions from the logs in free slots.
- [x] **Finished-unseen state** (`priority 93/100`) — Striped tile until focused, marked seen, or tasked; persists in `data/agents.json` across restarts.
- [x] **Context %, cost, turns & last prompt** (`priority 90/100`) — Progress bar (orange at `>= 85%`), session tokens, estimated USD cost, turn count, and truncated last prompt.
- [x] **Activity states** (`priority 87/100`) — Clear icon + text status (`thinking`, `reading`, `editing`, `running`, `searching`, `planning`, `delegating`, `compacting`, `error`).
- [x] **Demo fleet simulator** (`priority 86/100`) — Scripted fixture (`demo/fleet.mjs`) exercising every state with made-up data and zero keys.
- [x] **Project identity by folder** (`priority 81/100`) — Deterministic color + shape hash per working folder, with `config.projectColors` overrides.

---

## Phase 2 — Next · Security & safe remote answers `3/4`

- [x] **Pairing scopes (`view` / `act` / `admin`) + audit log** (`priority 89/100`) — Replace single shared token and global Away switch; pair & name screens once, revoke anytime. TV = `view`, desk phone = `act`, desktop browser = `admin`.
- [x] **Surface tuning** (`priority 87/100`) — Tuned layouts for landscape desk phone (ES2017), view-only big-type TV board, and full desktop browser admin view.
- [x] **Answer permissions** (`priority 87/100`) — Allow or deny from the phone, prompt-id conflict check to refuse stale answers. *(Requires: Pairing scopes)*
- [ ] **Answer questions**: The server can hold a question and take an answer, but Claude Code has no `QuestionRequest` hook, so nothing sends it one yet.

---

## Phase 3 — Soon · Control & extensibility `5/5`

- [x] **Harness adapter contract** (`priority 80/100`) — Pluggable interface per tool (capabilities, focus terminal, interrupt, stop, resume, send prompt) with fake harness tests. Claude Code & Codex first.
- [x] **Subagents detail list** (`priority 77/100`) — Expandable list of each subagent's type and status *(count badge & parent-stays-working already in Phase 1)*.
- [x] **Interrupt (`Esc`) & Stop session** (`priority 77/100`) — Separate actions with confirmation on stop, gated behind `act` scope and audit logged. *(Requires: Pairing scopes)*
- [x] **Jump to terminal / editor** (`priority 73/100`) — Focus the session's terminal tab (iTerm by folder path, Terminal by title) and clear unseen.
- [x] **Hide agent tile** (`priority 72/100`) — Hide a tile until its state changes while the session keeps running.

---

## Phase 4 — Later `4/4`

- [x] **Crash / reboot restore** (`priority 70/100`) — List lost agents after host reboot and ask to resume Claude conversations in their original folder and slot.
- [x] **Opt-in notifications** (`priority 66/100`) — Needs-you only by default (off until enabled); click opens the agent card.
- [x] **TLS and access hardening** (`priority 65/100`) — HTTPS through Tailscale Serve, optional loopback-only admin, foreign `Origin` rejected. No per-device certificates; device-key binding exists in the API only.
- [x] **Prompt & prompt queue** (`priority 59/100`) — Send a prompt to an idle agent or queue one per turn while working; never auto-answer questions. *(Requires: Pairing scopes + audit)*

---

## Icebox (parked)

- [ ] **Local MCP endpoint for orchestrators** (`priority 56/100`) — Scoped hashed token, list/answer/prompt/interrupt with full audit.
- [ ] **Multi-machine federation** (`priority 52/100`) — Watch agents across other hosts over Tailscale.
- [ ] **Native Mac menu bar deck** (`priority 52/100`) — Compact macOS menu bar mirror of tiles *(drifts from zero-dep web wedge)*.
- [ ] **Multiple Claude accounts + handoff** (`priority 51/100`) — Color-coded accounts and conversation handoff when usage runs out.
- [ ] **Token-level skins & web-only agent map** (`priority 41/100`) — Cosmetic skins from existing token counts; desktop-only link graph.

---

## Non-goals

- **Custom hardware / ESP32 / firmware / Bluetooth pairing** — Spareglass is for screens you already own.
- **Stack rewrites (Go, Flutter, bundlers)** — Stays zero-dependency Node + ES2017 web pages.
- **Cloud accounts, hosted sync, or telemetry** — Local-only stays the promise.
- **Remote prompting or MCP before pairing scopes** — A wall TV must never be an unauthenticated terminal remote.
- **Owning or spawning every agent session** — Watches sessions you already run (opt-in resume only).

---

<details>
<summary><strong>Scoring breakdown (0–100% RICE + Strategic Alignment)</strong></summary>

Each item is scored `1–10` on five weighted criteria:
**Reach (20%)** + **Impact (25%)** + **Confidence (15%)** + **Ease (15%)** + **Strategic Alignment (25%)** = **0–100%**.

| Rank | Initiative | R | I | C | Ease | Align | Score |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | Needs-you page + stable grid slots | 10 | 10 | 9 | 7 | 10 | **94%** |
| 2 | Finished-unseen state | 9 | 8 | 10 | 10 | 10 | **93%** |
| 3 | Context %, cost, turns & last prompt | 9 | 8 | 9 | 9 | 10 | **90%** |
| 4 | Pairing scopes (`view`/`act`/`admin`) + audit | 9 | 10 | 8 | 6 | 10 | **89%** |
| 5 | Surface tuning (desk / TV / browser) | 9 | 8 | 9 | 7 | 10 | **87%** |
| 6 | Answer permissions | 8 | 10 | 8 | 6 | 10 | **87%** |
| 7 | Activity states | 9 | 6 | 9 | 10 | 10 | **87%** |
| 8 | Demo fleet simulator | 8 | 6 | 10 | 10 | 10 | **86%** |
| 9 | Project identity by folder | 8 | 6 | 10 | 10 | 8 | **81%** |
| 10 | Harness adapter contract | 7 | 8 | 8 | 6 | 10 | **80%** |
| 11 | Subagents detail list | 7 | 8 | 8 | 7 | 8 | **77%** |
| 12 | Interrupt (`Esc`) & Stop session | 7 | 8 | 8 | 7 | 8 | **77%** |
| 13 | Jump to terminal / editor | 7 | 6 | 8 | 8 | 8 | **73%** |
| 14 | Hide agent tile | 6 | 4 | 10 | 10 | 8 | **72%** |
| 15 | Crash / reboot restore | 5 | 8 | 7 | 6 | 8 | **70%** |
| 16 | Opt-in notifications | 6 | 6 | 8 | 8 | 6 | **66%** |
| 17 | TLS and access hardening | 5 | 8 | 6 | 4 | 8 | **65%** |
| 18 | Prompt & prompt queue | 5 | 8 | 6 | 3 | 6 | **59%** |
| 19 | Local MCP endpoint for orchestrators | 3 | 8 | 6 | 4 | 6 | **56%** |
| 20 | Multi-machine federation | 3 | 8 | 5 | 2 | 6 | **52%** |
| 21 | Native Mac menu bar deck | 5 | 6 | 8 | 3 | 4 | **52%** |
| 22 | Multiple Claude accounts + handoff | 3 | 6 | 6 | 4 | 6 | **51%** |
| 23 | Token-level skins & web-only agent map | 3 | 4 | 8 | 5 | 2 | **41%** |

</details>
