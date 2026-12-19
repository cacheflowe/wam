# Architecture

What lives where and how audio flows. For the reasons behind it, see [DESIGN.md](DESIGN.md).

## System context

wam runs entirely in the browser. Synthesis, sequencing and effects run in the Web Audio engine, and there is no backend. The network is used only by two optional features: multi-client sync over WebSocket (`src/site/sync-*.js`, via Oversite) and, in `vite dev` only, the preset-store (`/__wam/presets`), song-store (`/__wam/songs`), media-store (`/__wam/media/video`: save a dropped clip into `_assets/video/`), and local sample manifests (`/__wam/samples`, `/__wam/local-samples`). Local-only samples referenced in `src/data/songs/*.json` are base64-embedded inline as `state.fileData` data URIs (automatically on dev save via `vite-plugins/wam-song-store.js`, via `npm run embed-song-samples`, and as a build fallback in `vite-plugins/wam-song-samples.js`), so production builds emit no loose sample files and play offline/remotely without exposing private sample packs.

```
Apps (src/app/, routed by hash in src/site/app.js)       ← playground, visuals-app (lazy R3F), preset-lab, generative, vocoder, LCXL tester
  │  create AudioContext + Clock, add instruments from the registry (visuals-app lives under src/visuals/)
Controls layer (Web Components, src/web-audio/ui/)       ← panels, knobs, step grid, FX unit, transport
  │  bind(instrument, ctx, options); step() per clock tick
Instrument layer (plain classes, src/web-audio/instruments/)   ← static PARAMS, trigger(), triggerSequenceStep()
  │  connect() / input
Engine + FX (src/web-audio/global/, src/web-audio/fx/)    ← Clock, PatternTrack, Channel, FxChain, worklets
Input / MIDI (src/web-audio/input/, src/web-audio/midi/)  ← keyboard + MIDI bindings, hardware surfaces
```

## Playback flow (one clock → audio out)

```
1. Clock (global/clock.js) wraps the lookahead WebAudioSequencer; each tick = one 16th,
   scheduled at an exact AudioContext time.
2. playground.js clock.onTick(pos): evolve on downbeats, queued song changes on bar starts,
   performance-stream beat, then for each instrument:
     sequenced  → ctrl.step(step, time, dur)
     loop types → ctrl.step(tick, bpm, time)
3. ctrl.step() (ui/controls/playback.js) → PatternTrack.tick() (global/pattern-track.js):
   a pure function of (tick, pattern data). Applies the pattern chain (A, B, … AA), 16/32/64-step length, speed, density, rotation,
   trig conditions and probability.
4. instrument.triggerSequenceStep(index, step, time, dur) → _triggerRatcheted() → trigger()
5. trigger() builds fresh nodes, schedules AudioParams at `time`, stop()s them (fire-and-forget).
6. instrument._out → Channel (global/channel.js): input → FxChain → preFader → fader → panner
7. ctrl.connect(transport.masterGain) → master FX unit → MasterLimiter (fx/fx-limiter.js)
   → analysers / recorder / ctx.destination   (ui/transport.js _setupRouting)
8. The UI step indicator and wam-trigger events follow the scheduled time.
```

- The **Channel** fader gain is derived from volume × mute × solo.
- Bus and sidechain sends tap `preFader` (post-FX, pre-mute).
- The waveform and meter analysers tap post-fader.
- `SongPlayer` (global/song-player.js) runs the same chain headless, with no Controls.

## Directory map

