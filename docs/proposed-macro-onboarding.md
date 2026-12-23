# Proposed: macro pad and onboarding, patterns from dustyPad

Status: PROPOSED, not adopted. Checked 2026-12-21.
Source reel: https://www.instagram.com/reel/DhKpMpphRNX/
Source site: https://dustypad.com/ and https://dustypad.com/press/
Target: https://github.com/RobertoHanas/spareglass
Related: PR #14 proposed agentic additions, merged 2026-12-21, so this is a
separate macro and onboarding section rather than an edit to that PR.

## Licence verdict

Closed source, patterns only. dustyPad is a free Mac app with Pro at $5 once
via Gumroad. Its press kit offers a signed notarized download, not source.
The maker stated on Hacker News that it is closed source for now, and the
public GitHub presence is releases only with no licence found when checked
2026-12-21. Learn the product and marketing patterns, reimplement in
Spareglass own code, copy no code, theme art, names, icons or text.
Spareglass stays AGPL, free, no account, no cloud, no telemetry.

## What dustyPad proves

An old iPad in a drawer, stuck on old iOS, becomes a Mac macropad because
Safari still opens a page. Mac menu bar app serves the pad on local Wi-Fi,
tablet opens a .local address, enters a 6 digit pairing code that is
single use and rotates every 5 minutes, nothing installed on the tablet.
Free core: media and volume, mic mute with live tell, launch apps and
links, screenshots, dark mode, lock, keep awake, clock weather now playing
widgets, two pages, two themes, 7000 plus icons. Pro $5 once: more themes
and custom theme, any keyboard shortcut, Shortcuts macros, ready made
shortcut packs for creative and meeting apps, timers Pomodoro world clock
photo slideshow system stats, unlimited nested pages, own images.
Positioning: Stream Deck alternative for $0 using hardware already owned,
before and after drawer to desk, send this to someone who still has one.
Press kit numbers claimed 2026-12-21: launched 2026-11-06, version 1.10.1,
10800 plus downloads, 9.4M Instagram views. Treat as maker claims.

Spareglass already has the harder half: agents, costs, analytics, revenue,
releases, macro pages with media apps keystrokes Shortcuts webhooks, old
phone and TV browsers ES2017, demo in 30 seconds, screens send button ids
not commands. Its gaps are onboarding friction (clone, Node, config file,
token in URL), macro editing in config.json, no pairing code, no ready made
pads, no themes, no mic mute tell, no screenshot button story, and a hook
that leads with agents when the drawer device is the universal entry.

## Top takes

1. Before and after $0 desk makeover hook. Drawer phone or tablet or TV,
   then same screen on desk showing agents needing you, costs, one tap
   approve, macro page. First 3 seconds why care, value first, logistics
   after, start with spare device. This is marketing, not code. Priority
   P0, effort S, risk low. Do not copy their shots or wording, shoot own.
2. Code pairing, nothing to install. Show a short rotating code on the Mac
   or in terminal, type it on the spare screen once, screen gets named
   view or act scope from PR #14, token never in URL history. Keep printed
   link and QR as fallback for TVs with painful keyboards. P0, M, medium:
   pairing is security surface, rate limit, single use, expiry, audit.
3. Ready made pads, not blank config. Ship starter pages people can enable
   in one tap: Agents, Meetings (mic mute tell, camera, leave, screenshot),
   Media and music, Apps and links, Focus, Ship (PRs, releases, revenue).
   Edit on Mac browser, pad updates live, no config.json for first value.
   P0, M, low to medium: fixed action list only, screens send ids.
4. Mic mute with a tell, screenshot, app and music one tap. Big stateful
   buttons that show live or muted, playing track and volume slider,
   screenshot to clipboard or file, launch app or link with its icon.
   These are the buttons non agent users press daily and the demo proof.
   P1, M, medium: macOS permissions and Accessibility prompts must be
   explained in onboarding, degrade greyed with reason elsewhere.
5. Theme packs as skins, free core paid toys only if monetised later.
   Two free looks, more looks as optional supporter pack, custom colours
   and photo page. Themes never gate agent safety, pairing, scopes or
   core macro actions. If Spareglass stays free and AGPL, themes are
   community skins and video material, not a paywall. P2, M, low.
   Own art only, no dustyPad theme names or designs.

## Full steal list, mapped to phone, tablet and TV

