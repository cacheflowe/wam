# Plan: Track LFOs (Phase 1: Smooth Targets)

**Status:** phase 1 built (2026-12-20); instrument targets + retrigger added (2026-12-21) on top of the live-param refactor. Pending Justin's testing. Background and the design discussion: [roadmap.md → Track LFO Notes](../roadmap.md#track-lfo-notes-2026-12-20).

## What phase 1 does

Any number of LFOs on a track, each moving one smooth parameter while the song plays.

- **MOD** toggle in the track header after Ctrl / FX / Seq / Scope. It shows the count ("Mod 2") and opens a `.wam-section-mod` band at the bottom of the panel. It starts closed and is saved per track as `sections.mod`. On mobile (`≤640px`), each LFO card takes a full row stacked vertically, and the full-width dashed **+ LFO** button sits at the bottom below the list (matching the rack's Add Instrument button).
- **LFO card:** a shape preview with a moving dot, the target ("LFO 1 → Channel Vol"), ON, ASSIGN, remove, Shape, Rate, Hz (free rate only), Depth (bipolar, a share of the target's range) and Phase.
- **Shapes:** sine, triangle, saw up, saw down, square, S&H, smooth random. The random shapes are seeded per LFO, so they repeat exactly on every play.
- **Rates:** 1/32 to 16 bars, tempo-synced, or free in Hz.
- **Offset** (−100%…+100%): where the wave sits relative to the knob. 0 swings both ways; +100% only goes above the knob, −100% only below. The peak stays at the Depth distance (`biasWave`: wave × (1 − |o|/2) + o/2).
- **Eye button:** shows the knob an LFO moves. It focuses the track, opens the Ctrl or FX part and the section holding the knob (other sections stay as they are), scrolls to it and flashes it.
- **RETRIG** (per LFO): restart the wave on every note the track plays (sequenced, jammed or played). Off, it runs with the song.
- **ASSIGN** works like MIDI learn: click ASSIGN (or **+ LFO**, which starts it), then click a highlighted control on that track. Escape cancels.
- **Indicators:** a modulated knob or slider shows the swept range (an arc on knobs, a band under sliders), a dot or tick at the live value, and a "~" after its label. The knob's own value stays the base value.
- **Several LFOs on one target** add up and clamp to the range.

## Targets (the answer to "which params are live AudioParams")

Phase 1 offers only targets that are already scheduled smoothly on the audio clock:

| Target | Key | How it's driven |
|---|---|---|
| Channel volume | `volume` | `Channel.scheduleVolume()` → `fader.gain` (stays 0 while muted / solo-suppressed) |
| Channel pan | `pan` | `Channel.schedulePan()` → `panner.pan` |
| Live instrument params | the param name (`cutoff`, `filterFreq`, `tone`…) | `instrument.scheduleParam()`: shared filters on FM, Granular, 808, BlipFX, Pad, Kick, plus the per-voice cutoff of Acid / Mono / Poly via `VoiceMod` (see "Live params & modulation" in [BACKEND.md](../../BACKEND.md)). Offered when `instrument.canModulate(param)`. A live p-lock on the step wins. |
| 14 FX params | `fx:<name>` (`FX_LOCK_PARAMS`) | `FxChain.scheduleParam()`, each param's own mapping (filter sweep, Q, drive mix / amount, delay mix / feedback, reverb wet, EQ low / mid / high, phaser wet, tremolo depth, wah wet, width) |

**Instrument params (2026-12-21):** the audit tagged every param that drives a sounding node `apply: "live"` and gave instruments one mod path (`_liveParam` / `scheduleParam`), so any such knob is a target with no per-instrument LFO code. Params read at note start (decay, FM ratio, slice choice…) still need the per-note path (phase 2). Granular's grain params joined on 2026-12-27 through their own mod inputs ([granular-sound-design.md](granular-sound-design.md)); Neuro / Westcoast worklet params aren't on the audio clock yet.

**Depth follows the knob's scale:** depth is a share of the knob's travel in its own scale, so on a log knob (cutoff) ±50% is a symmetric sweep in octaves rather than ±8 kHz.

**Why scheduled ramps and not an `OscillatorNode` into the param:** the FX params map knob values to audio values non-linearly (exponential cutoff, dB gains, wet / dry pairs). Sampling the LFO in knob space and sending each point through the param's own schedule function keeps every mapping right, and makes S&H and smooth random free.

## How it runs

- [global/track-lfo.js](../../../src/web-audio/global/track-lfo.js) is headless: `waveAt`, `lfoWave(lfo, beats, bpm)`, `modulatedValue`, `normalizeLfo`, and `TrackLfos` (list, add / update / remove, toJSON / fromJSON, `tick`, `noteOn`, `release`, `valueAt`, `rangeOf`).
- **Phase comes from song position** (tick → beats, from the song start), not the wall clock. Every play gives the same motion, which the audiovisual renderer and seeking need.
- `_stepInner` calls `mods.tick(tick, time, dur)` on each 1/16 step. It schedules 8 points across the step through `target.schedule(v, t, tc)` with `setTargetAtTime`, timed on the audio clock like notes.
- **An FX step p-lock wins:** while `chain._fxLockUntil` holds a param, the LFO skips it.
- **Transport play / stop** (`resetSequencer`), turning an LFO off, retargeting it or removing it all release its target back to the knob value.
- [ui/controls/mods.js](../../../src/web-audio/ui/controls/mods.js) (the `ModControls` mixin) holds the section, the cards, ASSIGN and the indicators. Indicators draw on the shared frame loop only while an LFO is assigned.
- **Retrigger:** the panel forwards its `Events.NOTE_OUT` to `mods.noteOn(time)`. A step is scheduled before its notes fire, so a note re-plans the rest of that step from its time; points after it count beats since the latest note.
- **The MOD band follows the panel** like Scope: collapsing a track (`setAllPanels(false)`, e.g. focusing another track) closes it; expanding reopens it only when the track has LFOs; `hasOpenSections` and the collapsed state count it, so a restored track showing only MOD isn't marked collapsed.
- **Saved with the track** as `mods: [{ id, on, shape, rate, hz, depth, phase, target, seed, retrigger?, offset? }]` (defaults are left out, so older saves don't change). A state without `mods` clears them.

## Acid's built-in filter LFO is gone (2026-12-23)

Acid had its own sine LFO on cutoff (Low / High / Rate / Offset). A track LFO on Cutoff does the same and more, so the section and its five params were removed.

- **Old songs convert on load** (`WebAudioSynthAcid.migrateState`): Cutoff moves to the middle of Low–High, and an LFO with the same range, rate and phase is added. The value at every 1/16 step is the same as before; between steps it now glides, so long notes sweep instead of holding one cutoff.
- **Scene cells and older user presets don't carry LFOs** (presets saved since 2026-12-27 can). Their old LFO settings only set Cutoff to the middle of the range; an on / off switch per scene is lost.
- **`SongPlayer` now plays track LFOs** (targets shared in [global/lfo-targets.js](../../../src/web-audio/global/lfo-targets.js)), so headless playback and **Load by track** include them.
- **Notes on the performance stream** report the swept value of a modulated param (`ctrl.mods.valueAt()`).

**Still built in:** Mono, Poly, Pad, FM, Neuro and West Coast. Some of their targets (pitch, amp, fold, per-voice phase) aren't track LFO targets yet, so check each one before replacing it.

## Not in phase 1

- Per-note (trigger-time) targets (phase 2), and worklet-posted params (Neuro / Westcoast) until they are scheduled on the audio clock.
- Dotted / triplet rates, fade-in (not needed for now).
- **Not planned:** LCXL / MIDI learn / p-locks for LFO rate and depth (Justin 2026-12-21). They stay card controls, not schema params.
- Scene snapshots carrying `mods` and scene-vs-pattern ownership (deferred by design; see the roadmap notes).
- Sending modulated values continuously on the performance stream (notes carry the value at their start).
- The filter-sweep control (`wam-filter-sweep`) can be assigned but has no modulation indicator yet.

## Tests

[tests/track-lfo.test.js](../../../tests/track-lfo.test.js): shapes, synced vs Hz rates, depth and clamping, scheduling per step, release, round-trip; on a track: the Mod toggle, ASSIGN by clicking Vol, the target list, an FX p-lock winning, release on transport, card sliders kept away from instrument params, save / restore, and knob / slider indicators. [tests/live-params.test.js](../../../tests/live-params.test.js): the live-param audit pinned per instrument, smooth knob setters, p-locks on live params (FM, Pad envelope kept), Kick routing, VoiceMod wiring, log-scale depth, retrigger, instrument targets on a track and RETRIG.

Manual check:

1. Open a track, click **MOD**, then **+ LFO**, then click the Vol slider. The card reads "→ Channel Vol".
2. Play. Vol shows a band and a moving tick, and the level pumps at the chosen rate.
3. Add another LFO and assign it to an FX knob (e.g. Delay Mix). The knob gets an arc and a dot.
4. On an Acid (or Mono / Poly / Pad / FM) track, open CTRL → Filter, add an LFO and click Cutoff. Sounding notes sweep. Turn on RETRIG with Saw down at 1/4: each note gets its own filter drop.
5. Stop. Volume, Cutoff and the FX go back to their knob values.
6. Set Offset to +100% on the Cutoff LFO: the knob's arc sits only above its value, and the filter only opens up from where the knob is.
7. Close CTRL → Filter, press the eye on that card: the Filter section opens and Cutoff flashes.
8. Focus another track: the first track collapses and its MOD band goes with it. Focus it again: MOD comes back.
9. Reload. The LFOs and the open Mod band come back.
