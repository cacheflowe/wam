---
name: wam-orientation
description: Fast map of how the wam Web Audio instrument library works — layers, the clock→pattern→instrument playback loop, audio routing, the instrument registry, state/persistence, events, and where to look for what. Load at the start of any non-trivial task in this repo, before reading source.
---

# wam — orientation

Vanilla JS + Web Components + Web Audio, no framework, no TypeScript, no Shadow DOM. Vite dev server (`npm run dev`, :8005), Vitest (`npm test`). Read this, then jump straight to the file you need.

## The layers (rule: instruments first, UI second)

| Layer | Where | DOM? | Owns |
|---|---|---|---|
| **Engine** | `src/web-audio/global/` | no | `Clock`, `PatternTrack`, `SceneBank`, `AutoArranger`, `Channel`, `Events`, `param-schema`, `sound-design` (randomize/mutate), presets, scales, pattern-gen, `SongPlayer` |
| **Instruments** | `src/web-audio/instruments/*.js` | no (audio class) | `extends WebAudioInstrumentBase`; `static PARAMS`, `trigger()`, `triggerSequenceStep()` |
| **FX** | `src/web-audio/fx/` | `fx-unit.js` is the UI | `FxChain` + effect classes; worklets beside them (`*.worklet.js`) |
| **Controls (UI)** | same file as the instrument, plus `src/web-audio/ui/` | yes | `*Controls extends WebAudioControlsBase`: knobs, step grid, FX unit, channel strip, serialization |
| **Input / MIDI** | `src/web-audio/input/`, `src/web-audio/midi/` | some | Source-agnostic bindings, learn, LCXL / Launchpad drivers, LED feedback |
| **Apps** | `src/app/*.js`, routed by hash in `src/site/app.js` | yes | `playground.js` is the main app (`#playground-app`) |

Each instrument file exports the **audio class (default)** and its **Controls element (named)**, and calls `customElements.define(...)` at the bottom.

## Playback loop (one clock, everything derives from it)

```
Clock (global/clock.js) — wraps the 25 ms lookahead WebAudioSequencer; one tick = one 16th
  └─ playground.js  clock.onTick(pos) ─┬─ sequenced types: ctrl.step(step, time, dur)
                                       └─ loop players:    ctrl.step(tick, bpm, time)
ctrl.step()  (ui/controls/playback.js)
  └─ PatternTrack.tick(tick, …)  (global/pattern-track.js) — pure function of (tick, pattern data):
       chain of patterns (A, B, … AA), 16/32/64-step length, speed, density, rotation, trig conditions, probability
  └─ instrument.triggerSequenceStep(index, step, time, dur)
       └─ this._triggerRatcheted(...) → this.trigger(...)
            └─ builds fresh nodes per note, schedules AudioParams at `time`, osc.stop() — fire-and-forget
```

Never keep your own step counters. Derive position from `clock.current.tick` / `positionAt(tick)`.

## Audio graph

```
instrument._out ─→ Channel.input → FxChain → preFader ─→ fader → panner ─→ master bus
  (global/instrument-base.js)   (global/channel.js)  └─ bus/sidechain taps (post-FX, pre-mute)
```

- `connect(node)` everywhere does `out.connect(node.input ?? node)`, so library objects and raw `AudioNode`s chain the same way. Rationale: [docs/DESIGN.md](docs/DESIGN.md); sidechain/bus details: [docs/references/audio-routing.md](docs/references/audio-routing.md).
- The fader gain is *derived* (volume × mute × solo). Channel volume is `controls._channel.volume`, **not** `instrument.volume`.

## Instrument registry

[src/web-audio/instruments/registry.js](src/web-audio/instruments/registry.js) `INSTRUMENTS` is the catalog. Each entry is `{ id, label, color, Instrument, controlsTag, sequenced, options?, fx?, samples?, noFx? }`. The playground builds its "add instrument" list and its bind options from it. `id` is what song JSON stores, so **never rename an id**.

## State and persistence

- **Per instrument:** `controls.toJSON()` / `fromJSON()` (`ui/controls/serialization.js`) → `{ params, fx, muted, soloed, pan, patterns, chain, … }`. Missing keys must fall back to defaults so old songs keep loading.
- **Songs:** `src/data/songs/*.json` (bundled), playground autosave per tab (`src/app/playground-autosave.js`), songs saved in the browser (`songLibrary`), share links (`src/app/playground-share.js`).
- **Browser storage:** one IndexedDB database `wam` (`src/web-audio/global/storage/`): autosave, saved songs, user presets (`userPresets`), embedded media by content hash (`mediaStore`). The live state always holds `data:` URLs; only stored copies hold `wam-media:` references, and `_applyState()` inlines them. Small UI prefs stay in localStorage. See [docs/RELIABILITY.md](docs/RELIABILITY.md) *Browser storage*.
- **Presets:** `src/web-audio/presets/<instrument>.json`. In dev, a Vite plugin (`vite-plugins/wam-preset-store.js`) writes saved presets back into these files.
- **Cross-component / cross-client state:** AppStore keys in [src/web-audio/global/store-keys.js](src/web-audio/global/store-keys.js). Values must be serializable (ids, not DOM nodes). Sync over Oversite `AppStoreDistributed` goes through `src/site/sync-*.js` and **only through its public API**.

## Events worth knowing (`global/events.js` `Events`; panel events bubble, input/command events go to `document`)

