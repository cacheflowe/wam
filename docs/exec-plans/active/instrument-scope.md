# Plan: Instrument Scope (Per-Instrument Visualization, First Slice)

Status: First slice built (2026-12-19), pending Justin's testing in a browser. Tests green (`tests/instrument-scope.test.js`)
Owner: Justin Gitlin
Created: 2026-12-18

## Goal

Give each instrument's expanded panel a larger visualization band that shows **what the sound is doing and why**, not only a bigger copy of the channel strip's 54 px `<wam-waveform>`. The idea is to combine the track's audio with what the panel already knows: the notes it plays and its param values.

The first slice ships three views on three synths (**Acid, Mono, Pad**):

1. **Pitch-locked scope.** One or two cycles of the wave, held still by locking to the played note, so wave / filter / FM changes are visible as a stable shape.
2. **Spectrum + filter curve.** The live spectrum with the instrument's filter response drawn over it from the current cutoff / resonance / type.
3. **Envelope with a playhead.** The amp (and filter) envelope drawn from the params, with a dot riding it on each note, timed to the audio.

Later candidates (not in this slice): a note trail, a sample view with playhead, LFO shape, FX gain reduction, a stereo field view, and a full-screen focused-instrument mode (roadmap: *Visualizer modes*).

## What exists to build on (checked 2026-12-18)

| Source | Where | Notes |
|---|---|---|
| Post-fader analyser | `controls-base.js` `_setupRouting`: `ch.post → this._analyser` | Feeds the strip `<wam-waveform>` (bars / waveform / spectrogram). Post-FX, so delay / reverb smear a scope |
| Pre-FX tap point | `global/channel.js`: `instrument → input → [FxChain] → preFader → fader` | `channel.input` carries the dry instrument. The scope and spectrum views tap here |
| Note events | `Events.NOTE_OUT` (non-bubbling, on the panel), built by `describeTrigger()` in `global/note-event.js` | `{ notes, velocity, duration, accent, time }`; `time` is the AudioContext time the note sounds (scheduled ~100 ms ahead). Fires even while muted / scene-silent / not soloed |
| Param roles | `static PARAMS` + `ROLES` in `global/param-schema.js` | Acid / Mono / Pad all tag `cutoff`, `resonance`, `envAmt`, `attack`, `decay`; Mono / Pad add `sustain`, `release`, `filterType`, `filterAttack…filterRelease` |
| Biquad response math | `fx/fx-eq.js` `computeEqResponseDb` / `biquadCoeffs` | Pure JS (no AudioNode), shelf + peaking only today; the EQ graph in `<wam-fx-unit>` draws from it |
| Shared draw loop | `WebAudioWaveform` static `_active` set + one `requestAnimationFrame` + `IntersectionObserver` | Already skips off-screen canvases |
| Canvas in tests | `tests/setup.js` stubs `HTMLCanvasElement.getContext` with a no-op 2D context | So geometry must be computed in pure functions to be testable |

### Instrument facts that shape the views

- **Acid's envelope is not ADSR.** Filter: `cutoff → peak` linear over `attack`, then exponential back down over `decay`, with `peak = base + base·envMod·4` (×1.5 on accent, capped at 18 kHz). Amp: attack → hold for `0.7 × step` → 50 ms release (`synth-acid.js` `trigger`). Its filter is always `lowpass`, `Q = resonance`. Its effective cutoff also follows the filter LFO (`_effectiveCutoff`).
- **Mono / Pad** use ADSR for amp and a filter ADSR where `envAmt` is in **octaves** (`peak = base · 2^filterEnvAmt`, which can be negative).
- **Acid's note numbers are pre-shift.** The `notes` in NOTE_OUT are the midi passed to `trigger()`; `octaveOffset` and the random `octaveJumpProb` shift happen inside. So the sounding pitch can be 1–3 octaves off the reported note.
- **Web Audio reads lowpass / highpass `Q` in dB** (linear Q = 10^(Q/20)); bandpass / notch read it as linear Q. The drawn curve must apply the same rule, or it won't match what is heard.

## Design

### Element and views

- **`<wam-instrument-scope>`** (`src/web-audio/ui/instrument-scope.js`): one canvas, a row of view chips, and a collapse toggle. It is bound to a Controls panel: `scope.bind(ctrl)`.
- **Views are small objects** (`src/web-audio/ui/scope-views/*.js`):
  ```js
  { id, label, applies(source) → bool, draw(g, source, frame) }
  ```
  The element shows a chip only for views whose `applies()` is true. A drum without `cutoff` gets no filter view, and an instrument without note pitch falls back to the free-running scope.
- **`ScopeSource`** is what views read, built once per panel:
  - `ctx` and `color`.
  - `dryAnalyser`, created lazily on `channel.input` when the band first opens and disconnected while the band is closed.
  - `param(role)` → `{ def, value }`, read from `PARAMS` by role.
  - `notes`, a small ring buffer of recent NOTE_OUT events.
  - `instrument`.
