# Roadmap

Owner: Justin Gitlin
Last reviewed: 2026-12-04

## Vision

A library of browser instruments that are:
1. Individually importable into any web app
2. Fully functional headless (no Controls UI), driven by one clock
3. Documented well enough that agents and contributors can add instruments by following existing patterns

The playground (`#playground-app`) is the primary product and test bed. Active, scoped work lives in [active/](active/), finished plans live in [completed/](completed/), and known shortcuts are listed in [tech-debt-tracker.md](tech-debt-tracker.md).

**Completed work** (knobs, channel-strip section toggles, JSON presets + Preset Lab + dev preset/song stores, multi-pattern sequencer + chain, Evolve, Loop Player, Break Slicer, Poly synth, Percussion synthesis variety, sidechain compressor, recorder, LCXL + Launchpad + Launchkey integration, bottom-docked mixer with pooled meters, collapsible FX stage pills, instrument reordering, stacked Value HUD & global Undo bus, drag-and-drop base64 Sampler import, song library + share links, Oversite sync, lazy R3F 3D Visuals app) is recorded in git history, not here.

## Backlog

| Goal | Priority | Notes |
|---|---|---|
| **MIDI UI normalization & Launchkey 2-mode redesign** | High | MIDI panel UI normalization shipped; remaining: Packet 1 (`Jam` / `Steps` + live 25-key play, preserving conditional `SLICES` mode for Break Slicer) ([active/midi-ui-and-launchkey.md](active/midi-ui-and-launchkey.md)) |
| **New Effects Batch (EQ, Ping-Pong Delay, Phaser, Tremolo, Auto-Wah)** | Medium | 5 self-contained `FxChain` + `<wam-fx-unit>` packets (with collapsible stage pills) ([active/new-effects-batch.md](active/new-effects-batch.md)) |
| **Vocoder polish & testing** | High | Gate threshold added; latency; carrier routing |
| **Tracker Mode — Step 3 (variable pattern lengths, song order matrix & envelopes)** | High | Phase 1 editing & MIDI recording complete (`Rack / Tracker / Split`, block select, copy/paste, transpose, undo/redo, `Events.MIDI_NOTE`); next up: variable pattern lengths, p-locks & song matrix ([active/tracker-mode.md](active/tracker-mode.md)) |
| **Revisit global / automated Evolve (`Conductor`)** | Low | Re-evaluate mental model, UI visibility, and how automatic `Energy` / `Drift` variations behave across multi-pattern chains |
| **MIDI clock sync** | Medium | Follow incoming 24 ppq clock (note input & step recording shipped via `launchkey-controller.js` + `Playback.playNote()`) |
| **Inline Sampler file picker** | Low | Page-level audio drop → embedded base64 Sampler shipped; remaining: optional inline file-picker button inside Sampler controls (like Loop Player `loadByFile`) |
| **Preset import/export files** | Low | Download the user-preset collection as `.json`, drag-drop to import (static-site mode). Dev mode already writes `src/web-audio/presets/*.json` and `src/data/songs/*.json` |
| **Auto-normalization / gain staging** | Medium | Proportional All-Tracks level trim + bottom-docked `<wam-mixer>` shipped; remaining: offline RMS auto-trim after randomize |
| **Humanization (remaining: trigger delay & ghost notes)** | Low | Per-track `swing` (`0–75%`), `jitter` (`±0–20 ms`), and `velVar` (`±0–20%`) shipped in `PatternTrack`; remaining: fixed trigger offset & inactive-step ghost hits |
| **Resurrect manual MIDI/keyboard learn (opt-in Learn mode)** | Low | Passive click-and-hold / right-click learn (`_wireInputLearn` and Jam hold-to-learn) is currently disabled (`INPUT_LEARN_GESTURES_ENABLED = false` in [ui/input-learn.js](../../src/web-audio/ui/input-learn.js)) because LCXL auto-mapping covers normal use and hold-to-learn interfered with Shift fine-drag. When revisiting, gate behind an explicit UI **Learn** mode toggle instead of passive hold gestures, and keep modifier/lock keys (`Shift`, `Control`, `Alt`, `Meta`, `CapsLock`) permanently excluded via `IGNORED_KEYBOARD_KEYS` / `isUnlearnableBinding` |
| **Visualizer modes** | Medium | Corner position presets (LED panel capture); focused-knob full-view mode |
| **Multi-section songs** | — | Moved to [active/tracker-mode.md](active/tracker-mode.md) |
| **Multi-user jamming surface** | Future | Transport sync exists; see [../design-docs/sync-architecture.md](../design-docs/sync-architecture.md) for remaining phases |
| **npm package publication** | Low | Named module exports per instrument |

### Humanization (remaining)

Per-instrument `swing` (`0–75%`), `jitter` (`±0–20 ms`), and `velVar` (`±0–20%`) are implemented in `PatternTrack`, `SequencerPanel` (`Humanize` knobs), and `static PARAMS` (group `seq`). Remaining optional enhancements:

- **Trigger delay**: a fixed per-instrument offset (push or drag).
- **Ghost notes**: quiet extra hits on inactive steps. (Pattern generation already has a `ghosts` decorator in `global/pattern-gen.js`, but it lowers probability on weak *active* steps; it doesn't add quiet hits.)
- **Accent drift**: accents migrate to neighboring steps every N bars (overlaps with Evolve, `global/evolver.js`).

### New effects

Scoped into 5 packets in [active/new-effects-batch.md](active/new-effects-batch.md): 3-band Parametric EQ (first in the FX chain), Ping-Pong mode for Delay, Stereo Phaser, BPM-synced Tremolo/Auto-Pan, and Auto-Wah (audio-rate envelope follower + LFO).

### Possible future instruments

Arpeggiator, Karplus-Strong pluck, melodic sampler, granular synth, standalone bitcrusher (currently only inside BlipFX), ring modulator.

### Production synth consolidation

`synth-poly.js` covers the polysynth goal (including stereo unison width, 12dB/24dB filter slope, pre-filter drive, and pitch transient envelope). Still open: wavetables via `PeriodicWave`, and presets that reproduce Mono/Pad/Acid before deciding whether to retire them.

## Reference libraries (study, don't depend on)

- [Tone.js](https://github.com/Tonejs/Tone.js): transport/scheduling, effect parameter ranges, `PluckSynth`
- [Tuna.js](https://github.com/Theodeus/tuna): readable effects (phaser, tremolo, Moog filter, bitcrusher)
- [SoundTouchJS](https://github.com/cutterbl/SoundTouchJS): WSOLA time-stretch/pitch-shift (LGPL) as a possible upgrade to the OLA worklets
