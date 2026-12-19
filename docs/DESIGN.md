# Design Principles

The "why" behind wam. For the "what and where", see [ARCHITECTURE.md](ARCHITECTURE.md).

## Who it's for

Creative coders, audiovisual artists, and music-focused web developers who want good-sounding synthesis in a browser app without a framework or an audio library's abstraction layer. The playground app (`#playground-app`) is the main way the library gets played, and doubles as its test bed. Browser only: no Node, no server-side audio.

## Principles

### 1. Build on browser primitives
Use the Web Audio API, Web Components, and standard DOM directly; don't wrap them. Audio libraries (Tone.js, Howler.js) are excluded: their abstractions fight ours, and hand-rolled code stays fully understandable.

**Dependencies:** the audio engine (`src/web-audio/global`, `instruments`, `fx`) has no runtime packages. Two optional layers do: the p5 visualizer (`src/web-audio/ui/visualizer.js` imports `p5`) and multi-client sync (`src/site/sync-manager.js` imports `oversite`). Keep it that way: new runtime dependencies stay out of the engine.

**One exception, loaded on demand:** the Video Slicer decodes clips with [Mediabunny](https://mediabunny.dev) (MPL-2.0, no dependencies of its own) through a dynamic `import("mediabunny")` in `global/video-clip.js`. Reading MP4 / WebM / MOV containers for WebCodecs is a large, specialized job, and the alternative (seeking a `<video>` element) can't land on a beat or play backwards. Nobody downloads it (196 KB gzip, its own chunk) until a Video Slicer loads a clip, and nothing else in the engine imports it. Decision record: [video-slicer.md](exec-plans/active/video-slicer.md#why-webcodecs--mediabunny).

### 2. Instruments first, UI second
Audio classes have no DOM dependency. `new WebAudioSynthAcid(ctx)` works in a headless pipeline, the generative apps, or the `SongPlayer`. The `*Controls` Web Component is additive.

**Co-located, two exports.** Each instrument file exports the audio class (`export default`) and its Controls element (`export class …Controls`):
- One import gets both.
- The two classes have separate lifecycles: Controls holds no audio state beyond its channel, and the instrument holds no DOM.
- `bind(instrument, ctx, options)` is the only coupling point. The instrument never references its Controls.

We considered a single class with an optional `buildUI()`, and separate `*-controls.js` files. Co-location won because it keeps the two from drifting apart.

### 3. One param schema drives everything
Each instrument declares `static PARAMS` ([global/param-schema.js](../src/web-audio/global/param-schema.js)). The schema carries range, scale, group, musical role, priority, randomize range and tooltip. The UI (`SLIDER_DEFS = sliderDefs(PARAMS)`), serialization, randomize/mutate, preset validation, and hardware auto-mapping all read it.

It lives on the **instrument**, not the Controls class, so all of these work headless. A param's `role` (e.g. `cutoff`, `decay`) is what lets the same physical knob do the same musical job on every instrument.

Older instruments (blipfx, sample-player, sample-looper, the vocoder FX) still hand-write `SLIDER_DEFS`. They should be migrated, not copied.

### 4. Fire-and-forget voices
Each `trigger()` builds a fresh node chain, schedules it on the audio timeline, and calls `stop()`. The browser frees stopped, unreferenced nodes. This means:
- no voice pool or free list
- no voice-stealing artifacts by default
- trivial step-sequencer use: even 16ths at 200 BPM is ~13 triggers/s, far within node budgets

Several instruments (acid, 808, sample-player, sample-looper, blipfx) also disconnect their nodes in `onended`. This is good hygiene, but not every instrument does it. The exception to fire-and-forget is **`synth-poly.js`**, which keeps a voice list and steals the oldest note to cap active nodes (`voices` param, 0 = unlimited). Use that model only when a node-count ceiling matters.

If memory grows or audio glitches appear at high rates, profile with the browser's Web Audio inspector and look for voice chains that are never stopped.

### 5. One routing protocol
Every instrument and effect exposes `connect(node)` and `get input()`:

```js
connect(node) { this._out.connect(node.input ?? node); return this; }
```

`node.input ?? node` lets library objects and raw `AudioNode`s (`ctx.destination`, an `AnalyserNode`) chain interchangeably, with no wrapper types. Callers go through `connect()`; they never reach into another object's `_out`.

### 6. One clock; time in beats
`Clock` ([global/clock.js](../src/web-audio/global/clock.js)) is the single musical clock. It wraps the lookahead `WebAudioSequencer`, which follows the Chris Wilson technique: a `setInterval` tick schedules every step inside a short lookahead window at exact `AudioContext` times, so audio timing doesn't depend on main-thread jitter. Pattern tracks, loop players, Evolve, the performance stream and the song player all derive their position from its tick count; none keeps its own counter. `PatternTrack` playback is a pure function of (tick, pattern data), which makes seek and restart trivial.

Where it's musical, time is expressed in beats, not seconds or Hz:
- the delay's `static INTERVALS` (fx-delay.js)
- FM's `LFO_INTERVALS` (synth-fm.js)
- `seconds = 60 / bpm × beats`, `Hz = (bpm / 60) / beats`

BPM flows from the transport to each Controls' `bpm` setter, then to its FX unit.

### 7. Event-driven bidirectional control
User input, MIDI, presets and UI automation all go through the control element's event (`knob-input` / `slider-input`), so the UI and the engine never disagree. See [design-docs/event-driven-control.md](design-docs/event-driven-control.md). The headless sound-design functions (`randomizeInstrument` / `mutateInstrument`) are the deliberate exception: they write to the instrument directly when no UI exists.

### 8. Themeable light DOM
No Shadow DOM: CSS custom properties (`--slider-accent`, `--fx-accent`) must cascade from a panel into its knobs, step grid and waveform, and light DOM keeps the tree inspectable. Component CSS uses `.wam-*` class selectors and is injected once per page behind a static flag.

### 9. Complete, tested presets
Presets are JSON data files, one per instrument (`src/web-audio/presets/<instrument>.json`), imported by the instrument module, so "import one file, get presets" still holds. `tests/presets.test.js` requires each preset to define every sound param. Part-level params (octave, gate, voices, `seq` group) are left out on purpose. In dev, the preset store plugin writes saved presets back to these files.

### 10. State is plain JSON and forward-compatible
Every Controls `toJSON()` / `fromJSON()` round-trips to plain JSON. Missing keys fall back to defaults, so songs saved before a param existed still load. Songs, autosave and share links all build on this.

### 11. Browser storage: one database, media by reference
Everything big or valuable the browser keeps (the autosave, saved songs, user presets, embedded media) lives in one IndexedDB database, `wam`, behind [src/web-audio/global/storage/](../src/web-audio/global/storage/). Small UI prefs stay in localStorage, because they're read while the page draws. Embedded media is stored once by content hash and **referenced only inside browser storage**: the live song keeps its `data:` URLs, so share links, downloaded files and repo saves are always self-contained, and loading from storage inlines references first. Callers that were synchronous stay synchronous: stores load once, read from memory and write in the background. Plan and trade-offs: [exec-plans/completed/indexeddb-storage.md](exec-plans/completed/indexeddb-storage.md).

## What we avoid

- **Frameworks** (React, Vue, Svelte): Web Components are enough.
- **TypeScript and build-time types:** source is plain `.js` with JSDoc, approachable for creative coders.
- **CSS preprocessors:** vanilla CSS with custom properties.
- **Shared mutable globals for live objects:** cross-component state goes in AppStore keys as serializable values ([global/store-keys.js](../src/web-audio/global/store-keys.js)), and live objects stay local.
- **Out of scope:** a DAW-style clip timeline, server-side audio, native mobile, WebRTC audio, plugin/VST export.