- **All geometry is pure functions** (period search, response curve, envelope polyline, playhead position), and `draw()` only strokes their results. Tests cover the functions, and jsdom's stub canvas stays irrelevant.

### Per-instrument shapes: roles by default, overrides where needed

The same rule as params: declare a fact once, on the headless instrument. The default shape comes from roles; an instrument overrides it only where it differs.

- **`describeEnvelope()`** → `{ amp: Segment[], filter?: Segment[] }`.
  - The default builds ADSR from the `attack / decay / sustain / release` roles, and the filter envelope from `filterAttack…filterRelease`.
  - **Acid overrides** it with attack / hold / 50 ms release for amp and attack / exponential decay for the filter, mirroring `trigger()`.
- **`describeFilter()`** → `{ type, freq, q, peakFreq? }`.
  - The default reads the `filterType` (else `"lowpass"`), `cutoff` and `resonance` roles, plus `envAmt` in octaves for `peakFreq`.
  - **Acid overrides** it with fixed lowpass, `freq = _effectiveCutoff(current step)` and `peakFreq = base + base·envMod·4`.

These live on the instrument (headless), so the external visualizer apps / performance stream could use them later without the UI.

### The three views

1. **Pitch-locked scope** (`scope-views/scope.js`)
   - **Expected period** from the latest note's lowest midi: `sampleRate / f0`.
   - **Search:** autocorrelation is evaluated only near `period · 2^k`, `k ∈ {-3…3}`. That catches Acid's octave shifts and keeps the cost to a few lags rather than a full sweep.
   - **Lock:** pick the best lag, align on a rising zero crossing, and draw 2 cycles scaled to the band width.
   - **Fallbacks.** These cases use a rising-zero-crossing-triggered scope:
     - no recent note
     - a weak correlation (chords on Pad, noise)
     - silence
   - **Tap:** the dry analyser, `fftSize` 4096 so a low bass cycle fits.
2. **Spectrum + filter curve** (`scope-views/spectrum.js`)
   - **Spectrum:** the dry analyser's log-frequency spectrum (20 Hz–20 kHz), as a filled area.
   - **Filter curve:** the response from `describeFilter()` over the same log grid, stroked on top.
   - **Envelope peak:** a dimmer ghost curve at `peakFreq` shows how far the envelope opens.
   - **Math:** extend `fx-eq.js` with RBJ lowpass / highpass / bandpass / notch coefficients (matching the Web Audio Q-in-dB rule) and export a `biquadResponseDb(type, freq, q, freqs, sampleRate)` helper.
   - Drawn at the knob value. Per-note envelope / LFO motion shows in the live spectrum, not the curve.
3. **Envelope with playhead** (`scope-views/envelope.js`)
   - **Lines:** the amp line in the track color, the filter line dimmer (when present). Time scale fits attack + decay + hold + release, with a minimum of about one beat.
   - **Hold:** the latest note's `duration`, else one step.
   - **Playhead:** on NOTE_OUT, store `{ time, duration }`. Each frame, a dot sits at `ctx.currentTime − time`, so it starts when the note is *heard*, not scheduled. Release starts at `time + duration`. Up to 4 dots at once (Pad chords share one), each dropped after its release.

### Placement and lifecycle

- **A full-width band at the top of the Ctrl area**, above the param sections and outside the masonry. It shows only when the panel's Ctrl part is open, about 96 px tall on desktop and 72 px on narrow screens.
- **Chips:** `Scope · Filter · Env`, plus a collapse caret. The last-used view and open / closed state are kept per device (`localStorage`), not in the song.
- **It only draws when it can be seen.** That means all of: expanded, Ctrl open, band open, on screen and the tab visible. It registers on a shared frame loop only in that state.
- **The shared loop moves to `ui/frame-loop.js`.** The rAF set and IntersectionObserver are extracted from `WebAudioWaveform` there, and both elements use it (one rAF for all canvases).
- **Bound through `bind()`** for Acid / Mono / Pad in this slice. Other instruments get it once their shapes are checked.
- **Torn down on `disconnectedCallback`:** the dry analyser disconnects, the NOTE_OUT listener is removed, and the panel unregisters from the loop.

## Steps

- [x] **1. Math helpers.** `biquadResponseDb` for lowpass / highpass / bandpass / notch in `fx/fx-eq.js` (Q-in-dB for LP/HP).
  - Tests: response at the cutoff and resonance peak height, checked against known RBJ values.
- [x] **2. Shape hooks.** Default `describeEnvelope()` / `describeFilter()` from roles (in `instrument-base.js` or `param-schema.js`), plus the Acid overrides.
  - Tests cover each instrument (Acid / Mono / Pad): segments and filter values follow its params, including a negative `envAmt` and Acid's accent-free peak.
- [x] **3. Geometry.**
  - Period search (synthetic sine / saw buffers, with an octave shift, and a chord that should fall back).
  - Envelope polyline and playhead position from `{ currentTime, time, duration }`.
