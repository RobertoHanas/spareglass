# Spareglass evolution layer

## Why

The spare-phone panel category moved fast: visual editors, templates and QR
onboarding are now table stakes, and one general panel competitor reached
tens of thousands of stars with well over a hundred widgets. Spareglass
already had QR pairing, a setup wizard, macro/ticker editor APIs, pairing
scopes and routines on main. The gaps were the connective tissue: templates
as first run, editor live preview, quota forecast, auto page rules,
per-action scopes, per-screen profiles and demo data that shows all of it.

Patterns only. No third-party code, widgets, templates, screenshots or
assets were copied. Spareglass stays the founder and agent cockpit, not
another general desk panel.

## What shipped

- **Role templates** (`src/evolution.js`): AI Coder, Indie Founder, Desk
  Control, Wall TV, Minimal. Each carries pages, mode, pairing scope, macro
  pages, ticker suggestions and auto rules. Apply merges by page name and
  button id and never deletes user work. Ticker suggestions need opt-in
  because they need real endpoints. `POST /api/evolution/template` (admin).
- **QR setup with template**: `POST /api/screens/pair` accepts
  `templateId`; the QR URL carries the template pages and mode, and the
  template scope is a ceiling, so a Wall TV QR can never mint an act or
  admin screen. The code carries the template's profile, and claiming it
  saves `evolution.screens[screenId]` for the new screen.
- **Visual editor live preview**: the editor sheet renders exactly what the
  pad will render, with the minimum scope on each button, plus reorder,
  duplicate and test-run. Icon, color and scope are editable per button.
  Server validation (`validateMacroPages`, `validateTickers`) sanitizes,
  dedupes ids, whitelists types and rejects non-http(s) urls before save.
  The caps (12 pages, 24 buttons per page, 20 tickers) are errors: going
  over is refused with the count, never silently cut off on save.
- **Quota forecast**: burn per hour, projected cost by reset, time to cap
  and ok/watch/critical/exceeded status per source for the 5h and 7d
  windows, rendered on the Limits card and exposed in the snapshot.
- **Auto page rules**: approval waiting, failing PR, critical quota, focus
  or meeting soon, fresh revenue move, idle back to numbers. One jump per
  rule change, never while a sheet is open or right after a touch. Quiet
  hours suppress everything except approvals and failing PRs. Toggle per
  screen in Options. `POST /api/evolution/rules` (admin).
- **Action scopes**: a screen sends only an action id. Commands, keys and
  credentials stay on the host. Each action enforces a minimum scope from
  its definition, `evolution.actionScopes` overrides, or type defaults.
  A scope set on `lock-screen` or `display-sleep` also covers the macro pad
  twins `m-lock` and `m-sleep`, so an act screen cannot lock the Mac through
  the pad. View screens run nothing; denied attempts are audit-logged.
- **Per-screen profiles**: `evolution.screens[screenId]` holds template,
  role, mode and pages; `POST /api/screens/:id/profile` (admin) saves one,
  and the snapshot resolves the profile for the requesting screen. A screen
  with a profile renders the profile's pages; the local page selection is
  the fallback for screens without one, and toggling pages on a profiled
  screen (admin) updates the profile instead of a local list.
- **Demo**: `npm run demo` runs with the Indie Founder template and demo
  flag; `GET /api/evolution/demo` returns self-contained demo templates,
  forecast, rules and preview with no log, account or key access.
- **Module manifest check**: community modules must declare
  `sendsOutsideMac` (every host or data type sent out, or `[]`), a
  description, and env key names only, never values. For this release a
  missing `sendsOutsideMac` warns and the module still loads, so modules
  written before the field existed keep working; a missing name only warns
  too, because the loader falls back to the id.

## Config

```json
{
  "evolution": {
    "template": "ai-coder",
    "autoRules": ["approval-waiting", "pr-failed", "quota-critical",
      "meeting-soon", "revenue-move", "idle-numbers"],
    "quietHours": { "from": 23, "to": 7 },
    "actionScopes": { "lock-screen": "admin", "display-sleep": "admin" },
    "screens": {}
  }
}
```

## API

- `GET /api/evolution` (view): templates, forecast, signals, active auto
  rule, screen profile.
- `GET /api/evolution/templates` (view), `GET /api/evolution/demo` (view).
- `POST /api/evolution/template` (admin): `{ templateId, mode, addTickers }`.
- `POST /api/evolution/rules` (admin): partial evolution config.
- `POST /api/screens/pair` (admin): `{ templateId }` or `{ scope, name }`.
- `POST /api/screens/:id/profile` (admin): per-screen profile.

## Honest limits

- Forecast is pace-based from local log buckets, not provider quota truth.
  The 7d window has no single reset, so its projection is pace only. A
  window with less than an hour behind it reports no burn and no projection
  instead of extrapolating from the first minutes.
- Auto rules read existing snapshot signals; calendar meeting-soon uses
  focus state until a calendar source is configured.
- Editor preview is a faithful render model, not drag-and-drop. Reorder is
  tap-based, which suits old phone and TV browsers.
