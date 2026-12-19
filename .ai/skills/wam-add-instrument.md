---
name: wam-add-instrument
description: Recipe for adding a new instrument type to wam (or reworking one end to end) — the headless audio class, PARAMS, trigger signature, presets JSON, the Controls companion, the registry entry that puts it in the playground, pattern-gen role, and every test/doc list that must include it. Use when creating a new synth/drum/sampler, or when an instrument is missing from the playground, songs, presets, or the performance stream.
---

# Adding an instrument

Copy the closest existing file and adapt it; don't start from scratch. The smallest complete example is [src/web-audio/instruments/perc-kick.js](src/web-audio/instruments/perc-kick.js). Use [synth-mono.js](src/web-audio/instruments/synth-mono.js) for a pitched sequenced synth, [synth-poly.js](src/web-audio/instruments/synth-poly.js) for a poly/chord synth, and [sample-player.js](src/web-audio/instruments/sample-player.js) for sample-based instruments. For params, knobs and presets, follow skill `wam-controls-and-params`. This skill covers everything around them.

## Where a new instrument plugs in

```
instruments/<name>.js
  default export  class X extends WebAudioInstrumentBase   ← headless: no DOM, works in SongPlayer
                    static PARAMS / PRESET_DATA / PRESETS / TRIGGER_ARGS / PATTERN_ROLE / NOTE_RANGE
                    trigger(...)  triggerSequenceStep(index, step, time, dur)
  named export    class XControls extends WebAudioControlsBase   ← UI companion
                    customElements.define("wam-<name>-controls", XControls)
presets/<name>.json                           ← filename must match the instrument file name
instruments/registry.js  INSTRUMENTS entry    ← makes it appear in the playground + songs
```

## Recipe

1. **Audio class** (`extends WebAudioInstrumentBase` from `global/instrument-base.js`).
   - Constructor: `super(ctx, null)`, build any shared nodes (connect them to `this._out`), then `this.applyPreset(preset)` last so setters can touch those nodes.
   - `trigger(...)`: build fresh nodes per note at `atTime` (fall back to `ctx.currentTime`), schedule AudioParams, then call `osc.stop(...)`. Voices are fire-and-forget, so no voice pool is needed. Use the shared DSP helpers in `global/dsp/` (`applyADSR`, `applyFilterEnv`, `scheduleEnvelope`, `createUnisonOscBank`, `makeSoftClipCurve`). Never ramp exponentially to 0; ramp to ~0.001.
   - `triggerSequenceStep(index, s, subTime, subStepDur)`: usually one line, `this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(s.note, dur, …, t))`. It handles ratchets and the `gate` param. Without it the instrument is silent in the sequencer and in SongPlayer.
   - Optional: `onTick(step)` (per-tick state such as an LFO position), `reset()` (on Stop/Play), `bpm` setter (tempo-synced internals), `setScale()` (chord/scale-aware synths).
2. **Statics**:
   - `TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] }`: names your `trigger()` arguments in order (`notes`, `duration`, `velocity`, `accent`, `time`, `open`). This is how `wam-trigger` UI events and the performance stream describe notes (`global/note-event.js`). Leave it out and no note events are emitted.
   - `PATTERN_ROLE`: one of `kick`, `snare`, `hat`, `bass`, `keys`, `lead`, `pad`, `fx` (`RECIPES` in `global/pattern-gen.js`; unknown roles fall back to `keys`). Pitched instruments also need `NOTE_RANGE = [lo, hi]` (MIDI).
   - `PARAMS`, `PRESET_DATA`, `PRESETS = presetMap(presetData)`, and optionally `constrain(v)`: see `wam-controls-and-params`.
   - Envelope / filter shapes for the instrument scope: `describeEnvelope({ duration })` and `describeFilter()` default to your param **roles** (`attack`…`release`, `filterAttack`…, `cutoff`, `resonance`, `filterType`, `envAmt` in octaves). If `trigger()` schedules anything else (a fixed hold, no filter release, a linear env amount), override them to mirror it, as Acid and Pad do (`global/instrument-shapes.js`). To show the scope band, set `static SCOPE = true` on the Controls class.
3. **Presets**: create `src/web-audio/presets/<file-name>.json` as `{ "instrument": "<file-name>", "presets": [{ "name": "Default", "tags": [], "params": { … every sound param + volume … } }] }`. Import it with `import presetData from "../presets/<file-name>.json" with { type: "json" };`. A `"Default"` preset is expected (constructors default to it).
4. **Controls companion** (`extends WebAudioControlsBase`):
   - `static SLIDER_DEFS = sliderDefs(X.PARAMS)` and `static DEFAULT_PATTERN()` (16 steps; users can resize a track to 32/64 with the Length select: `{ active, note?, probability, ratchet, conditions }`).
   - `_defaultColor()`, `_defaultTitle()`, `_fxTitle()`.
   - `_buildControls(controls, expanded, mkSlider, ctx, options)`: `createSection(...)` blocks of `mkSlider("param")`, then `this._buildSequencerSection({ onRandomize: () => this.randomize() })` and `this._createSequencer(expanded, color)`.
   - `_seqInitOptions(color)`: `{ steps, noteOptions?, accent?, probability: true, ratchet: true, conditions: true, color }`. Pitched synths pass `noteOptions: scaleNoteOptions(root, scale, lo, hi)` and override `setScale()` to refresh them.
   - `_triggerJam(time, stepDur)`: what the Jam button plays. Optionally `_defaultJamKey()`.
   - End the file with `customElements.define("wam-<name>-controls", XControls)`.