- [~] **4. `ui/frame-loop.js`.** *Partly: the loop exists and the scope uses it; moving `<wam-waveform>` / `<wam-level-meter>` onto it is a follow-up (their tests pin their own pooled rAF).* Extract the shared rAF + visibility from `WebAudioWaveform`, which then uses it with no behavior change.
  - Existing waveform tests stay green.
- [x] **5. `<wam-instrument-scope>`.** Element, chips, collapse, per-device memory, lazy dry analyser, NOTE_OUT ring buffer, and the three views.
  - Tests: chips match `applies()`, nothing registers while collapsed, and teardown disconnects.
- [x] **6. Wire it into Acid / Mono / Pad panels.** Check in the browser with the dev server, desktop and a phone-width viewport:
  - the scope holds still on a held note and on an Acid line with octave jumps
  - the curve moves with Cutoff / Res / Type
  - the dot lines up with what you hear
- [x] **7. Docs.**
  - `docs/FRONTEND.md`: a component row and a section.
  - `.ai/skills/wam-orientation.md`: a where-to-look row.
  - `.ai/skills/wam-add-instrument.md`: a note to check `describeEnvelope` / `describeFilter`.
  - Roadmap row, then `npm run ai-sync`.

## As built (2026-12-19)

- **Files:** `ui/instrument-scope.js` (element), `ui/scope-views/views.js` (the three views), `ui/scope-views/scope-math.js` (period search, zero crossing, log grid, note ages), `ui/frame-loop.js`, `global/instrument-shapes.js` (role defaults + polyline helpers), `biquadResponseDb()` / `filterCoeffs()` in `fx/fx-eq.js`. On by default since 2026-12-20 (`static SCOPE = true` on `WebAudioControlsBase`; the vocoder sets `false`); `WebAudioControlsBase._mountScope()` places it.
- **Shapes:** `describeEnvelope({ duration })` takes the note event's duration; each instrument decides its hold. Overrides: **Acid** (amp hold 0.7·step + 50 ms release via shared `ACID_HOLD` / `ACID_RELEASE` constants that `trigger()` also uses; exponential filter decay; LFO-adjusted cutoff) and **Pad** (found while building: its shared filter rises, decays to `filterSustain` and stays, no filter release). Mono uses the role defaults.
- **Period lock:** candidates near the note's period ×2^k (k = −3…3) must be correlation *peaks*. A short lag on a smooth wave also correlates highly, on the slope down from lag 0, and was picked before this check.
- **Between notes** the Scope holds the last wave whose peak was ≥ 0.02, dimmed and marked "held", instead of a flat line. Sparse patterns are silent much of the time.
- **Wave view (added 2026-12-19 on request):** a fourth view, a scrolling min / max waveform over the last bar with note-start ticks, fed only the new samples each frame (`RollingPeaks`).
- **Browser check** (Chrome, dev server, `breakspace` playing): Acid locked at 65 / 130 / 155 / 259 Hz across its notes, Mono at 86–178 Hz; filter curve and envelope dots line up; no page errors; no sideways overflow at 390 px. **Pad not yet seen in a browser** (no bundled song uses it), and Safari / iOS not checked.

## Out of scope for this slice

- Drums, samplers, FM / granular / modal / westcoast / neuro and the other synths. Each needs its shapes checked; Neuro's Z-plane filter is a worklet with no biquad equivalent.
- Note trail, sample playhead, LFO, FX gain reduction, stereo field, a full-screen mode.
- Sending scope data over the performance stream.
- Changing the channel-strip `<wam-waveform>`.

## Open questions

- **Placement:** decided 2026-12-19 (Justin): the band has its own `Scope` toggle after `Ctrl / FX / Seq` in the strip (nav group widened to 172 px), and sits in its own section **after the sequencer**, so the panel matches the button order. The tap is post-FX by default, with a Pre / Post switch.
- **Default state:** start open or collapsed on first use?
- **Per-note motion in the filter view:** draw the curve at the knob value only (proposed), or animate it with the envelope / LFO? Animating it needs the live cutoff from each voice, which the instruments don't expose today.
- **Next after this slice:** more instruments, or the full-screen focused view?

## 2026-12-20: on for every instrument

`static SCOPE` now defaults to true on `WebAudioControlsBase`, so every instrument gets the band; the vocoder opts out. Scope and Wave apply everywhere. Filter and Env come from param roles, so several are approximations until the instrument describes its real shape (`describeEnvelope()` / `describeFilter()`, as Acid and Pad do): kick / snare / hihat (pitch and noise envelopes), FM (operator envelopes), 808, BlipFX, modal, granular, and the sample players (loop, slicer, video slicer, sampler show Env only). Next: an accuracy pass per instrument, checked in the browser.

## 2026-12-21: only the views that make sense

Decided with Justin: drums (kick, snare, hihat) set `static SCOPE = false` — one-shot hits get little from the band. A Controls class can also list its views with `static SCOPE_VIEWS = [ids]` (null = all that apply); the Loop Player shows only Scope + Wave, since a loop has no per-note envelope or filter. The Sampler and Slicer keep Env (they have real attack / release).