| Pattern | Spareglass version | Priority | Effort | Risk |
|---|---|---|---|---|
| Drawer to desk before after | Own reel and README hero: drawer phone, desk agents and numbers, TV across room, $0 hardware already owned | P0 | S | Low |
| Old device positioning | Name the stuck device: old iPhone, 2018 Android, drawer iPad, wall TV. Browser only, no App Store, no update nag. Test ES2017 floor and state it | P0 | S | Low, do not promise iOS 9 unless tested |
| Three steps, zero cables | Install or clone on Mac, open address on spare screen, pair code once. One screen onboarding checklist with success state per step | P0 | M | Low |
| Rotating pairing code | 6 digit single use, expiry, named screen, view act admin scope, revoke, audit. QR and link fallback | P0 | M | Medium |
| Nothing to install on screen | Add to Home Screen prompt per platform, full screen, keep awake, reconnect, dim at night already present, surface it in setup | P1 | S | Low |
| Ready made shortcut packs | Agents, Meetings, Media, Apps, Focus, Ship, Creative. Enable, reorder, disable in Mac browser, live update to pads | P0 | M | Medium, fixed actions only |
| Pages and folder keys | Macro pages with swipe and folder button, always home bar, page indicator, nested pages later. TV is view only, no macro taps by default | P1 | M | Low |
| Mic mute tell | Red live, grey muted, level meter if permission allows, works across meeting apps via system mute where possible | P1 | M | Medium, permissions |
| Media and volume | Play pause skip, now playing, volume slider, output switch later, follows active player | P1 | M | Medium |
| Screenshot one tap | Full screen, window, clipboard, save to folder, show thumbnail confirmation on pad | P1 | S | Medium, screen recording permission |
| Launch apps and links | App icon picker from Mac, link buttons, project folder and editor open, greyed with reason off macOS | P1 | S | Low |
| Glance widgets beside buttons | Clock, weather opt in, now playing, timer Pomodoro, system stats, agent needs you count. Ambient, not notifications | P2 | M | Low, weather is only online call and must be opt in |
| Icons and own images | Built in icon set with clear licence, emoji, app icons, own image per button. No copied icon pack | P2 | M | Low, licence check |
| Theme packs | Two free own themes, community or supporter skins, custom colour and photo page, per screen theme | P2 | M | Low |
| Free core, paid toys | Only if Roberto chooses monetisation: core agents safety pairing macro free forever, paid once themes packs widgets, 1 hour trial, no subscription, no account. Default proposal is stay free AGPL | P3 | M | Medium, licence and trust |
| Press kit and send to someone | One page facts, screenshots, demo link, ready to paste one sentence, share prompt aimed at drawer device owners | P1 | S | Low |
| Comparison page | Spareglass vs Stream Deck vs dustyPad honestly: agents and numbers and TV vs pure macropad polish and themes. No disparagement, dated | P2 | S | Low |

## Do not take

- Closed code, theme designs and names, icon assets, site copy, shots.
- Electron menu bar app as requirement. Spareglass stays Node, no build
  step, cross platform server, ES2017 screens. A small menu bar wrapper is
  optional later from PR #14, not the price of entry.
- Gumroad licence check, weather or update calls by default. Local only
  promise: any online call opt in, named, off in demo.
- Arbitrary shell from a tap. Fixed action list, config defined buttons,
  screens send ids, act scope for anything that controls the Mac.
- Paywalling safety. Pairing, scopes, audit, approve and deny, core macro
  and agent state stay free even if skins are ever paid.
- iPad only story. Spareglass wedge is phone plus tablet plus TV plus
  numbers and agents. DustyPad proves drawer demand, not the ceiling.

## Build order

1. Hook and onboarding copy: drawer to desk demo, three steps, old device
   list tested honestly, press kit page. No code risk, distribution first.
2. Pairing code with named screens and scopes, token out of URL, QR fallback.
3. Starter pads and Mac browser macro editor, live update, fixed actions.
4. Meetings and media pack: mic tell, screenshot, app launch, now playing.
5. Widgets and themes as skins, own art, per screen.
6. Only then decide free forever versus paid toys, with Roberto call.

## Acceptance for step 2 and 3

- A spare phone pairs with a code in under a minute, no token in URL,
  screen named, TV defaults view only, revoke works, audit shows pairing.
- First value without editing config.json: enable Agents or Meetings pad
  in Mac browser, buttons appear live on phone, tap sends id only.
- Demo mode shows pairing, starter pads, mic tell and themes with made up
  data, no keys, no online calls, npm test green, public code ES2017.