5. **Registry** ([src/web-audio/instruments/registry.js](src/web-audio/instruments/registry.js)): import the class and add an `INSTRUMENTS` entry `{ id, label, color, Instrument, controlsTag, sequenced: true }`. Newly added instruments should default to dry/off FX (omit `fx: {…}`). Add `options` for constructor args, `samples: { folders: "all" | "loops" | "video", folder }` for sample-based types (they get the shared sample folder library; use `installSampleCatalog` + `SampleFolderPicker`, see "Sample folders" in [docs/BACKEND.md](docs/BACKEND.md)), and `noFx: true` to skip the FX unit. Songs store `id`: choose it carefully and never rename it. Self-timed instruments (loop players) use `sequenced: false` and implement `ctrl.step(tick, bpm, time)` themselves.
6. **Sample-based instruments (static production packaging)**: Follow `sample-player.js` / `sample-slicer.js` (`video-slicer.js` shows how to subclass the slicer and swap `loadSample` for a different decoder):
   - Expose `state.file` (sample URL/key) and optional `state.fileData` (inline base64 `data:` URI from `getSampleDataUri()`) in Controls `_extendJSON(obj)`.
   - Restore `obj.fileData` via `setSampleDataUri()` / `registerExternalSample()` in `_restoreExtra(obj)` so production builds decode without network fetches.
   - `vite-plugins/wam-song-samples.js` (`embedLocalSongSamples`) scans `song.instruments[*].state.file` automatically on dev song save, `npm run embed-song-samples`, and `vite build` for any instrument using `state.file` + `state.fileData`.

## Tests and lists to update

- [tests/param-schema.test.js](tests/param-schema.test.js): add `[name, X, XControls]` to `MIGRATED`. This runs schema validation, the SLIDER_DEFS parity check, randomize/mutate range checks, and preset keys.
- [tests/instruments.test.js](tests/instruments.test.js): add to the `INSTRUMENTS` table (`[Class, "Default", true]`), which drives the per-instrument construction and preset checks.
- [tests/schema-controls.test.js](tests/schema-controls.test.js): add the tag if it has enum/bool params.
- [tests/synth-dsp-snapshot.test.js](tests/synth-dsp-snapshot.test.js): add a `describe` block to pin the `trigger()` automation for a synth with real DSP.
- Picked up automatically: `tests/presets.test.js` (globs instrument modules with `PRESET_DATA`; fails if the JSON file is missing or incomplete) and `tests/registry.test.js` (every entry creates and its Controls tag is registered).
- Docs: the per-instrument trigger table and inventory in [docs/BACKEND.md](docs/BACKEND.md), and the `instrument` type list in [docs/references/performance-stream.md](docs/references/performance-stream.md) (external visualizers key on these ids).

## Gotchas

- Calling `applyPreset` before building the nodes your setters write to → constructor crash, or a setter that silently does nothing.
- Copying params into nodes once at construction instead of reading them inside `trigger()` → knob changes don't affect new notes. Read them per note, or push them to shared nodes in the setter.
- A setter with side effects (rebuilding a curve or buffer) runs on every knob move and preset load. Keep it cheap, or debounce it the way BlipFX does (`_markDirty` / `_rebake`).
- Missing `triggerSequenceStep` (silent sequencer), missing `TRIGGER_ARGS` (no minimap blink, no visualizer notes), missing `customElements.define` (registry test fails).
- Every Controls class must work after `fromJSON` of an *older* song. Give new params defaults in the constructor or Default preset, because missing keys keep whatever the instrument has.

## Checklist

- [ ] Audio class: `trigger`, `triggerSequenceStep`, statics (`PARAMS`, `PRESET_DATA`/`PRESETS`, `TRIGGER_ARGS`, `PATTERN_ROLE`, `NOTE_RANGE` if pitched)
- [ ] `presets/<file>.json` with a complete `Default`
- [ ] Controls: `SLIDER_DEFS`, `DEFAULT_PATTERN`, identity hooks, `_buildControls`, `_seqInitOptions`, `_triggerJam`, `customElements.define`
- [ ] Registry entry; it appears in the playground's Add drawer, plays, saves and reloads, and shows in the minimap and Launchpad overview
- [ ] Test lists updated; `npm test` passes (from an uppercase `D:\` path on Windows)
- [ ] BACKEND.md and performance-stream.md updated

## Related

- Params, knobs, enum/bool controls, presets: skill `wam-controls-and-params`
- Layers and playback loop: skill `wam-orientation`
- Engine reference and definition of done: [docs/BACKEND.md](docs/BACKEND.md)
