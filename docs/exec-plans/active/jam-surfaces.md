# Plan: Jam Surfaces (Pads, All-Tracks Steps, Mixer, Anywhere)

## Goal

Make the Launchpad panel's on-screen views (Jam pads and the multi-track step grid) usable on their own, mainly on a phone, so every instrument can be played and every sequence edited from one place. The same components serve both the Launchpad panel and the playground, so UI work is shared.

## Decisions (2026-12-19)

- **One set of components, two hosts.** `<wam-step-matrix>` and `<wam-jam-pads>` are standalone. `<wam-sequencer-overview>` is now just the Launchpad chrome (header, status, tabs, window arrows, scenes) around them.
- **Track source = the Launchpad driver.** `launchpadSequencer` already works with no hardware and exposes instruments, mute/solo, playheads, jam/flash and `subscribe()`. No new store.
- **32/64-step patterns: stack the bars.** Each track row shows every bar as its own 16-step line. Clicks toggle absolute steps (`driver.toggleStepAt`). On multi-bar patterns, the bar that the instrument's step grid and the Launchpad are showing gets a coloured edge (`data-page-bar`).
- **Two pad modes**, with an All | Drums switch that is remembered in `localStorage` (`wam_jam_pads_mode`):
  - **All:** one pad per track. A slicer gets a 2×2 of sub-pads, matching the Launchpad Jam grid.
  - **Drums:** square finger-drum pads for drum tracks only (pattern roles kick, snare, hat, perc and slicer). Each slicer slot becomes its own full-size pad.
- **Where they show:** in the playground's shared dock sheet. On phones that is the bottom sheet above the footer; on desktop it docks at the bottom.
  - Launchers sit in the view bar's **Play** group above the rack (Mixer, Pads, Keys, Steps; moved from the toolbar's Perform group 2026-12-21).
  - The phone footer also gets a **Pads** button.
- **Touch:** pads fire on `pointerdown` (each finger is its own event, so multi-touch works). Under `(pointer: coarse)`, step cells grow to 22px and pads get larger.

## Steps

1. ✅ Extract `<wam-step-matrix>` and `<wam-jam-pads>` (shared helpers in `ui/track-surface.js`). Keep the `wam-so-*` class names so the theme CSS and existing tests still apply.
2. ✅ `<wam-sequencer-overview>` hosts both, toggled by Launchpad mode. Scenes stay in the overview.
3. ✅ Stacked bars for 32/64-step patterns, with absolute step toggles.
4. ✅ Playground: Perform-group launchers (Pads / Steps / Mixer), `toggleDock(name)`, dock-sheet panels, and the footer Pads button.
4b. ✅ Keys: `<wam-piano-keys>` (`ui/piano-keys.js`) is the Launchkey map's key row and a standalone Keys sheet (Perform group + footer). It plays the focused track via `launchkeyController`, so scale snap, octave and Steps-mode pitch entry match the hardware. The standalone version adds a toolbar (target track, Oct −/+) and taller keys. It fits 2–5 octaves to the width (about 34px per white key), adding octaves around the Launchkey range so Oct −/+ still applies. Each finger holds its own key, so chords work.
5. ⬜ Try it on a phone:
   - sheet height with many tracks (cap and scroll the step matrix?)
   - pad sizes in landscape
   - whether Drums should fill the sheet height
6. ⬜ Optional: allow Pads and Steps open at the same time (split sheet), and a full-screen "jam" focus mode (ties into the roadmap's tablet-controller item).
7. ⬜ Optional: velocity from touch position or pressure on pads, and a note row per pitched track in Drums mode.

## Files

- `src/web-audio/ui/step-matrix.js`, `src/web-audio/ui/jam-pads.js`, `src/web-audio/ui/piano-keys.js`, `src/web-audio/ui/track-surface.js`
- `src/web-audio/ui/sequencer-overview.js` (now a host)
- `src/web-audio/midi/launchpad-sequencer.js` (`toggleStepAt`)
- `src/app/playground.js` (launchers, dock panels, `toggleDock`)
- `tests/track-surfaces.test.js`
