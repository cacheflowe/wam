# Plan: Architecture Refactor (Headless Pattern Engine, Schema-Driven Controls, Smaller Pieces)

Status: In progress
Owner: Justin Gitlin
Created: 2026-11-16 · Trimmed 2026-11-25 (finished-phase detail is in git history)

## Goal

1. **Songs play without the UI.** Client projects and the generative apps load a playground song JSON and play it on the same engine as the playground.
2. **Each instrument is declared once.** Params, serialization, controls and presets all derive from `static PARAMS`.
3. **No 2,000-line classes.** `controls-base.js` becomes small, separately testable pieces.
4. **Modules talk through public APIs**, not each other's `_private` fields.

Each phase ships on its own with the suite green. Behavior changes only where a phase says so, and characterization tests document them.

## Decisions (2026-11-16)

| Question | Decision |
|---|---|
| Playback model | **One global clock; tracks derive position from the tick** (Interphase-style). No per-track counters. |
| Trig conditions vs. density | Conditions count **played cycles**. |
| Stop → Play mid-chain | Play **restarts the chain from pattern 1**. |
| Rotation | Applied at read time; stored patterns never move. |
| Note storage | **Scale degrees by default** (`{ degree, octave }` relative to the song root, resolved at play time), with an optional per-step `accidental` (±1) and an optional absolute `midi` escape hatch. Old songs convert losslessly; the song JSON gains a format version. |

## Done

- **Phase 0:** characterization tests for pattern playback ([tests/pattern-playback.test.js](../../../tests/pattern-playback.test.js), harness in [tests/helpers/track-harness.js](../../../tests/helpers/track-harness.js)).
- **Phase 1:**
  - Headless engine: `global/pattern-track.js`, `global/clock.js`, `global/channel.js`, `fx/fx-chain.js`, `instruments/registry.js` and `global/song-player.js` (with equivalence tests against the UI panels).
  - Master limiter: `fx/fx-limiter.js`.
  - Public musical context on instruments: `setScale`, `scaleName`, `scaleRoot`, `chordSize`, `bpm`, `onTick`.
- **Phase 1b:** `global/pattern-gen.js` (generators, note schemes, decorators, Evolve ops, role recipes; one base `randomize()`) and `global/evolver.js` (Evolve + Conductor).
- **Phase 3, step 1:** `controls-base.js` split into `ui/controls/*.js`, installed by `installMethods` (2,437 → 650 lines).

## Remaining

### Phase 1 / 1b leftovers
- [ ] Song player v2: samplers and loop players (sample loading without UI), vocoder, sidechain routing (`compSourceId`), performance-stream hookup.
- [ ] Scale-degree note storage + song format version + lossless migration; note picker shows degrees in the current key.
- [ ] Optional per-track generative note scheme (Interphase `notesByStep`).
- [ ] BPM easing (glide between tempos), if wanted.

### Phase 2: schema-driven serialization and controls
- [x] `toJSON` saves every `PARAMS` entry (numbers, enums, bools); the schema instruments' `_extraToJSON` copies are gone.
- [x] `mkSlider` builds selects/toggles from enum/bool schema entries (`ui/controls/param-controls.js`); the hand-built ones in snare, acid, fm, mono, pad and poly are deleted.
- [x] Migrate blipfx, sample player, loop player and the vocoder FX to `PARAMS` (all 13 instrument/FX classes now declare `static PARAMS` and derive `SLIDER_DEFS = sliderDefs(Cls.PARAMS)`).

### Phase 3, step 2: real components
- [x] `SequencerPanel` (`ui/controls/sequencer-panel.js`: grid, tabs, chain bar) and `PresetPanel` (`ui/controls/preset-panel.js`: presets, sound design, locks) extracted as objects with explicit interfaces composed by `WebAudioControlsBase`; `bind()` shrunk into helper methods.
- [x] Target: no file in `ui/` over ~600 lines (`controls-base.js` 583, `controls-factory.js` 242 via `controls-css.js`, `step-seq.js` 525 via `step-seq-css.js`).

### Phase 4: public APIs only
- [x] Controls exposes a public performance & hardware inspection API (`hasPresets`, `hasSoundSchema`, `canRandomizePattern`, `canUndoSound`, `canRedoSound`, `randomizeSound()`, `trackTitle`, `paramSchema`, `learnRegistry`, `paramBindings`, `hasManualBinding()`, `hasControlBinding()`, `hasChoiceParam()`, `paramLabel()`, `paramDisplay()`, `fxParamDefs`), and `midi/performance-surface.js` + `midi/auto-map.js` use it with zero `_` reach-ins.

### Phase 5: small cleanups
- [x] `global/events.js`: event-name constants (`Events`), wired into controls, MIDI, focus manager, and playground.
- [x] Dead code deleted: `_makePresetDropdown` (`ui/controls/presets.js`), and `_seqExtendJSON` / `_seqRestoreExtra` (`ui/controls/serialization.js`).
- [x] Playground inline styles moved into CSS classes in `src/app/playground.js`.

## Out of scope

- Rewriting the generative apps (they can adopt the song player and registry later).
- New features. This plan covers structure only.
