# Learnings — Web Audio DSP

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

## Web Audio API gotchas (quick list)

- **Exponential ramps can't target 0.** `exponentialRampToValueAtTime(0, t)` throws. Ramp to `0.001`, then `setValueAtTime(0, t)` if you need true silence.
- **Source nodes are one-shot.** An `OscillatorNode` or `AudioBufferSourceNode` can be `start()`ed once. Create a new node per trigger (see fire-and-forget in [BACKEND.md](../BACKEND.md#fire-and-forget-voices)).
- **Nodes can't cross contexts.** Every node must come from the same `AudioContext` (or `OfflineAudioContext`).
- **Worklets have no DOM.** Inside a processor, `currentTime`, `currentFrame` and `sampleRate` are globals of the worklet scope. The `registerProcessor` name must match the `AudioWorkletNode` name, and custom AudioParams are read by their declared name (e.g. `pitchShift` in `fx/pitch-shift.worklet.js`).
- **Worklets need a secure, cross-origin-isolated page** (COOP/COEP headers) and a resolvable URL: `new URL("./x.worklet.js", import.meta.url).href`.
