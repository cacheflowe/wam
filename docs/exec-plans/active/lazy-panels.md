# Plan: Lazy Panels (Build a Track's Controls When You Open It)

Status: Phase 1 built (2026-12-27); phases 2–4 proposed
Owner: Justin Gitlin
Created: 2026-12-25

## Goal

Load big songs with little work on the page, and keep far fewer elements in memory, by building a track's panels the first time they're opened. Nothing about the sound, saved songs, or MIDI control may change.

## Where we are (measured 2026-12-25, `acidhall`, 14 tracks, all collapsed)

| Part of the page | Elements |
|---|---|
| Whole page | 38,225 |
| All tracks | 35,820 |
| Step sequencer sections | 17,934 (the grids alone: 13,711) |
| FX panels | 11,445 |
| `<option>`s: 4,320 in the steps' condition menus, 2,656 in their note menus, ~2,100 elsewhere | 9,071 |
| Scope + MOD | 610 |

Build time for one load, Chrome slowed 4x, about 1,140 ms in all: FX panels, chains and restore ~340 ms, step grids ~215 ms, instrument knobs ~70 ms, the rest (strips, sections, audio routing, putting it on the page) ~450 ms. The timers can't split that last part further, and creating audio nodes (~15% of a load) has to stay.

Done already:

- **Sliced loading:** songs build a few tracks at a time, so the longest freeze went from ~1.4 s to ~0.35 s. The total time is about the same.
- **Reverb impulses in a worker** (`fx/reverb-impulse-client.js`).

What's left of the longest freeze is the swap, which puts every new track on the page at once. Fewer elements shrink it directly.

## Why not a worker

Workers can't touch the page or create audio nodes. Only pure math can move, and the reverb impulse was the only large piece of it.

## Phases

Each ships on its own with the suite green, and is measured with the same load before and after.

### 1. Step menus fill when used (small): built 2026-12-27

- [x] A step's note and condition `<select>`s hold only their current value until touched or focused, then get the full list (`_fillMenu` in `ui/step-seq.js`). This plan first blamed the note menus for nearly all options; the condition menus were the larger part (4,320 options + 960 groups).
- [x] Checked in Chrome: click, keyboard pick, focus, mouse and touch drag-scrub. In tests: edits from elsewhere, scale changes, notes outside the scale.
- [ ] On the iPhone: the native picker shows the full list on the first tap.

Result, `acidhall`: 38,255 → 30,735 elements. Four loads at 4x slowdown averaged 2.9 s → 2.5 s, and `snappy` 1.4 s → 1.1 s, but single runs vary by about 1 s. The longest freeze didn't clearly change (averages 0.73 → 0.69 s). These are not comparable with the build times above, which were measured separately.

### 2. FX panel (medium)

The settings already live in `FxChain`, so the panel can become a view of it.

- [ ] `WebAudioControlsBase` creates and owns the `FxChain`. `<wam-fx-unit>` gets a chain instead of making one. The transport and the generative apps can keep `init()` as it is.
- [ ] Build the unit the first time FX opens; it reads the chain.
- [ ] Without a unit, these must still work, through the chain or a small state object:
  - save / restore, including which stages are open and `compSourceId` (`controls/serialization.js`, `controls/playback.js`)
  - tempo sync (`_fxUnit.bpm` in playback, FM, Neuro, West Coast)
  - LFO targets and step locks (`controls/mods.js`, `controls/playback.js`, `controls/sequencer-panel.js`)
  - undo of FX edits
- [ ] **The hard part: MIDI.** Learn, auto-map and LED feedback use the panel's knob elements (`_learnRegistry`). They need an entry per FX param (`get`, `set`, range, label) that exists without a knob, and hands over to the knob once there is one. `FX_DEFAULTS` and the unit's slider definitions hold most of the data.

### 3. Step grid (large)

- [ ] Move the steps out of `<wam-step-seq>` into headless pattern data. `PatternTrack` already plays from arrays; today it's handed the grid's own (`syncTrack` in `sequencer-panel.js`). About 90 places use `_seq`, 50 of them in `piano-roll.js` (its own grid state, partly).
- [ ] Hardware sequencers, the tracker and the Steps view read and write the pattern data and listen for its changes.
- [ ] The grid is built when SEQ first opens.

### 4. Instrument knobs (later, only if 1–3 aren't enough)

The smallest part (~70 ms), and presets, randomize, locks and MIDI all go through the knobs.

## Risks

- **A knob that isn't there yet.** Any code that looks for a control in a collapsed track finds nothing. Each phase needs a test that saves, loads, automates and MIDI-controls a track that was never opened, and compares it with one that was.
- **The cost moves to the first open.** At phone speed that's roughly 25–40 ms per panel, about the length of a tap. If it's noticeable, build the focused track's panels while the page is idle.
- **Overlap** with the [architecture refactor](architecture-refactor.md): phases 2 and 3 are the "songs play without the UI" split for the playground's own tracks.

## Recommendation

Do 1 and 2, measure on the iPhone, then decide on 3.
