# Plan: Track LFOs (Phase 1: Smooth Targets)

**Status:** phase 1 built (2026-12-20), pending Justin's testing. Background and the design discussion: [roadmap.md → Track LFO Notes](../roadmap.md#track-lfo-notes-2026-12-20).

## What phase 1 does

Any number of LFOs on a track, each moving one smooth parameter while the song plays.

- **MOD** toggle in the track header after Ctrl / FX / Seq / Scope. It shows the count ("Mod 2") and opens a `.wam-section-mod` band at the bottom of the panel. It starts closed and is saved per track as `sections.mod`.
- **LFO card:** a shape preview with a moving dot, the target ("LFO 1 → Channel Vol"), ON, ASSIGN, remove, Shape, Rate, Hz (free rate only), Depth (bipolar, a share of the target's range) and Phase.
- **Shapes:** sine, triangle, saw up, saw down, square, S&H, smooth random. The random shapes are seeded per LFO, so they repeat exactly on every play.
- **Rates:** 1/32 to 16 bars, tempo-synced, or free in Hz.
- **ASSIGN** works like MIDI learn: click ASSIGN (or **+ LFO**, which starts it), then click a highlighted control on that track. Escape cancels.
- **Indicators:** a modulated knob or slider shows the swept range (an arc on knobs, a band under sliders), a dot or tick at the live value, and a "~" after its label. The knob's own value stays the base value.
- **Several LFOs on one target** add up and clamp to the range.

## Targets (the answer to "which params are live AudioParams")

Phase 1 offers only targets that are already scheduled smoothly on the audio clock:

| Target | Key | How it's driven |
|---|---|---|
| Channel volume | `volume` | `Channel.scheduleVolume()` → `fader.gain` (stays 0 while muted / solo-suppressed) |
| Channel pan | `pan` | `Channel.schedulePan()` → `panner.pan` |
| 14 FX params | `fx:<name>` (`FX_LOCK_PARAMS`) | `FxChain.scheduleParam()`, each param's own mapping (filter sweep, Q, drive mix / amount, delay mix / feedback, reverb wet, EQ low / mid / high, phaser wet, tremolo depth, wah wet, width) |

**Instrument synth params wait for phase 2.** Most are read once, when a note starts (decay, FM ratio, slice choice), and need the per-note path. Only a few voices hold live AudioParams long enough to sweep, and none expose them in a common way yet. That needs an instrument-by-instrument audit before any are offered.

**Why scheduled ramps and not an `OscillatorNode` into the param:** the FX params map knob values to audio values non-linearly (exponential cutoff, dB gains, wet / dry pairs). Sampling the LFO in knob space and sending each point through the param's own schedule function keeps every mapping right, and makes S&H and smooth random free.

## How it runs

- [global/track-lfo.js](../../../src/web-audio/global/track-lfo.js) is headless: `waveAt`, `lfoWave(lfo, beats, bpm)`, `modulatedValue`, `normalizeLfo`, and `TrackLfos` (list, add / update / remove, toJSON / fromJSON, `tick`, `release`, `valueAt`, `rangeOf`).
- **Phase comes from song position** (tick → beats, from the song start), not the wall clock. Every play gives the same motion, which the audiovisual renderer and seeking need.
- `_stepInner` calls `mods.tick(tick, time, dur)` on each 1/16 step. It schedules 8 points across the step through `target.schedule(v, t, tc)` with `setTargetAtTime`, timed on the audio clock like notes.
- **An FX step p-lock wins:** while `chain._fxLockUntil` holds a param, the LFO skips it.
- **Transport play / stop** (`resetSequencer`), turning an LFO off, retargeting it or removing it all release its target back to the knob value.
- [ui/controls/mods.js](../../../src/web-audio/ui/controls/mods.js) (the `ModControls` mixin) holds the section, the cards, ASSIGN and the indicators. Indicators draw on the shared frame loop only while an LFO is assigned.
- **Saved with the track** as `mods: [{ id, on, shape, rate, hz, depth, phase, target, seed }]`. A state without `mods` clears them.

## Not in phase 1

- Per-note (trigger-time) targets and synth AudioParams (phase 2).
- **Retrigger on note** (wanted next, Justin 2026-12-21): an option per LFO to restart its phase at each note on the track.
- Dotted / triplet rates, fade-in (not needed for now).
- **Not planned:** LCXL / MIDI learn / p-locks for LFO rate and depth (Justin 2026-12-21). They stay card controls, not schema params.
- Scene snapshots carrying `mods` and scene-vs-pattern ownership (deferred by design; see the roadmap notes).
- Sending modulated values on the performance stream.
- The filter-sweep control (`wam-filter-sweep`) can be assigned but has no modulation indicator yet.

## Tests

[tests/track-lfo.test.js](../../../tests/track-lfo.test.js): shapes, synced vs Hz rates, depth and clamping, scheduling per step, release, round-trip; on a track: the Mod toggle, ASSIGN by clicking Vol, the target list, an FX p-lock winning, release on transport, card sliders kept away from instrument params, save / restore, and knob / slider indicators.

Manual check:

1. Open a track, click **MOD**, then **+ LFO**, then click the Vol slider. The card reads "→ Channel Vol".
2. Play. Vol shows a band and a moving tick, and the level pumps at the chosen rate.
3. Add another LFO and assign it to an FX knob (e.g. Delay Mix). The knob gets an arc and a dot.
4. Stop. Volume and the FX go back to their knob values.
5. Reload. The LFOs and the open Mod band come back.
