# Loop Player

`WebAudioLoopPlayer` is a continuous BPM-synced loop instrument implemented in `sample-looper.js`.

It is not a one-shot sampler:
- Loop player: continuous playback, timeline-aware jumps, beat-locked return behavior
- Sampler: one-shot trigger and envelope lifecycle per hit

## Core Behaviors

1. BPM sync via playback-rate compensation
2. Optional time-stretch workflow with pitch compensation
3. Random forward jumps to subdivision slots
4. Random reverse events with scheduled return
5. Segment jump controls for manual jamming
6. Interactive start/end trim brackets (`loopStart` / `loopEnd`) on a 512-bin peak+RMS waveform with trimmed tempo-sync scaling and `↺ Trim` reset
7. Loop file selection from configurable file catalogs

## Parameter Surface

| Parameter | Type | Default | Description |
|---|---|---|---|
| `speedMultiplier` | number | `1` | Multiplies loop cycle speed relative to BPM sync |
| `subdivision` | number | `8` | Grid resolution for random jump slots (registry loop types use `4`) |
| `returnSteps` | number | `4` | Steps before returning from random event (registry loop types use `1`) |
| `randomChance` | number | `0.1` | Chance of forward jump each step |
| `reverseChance` | number | `0.04` | Chance of reverse event each step |
| `volume` | number | `0.8` | Output gain |
| `useTimeStretch` | boolean | `false` | Enables the pitch-shift compensation path (the registry's loop types turn it on) |
| `loopStart` / `loopEnd` | number (`0..1`) | `0` / `1` | Normalized trim window (serialized cleanly; `MIN_TRIM_SPAN = 0.02`; updates live forward loop points & scales `effectiveOriginalBpm`) |

## File Catalog Contract

The loop player supports folder-discovered loop catalogs via controls/app wiring:

```js
{ files: [{ label: "Think (4 bars)", file: "think-bad-sister-loop-4.wav" }], basePath: "audio/samples/breaks/" }
```

The playground (`samplesConfig` in `src/app/playground.js`) discovers loops with `import.meta.glob("/_assets/samples/09-breaks/*.wav")` (and `10-perc-loops`, vocals, …). When that private asset folder is absent, it falls back to a short built-in list under `public/audio/samples/{breaks,perc-loops,vocals}/`. Registry types `loop-breaks`, `loop-perc` and `loop-vocals` pick the set (`samples` in `instruments/registry.js`). A file can also be loaded directly with `looper.loadByFile(file, bars)`.

## Controls Component

Custom element: `wam-sample-looper-controls`

Responsibilities:
1. Render loop file selector + loop behavior controls
2. Bind sliders/selects to instrument params
3. Dispatch `controls-error` when loop file loading fails
4. Serialize and restore full state with `toJSON()` / `fromJSON()`

## Out of Scope

- Slice editing UI (manual waveform slicing)
- Stretch artifact correction modes beyond current pitch-shift path
- Crossfaded loop boundaries and transient detection
- MIDI-driven slice triggering
