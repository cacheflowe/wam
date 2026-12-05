# Roadmap

Owner: Justin Gitlin
Last reviewed: 2026-12-05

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
| **New Effects Batch (EQ, Ping-Pong Delay, Phaser, Tremolo, Auto-Wah)** | Medium | 5 self-contained `FxChain` + `<wam-fx-unit>` packets (with collapsible stage pills) ([active/new-effects-batch.md](active/new-effects-batch.md)). Note: evaluate simplifying Ping-Pong into a simple mode toggle on the existing `Delay` stage instead of a separate control/effect |
| **Big Sound FX (Drive, Punch Comp, Stereo Width, Limiter Drive)** | Medium | 4 self-contained loudness/punch/width packets (`fx-saturator`, `fx-punch`, `fx-width`, `MasterLimiter` drive) with transparent bypass defaults ([active/big-sound-fx.md](active/big-sound-fx.md)) |
| **Collapsible `Seq` control tabs + `Compact` placement** | High | Hide `Sequencer`, `Humanize`, `Generate`, and `Patterns & Chain` behind toggleable pills (matching `.wam-ctrl-bar` / `.wam-fx-bar`, with `All`), keeping the `<wam-step-seq>` step grid visible by default and moving the `Compact` button into the steps container for better proximity |
| **Revisit `SectionMasonry` → compact intrinsic-width flow** | Medium | Now that `Ctrl`, `FX`, and upcoming `Seq` sections toggle individually, `SectionMasonry` stretches small panels wider than needed; evaluate replacing it with tight intrinsic-width wrapping flow (`flex-wrap: wrap` / `float: left`-style packing) so visible controls pack compactly |
| **Revisit sequence randomizing & evolving (discuss)** | Medium | Shift (`←`/`→`) & Notes-only Randomize (`♪`) shipped; hold a dedicated conversation later on how pattern randomize & evolve should work together |
| **Copy / Paste single instrument JSON across songs** | Medium | Copy/paste an individual instrument's full JSON (params, FX, patterns/chain, name) between songs, mirroring whole-song JSON copy/paste |
| **Undo coverage audit & architecture consolidation** | Medium | Audit remaining non-undoable actions (song load, instrument add/remove, sample swap, FX reset, Loop Player, Tracker's separate grid history) and evaluate consolidating piecemeal undo code into one clean command/history design |
| **Revisit 808 Kick/Bass musical note mode (discuss first)** | Medium | Explore true melodic pitch tracking on `synth-808.js` (always pitched vs. drum/bass mode toggle) so it can play basslines like other synths while preserving existing song JSON; discuss design before coding |
| **Song-writing rethink: Scene / Sequence-Bank combos (Tracker long-term — discuss)** | High | Rethink Tracker as a song-writing & performance tool with a bank of multi-instrument sequence preset combos (enabling/switching per-instrument sequences to progress through song sections); discuss design before coding |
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

### Usage Feedback Notes (2026-12-05)

Follow-up topics captured from live Playground use — tackle next / discuss before implementation where noted:

1. **Undo coverage & refactor**: Review where undo is still missing (whole-song load, instrument add/remove, sample swap, FX reset, Loop Player, Tracker's separate stack) and whether consolidating the recorder/history hooks is worthwhile now that Ctrl/Seq/Value HUD undo have grown.
2. **Ping-Pong Delay simplification**: Consider replacing `delayPingPong` width with a simple **Ping-Pong mode toggle** on the existing `Delay` FX unit to simplify [active/new-effects-batch.md](active/new-effects-batch.md) Packet 2.
3. **808 Kick/Bass musical mode (discuss first)**: Decide between always-pitched note tracking vs. a `Drum / Bass` mode toggle on `synth-808.js`, ensuring existing saved songs remain backward-compatible.
4. **Tracker & Sequence-Bank combos (discuss first)**: Design a multi-instrument sequence/pattern bank & combo launcher for arranging/performing song sections cleanly in Tracker & Playground.
5. **Single-instrument JSON Copy/Paste**: Support exporting/importing one instrument track's serialized JSON between songs.
6. **Collapsible `Seq` control pills & `Compact` placement**: Mirror `.wam-ctrl-bar` / `.wam-fx-bar` for `Sequencer`, `Humanize`, `Generate`, and `Patterns & Chain`, leaving `<wam-step-seq>` steps visible by default and moving the `Compact` toggle into the steps container so it sits right next to the steps.
7. **Randomize & Evolve discussion (discuss later)**: Notes-only randomize (`♪`) & step shift (`←`/`→`) shipped; revisit sequence randomizing & evolving in a dedicated conversation.
8. **Compact intrinsic-width control flow (revisit `SectionMasonry`)**: Since `Ctrl`, `FX`, and upcoming `Seq` sections toggle individually, [section-masonry.js](../../src/web-audio/ui/controls/section-masonry.js) widens containers unnecessarily; revisit laying sections out in tight intrinsic-width wrapping flow (like old `float: left` / `flex-wrap`) so toggled controls pack more compactly.

*(Completed 2026-12-05: minimal collapsed mobile strip hiding Remove/Rename/Volume, all new-instrument FX dry/off by default without touching saved songs, sequencer step shift `←`/`→`, notes-only randomize `♪`.)*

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
