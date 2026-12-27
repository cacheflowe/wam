# Audio Engine Layer

This project has no server-side backend. "Backend" in this context refers to the audio engine: the instrument classes, effects, worklet processors, sequencer, and music theory utilities that run below the UI layer.

## AudioContext Lifecycle

The `AudioContext` is created once by the app and passed to every instrument and effect constructor:

```js
const ctx = new AudioContext();
// Must resume on user gesture:
document.addEventListener("click", () => ctx.resume(), { once: true });
```

All audio nodes are children of this context. Nodes from different contexts cannot be connected.

## Instrument Classes

Every instrument extends `WebAudioInstrumentBase` (`global/instrument-base.js`), which provides `ctx`, the output gain `_out`, `volume`, `connect(node)`, `get input()`, `applyPreset(name)` (a no-op for an unknown name), `steps`, the musical context (below), and `_triggerRatcheted()`. Each subclass adds:

- `static PARAMS`: the param schema (see [Param schema](#param-schema-globalparam-schemajs))
- `static PRESET_DATA` / `PRESETS`: from its preset JSON
- `trigger(...)`: schedules one note. **The signature differs per instrument** (table below). `static TRIGGER_ARGS` describes each instrument's layout for `global/note-event.js`.
- `triggerSequenceStep(index, step, time, dur)`: called by pattern playback. Most implementations call `_triggerRatcheted(...)` → `trigger(...)`.

The catalog of playable types (id, label, color, Controls tag, default FX, `sequenced`) is [src/web-audio/instruments/registry.js](../src/web-audio/instruments/registry.js).

### Instrument inventory and trigger signatures

| Class | File | `trigger(...)` | Notable features |
|---|---|---|---|
| `WebAudioSynthAcid` | `synth-acid.js` | `(midi, stepDurSec, accent, atTime)` | Mono bass: filter sweep, portamento, unison, distortion. Has `reset()` (clears glide state). |
| `WebAudioSynth808` | `synth-808.js` | `(midi, stepDurSec, atTime)` | Pitched bass: optional attack (0 = instant hit), pitch sweep, portamento glide, punch hold, click transient, sub oscillator. Has `reset()`. |
| `WebAudioSynthFM` | `synth-fm.js` | `(midiNotes, stepDurSec, atTime, velocity = 0.85)`, where `midiNotes` is a number or a chord array | Modern 4-op Phase Modulation worklet (`synth-fm.worklet.js`, algorithms `2op`/`stack`/`tine`/`dual`, 1-sample DX feedback, 7 TX81Z/classic waveforms, harmonic ratio snap, velocity→mod index, LFO→Filter/FM/Vibrato) + `voicing: "classic"` v1 fallback. Has `destroy()`. |
| `WebAudioSynthMono` | `synth-mono.js` | `(midiNote, durationSec, velocity = 1, atTime = 0)` | Mono subtractive, stereo unison, sub osc, ADSR, filter envelope + drive, LFO. Has `reset()`. |
| `WebAudioSynthPad` | `synth-pad.js` | `(midiNotes, durationSec, velocity = 1, atTime = 0)` | Chord voicing, stereo dual-osc spread, root sub-octave layer, constant-power voice scaling |
| `WebAudioSynthPoly` | `synth-poly.js` | `(midiNotes, durationSec, velocity = 1, atTime = 0)` | Dual osc + sub + noise, stereo unison, 12dB/24dB filter slope, pitch transient env, per-voice filter ADSR + drive + key track, dual tempo-syncable LFOs, voice stealing, chords. Built on `dsp/`. Has `reset()`. |
| `WebAudioSynthModal` | `synth-modal.js` | `(midiNotes, stepDurSec, velocity = 0.85, atTime = 0)` | Physical Modeling Resonator worklet (`synth-modal.worklet.js`): Karplus-Strong plucked `string` waveguide, 12-mode `modal` resonant bank (wood, membrane, plate, bell), and continuous `bowed` friction waveguide, with sympathetic shimmer & drive. Has `destroy()`. |
| `WebAudioSynthWestCoast` | `synth-westcoast.js` | `(midiNotes, stepDurSec, velocity = 0.85, atTime = 0)` | Wavefolder + Vactrol LPG worklet (`synth-westcoast.worklet.js`): Through-Zero PM complex oscillator, Ring Mod, 2x oversampled wavefolder with asymmetry + DC blocker, crisp Amp Env + dedicated Tone Env ADSRs, Cytomic SVF Low-Pass Gate, mono glide & pitch env. Has `destroy()`. |
| `WebAudioSynthNeuro` | `synth-neuro.js` | `(midiNotes, stepDurSec, velocity = 0.85, atTime = 0)` | Frequency-split Neurofunk & Reese Bass worklet (`synth-neuro.worklet.js`): parallel clean mono sub, 6 oscillator sources (`reese`/`hoover`/`square`/`fm`/`fold`/`sync`), crossover HPF, stereo Z-Plane `Filter A → Mid-Stage Drive → Filter B` (`lp-notch`/`dual-notch`/`formant`/`bp-comb`/`phaser`), Amp + Morph ADSRs, LFO, mono legato glide. Has `reset()` and `destroy()`. |
| `WebAudioSynthGranular` | `synth-granular.js` | `(midiNotes, stepDurSec, velocity = 0.85, atTime = 0)` | Stereo Granular Cloud worklet (`synth-granular.worklet.js`): up to 48 overlapping windowed grains from any shared sample folder (plus built-in harmonic pad fallback), cursor spray/scan/freeze, octave shimmer, reverse chance, gated/drone modes. `grainSync` locks grains to a note length from the start of the note (sample-accurate; Density then stacks 1–4 per hit); `scatterMode` scatters pitches freely, in key, or by octaves and fifths. **Live source**: `setLiveSource(tap)` granulates another track (see below). Plan: [granular-sound-design.md](exec-plans/active/granular-sound-design.md). Has `reset()` and `destroy()`. |
| `WebAudioSynthBlipFX` | `synth-blipfx.js` | `(atTime)` | Procedural SFX: 6 waveforms, FM, bit-crush, randomization |
| `WebAudioPercKick` | `perc-kick.js` | `(velocity = 1, atTime = 0)` | 2-stage punch pitch sweep, body hold + harmonic warmth, bandpass click, oversampled drive + tone LPF |
| `WebAudioPercSnare` | `perc-snare.js` | `(velocity = 1, atTime = 0)` | Dual-mode shell body, equal-power tone/noise mix, stick snap, 4-tap formant clap, wire buzz, drive |
| `WebAudioPercHihat` | `perc-hihat.js` | `(velocity = 1, atTime = 0, open)` | 6-osc metallic cymbal formant + air noise, variable attack (ticks to shakers), click-free choke, crisp drive |
| `WebAudioSamplePlayer` | `sample-player.js` | `(midi, duration, velocity = 0.8, atTime = 0, { reverse, sampleKey })`; also `triggerDrum(velocity, duration, atTime, {…})` | One-shot sampler, melodic or drum mode; picks from every sample folder (see [Sample folders](#sample-folders-globalsample-foldersjs)). Has `reset()`. |
| `WebAudioSampleSlicer` | `sample-slicer.js` | `(midi, duration = null, velocity = 0.85, atTime = 0, { reverse, sliceIndex })`; also `triggerSlice(sliceIdx, …)` | Step-sequenced breakbeat chopper (`sequenced: true`, id `slicer`): maps sequential MIDI notes (`48+`) to bounded loop slices (`4/8/16/32`), BPM-synced repitch with playback speed multiplier (`×0.25`–`×16`), choke, micro-fades, interactive waveform + slice pads; picks from the loop folders. Has `stop()` and `reset()`. |
| `WebAudioVideoSlicer` | `video-slicer.js` | same as the Break Slicer (it's a subclass) | The Break Slicer with a picture (id `video-slicer`): decodes a short video clip once (WebCodecs via Mediabunny, lazy-loaded) into an `AudioBuffer` + frames; pieces are equal slices or custom **cue points** (`cueMode`); `currentFrame()` is what `<wam-video-surface>` draws. Picks from the video folders. See [Video Slicer](#video-slicer-instrumentsvideo-slicerjs). |
| `WebAudioLoopPlayer` | `sample-looper.js` | `(globalStep, bpm, atTime)`, driven every tick (not sequenced) | Loop playback, BPM sync, time-stretch, reverse, random jumps. One `loop` type picks from the loop folders (the old `loop-breaks` / `loop-perc` / `loop-vocals` ids load as `loop`). Has `stop()` and `reset()`. |
| `WebAudioVocoderFx` | `../fx/fx-vocoder.js` | n/a (bus FX, see below) | Registered as the `vocoder` instrument type |

`reset()` is optional. Only the classes marked above define it, so call it as `instrument.reset?.()`.

### Fire-and-forget voices

There is no voice pool. Each `trigger()` creates a fresh oscillator/gain/filter chain, schedules it on the Web Audio timeline, and calls `stop()` at the end of the envelope. **Every voice must also be disconnected when it ends.** A stopped source is reclaimed, but the filter / gain / shaper chain after it stays attached to the instrument output, and Chrome keeps processing every dead chain until garbage collection (see [learnings](learnings/web-audio-dsp.md#disconnect-finished-voices-chrome-underruns)). Use `disconnectOnEnded(source, ...tailNodes)` from [global/dsp/voice-cleanup.js](../src/web-audio/global/dsp/voice-cleanup.js) right after `source.stop(...)` (mono, pad, kick, snare, hi-hat), or an `onended` handler that disconnects the chain (acid, 808, FM, poly, blipfx, sampler, looper). `WebAudioSynthPoly` is the exception to unbounded polyphony: it steals the oldest voice past its voice limit.

### Presets (JSON data + applyPreset())

Presets live in JSON data files, one per instrument: `src/web-audio/presets/<instrument-id>.json`. The instrument module imports its file, so importing one instrument still gets you its presets:

```js
import presetData from "../presets/synth-acid.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

static PRESET_DATA = presetData;          // { instrument, presets: [{ name, tags, params, mods? }] }
static PRESETS = presetMap(presetData);   // { name: params } — the shape applyPreset() reads
```

`applyPreset(name)` (in `instrument-base.js`) sets every key in the preset's `params` on the instrument. Presets are **complete** for every *sound* param in the instrument's `PARAMS` schema, so switching presets never leaves values behind from the previous sound. *Part-level* params (octave, octave jump, gate, voice limit — see `isPartParam` in `global/presets.js`) are deliberately left out, so changing the sound doesn't change the part. `volume` is the instrument's own output gain (not the channel-strip fader). [tests/presets.test.js](../tests/presets.test.js) enforces both rules.

**Presets with LFOs.** A preset may carry `mods`, a list of track LFOs (`{ target, shape, rate, depth, … }`, see `normalizeLfo`). Loading a preset from the panel replaces the LFOs the last preset brought (marked `preset: true`, also in saved songs) and keeps the ones you added; on a knob where you already have an LFO, yours wins (`_applyPresetMods` in `ui/controls/mods.js`). Saving a preset includes LFOs on the instrument's own knobs, not Vol, Pan or FX. The headless `applyPreset()` sets params only.

**Saving presets.** Under `npm run dev`, the Presets panel's Save/Del buttons write straight to the JSON file through a dev-only Vite plugin ([vite-plugins/wam-preset-store.js](../vite-plugins/wam-preset-store.js), `POST`/`DELETE /__wam/presets/<id>`). Its own writes skip HMR so saving mid-jam doesn't reload the page. Production builds have no endpoint and fall back to user presets, kept per instrument class in IndexedDB (`userPresets` in [global/storage/user-presets.js](../src/web-audio/global/storage/user-presets.js); localStorage where IndexedDB isn't available) and shared live with other open tabs. Presets can carry `tags`; when any preset is tagged, the dropdown groups by first tag. ◀ ▶ (and `controls.stepPreset(±1)`) step through presets.

### Headless playback stack (architecture-refactor Phase 1)

Everything that makes sound is plain classes; Web Components are UI over them.

| Piece | File | Role |
|---|---|---|
| Instrument registry | `instruments/registry.js` | Type id → class, controls tag, color, constructor options, default FX, `sequenced`, app sample set. `createInstrument`, `controlsOptions`. |
| `FxChain` | `fx/fx-chain.js` | eq → wah → filter → drive → punch → phaser → tremolo → delay → chorus → reverb → width → sidechain compressor → limiter (`MasterLimiter`). Flat params via `set()`, `get()`, `toJSON`/`fromJSON` (+ legacy save normalization), BPM sync, and performance-safe `FX_LOCK_PARAMS` (`AudioParam`-only `scheduleParam()` / `applyStepLocks()` / `clearStepLocks()` — zero IR rebakes or wet disconnects). `<wam-fx-unit>` is its UI (`fxUnit.chain`). |
| `Channel` | `global/channel.js` | instrument → input → [FxChain] → preFader (bus tap) → fader → pan. Fader gain is **derived**: `volume × !muted × !soloSuppressed` — volume, mute and solo are independent state (no "pre-mute volume" juggling). Controls own one (`ctrl._channel`); the strip is UI over its fader state. `gainFaderState()` applies the same model to a single node (master bus). |
| `Clock` | `global/clock.js` | The one musical clock: wraps the lookahead `WebAudioSequencer`, owns the tick since Play, emits `{ tick, step, bar, beat, downbeat, time, dur, bpm }` to `onTick` subscribers; `advance(time)` for offline/tests. Panels read `clock.current.tick`. |
| `PatternTrack` | `global/pattern-track.js` | Pattern playback derived from the clock tick (below). |
| `MasterLimiter` | `fx/fx-limiter.js` | Safety/normalization limiter (0–12 dB input gain + fast compressor with −24..0 dB threshold, default −1.5 dB + shared waveshaper ceiling ≈ −0.1 dBFS), bypassable; final stage inside every `FxChain` (disabled by default per channel, enabled by default in Transport Master FX & `SongPlayer`). |
| `SongPlayer` | `global/song-player.js` | Loads a song JSON → registry instruments + Channels + PatternTracks + track LFOs (`mods`) on one `WebAudioSequencer` clock; supports optional `useScenes` (Scenes arrangement playback), cross-track links (`compSourceId`, vocoder modulator/carrier, 808 `followId`), and seeded PRNG determinism (`seed`). Master = gain → FxChain (same order as `<wam-transport>`). Verified step-for-step against the UI panels (`tests/song-player.test.js`). |
| `wav-encode` | `global/wav-encode.js` | Pure-JS zero-dependency WAV encoder supporting 16-bit PCM (optional TPDF dither), 24-bit signed PCM, and 32-bit IEEE float at 44.1 / 48 / 88.2 / 96 kHz, plus sample-rate probing and size estimation. |
| `stem-exporter` | `global/stem-exporter.js` | Headless offline multi-stem renderer over `SongPlayer` (`OfflineAudioContext`, chunked scheduling, shared seed across stems, transitive dependency graph for sidechain/vocoder/808-follow). Writes Post-FX / Post-Fader stems (skipping Master FX) + optional Full Mix directly to a validated `FileSystemDirectoryHandle` (or individual downloads). |

**Instrument musical context (public API, `instrument-base.js`):** `setScale(root, scaleName)`, `scaleName`, `scaleRoot`, `chordSize`, `bpm`, and `onTick(step)` (per-tick hook, a no-op by default). Sampler adds `melodicMode`. Controls and the song player both use these — no more writing `instrument._scaleName` / `_chordSize` / `_bpm` from outside.

**Resting channels** ([global/channel.js](../src/web-audio/global/channel.js)): a channel silenced by mute or solo for `REST_AFTER` (4 s) stops costing audio time. Shorter mutes change nothing.
- Its FX chain is cut from the input, rings out (`FxChain.tailSeconds()`) and is unplugged. The instrument stays connected, straight to the silent fader.
- Notes are skipped (`channel.skipsNotes(instrument)`), but `wam-note-out` still fires for followers. Loops and samplers set `static PLAYS_WHILE_MUTED = true` and play on silently, so they come back in time. Set it on any instrument whose sound runs longer than its notes.
- LFOs and step locks let go. Phaser and chorus sweeps pause; a chain with a tempo-synced tremolo keeps running, so its pulse stays where it was.
- Unmuting restores it at once. A held note restarts for the time it has left if the sound sustains ([global/skipped-notes.js](../src/web-audio/global/skipped-notes.js)); drums and plucks wait for their next hit.
- It stays awake while something listens: a sidechain, a vocoder, or its own open Scope. Make cross-track taps with `ctrl.createTap()` and call `holdTap` / `releaseTap` where you connect them. Any FX edit wakes it for 4 s.
- Offline renders never rest.

**Removing or renaming a saved param:** add `static migrateState(state)` to the instrument. It's pure and returns the state in today's shape. Song load, scene cells, user presets and `SongPlayer` all call it. Example: Acid turns its old filter LFO params into a track LFO (`synth-acid.js`, [tests/acid-lfo-migration.test.js](../tests/acid-lfo-migration.test.js)).

### Sample folders (`global/sample-folders.js`)

Every sample-loading instrument (Sampler, Break Slicer, Video Slicer, Loop Player) uses one model: a list of **folders** (`{ id, label, melodic?, files: [{ label, file }] }`) and one sample selected inside the active folder.

- **The library.** In dev, `GET /__wam/samples` (`vite-plugins/wam-sample-library.js` `scanSampleLibrary`) lists every subfolder of the samples2 dir merged with same-named subfolders of `_assets/samples/`. Static builds use the committed fallback folders (`FALLBACK_FOLDERS` in `src/app/playground.js`, files under `public/audio/samples/`). Folder ids are the directory names (`01-kick`, `09-breaks`, `10-perc-loops`, `11-vocals`) in both, so a saved folder resolves either way.
- **Video folders.** The dev manifest also lists `_assets/video/` (`scanVideoLibrary`: top-level clips → folder `video`, each subfolder → `video-<dir>`), flagged `video: true`. The static fallback is `public/video/beat-pattern-loop-8.mp4`.
- **Which folders a type offers.** Registry `samples: { folders: "all" | "loops" | "video", folder }`: the Sampler gets every audio folder, the Loop Player and Break Slicer only loop folders (`isLoopFolder`: id matches `loop|break|vocal`), the Video Slicer only video folders. Audio kinds never include video folders. `folder` is where a new track starts. `controlsOptions(def, { folders })` applies both.
- **Engine half.** `installSampleCatalog(proto)` gives the Sampler, Break Slicer and Video Slicer the same lazy catalog: `setFolders` / `selectFolder` / `activeFolder`, `registerSamples`, `ensureSampleLoaded` (decodes only the selected key, dedupes concurrent loads), `selectSample`, `registerExternalSample`, `setSampleDataUri`, `stepSample`, `getRandomSample`. Each class keeps its own `loadSample(url, label, key)` (the slicer adds bars + waveform peaks; the Video Slicer decodes the clip and keeps only the active clip's frames). The older names (`setCategories` / `activeCategory`, `setPools` / `activePool`) are aliases. The Loop Player keeps its own `loadByFile`.
- **Saved state** is `{ folder, file, fileData? }`. Older saves used `category` (Sampler), `pool` (Break Slicer, with names like `breaks`) or no folder at all (the per-folder `loop-*` / `sampler-*` ids); `resolveFolder` (exact id, then `LEGACY_FOLDER_IDS`) and `migrateInstrument` (registry) handle them. A saved file that isn't in the library is matched by filename across folders (`findSampleInFolders`), else loaded as an external sample (from `fileData` when embedded). In browser storage (autosave, saved songs) a big `fileData` is kept as a `wam-media:<hash>` reference to the IndexedDB media store; instruments never see one, because the playground inlines references before `fromJSON()` ([RELIABILITY.md](RELIABILITY.md) *Browser storage*).
- UI half: `SampleFolderPicker` (see [FRONTEND.md](FRONTEND.md#sample-folder-picker)).

### Video Slicer (`instruments/video-slicer.js`)

`WebAudioVideoSlicer extends WebAudioSampleSlicer`: the audio side is the Break Slicer's, and the picture follows it. Plan and spike results: [video-slicer.md](exec-plans/active/video-slicer.md).

- **Clip decode** (`global/video-clip.js`): `loadVideoClip(bytes, ctx)` imports `mediabunny` on first use (its own 196 KB gzip chunk) and returns the clip's audio as one `AudioBuffer` (`assembleAudio`) and every frame as a 320 px wide `ImageBitmap` in a `VideoFrameStore` (`frameAt(t)` = the frame showing at source time `t`). `VIDEO_LIMITS` / `checkClipLimits`: over 20 s or 8 MB warns, over 30 s or 48 MB refuses (frames cost ~6.6 MB per clip second). The subclass's `loadSample` does this, so the catalog, picker, embedding and `fileData` work unchanged. `clipStatus` / the `clip-status` event carry loading, warning and error text.
- **Picture timing** (`global/video-playhead.js`): every `slice-trigger` (`{ time, offset, rate, duration, reverse }`, where `offset` is on the clip's forward timeline) goes into a `VideoPlayhead`; `positionAt(now)` = `offset ± (now − time) · rate`, held after the piece ends, newest started piece wins. `now` is `audibleTime(ctx)` (`getOutputTimestamp()`, else `currentTime − outputLatency`), so the picture matches what's heard.
- **Pieces.** The Break Slicer reads its piece geometry through `pieceCount` (defaults to `slices`). In cue mode the Video Slicer overrides `pieceCount` / `slicePoints` / `loopStart` from its cue list (`cuePiecePoints`: each cue plays to the next, the last to the trim end), so MIDI, steps, jams, pads and the Launchkey Slices mode address cues unchanged, and `slices` stays the slice-mode setting. `addCue` / `removeCue` / `setSliceBoundary` / `clearCues`; cues belong to the clip they were set on.
- **Own-length cues** (`cueOwnLength`, opt-in): `getSliceBounds` ends each cue piece after `cueLengthBeats(i)` beats (its own length from `setCueLength` / `setCueEnd`, else `cueBeats`) instead of at the next cue: clip seconds = beats × 60 / bpm × `playbackRate`, capped at the clip end. `pieceCount` / `slicePoints` don't change, so steps, MIDI and pads still address cues by index. Own lengths are keyed by the cue's start (ms) and follow a moved cue.
- **Loading.** Library clips come through the catalog; dropped, pasted or LOAD-picked files go through `ctrl.loadDroppedClip(file)` (limit check → data URI → `loadEmbeddedSample`) and save as `fileData`. While decoding, `clip-status` carries `{ level: "loading", message: "Decoding clip… N%", progress }` (video pass 0–90 %, audio the rest). UI entry points: [FRONTEND.md](FRONTEND.md#video-slicer-picture-video-surfacejs); every way files get into sample instruments: [references/loading-media.md](references/loading-media.md).
- **Saved state** adds `cues` (seconds) and `cueLengths` (beats, aligned with `cues`, null = `cueBeats`; only when some cue has its own) to the slicer's `{ folder, file, fileData?, loopStart?, loopEnd?, slicePoints? }`; `cueMode` is a normal bool param. Frames are rebuilt at load.

### Pattern generation (`global/pattern-gen.js`)

Instruments declare `static PATTERN_ROLE` (kick, snare, hat, bass, lead, keys, pad, fx), `NOTE_RANGE` and optionally `PATTERN_ACCENTS`; `Controls.randomize()` (the sequencer 🎲 / Perform "Random pattern") calls `generatePattern(role, { root, scale, range, accent })`, which draws from the role's **recipe**:

- **Rhythm generators** → 16 hits: Interphase's `interval`, `sine`, `noise`, `random`, `techno` plus `euclid` (E(k,16) + rotation), `weighted` (metric), `backbeat`, `offbeat`, `clave` (son/rumba/tresillo), `broken` (anticipations), `additive` (groups of 3 and 2), `bursts`, `gallop`, `callResponse`, and the genre cells (`breakbeat`, `twoStep`, `halftime`, `dembow`, `rollingHat`, `polyHat`).
- **Note schemes** → MIDI in key: `byStep` (Interphase), `walk`, `rootFifth`, `arp`, `motif`, `pedal`, `octaves`, `pendulum` (pedal note under a walking melody), `changes` (two chords per bar), `random`.
- **Decorators** → wam step features: downbeat accents, ghost notes (probability on weak steps), trig conditions, open hats. **Generated patterns never contain ratchets** (Rand, the layer re-rolls, phrase fills and Evolve alike); a ratchet is only ever set by hand, and re-rolling extras leaves it alone.
- **Pinned choices.** `generatePattern` also takes `rhythm`, `scheme` (`slicer:chunks` pins a slice order), `hits` (`few` / `medium` / `many` / `packed`, hits per 16 steps, `HITS_RANGES`), `lengths` (`short` / `mixed` / `legato`) and `extras` (`none` / `some` / `lots`). `randomChoices(role)` lists what a role offers; a scheme that doesn't fit the role is ignored. The Generate menus store them per track (`SequencerPanel.randomOptions`, saved as `randomize`), and every path uses them: the dice, hardware "Random pattern", and Evolve's regenerate.
- **One layer at a time.** `generateRhythmForSteps` moves the existing notes, accents and locks in order onto new hits (held notes are cut at the next hit); `generateNotesForSteps` keeps the hits; `generateExtrasForSteps` re-rolls only ghosts / conditions / open hats. Panel methods: `randomizeRhythm()`, `randomizeNotes()`, `randomizeExtras()`, all undoable.
- **Note lengths** (melodic roles with `recipe.lengths`): one style per pattern via `applyLengths` — `short` (1 step), `mixed` (some notes held 2 steps up to the next hit), `legato` (hold to the next hit, ≤ 16).
- **Bars** (32/64-step patterns): `varyBars` grows the bar as a phrase, not a straight repeat — bar 1 (and other even bars) as generated, odd bars a light variation (`morph`, plus `shuffleNotes` on melodic roles), and the last bar a fill (drums) or a further change; `meta.bars` records the shape ("A A' A B").
- **Ops** (Evolve): `rotate`, `nudge`, `morph`, `flip`, `thin`, `thicken`, `fill`, `reverse`, `invert`, `transpose`, `shuffleNotes`, `redecorate` — pure, return new step arrays.

Every call takes an `rng` (`seededRng(seed)` for reproducibility) and returns `meta` describing the generator/options used (`describePattern(meta)` → "euclid 5/16 · walk", shown in the Rand tooltip).

### Pattern clipboard (`global/pattern-clipboard.js`)

The sequencer's **Pattern** ops have Copy-to-clipboard and Paste buttons (`SequencerPanel.copyToClipboard()` / `pasteFromClipboard()`), with one shared clipboard per tab (`Events.PATTERN_CLIPBOARD` on `document` keeps every track's Paste button current). `adaptSteps` fits the steps to the target track by note kind (from the target's `noteOptions`): pitched → pitched folds notes by octaves into range; anything → drums keeps the rhythm only; others → pitched use the root; others → slicer chop slices in order. It also resizes to the target pattern length and drops accents where unsupported. Paste goes into the edited pattern if it's empty, else the next empty / a new pattern (`_writeToFreeSlot`, shared with Copy), and is undoable.

### Evolve (`global/evolver.js`)

Patterns can change while they play, in two layers that coexist:

- **Variations (gravity)** — `TrackEvolver.vary()` applies an op to the pattern's **home** for 1–2 bars, then `restore()` snaps back. Ops are weighted by **Energy** (low: thin / ghosts / kick-bass drop; mid: morph / nudge / shuffle notes / transpose; high: thicken / drum fills). A variation never silences a track.
- **Evolution (drift)** — `evolve()` permanently changes home (every 4th call: a fresh pattern for the role); `keep()` adopts the playing variation; `returnHome()` goes back to the **original** (what was loaded); `undo()` steps back through home history. A user edit during a variation counts as "keep".

`Conductor` schedules this across tracks at each bar start (`clock.onTick` → `if (pos.downbeat) conductor.onBar(bar, tick)`, before the bar's steps play): expired variations restore — or stick with probability **Drift** —, with **Auto** on the last bar of a phrase gets drum fills (likelier with Energy), and each phrase start varies one track round-robin (or, with Drift, evolves it). Settings `{ energy, drift, auto, phrase }` save with the song; Drift defaults to 0 (always come home). Saving never stores a temporary variation — Controls swap in its home. Tracks opt out per instrument (`evolveEnabled: false`). UI: the **∿ Evolve** drawer panel; LCXL knob C8 = Energy, Perform buttons Evolve / Keep / Return. Tests: [tests/evolver.test.js](../tests/evolver.test.js).

### Pattern playback (`global/pattern-track.js`)

Pattern playback is headless. `PatternTrack` holds a track's patterns (A, B, … AA), chain and params, and `tick(tick, time, stepDur)` returns what sounds on that tick. Everything is **derived from the tick count since Play** (Interphase-style: one clock, tracks compute their position) rather than accumulated in counters:

- **Length** = 16, 32 or 64 steps, one per track (never mixed within a chain). It's derived from the step arrays (`patternLength(patterns)`), so song JSON has no length field and old songs are 16. `resizeSteps(steps, n)` grows by repeating bars and shrinks by cutting.
- **Cycle** = one pass through the pattern: `steps / speed` ticks. A 16-step pattern is 16 ticks at 1×, 8 at 2× (two sub-steps per tick), 32 at 0.5× (a step every other tick); a 64-step pattern at 1× is 64 ticks (4 bars), so density, rotation and trig conditions count 4-bar passes.
- **Density** (`playEvery`) plays every Nth cycle. **Chain position, rotation and trig conditions count *played* cycles**, so with density 2 a chain A→B plays A, –, B, –, and `1:2` fires on every other played cycle.
- **Rotation** is an index offset applied at read time — the stored pattern (and saved song) never moves; the grid playhead shows the rotated position.
- **Play** (tick 0) always starts at the top of the chain. **Launching** a pattern replaces the chain with it at the next cycle start (immediately when on a boundary).
- Probability and conditions are checked per step (`stepFires`); ratchets and gate are applied by the instrument (`_triggerRatcheted`).
- **Scenes** ([global/scene-bank.js](../src/web-audio/global/scene-bank.js)) set two bits of track state via `applySceneCell(cell, tick)`: `origin` (positions are derived from `tick - origin`, so a launched chain, rotation and conditions start fresh at the scene's launch tick; Play resets it to 0) and `silent` (nothing new fires; tails finish; a hand-launched pattern clears it). `SceneBank` is headless: `queue(id, nextTick)` snaps to the global N-bar grid (default 4) and the app applies `due(tick)` in its clock handler before that tick's steps. Song JSON: `scenes: { quantizeBars?, list: [{ name, cells: { [instanceId]: { chain | silent | hold, params?, fx? } } }] }`, omitted when empty. Plan: [exec-plans/active/scenes-and-arrangement.md](exec-plans/active/scenes-and-arrangement.md).

`WebAudioControlsBase.step()` delegates to its `PatternTrack` (sharing the panel's pattern/chain arrays) and only applies the result: trigger the instrument, follow the chain in the UI, play queued jams. Behavior is pinned by [tests/pattern-playback.test.js](../tests/pattern-playback.test.js) (through the song format) and [tests/pattern-track.test.js](../tests/pattern-track.test.js) (the pure engine).

### Param schema (`global/param-schema.js`)

Instruments declare their parameters as `static PARAMS` on the **instrument** class (not the Controls class), so the engine knows its own params headless. Each entry carries range/scale/step plus `group` (UI section + randomize-lock unit), `role` (shared vocabulary that drives hardware mapping — the same role lands on the same knob on every instrument), `priority`, and `rand` (the curated, musically useful sub-range for randomize/mutate, or `false`). Enum and bool params are included. Controls derive `SLIDER_DEFS = sliderDefs(Instrument.PARAMS)` and build each knob with `mkSlider("param", overrides?)`, so a param is declared exactly once. Migration status and the role list: [exec-plans/active/jammable-playground.md](exec-plans/active/jammable-playground.md). Step-by-step recipe: [.ai/skills/wam-controls-and-params.md](../.ai/skills/wam-controls-and-params.md). Validation: [tests/param-schema.test.js](../tests/param-schema.test.js).

### Live params & modulation (`apply: "live"`, `scheduleParam`)

Most params are read once, when a note starts. A few drive a node that keeps sounding between notes. Those are marked in PARAMS with `apply: "live"`, and every instrument handles them the same way (`WebAudioInstrumentBase`):

- **`_liveParam(param)`** (override) returns the param's mod input, `{ target: AudioParam, map?(value) }`, or null. `canModulate(param)` asks it without side effects.
- **`scheduleParam(param, value, time, tc)`** makes the param sound at `value` from `time` (`setTargetAtTime`) without changing the knob's stored value. Track LFOs use it.
- **Setters** for live params call `_setLive(param, field, v)`. It stores the knob value and ramps there (`LIVE_TC`, no zipper noise). Before the context runs it jumps, so a first note or an offline render doesn't glide from the default. Getters return the stored value, never `node.param.value`, which reads back the automated level.
- **P-locks on live params** are scheduled at the step's time, with the knob value at the step's end (`_triggerRatcheted`), and `isParamLocked(param, t)` reports them so a track LFO leaves the param alone. Note-time params keep the old set → trigger → restore. On a shared node that pattern cancels out before any sound plays, which is why FM's cutoff p-lock used to do nothing.

| Instrument | Live params | Notes |
|---|---|---|
| FM, Granular | `filterFreq`, `filterQ` | the shared post-voice filter (FM's own filter LFO adds on top) |
| 808 | `tone` | |
| BlipFX | `lpfFreq`, `lpfResonance`, `hpfFreq` | |
| Pad | `filterFreq`, `filterQ` | Cutoff is split: the filter envelope runs on `frequency` as a ratio around 1000 Hz (`PAD_CUTOFF_REF`); the knob, LFOs and p-locks run on `detune` in cents. Heard cutoff = frequency × 2^(detune/1200), so envelopes and knob moves no longer overwrite each other. The old setter's `cancelScheduledValues` wiped in-flight envelopes, and a cutoff p-lock erased that note's sweep. |
| Kick | `tone`, `scoop` | Both filters are bypassed at their neutral values; the first modulation switches them into the chain (transparent at 16 kHz / 0 dB). |
| Acid, Mono, Poly | (none) | Cutoff isn't `apply: "live"` (knob and p-locks apply at note start, so saved songs sound the same), but it has a **mod input**: one `VoiceMod` per instrument ([global/dsp/voice-mod.js](../src/web-audio/global/dsp/voice-mod.js)), a running ConstantSource connected into every voice filter's `detune` while the voice lives (the handle goes with the voice's nodes). Modulation is in cents from the knob, so LFOs sweep notes already sounding. |
| Granular grains | (none) | Position, Spray, Size, Density, Scan, P.Scatter, Shimmer, Reverse, Width (`GRAIN_MODS`) have a **mod input**: a k-rate `<param>Mod` AudioParam on the worklet, an offset in knob travel added when a grain spawns. Knobs and p-locks still go by message. `WorkletVoiceHost.param(name)` schedules it, and keeps events scheduled before the module has loaded. |

### Granular: listening to another track

`setLiveSource(tap)` (a `Channel.createTap()`, or null for the sample) feeds the worklet's input. The processor records it into a 12 s ring buffer (allocated on the main thread and transferred) and grains read from that:

- **Position** is how far back a grain starts: 0 is now, 1 is `liveBeats` ago (1, 2, 4 or 8 beats, at most 8 s). Grains pitched up start far enough back that they can't catch up with the newest audio.
- **`livePlay`** picks what plays the grains: `follow` (the source's `NOTE_OUT` notes, at the source's own pitch), `always` (one held voice while the transport runs, `holdLive()` each tick), or `pattern` (our steps, shifting pitch from Root Pitch). `follow` becomes `always` for sources without notes (loops).
- **`hold`** stops recording and keeps the moment. It is separate from `freeze` (stop Scan), which most presets switch on. Notes don't carry it: one scheduled before the press would undo it. If it's already on when a song starts, one full Reach is recorded first.
- The link is saved as `liveSourceId`, with `livePlay` and `liveBeats` next to it, outside `params`, so presets don't change them. The playground remaps the id on load (`restoreLinks`); `SongPlayer` and the stem exporter follow it too.
- A Granular can't listen to itself, directly or through other Granulars. The input has a one-block `DelayNode`, so the source may still be ducked by the Granular (a loop without a delay would be silenced by the browser).

Not live (yet): other worklet-posted params (Neuro / Westcoast LFO params) arrive by message, not on the audio clock; drive / waveshaper curves can't be scheduled. Tests: [tests/live-params.test.js](../tests/live-params.test.js).

### Instrument shapes (`global/instrument-shapes.js`)

`WebAudioInstrumentBase.describeEnvelope({ duration })` returns the envelope a note of that duration gets, as polylines (`{ amp, filter: { points, amount, unit } | null, length }`), and `describeFilter()` returns `{ type, freq, q, peakFreq } | null`. Both default to the param roles above, so they're headless and cheap. Instruments whose `trigger()` differs override them to mirror it (Acid: VCA hold + fixed release, exponential filter decay; Pad: filter env holds at sustain). Used by `<wam-instrument-scope>` ([FRONTEND.md](FRONTEND.md#instrument-scope-instrument-scopejs)); usable by visualizer apps too. Tests: [tests/instrument-scope.test.js](../tests/instrument-scope.test.js).

### Sound design engine (`global/sound-design.js`)

Randomize / mutate / undo for any instrument with `static PARAMS`, no DOM required. `randomizeValues` draws each param inside its curated `rand` range (log params log-uniformly; enums by `rand.weights`); `mutateValues(amount)` takes a gaussian step sized to `amount` × the rand range in normalized space (values already outside the range never wander further out). Both skip `rand: false` and locked params/groups and run the instrument's optional `static constrain(values)` for cross-param rules. `SoundHistory` provides undo/redo. Headless helpers `randomizeInstrument` / `mutateInstrument` let generative apps use it directly; the Controls UI wraps the pure functions and applies results through the `knob-input` event path.

### Shared DSP primitives (`global/dsp/`)

Common per-voice DSP is factored into standalone functions that **schedule on existing AudioParams or create nodes at a caller-controlled point** — keeping the fire-and-forget model (no stateful classes, synths still own their node graph and creation order).

| File | Export | Used by | Purpose |
|---|---|---|---|
| `dsp/envelope.js` | `scheduleEnvelope` | acid (VCA), via wrappers below | Gated A→D→S→R core, linear or exponential decay/release. If note-off lands mid-attack/decay, releases from the level actually reached. |
| `dsp/envelope.js` | `applyADSR` | mono, pad, poly, FM (mod env) | Linear ADSR contour on a VCA gain param. |
| `dsp/envelope.js` | `applyFilterEnv` | mono, poly | Octave-based ADSR filter sweep (`base·2^envAmt`). |
| `dsp/oscillator.js` | `createUnisonOscBank` | mono, poly | Detuned unison oscillators with optional stereo pan spread and portamento glide. |
| `dsp/distortion.js` | `makeSoftClipCurve` | acid, 808 | Soft-clip waveshaper curve. |
| `dsp/voice-mod.js` | `VoiceMod`, `centsFrom` | acid, mono, poly (cutoff) | One modulation input shared by every voice: a ConstantSource attached to each voice's param while it lives (see Live params). |
| `dsp/param-timeline.js` | `trackParam`, `ParamTimeline` | 808, hi-hat, sample player, slicer, pad (shared cutoff); mono/poly (virtual glide pitch) | Wraps an AudioParam and mirrors what is scheduled on it: `valueAt(t)`, `holdAt(t)`, and `fadeOut(t, fade)` for click-free chokes at a lookahead time. Without a param it is a virtual timeline (glide starts from the pitch actually reached). |

**Choking / retriggering a voice:** never `cancelScheduledValues(t)` + `setValueAtTime(param.value, t)`. Cancelling drops the ramp in progress, so the old voice pops back to its earlier level until `t`, and `.value` is the level now, not at `t`. Schedule the voice's envelope through `trackParam(...)` and call `fadeOut(t, …)` / `holdAt(t)`. Background: [learnings/web-audio-dsp.md](learnings/web-audio-dsp.md).

`WebAudioSynthPoly` (the flagship subtractive synth) is built entirely on these primitives — it's the proof that the foundation supports new instruments.

These are intentionally not forced onto every synth: acid's unison (per-voice gain + cleanup), pad's shared-filter envelope, and FM's exponential operator envelopes are genuinely distinct and stay bespoke. The primitives are also the foundation for future synths.

**Gated envelopes & note length:** never schedule attack/decay ramps that end after note-off; `scheduleEnvelope` only schedules segments before `releaseAt` (proved by [tests/envelope.test.js](../tests/envelope.test.js)). Background: [learnings/web-audio-dsp.md](learnings/web-audio-dsp.md). Note length on sequenced notes comes from the instrument's `gate` param (in steps; mono/poly default 1, pad 4), applied in `_triggerRatcheted`.

**Regression guard:** [tests/synth-dsp-snapshot.test.js](../tests/synth-dsp-snapshot.test.js) records each synth's exact `trigger()` automation (via [tests/helpers/recording-context.js](../tests/helpers/recording-context.js)) so any change to the scheduled sound shows up as a snapshot diff. The refactor above is byte-identical against these snapshots.

## Effects Classes

All effects expose the same `connect()` / `input` interface as instruments.

| Class | File | Dry/Wet | Notes |
|---|---|---|---|
| `WebAudioFxEq` | `fx-eq.js` | No (0 dB passthrough) | 3-band parametric EQ (`lowshelf`, `peaking`, `highshelf`) |
| `WebAudioFxWah` | `fx-wah.js` | Yes | Zero-worklet audio-rate envelope follower + LFO bandpass wah |
| `WebAudioFxFilter` | `fx-filter.js` | No (always inline) | Series HP → LP, shared Q |
| `WebAudioFxSaturator` | `fx-saturator.js` | Yes | Parallel Tape / Tube / Clip waveshaping drive with tone LP |
| `WebAudioFxPunch` | `fx-punch.js` | Yes | Parallel dynamics compressor (`threshold`, `ratio`, `attack`, `release`, `makeup`) |
| `WebAudioFxPhaser` | `fx-phaser.js` | Yes | Stereo 4-stage all-pass phaser with feedback + stereo LFO spread |
| `WebAudioFxTremolo` | `fx-tremolo.js` | No (depth = 0 passthrough) | BPM-synced stereo tremolo / auto-pan (`sine`, `triangle`, `square`) |
| `WebAudioFxDelay` | `fx-delay.js` | Yes | BPM-synced dub delay with Ping-Pong toggle, LP/HP feedback filter, LFO |
| `WebAudioFxChorus` | `fx-chorus.js` | Yes | 1–6 voices, stereo spread, feedback |
| `WebAudioFxReverb` | `fx-reverb.js` | Yes | Synthesized IR (`reverb-impulse.js`), convolution reverb. Live contexts make a new IR in a worker (`reverb-impulse-client.js`), so the wet sound starts a moment later; offline renders, or no worker, make it at once |
| `WebAudioFxWidth` | `fx-width.js` | No (width = 1 passthrough) | Mid/Side stereo spread, Haas micro-delay, mono-bass crossover |
| `WebAudioFxDistortion` | `fx-distortion.js` | Yes | Soft-clip waveshaper |
| `WebAudioFxCompressor` | `fx-compressor.js` | Bypass until source picked | Per-channel sidechain ducker. AudioWorklet envelope follower (attack/release/threshold) ducks the channel by a key tap chosen in the FX UI. Params: `amount`, `attack`, `release`, `threshold`. Release can tempo-sync to a beat division; worklet posts live gain reduction (`comp.reduction` / `onReduction`) for a meter. |
| `WebAudioFxUnit` | `fx-unit.js` | Per-effect | `<wam-fx-unit>`: collapsible pill UI over `FxChain` (all 12 stages) |

### Bus-based FX (instrument-tap inputs)

Unlike the inline FX above, these take their input from one or more **instrument bus taps** (selected at runtime via `<wam-instrument-source-picker>`) rather than sitting in a single instrument's chain. Each ships a `*Controls` panel extending `WebAudioControlsBase`.

| Class | File | Control element | Notes |
|---|---|---|---|
| `WebAudioVocoderFx` | `fx-vocoder.js` | `<wam-vocoder-fx-controls>` | Wraps `WebAudioVocoder` in `external` carrier mode. Two taps — modulator (analysis, e.g. vocals) and carrier (resynthesis, e.g. a pad). Internal osc/noise gains are 0; external sources only. |

`WebAudioVocoder` (in `vocoder.js`) gained a `carrierType = "external"` mode exposing `carrierInput` and `modulatorInput` GainNodes so the bus-tap wrapper can feed it.

**Levels.** Each band's envelope is linear above the Gate (`_makeAbsCurve`) and passes a makeup gain (`WebAudioVocoder.ENV_MAKEUP = 6`, an `envGain` node per band) before it scales that band of the carrier. The track version adds a further +12 dB output stage (`_outMakeup`), because track carriers sit at mix level rather than the mic app's full-scale oscillator. At default settings a voice-level modulator (about −22 dB RMS) and a pad carrier (about −28 dB) give a vocoded track level with its carrier. Before 2026-12-21 the envelope was squared and had no makeup, so the track sat about 37 dB under its carrier.

> Sidechain ducking is now a per-channel FX-strip stage (`WebAudioFxCompressor`), not a bus-based master effect — see the FX table above. The old master-bus `WebAudioSidechainFx` was retired in favor of that pattern.

### FxUnit Internal Routing

Stages run **serially**, each feeding the next:

```
input → WebAudioFxFilter → WebAudioFxDelay → WebAudioFxChorus → WebAudioFxReverb → WebAudioFxCompressor → out
```

The compressor is the final stage. Its sidechain key (input 1) comes from a track tap selected via `<wam-instrument-source-picker>` in the FX UI; with no source selected it passes audio through untouched. See [references/audio-routing.md](references/audio-routing.md) for the sidechain detail.

## AudioWorklet Processors

| File | Purpose |
|---|---|
| `pitch-shift.worklet.js` | Granular overlap-add pitch shift (loaded by `WebAudioPitchShift`) |
| `time-stretch.worklet.js` | Granular time-stretch with independent speed/pitch (loaded by `WebAudioTimeStretch`) |
| `fx-compressor.worklet.js` | Sidechain ducking envelope follower (loaded by `WebAudioFxCompressor`) — 2 inputs (audio + key), attack/release/threshold/amount |

Worklets must be registered before use:

```js
await ctx.audioWorklet.addModule(
  new URL("./pitch-shift.worklet.js", import.meta.url).href
);
```

## Sequencer

`WebAudioSequencer` (in `sequencer.js`) implements the Chris Wilson lookahead technique:

- `setInterval` fires every 25ms
- Each tick pre-schedules steps within the next 100ms window (1.5 s while the page is hidden, because browsers slow background timers; see "Background playback" in [RELIABILITY.md](RELIABILITY.md))
- Steps are Web Audio events, not JS timers — sample-accurate

Apps don't use it directly. They use `Clock` (`global/clock.js`), which wraps it and owns the tick count (see the headless playback table above).

The playground's master out goes through `MediaSessionBridge` (`global/media-session.js`) rather than straight to `ctx.destination`. It handles the lock-screen Now Playing info and buttons, and on iOS routes audio through a hidden `<audio>` element so it keeps playing in the background.

### Step trig conditions ("gate by bar cycle")

Per-step `X:Y` conditions (Elektron-style) gate a step to fire only on pass X of every Y bars. `global/sequencer-conditions.js` is the single source of truth:

- `CONDITION_GROUPS` — grouped dropdown options (Off, Every 2 / 3 / 4 / 8 bars), built into `<optgroup>`s by `<wam-step-seq>`.
- `meetsBarCondition(condition, barIndex)`: the evaluator. `PatternTrack` calls it with the *played* cycle count; `ui/controls/playback.js` wraps it as `_meetsCondition()`.
- `normalizeCondition()` — upgrades the legacy `"fill"` value to its explicit `"4:4"` form on load.

## Music Theory Utilities

`scales.js` exports:

| Export | Description |
|---|---|
| `SCALES` | 8 scales ordered dark-to-bright: Phrygian, Blues, Minor, Dorian, Pentatonic Minor, Pentatonic Major, Major, Lydian |
| `scaleNotesInRange(root, scale, min, max)` | All MIDI notes matching a scale within a MIDI range |
| `scaleNoteOptions(root, scale, min, max)` | `[["C2", 36], ...]` pairs suitable for `<select>` options |
| `buildChordFromScale(root, scale, size)` | Stacked-thirds chord builder |
| `STEP_WEIGHTS` | 16-entry trigger probability array (higher weight on downbeats) |
| `LEAD_OSC_TYPES` | Oscillator type names mapped dark-to-bright |

## Audio Routing Convention

See [references/audio-routing.md](references/audio-routing.md) for the full `connect()` / `input` routing protocol and graph assembly patterns.

## MIDI Hardware Control

Hardware drivers live in [src/web-audio/midi/](../src/web-audio/midi/). They sit below the UI and consume the normalized input layer (see [docs/FRONTEND.md](FRONTEND.md#input-abstraction--learn)).

| File | Export | Purpose |
|---|---|---|
| `launch-control-xl.js` | `CONTROLS`, `LED`, `setLedsMessage()`, `templateFromChannel()`, … | Full Novation Launch Control XL reference: control map, LED color palette, and sysex/channel-message builders. See [references/launch-control-xl.md](references/launch-control-xl.md). |
| `midi-output.js` | `MidiOutput` | Safe, rate-limited LED/sysex output: queues changes and flushes at most once per `requestAnimationFrame` as a single multi-pair sysex, deduped on quantized color. |
| `led-feedback.js` | `ledFeedback` singleton | Mirrors `wam-binding-feedback` (bound / unbound / value) to LCXL LEDs. |
| `sequencer-hardware.js` | `sequencerHardware` singleton | Maps the LCXL's 16 buttons to sequencer steps; lights active steps + playhead and follows the focused instrument via `wam-instrument-focus-change`. |

**Reliability is load-bearing here.** On Windows, flooding sysex (one message per incoming CC) or opening a second `MIDIAccess` wedges the device's input until it is physically replugged. Always batch LED output through `MidiOutput` and reuse the single `MIDIAccess` owned by `<wam-midi-input-picker>`. Full failure mode + mitigation: [docs/RELIABILITY.md](RELIABILITY.md) and [references/launch-control-xl.md](references/launch-control-xl.md#reliability--hard-won-lessons-windows-especially).

## Edge cases

- `trigger()` before `ctx.resume()` schedules correctly but is silent until the context resumes.
- `applyPreset()` with an unknown name is a no-op.
- `connect()` to `null`/`undefined` throws a native `TypeError`, so callers must ensure the destination exists.

## Adding an instrument (definition of done)

Start from the closest existing file (`perc-kick.js` is the smallest). For the param, knob, preset and serialization details, follow [.ai/skills/wam-controls-and-params.md](../.ai/skills/wam-controls-and-params.md).

- [ ] Audio class `extends WebAudioInstrumentBase`, with `trigger()`, `triggerSequenceStep()`, `static TRIGGER_ARGS` and (if pattern-generated) `static PATTERN_ROLE`
- [ ] `static PARAMS` on the **instrument**, with a valid `group`/`role`, a `tooltip` and a `rand` range per param
- [ ] Preset JSON in `src/web-audio/presets/<id>.json`: a `Default` plus at least 2 musically distinct presets, each complete for every sound param
- [ ] `*Controls extends WebAudioControlsBase` in the same file: `static SLIDER_DEFS = sliderDefs(Instrument.PARAMS)`, `_buildControls()` using `mkSlider("param")`, and `_seqInitOptions()` / `_triggerJam()` if sequenced; `customElements.define(...)`
- [ ] Entry in `INSTRUMENTS` in [instruments/registry.js](../src/web-audio/instruments/registry.js) (a stable `id`, because songs store it)
- [ ] Added to `MIGRATED` in [tests/param-schema.test.js](../tests/param-schema.test.js), and to [tests/synth-dsp-snapshot.test.js](../tests/synth-dsp-snapshot.test.js) if it's a synth
- [ ] Inventory table above updated; `npm test` passes
