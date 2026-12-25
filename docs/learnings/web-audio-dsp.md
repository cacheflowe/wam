# Learnings — Web Audio DSP

## Disconnect finished voices (Chrome underruns)

**Symptom:** A busy song (16th-note bass, hats, vibes) glitched constantly in
Chrome: ~100 underruns/s, audio clock swinging 60–140%, while the main
thread was idle. Firefox played it fine.

**Root cause:** Fire-and-forget voices called `osc.stop()` but left their
filter / waveshaper / gain chain connected to the instrument output. Chrome
keeps processing every one of those dead chains until GC, so cost grows with
the number of notes played, not the number sounding. A per-note
`WaveShaper` with `oversample = "2x"` (mono/poly `drive > 0.2`) made each dead
chain much heavier.

**Fix:** `disconnectOnEnded(source, ...tailNodes)` (`global/dsp/voice-cleanup.js`)
after each `stop()`. Measured with an offline render in headless Chrome (8 bars,
% of real time to render): mono bass 38% → 9%, techdrift 67% → 45%, synth-house
75% → 41%. Per-note oversampling is still costly: prefer drive ≤ 0.2 on busy
mono/poly parts, and FM `unison` triples the voices.

**How to measure:** load a song into `SongPlayer` on an `OfflineAudioContext`,
`rewind()`, call `tick(i, time)` for every 16th, then time `startRendering()`.
Render each track solo to find the expensive one.

## Removed tracks never freed (page gets worse until refresh)

**Symptom:** the longer a session runs and the more songs are loaded, the worse
the page's health gets; a refresh fixes it. Soak test (live song switches in
headless Chrome): 1,939 audio nodes and 13 convolvers for the first song,
18,613 nodes and 139 convolvers after 12 switches.

**Root cause:** page-lifetime objects still pointed at removed tracks, and one
reference keeps a whole track (panel + audio graph) alive:
- `PresetPanel` listened to the page-wide `userPresets` store and only
  unsubscribed if a preset happened to change later.
- `LaunchpadSequencer._playheads` was a `Map` keyed by step grid, filled even
  with no Launchpad connected.
- The sidechain and pitch-shift worklets always returned `true` from
  `process()`, and a removed Loop Player never stopped its looping source.

**Fix:** `WebAudioControlsBase.disconnect()` is the permanent teardown: it
unsubscribes, calls `destroy()` on the instrument and FX, and cuts the channel
(`Channel.destroy()`). Rules: anything keyed by a track in a page-lifetime
object is a `WeakMap`; every listener on a page-wide object is removed in
`disconnect()`; every worklet handles `{ type: "destroy" }` by returning
`false`. Pinned by `tests/track-teardown.test.js`.

**How to measure:** over the DevTools protocol, enable the `WebAudio` domain and
count `audioNodeCreated` minus `audioNodeWillBeDestroyed` after
`HeapProfiler.collectGarbage`, while switching songs **during playback** (the
stopped path hid the second leak). For what holds a track, take a heap snapshot
and walk the shortest path from the root, ignoring weak edges.

## Web Audio envelopes: post-release "swell" on short notes

**Symptom:** Long-attack sounds (pads) on short sequenced steps are silent during
the note, click at note-off, then swell back up *after* release and get cut off
when the oscillator stops.

**Root cause:** Automation events are sorted by time, and each ramp starts from
the *previous* event. Scheduling `ramp(peak, start+attack)` / `ramp(sus, start+attack+decay)`
and then `set(sus, releaseAt)` + release ramp leaves the attack/decay ramps
*after* the release when the note is shorter than attack+decay.

**Fix:** `scheduleEnvelope` in `global/dsp/envelope.js` computes the level at
note-off and only schedules segments before it. Give long sounds a long
`gate` (note length in steps) instead of extending notes implicitly. A
recording-param timeline evaluator in `tests/envelope.test.js` asserts the
audible contour (no rise after note-off).

## Choking a voice: cancelScheduledValues pops the old note back up

**Symptom:** 808 Bass mode (monophonic choke) jumped around in pitch and level
when a new note landed while the previous one was trailing off. The same
pattern was in the hi-hat open→closed choke, sample player / slicer choke, and
the pad's shared filter retrigger.

**Root cause:** the choke did `cancelScheduledValues(t)` then
`setValueAtTime(param.value, t)` at a lookahead time `t`. Cancelling removes
every event at or after `t`, including the release ramp in progress (a ramp's
event time is its *end*). So from now until `t` the old note snaps back to the
level before the ramp (its 0.95 hold), and `param.value` is the level *now*,
not at `t`. The result is a blip of the previous pitch right before the new
note. A separate pitch jump came from gliding from the last *target*
frequency while the ringing voice was still mid-glide or mid-sweep.

**Fix (`global/dsp/param-timeline.js`):** schedule voice envelopes through
`trackParam(param)`, which mirrors the automation so it can compute the value
at any time. `holdAt(t)` uses `cancelAndHoldAtTime(t)` where it exists.
Otherwise (Firefox) it cancels, then re-adds the in-progress ramp ending at
its computed value at `t`, which keeps the same curve. `fadeOut(t, fade)` =
hold + fade. A param-less `ParamTimeline` tracks glide pitch so portamento
starts from the pitch actually reached (808 Bass, mono, poly). Pinned by
`tests/param-timeline.test.js`.

A related trap in the pad: `filterFreq` returned `filter.frequency.value`,
which in a browser is the live swept cutoff, so each chord's sweep started
from wherever the last one was. Keep the knob value in a field.

## P-locks on a shared node did nothing (set → trigger → restore cancels out)

