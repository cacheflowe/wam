# Roadmap

Owner: Justin Gitlin
Last reviewed: 2026-11-27

## Vision

A library of browser instruments that are:
1. Individually importable into any web app
2. Fully functional headless (no Controls UI), driven by one clock
3. Documented well enough that agents and contributors can add instruments by following existing patterns

The playground (`#playground-app`) is the primary product and test bed. Active, scoped work lives in [active/](active/); known shortcuts are listed in [tech-debt-tracker.md](tech-debt-tracker.md).

**Completed work** (knobs, channel-strip section toggles, JSON presets + dev preset store, multi-pattern sequencer, Evolve, Loop Player, Poly synth, sidechain compressor, recorder, MIDI learn, LCXL mapping, song library + share links, sync) is recorded in git history, not here.

## Small UI TODOs

- `user-select: none` on sliders (knobs already have it)
- Activate the new instrument and hide its panel after creating it
- Don't show the value preview on automated values (e.g. acid filter LFO)
- Compact sequencer steps toggle for mobile
- Pattern controls wrap on narrow screens; pattern buttons usable on touch (remove is currently right-click)
- Mute/solo stack on mobile
- Undo for non-sound edits (sound-design undo/redo exists in `global/sound-design.js`)

## Backlog

| Goal | Priority | Notes |
|---|---|---|
| **Vocoder polish & testing** | High | Gate threshold added; latency; carrier routing |
| **Tracker Mode — Step 3 (variable pattern lengths, song order matrix & envelopes)** | High | Custom `trackName` + interactive `<wam-tracker>` v1 (`Rack / Tracker / Split` toggle, QWERTY piano & step editing) shipped; next up: variable pattern lengths & parameter envelopes ([active/tracker-mode.md](active/tracker-mode.md)) |
| **MIDI keyboard note input** | Medium | Play the focused instrument from MIDI note-on. Today MIDI notes are used as learn/command bindings (`input/midi-source.js`), not as playable notes [UNVERIFIED that no note-play path exists elsewhere] |
| **MIDI clock sync** | Medium | Follow incoming 24 ppq clock |
| **Ad hoc audio loading** | Medium | Drop/select a file onto the sampler (the looper has `loadByFile`; the sampler doesn't) |
| **Preset import/export files** | Low | Download the user-preset collection as `.json`, drag-drop to import (static-site mode). Dev mode already writes `src/web-audio/presets/*.json` and `src/data/songs/*.json` |
| **Auto-normalization / gain staging** | Medium | Proportional All-Tracks level trim + `<wam-mixer>` shipped; remaining: offline RMS auto-trim after randomize |
| **Humanization (remaining: trigger delay & ghost notes)** | Low | Per-track `swing` (`0–75%`), `jitter` (`±0–20 ms`), and `velVar` (`±0–20%`) shipped in `PatternTrack`; remaining: fixed trigger offset & inactive-step ghost hits |
| **Visualizer modes** | Medium | Corner position presets (LED panel capture); focused-knob full-view mode |
| **Multi-section songs** | — | Moved to [active/tracker-mode.md](active/tracker-mode.md) |
| **Multi-user jamming surface** | Future | Transport sync exists; see [../design-docs/sync-architecture.md](../design-docs/sync-architecture.md) for remaining phases |
| **npm package publication** | Low | Named module exports per instrument |

### Track identity (remaining: `trackName`)

Compact collapsed single-line strips, inline strip `✕` remove with confirmation, content-sized section packing, slim mobile footer bar toggles (`▦ Grid` / `🎛 LCXL` hidden by default on narrow screens), and folding `<wam-instrument-minimap>` navigation + non-sequenced rows into `<wam-sequencer-overview>` are complete. Remaining piece preparing for [active/tracker-mode.md](active/tracker-mode.md):

- **Optional track names (`trackName`) alongside instrument type**: let users name a track (e.g. `"Sub"`, `"Main Lead"`, `"Ghost Hat"`) while keeping the instrument type visible (`Sampler`, `Poly Synth`). Stored on the track entry in song JSON (where a track owns an instrument), and surfaced everywhere a track is referenced: channel strip, `<wam-sequencer-overview>`, `<wam-hardware-map>`, sidechain/vocoder source pickers, performance stream, and future `<wam-tracker>` column headers.

### Humanization (not started)

Make sequenced patterns less machine-rigid. Every amount is per-instrument, serialized, 0 = off.

- **Swing**: delay even steps by 0–75% of a step. Apply by offsetting `time` in `PatternTrack`/`Controls.step()`, not in the clock.
- **Trigger delay**: a fixed per-instrument offset (push or drag).
- **Timing jitter**: random ±0–20 ms per trigger.
- **Velocity variation**: random ±0–20% per trigger.
- **Ghost notes**: quiet extra hits on inactive steps. (Pattern generation already has a `ghosts` decorator in `global/pattern-gen.js`, but it lowers probability on weak *active* steps; it doesn't add quiet hits.)
- **Accent drift**: accents migrate to neighboring steps every N bars (overlaps with Evolve, `global/evolver.js`).

Start with swing and jitter. Add params through `static PARAMS` (group `seq`) so randomize, presets and hardware pick them up.

### New effects

Parametric EQ (3–4 band, first in the FX chain), phaser, tremolo, ping-pong mode for the delay, wah (LFO + envelope follower).

### Possible future instruments

Arpeggiator, Karplus-Strong pluck, melodic sampler, granular synth, standalone bitcrusher (currently only inside BlipFX), ring modulator.

### Production synth consolidation

`synth-poly.js` covers the polysynth goal (including stereo unison width, 12dB/24dB filter slope, pre-filter drive, and pitch transient envelope). Still open: wavetables via `PeriodicWave`, and presets that reproduce Mono/Pad/Acid before deciding whether to retire them.

## Reference libraries (study, don't depend on)

- [Tone.js](https://github.com/Tonejs/Tone.js): transport/scheduling, effect parameter ranges, `PluckSynth`
- [Tuna.js](https://github.com/Theodeus/tuna): readable effects (phaser, tremolo, Moog filter, bitcrusher)
- [SoundTouchJS](https://github.com/cutterbl/SoundTouchJS): WSOLA time-stretch/pitch-shift (LGPL) as a possible upgrade to the OLA worklets