| Event | From | Meaning |
|---|---|---|
| `knob-input` / `slider-input` | knob, slider, registered select/toggle | `{ param, value }` → base sets `instrument[param]` |
| `controls-change` | `_emitChange()` | something persistable changed → app autosaves |
| `step-change` / `steps-changed` | step grid / instrument | UI↔instrument pattern sync |
| `wam-control-input` | keyboard/MIDI adapters | normalized `{ binding, value 0..1, trigger }` for learn |
| `wam-command` | input adapters | app action (`play-stop`, `next-instrument`, …) |
| `wam-instrument-focus(-change)` | panel / focus manager | which instrument the hardware targets |
| `wam-trigger` | wrapped `trigger()` | note fired (UI blink, performance stream); only while the track is audible |
| `wam-note-out` | wrapped `trigger()` (non-bubbling, on the Controls element) | every note, even muted, for followers (808 Follow, Granular's Listen to) |

## Where to look

| Task | Start at |
|---|---|
| Add or change an instrument parameter, knob, preset, or randomize behavior | skill `wam-controls-and-params` |
| A new instrument | skill `wam-add-instrument` |
| An effect / FX chain / worklet | skill `wam-add-effect` |
| MIDI input, learn, LCXL / Launchpad, LEDs | skill `wam-midi-hardware` |
| Sequencer behavior (chain, rotation, conditions, ratchet) | `global/pattern-track.js`, `global/sequencer-conditions.js`, `ui/step-seq.js` |
| Scenes (launch song sections, capture, song-level layout) | `global/scene-bank.js` (headless), `ui/scene-grid.js`, `ctrl.captureSceneCell()` / `applySceneCell()` in `ui/controls/playback.js`, `launchScene()` in `app/playground.js`; plan: [docs/exec-plans/active/scenes-and-arrangement.md](docs/exec-plans/active/scenes-and-arrangement.md) |
| Instrument scope (per-instrument viz band: Scope / Wave / Filter / Env) | `ui/instrument-scope.js` + `ui/scope-views/` (views, pure math); opt-in `static SCOPE = true` on a Controls class; shapes from `describeEnvelope()` / `describeFilter()` (`global/instrument-shapes.js`, role defaults on `WebAudioInstrumentBase`, overrides in Acid / Pad); filter curves via `biquadResponseDb()` in `fx/fx-eq.js` |
| Track LFOs (MOD band: LFOs on channel Vol / Pan, live instrument params, smooth FX params; RETRIG on note) | `global/track-lfo.js` (headless `TrackLfos`, shapes, scheduling) + `ui/controls/mods.js` (`ModControls` mixin: cards, ASSIGN, targets); `setModulation()` on `wam-knob` / `wam-slider`; `Channel.scheduleVolume()` / `schedulePan()`; instrument side: `apply: "live"` + `_liveParam` / `scheduleParam` (instrument-base.js), `global/dsp/voice-mod.js`; plan in `docs/exec-plans/active/track-lfos.md` |
| Auto-arrange (tracks come and go each phrase; screen-only) | `global/auto-arrange.js` (headless `AutoArranger.plan()`), applied via `ctrl.setSceneSilent(on, { quiet: true })`; `setAutoArrange()` / `_autoPreview()` / `_autoApply()` in `app/playground.js`; mutually exclusive with scenes; plan: [docs/exec-plans/active/auto-arrange.md](docs/exec-plans/active/auto-arrange.md) |
| Loading audio / video files (library folders, drop, LOAD, paste, limits, storage) | [docs/references/loading-media.md](docs/references/loading-media.md); `ui/file-drop.js` (`wirePanelFileDrop`: every sample instrument's panel, `data-file-drop`), `_wireAudioFileDrop` / `_importMediaFiles` in `app/playground.js`, `loadDroppedFile` on each sample Controls; TO LIBRARY `ui/library-save.js` + `vite-plugins/wam-media-store.js`; video convert question `global/video-convert.js`; sample editor (EDIT → `<wam-media-editor>`, `installSampleEdit`) `ui/media-editor.js` + headless `global/media-edit.js`; mic recording (REC → `<wam-mic-recorder>`, takes → `editTake`) `ui/mic-recorder.js` + headless `global/mic-recorder.js` / `mic-capture.worklet.js`; plan: [docs/exec-plans/active/media-tools.md](docs/exec-plans/active/media-tools.md) |
| Controls base behavior | `ui/controls-base.js` (bind, routing) + `ui/controls/*.js` (feature groups installed onto the prototype by `installMethods`; a name collision throws) |
| Visualizer feed | `global/performance-stream.js`, [docs/references/performance-stream.md](docs/references/performance-stream.md) |
| Why it's built this way | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DESIGN.md](docs/DESIGN.md) |
| Engine / UI reference | [docs/BACKEND.md](docs/BACKEND.md), [docs/FRONTEND.md](docs/FRONTEND.md); all docs: [docs/README.md](docs/README.md) |
| A bug that "should work" | [docs/learnings/](docs/learnings/) first |
| What's in flight | [docs/exec-plans/active/](docs/exec-plans/active/) |

## Hard constraints (break these and things fail silently)

- Call `ctx.resume()` only inside a user gesture.
- Load worklets with `new URL('./x.worklet.js', import.meta.url).href`.
- Keep the COOP/COEP headers (`vite.config.js`) in any deployment.
- Exactly one `MIDIAccess` per page. It's owned by `<wam-midi-input-picker>`; reuse `.midiAccess`. Batch and rate-limit sysex through `midi/midi-output.js`, or Windows MIDI drivers wedge.
- On Windows, run `npm test` from an **uppercase** drive path (`D:\workspace\wam`). From `d:\…`, every suite fails with "no tests" / `reading 'config'` (see [docs/learnings/testing.md](docs/learnings/testing.md)).
- Tests run in Vitest with a fake AudioContext (`tests/setup.js`). Snapshot DSP tests live in `tests/synth-dsp-snapshot.test.js`.