**Symptom:** a per-step p-lock on FM's filter cutoff (or Granular / 808 / BlipFX filters) made no audible difference; on Pad it also flattened that note's filter envelope.
**Root cause:** p-locks set the param, schedule the note, then restore it, all in one JS turn. That works for params `trigger()` reads. A setter that writes a shared node's `.value` is undone before the audio thread renders anything. Pad's cutoff setter also called `cancelScheduledValues(0)`, so the restore erased the envelope the trigger had just scheduled.
**Fix:** mark such params `apply: "live"`; p-locks then call `scheduleParam(param, lock, stepTime)` and `scheduleParam(param, knob, stepEnd)`. Pad's envelope and knob now live on different AudioParams (`frequency` vs `detune`). See "Live params & modulation" in [BACKEND.md](../BACKEND.md).

## Reading `.value` in Chrome lies about nodes nothing is pulling

**Symptom:** while checking automation in a realtime context, `filter.frequency.value` stayed at its old value for hundreds of ms, or a ConstantSource's offset read a stale number after its voices ended.
**Root cause:** Chrome only updates an AudioParam's computed `.value` when its node is processed. A node not connected to the destination, a ConstantSource whose consumers are gone, and a graph stalled while a worklet module loads all report stale values. The automation itself is time-based and correct.
**Fix:** to verify sound, render with an `OfflineAudioContext` and measure the samples (e.g. RMS and a first-difference "brightness" ratio). Use whole-number sample indices: `0.55 * 44100` isn't an integer, and `d[24255.000000000004]` is `undefined`, which turns sums into NaN.

## What instruments and effects cost (and why unused effects weren't free)

Measured 2026-12-23 in desktop Chrome with [global/track-cost.js](../../src/web-audio/global/track-cost.js): % of real time needed to render one track, 8 hits per bar. Compare them with each other; the absolute numbers belong to that PC.

| Instrument alone | % |
|---|---|
| FM | 7.7 |
| Wavefolder (West Coast) | 5.6 |
| Neuro | 2.3 |
| Pad | 2.2 |
| Modal | 1.3 |
| Poly, Mono | 0.6 |
| Snare, Hi-Hat, Acid, Kick, BlipFX | 0.2–0.4 |

| Effects | Adds % |
|---|---|
| **FX chain with everything off** | **~2, now ~0.3** |
| Reverb, 2.5 s decay | ~3 |
| Reverb, 6 s decay | ~4–5.5 |
| Phaser | ~1 |
| Chorus | ~0.6 |
| Drive, sidechain, the rest | under ~0.5 (within noise) |

- **Symptom:** ten silent, neutral `FxChain`s took ~23–25%; ten channels without one took 0.3%. Phaser and Drive were the largest parts (~0.5% each).
- **Root cause:** switched-off effects only disconnected their *input*. Chrome keeps rendering any node that leads to the destination, fed or not.
- **Fix:** also unplug the wet path's *output* once its tail has ended (`PathOutput` and `StageBypass` in [stage-bypass.js](../../src/web-audio/fx/stage-bypass.js)). Ten chains now take ~3%.
- **Trap:** AudioParam ramps on an unplugged node aren't processed. A `setTargetAtTime` queued while unplugged makes the next ramp start from an old value (Drive came in at full level for a moment), and `.value` reads back stale. While unplugged, `cancelScheduledValues(0)` and set `.value` directly (`glide()` does this), and keep getter values in JS.
- To measure "without FX", take the chain out (`channel.setFx(null)`). Neutral settings still include its idle cost.
- **Muted tracks** cost as much as audible ones until something unplugs them. Synths are cheap once they get no notes (FM 12% playing, 0.5% silent), so resting a channel means skipping its notes and unplugging its FX, not the instrument. Don't unplug a playing source: Chrome freezes it, so a loop loses its place and `onended` never fires (voices pile up).
- What to do about the rest (shared reverbs, heavy synths): [roadmap → Audio load: what's left](../exec-plans/roadmap.md#audio-load-whats-left-2026-12-23).
- An empty offline render also costs something (~2% here): subtract it.

## Web Audio API gotchas (quick list)

- **A small `setValueAtTime` step on a sounding gain is a click.** The 808 dropped from 1 to 0.95 as its release began: content above 400 Hz jumped from -122 to -39 dB. Ramp to the new level instead (-64 dB). Likewise a 6 ms choke is only hidden by an instant attack: when the next note fades in, crossfade longer (`_chokeFade()` in `synth-808.js`).
- **`cancelScheduledValues(t)` also cancels a ramp in progress.** Its value snaps back to the previous event's level until `t`. To cut a voice short, use `trackParam(...).fadeOut(t, …)` (see the entry above).
- **An automated param's `.value` is its live value**, not what you last set. Don't read settings back from a param that envelopes write to.
- **Exponential ramps can't target 0.** `exponentialRampToValueAtTime(0, t)` throws. Ramp to `0.001`, then `setValueAtTime(0, t)` if you need true silence.
- **Source nodes are one-shot.** An `OscillatorNode` or `AudioBufferSourceNode` can be `start()`ed once. Create a new node per trigger (see fire-and-forget in [BACKEND.md](../BACKEND.md#fire-and-forget-voices)).
- **Nodes can't cross contexts.** Every node must come from the same `AudioContext` (or `OfflineAudioContext`).
- **Worklets have no DOM.** Inside a processor, `currentTime`, `currentFrame` and `sampleRate` are globals of the worklet scope. The `registerProcessor` name must match the `AudioWorkletNode` name, and custom AudioParams are read by their declared name (e.g. `pitchShift` in `fx/pitch-shift.worklet.js`).
- **Worklets need a secure, cross-origin-isolated page** (COOP/COEP headers) and a resolvable URL: `new URL("./x.worklet.js", import.meta.url).href`.
