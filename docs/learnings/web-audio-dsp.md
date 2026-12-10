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

## Web Audio API gotchas (quick list)

- **`cancelScheduledValues(t)` also cancels a ramp in progress.** Its value snaps back to the previous event's level until `t`. To cut a voice short, use `trackParam(...).fadeOut(t, …)` (see the entry above).
- **An automated param's `.value` is its live value**, not what you last set. Don't read settings back from a param that envelopes write to.
- **Exponential ramps can't target 0.** `exponentialRampToValueAtTime(0, t)` throws. Ramp to `0.001`, then `setValueAtTime(0, t)` if you need true silence.
- **Source nodes are one-shot.** An `OscillatorNode` or `AudioBufferSourceNode` can be `start()`ed once. Create a new node per trigger (see fire-and-forget in [BACKEND.md](../BACKEND.md#fire-and-forget-voices)).
- **Nodes can't cross contexts.** Every node must come from the same `AudioContext` (or `OfflineAudioContext`).
- **Worklets have no DOM.** Inside a processor, `currentTime`, `currentFrame` and `sampleRate` are globals of the worklet scope. The `registerProcessor` name must match the `AudioWorkletNode` name, and custom AudioParams are read by their declared name (e.g. `pitchShift` in `fx/pitch-shift.worklet.js`).
- **Worklets need a secure, cross-origin-isolated page** (COOP/COEP headers) and a resolvable URL: `new URL("./x.worklet.js", import.meta.url).href`.