```
src/web-audio/
  global/                      Headless engine (no DOM)
    clock.js                   The one musical clock (tick, step, bar, beat)
    sequencer.js               Lookahead scheduler wrapped by Clock
    pattern-track.js           Pattern playback derived from the clock tick
    sequencer-conditions.js    Trig conditions (X:Y bar cycle), shared with the step grid
    pattern-gen.js             Role-aware pattern generator
    evolver.js                 Evolve: per-bar pattern variations (TrackEvolver)
    channel.js                 Mixer channel: FX → fader → pan, mute/solo
    instrument-base.js         WebAudioInstrumentBase: _out, connect(), applyPreset, ratchets
    param-schema.js            PARAMS schema: GROUPS, ROLES, validation, normalization
    sound-design.js            Randomize / mutate / undo over PARAMS
    presets.js                 Preset JSON helpers
    note-event.js              trigger() argument layouts (TRIGGER_ARGS)
    song-player.js             Headless song playback
    performance-stream.js      Note/beat feed for external visualizers
    scales.js                  Scales, chords, MIDI helpers
    sample-utils.js            Sample load/decode
    store-keys.js              AppStore key constants (serializable values only)
    dsp/                       envelope, oscillator, distortion primitives
    storage/                   IndexedDB: wam-db.js (one `wam` DB: autosave, songs, presets, media, meta), media-store.js (embedded media by hash),
                               user-presets.js (per-class presets, synced across tabs), song-library.js (saved songs),
                               storage-info.js (quota, persist())

  instruments/                 Audio class + *Controls element per file
    registry.js                INSTRUMENTS catalog (ids stored in songs), createInstrument()
    synth-{acid,808,fm,mono,pad,poly,blipfx}.js, perc-{kick,hihat,snare}.js
    sample-player.js, sample-looper.js, sample-slicer.js, video-slicer.js, vocoder.js

  presets/                     <instrument>.json preset files

  fx/                          Effects (connect()/input protocol)
    fx-chain.js                FxChain: filter → delay → chorus → reverb → compressor
    fx-unit.js                 <wam-fx-unit>, the UI for an FxChain
    fx-{reverb,delay,chorus,filter,distortion,compressor,vocoder}.js
    fx-limiter.js              MasterLimiter
    pitch-shift.js, time-stretch.js, fx-compressor.js (+ .worklet.js each)

  ui/                          Web Components
    controls-base.js           WebAudioControlsBase: bind(), channel strip, routing
    controls/                  Feature groups installed onto the base prototype
                               (sequencer-ui, playback, evolve, jam, presets,
                               sound-design-ui, serialization; install.js)
    controls-factory.js        createSection / createCtrl / channel strip (reorder + toggles)
    knob.js, slider.js, step-seq.js, transport.js, waveform.js
    hardware-map.js, sequencer-overview.js, launchkey-map.js, mixer-panel.js, tracker-view.js, value-hud.js
    recorder.js, drawer.js, arrangement-library.js (Songs panel)
    ui-kit-css.js              Shared compact panel UI (.wam-btn / input.wam-input / .wam-seg / .wam-list)
    input-learn.js, focus-manager.js, midi-input-picker.js, midi-monitor.js

  input/                       Source-agnostic input (keyboard, MIDI) → wam-control-input / wam-command
  midi/                        Hardware
    performance-surface.js     Focused-instrument performance layout (LCXL)
    auto-map.js                Maps params to knobs by role / priority
    launch-control-xl.js       LCXL map (references/launch-control-xl.md)
    launchpad-mini-mk3.js      Launchpad Mini MK3 map + sysex (references/launchpad-mini-mk3.md)
    launchpad-sequencer.js     All instruments' steps on the Launchpad (4 × 2 rows, scrollable)
    launchkey-mini-mk3.js      Launchkey Mini MK3 map + port matching
    launchkey-controller.js    Launchkey driver: 25 keys, 8 global knobs, Jam/Slices/Steps pads
    led-feedback.js, sequencer-hardware.js
    midi-output.js             Batched, rate-limited sysex output

src/app/                       Apps: playground (+ -autosave, -share), preset-lab, visuals-app, generative-*, vocoder, launch-control-xl
src/visuals/                   3D WebGPU/R3F visuals scenes, modules, FX & Obsidian Glass shaders
src/site/                      app.js (hash router, SW registration), pico-theme.js,
                               sync-manager.js / sync-bridge.js / sync-panel.js (Oversite sync)
src/data/songs/                Bundled songs (JSON)
src/css/                       pico.css + styles.css
vite-plugins/                  Dev/build plugins: wam-preset-store.js, wam-song-store.js, wam-media-store.js, wam-song-samples.js,
                               wam-song-meta.js (virtual:wam-song-meta: created/modified / bpm / tracks per song)
public/                        audio/samples/*, images, manifest.json, sw.js, _headers
tests/                         Vitest suites; tests/setup.js mocks Web Audio
```

## Data ownership

| Entity | Owner | Lifetime |
|---|---|---|
| `AudioContext` | App | Page session |
| Musical position (tick) | `Clock` | Start → stop |
| Voice nodes | Instrument `trigger()` | One note |
| Sound params | Instrument instance (declared in `static PARAMS`) | Instrument |
| Patterns (A, B, … AA), chain, length | Controls (`_patterns`); playback state in its `PatternTrack` | Controls |
| Volume / pan / mute / solo | `Channel` (rendered by the channel strip) | Controls |
| FX settings | `FxChain` via `<wam-fx-unit>` | Controls |
| Song state | Controls `toJSON()`, collected by the app | Autosaved per tab (`playground-autosave.js`, IndexedDB), saved songs (`songLibrary`), bundled songs, share links |
| Embedded media in browser storage | `mediaStore` (`global/storage/media-store.js`) | IndexedDB, by content hash; referenced from saves, inlined on load |
| User presets | `userPresets` (`global/storage/user-presets.js`) | IndexedDB, per instrument class; synced across tabs |
| Presets | `src/web-audio/presets/*.json` | Repo |
| Cross-component / cross-client state | AppStore keys (`store-keys.js`) | Session; optionally synced |
| `MIDIAccess` | `<wam-midi-input-picker>` (exactly one per page) | Page |

## Key decisions

| Decision | Detail |
|---|---|
| Instrument + Controls co-located, headless engine | [DESIGN.md §2](DESIGN.md#2-instruments-first-ui-second) |
| `static PARAMS` schema drives UI, presets, randomize, hardware | [DESIGN.md §3](DESIGN.md#3-one-param-schema-drives-everything) |
| Fire-and-forget voices (poly: voice stealing) | [DESIGN.md §4](DESIGN.md#4-fire-and-forget-voices) |
| `connect()` / `input` protocol | [DESIGN.md §5](DESIGN.md#5-one-routing-protocol) |
| One clock, time in beats | [DESIGN.md §6](DESIGN.md#6-one-clock-time-in-beats) |
| All control through element events | [design-docs/event-driven-control.md](design-docs/event-driven-control.md) |
| Light DOM + CSS custom properties | [DESIGN.md §8](DESIGN.md#8-themeable-light-dom) |
| One IndexedDB database; media by reference in storage only | [DESIGN.md §11](DESIGN.md#11-browser-storage-one-database-media-by-reference) |
