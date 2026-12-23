# Plan: New Effects Batch (3-Band EQ, Ping-Pong Delay, Phaser, Tremolo, Auto-Wah)

Status: Completed (all 5 packets shipped; Ping-Pong Delay uses clean on/off toggle button on Delay)
Owner: Justin Gitlin
Created: 2026-12-01

## Goal

Expand `FxChain` ([`src/web-audio/fx/fx-chain.js`](../../../src/web-audio/fx/fx-chain.js)) and `<wam-fx-unit>` ([`src/web-audio/fx/fx-unit.js`](../../../src/web-audio/fx/fx-unit.js)) with the five effects on the [Completed Roadmap](roadmap-completed.md#new-effects):
1. **3-Band Parametric EQ** (`fx-eq.js`) — first in the chain for tone sculpting.
2. **Ping-Pong Stereo Mode** (`fx-delay.js`) — alternating L/R repeats on the existing dub delay (+ click-free BPM ramp).
3. **Stereo Phaser** (`fx-phaser.js`) — 4-stage all-pass notch sweep with feedback and stereo LFO phase spread.
4. **BPM-Synced Stereo Tremolo / Auto-Pan** (`fx-tremolo.js`) — amplitude modulation + stereo panner spread, free Hz or beat-division synced (including squarechopper gate).
5. **Auto-Wah** (`fx-wah.js`) — pure-Web-Audio input envelope follower (`WaveShaper` rectifier + LP smoother) + LFO driving a resonant filter.

Every packet is **100% independent in behavior**, follows [`.ai/skills/wam-add-effect.md`](../../../.ai/skills/wam-add-effect.md), defaults to **strictly transparent bypass** (`0 dB` / `0 wet` / `0 depth` / `0 pingPong`) so existing songs sound identical, and works headlessly in `SongPlayer` and Vitest (`tests/setup.js`).

---

## Global Rules & Invariants (Read Before Coding Any Packet)

1. **Read `.ai/skills/wam-add-effect.md` first.**
2. **Routing contract:** Every effect class exposes `get input()` returning `this._in` and `connect(node) { this._out.connect(node.input ?? node); return this; }`.
3. **Click-free AudioParam updates:** Never assign `.value = x` on live gain, frequency, pan, or delayTime setters. Always use `param.setTargetAtTime(val, this.ctx.currentTime, 0.02)`. Never pass `0` to `exponentialRampToValueAtTime`.
4. **Transparent defaults:** With default constructor options (`new FxChain(ctx)`), every new stage must leave dry audio untouched (`eq*Gain = 0`, `delayPingPong = 0`, `phaserWet = 0`, `tremoloDepth = 0`, `wahWet = 0`).
5. **Target serial signal order in `FxChain`:**
   ```
   _in → eq → wah → filter → phaser → tremolo → delay → chorus → reverb → compressor → _out
   ```
   *(As each packet lands, splice the new stage at its slot in that exact order.)*
6. **Clean teardown (`destroy()`):** Any effect that starts an `OscillatorNode` or `ConstantSourceNode` (Phaser, Tremolo, Wah, Delay) **must** expose `destroy()` that stops/disconnects its internal oscillators, and `FxChain.destroy()` must call `?.destroy()` on it so removing an instrument leaks zero audio nodes.
7. **Every new param must be wired in 5 places:**
   - Effect class getter + smoothed setter + constructor option
   - `FxChain` constructor option (`options.<flatName> ?? default`)
   - `FxChain.set(param, value)` switch case
   - `FxChain.toJSON()` flat key (`?? default`)
   - `<wam-fx-unit>` `_buildUI()` (`this._addSlider(...)` with `tooltip` and `scale: "log"` where appropriate), a collapsible pill + `[data-fx-stage]` section + `isStageEngaged(id)` entry in `fx-unit.js` (so idle stages start hidden and engaged stages auto-open), **AND** `fromJSON()` (`restore("<param>", obj.<param>)` — missing `restore()` is the #1 bug: chain updates, knob stays stuck!).
   - `SAMPLE_FX` in [`tests/fx-chain.test.js`](../../../tests/fx-chain.test.js) (automatically verifies both headless `FxChain` and `<wam-fx-unit>` round-trips!).
8. **Windows Vitest rule:** Always run `npm test` from an uppercase `D:\workspace\wam` path. Every node type needed (`createBiquadFilter`, `createGain`, `createDelay`, `createOscillator`, `createStereoPanner`, `createWaveShaper`, `createChannelSplitter`, `createChannelMerger`, `createConstantSource`) is already mocked in [`tests/setup.js`](../../../tests/setup.js).

---

## Work Packets (Execute in Order, 1 Commit per Packet)

### Packet 1 — 3-Band Parametric EQ (`src/web-audio/fx/fx-eq.js`)

**Goal:** Add a clean, zero-latency 3-band EQ (`lowshelf` → `peaking` → `highshelf`) at the very front of `FxChain` (`_in → eq → ...`).

**Files to create/modify:**
- Create `src/web-audio/fx/fx-eq.js` (`export default class WebAudioFxEq`)
- Modify `src/web-audio/fx/fx-chain.js`
- Modify `src/web-audio/fx/fx-unit.js`
- Modify `tests/fx-chain.test.js`

**Exact specification:**
1. **`WebAudioFxEq` (`fx-eq.js`):**
   - Nodes: `_in` (`GainNode`) → `_low` (`BiquadFilterNode`, `type = "lowshelf"`) → `_mid` (`BiquadFilterNode`, `type = "peaking"`) → `_high` (`BiquadFilterNode`, `type = "highshelf"`) → `_out` (`GainNode`). Keep the 3 native biquads inline permanently (at `0 dB` gain, `lowshelf`/`peaking`/`highshelf` have unity transfer function and never click when crossing `0 dB`).
   - Parameters & ranges:
     | Flat `FxChain` param | `WebAudioFxEq` prop | Min | Max | Step | Default | Scale | UI Label |
     |---|---|---|---|---|---|---|---|
     | `eqLowGain` | `lowGain` | `-15` | `15` | `0.5` | `0` | linear | `Low dB` |
     | `eqLowFreq` | `lowFreq` | `40` | `500` | `1` | `120` | `"log"` | `Low Hz` |
     | `eqMidGain` | `midGain` | `-15` | `15` | `0.5` | `0` | linear | `Mid dB` |
     | `eqMidFreq` | `midFreq` | `250` | `5000` | `1` | `1000` | `"log"` | `Mid Hz` |
     | `eqMidQ` | `midQ` | `0.3` | `8` | `0.1` | `1` | linear | `Mid Q` |
     | `eqHighGain` | `highGain` | `-15` | `15` | `0.5` | `0` | linear | `High dB` |
     | `eqHighFreq` | `highFreq` | `2000` | `16000` | `10` | `6000` | `"log"` | `High Hz` |
   - Store shadow numeric fields (`_lowGain`, `_lowFreq`, etc.) clamped to `[min, max]` so getters always return exact numeric values immediately after `setTargetAtTime(..., ctx.currentTime, 0.02)`.
2. **`FxChain` & `<wam-fx-unit>`:**
   - Instantiate `this.eq = new WebAudioFxEq(ctx, { ... })` and wire `this._in.connect(this.eq.input); this.eq.connect(this.filter.input);`.
   - Add `mkFxSection("EQ", "eq")` **first** in `<wam-fx-unit>._buildUI()` (before `Filter`) and wire `"eq"` into the FX pill bar + `isStageEngaged("eq")` (true when any band gain !== `0`), with clear tooltips on all 7 knobs and `restore(...)` calls in `fromJSON()`.
3. **Tests (`tests/fx-chain.test.js`):**
   - Add all 7 `eq*` keys (non-default values, including negative dB like `eqMidGain: -4.5`) to `SAMPLE_FX`.
   - Add a unit test verifying clamping (`eqLowGain` clamped to `[-15, 15]`) and default `0 dB` neutral state.

---

### Packet 2 — Ping-Pong Stereo Delay + Click-Free BPM Sync (`src/web-audio/fx/fx-delay.js`)

**Goal:** Upgrade `WebAudioFxDelay` with a `pingPong` stereo width control (`0..1`, default `0`) and smooth `delayTime` transitions on `bpm`/`interval` changes (fixing Tech Debt #3).

**Files to modify:**
- `src/web-audio/fx/fx-delay.js`
- `src/web-audio/fx/fx-chain.js`
- `src/web-audio/fx/fx-unit.js`
- `tests/fx-chain.test.js`

**Exact specification:**
1. **`WebAudioFxDelay` (`fx-delay.js`):**
   - Add parameter:
     | Flat `FxChain` param | Prop | Min | Max | Step | Default | UI Label |
     |---|---|---|---|---|---|---|
     | `delayPingPong` | `pingPong` (`0`/`1`) | `0` | `1` | `1` | `0` | `Ping Pong` toggle button |
   - **Audio graph for smooth 0..1 Ping-Pong:**
     - Keep `_delay` (Left / primary delay, max `2.0s`) and add `_delayR = ctx.createDelay(2.0)` (Right / second tap, synced to the exact same delay time + `_lfoGain`!).
     - Add `_panL = ctx.createStereoPanner()` (`pan = -this._pingPong`) and `_panR = ctx.createStereoPanner()` (`pan = +this._pingPong`).
     - Cross-feedback routing when wet is active:
       - `_in` → `_filter` → `_delay` (tap 1, panned `-pingPong` via `_panL` → `_wetGain`)
       - `_delay` → `_fbL` (`feedback`) → `_delayR` (tap 2, panned `+pingPong` via `_panR` → `_pbGain` → `_wetGain`, where `_pbGain` scales smoothly with `pingPong` or `_delayR` feeds `_fbR` (`feedback`) → `_filter` → `_delay`).
       - Specifically, classic true ping-pong loop:
         - `_in` → `_delay` (Tap 1, Left when `pingPong > 0`)
         - `_delay` → `_filter` → `_feedback` → `_delayR` (Tap 2, Right when `pingPong > 0`)
         - `_delayR` → `_feedbackR` (same `feedback` gain) → `_delay`!
         - Wait: if `_delay` → `_delayR` → `_delay`, each side repeats every `2 * delayTime`, while L+R together repeat every `1 * delayTime`! When `pingPong === 0`, `_panL.pan = 0` and `_panR.pan = 0`, so Tap 1 (`1*T`, gain `1`) + Tap 2 (`2*T`, gain `feedback`) + Tap 3 (`3*T`, gain `feedback^2`) is **mathematically identical** to a single feedback delay `_delay` → `_feedback` → `_delay` (as long as `_delay` goes unattenuated to `_panL`, `_delay` → `_filter` → `_feedback` → `_delayR`, `_delayR` goes unattenuated to `_panR`, and `_delayR` → `_filterR` → `_feedbackR` → `_delay`)!!
         - Double-check that math:
           - Input impulse `x` enters `_delay` → exits `_delay` at `t = 1*T` with amplitude `1` (through `_panL`).
           - Passes through `_filter1` + `_feedback1` (gain `fb`) into `_delayR` → exits `_delayR` at `t = 2*T` with amplitude `fb` (through `_panR`).
           - Passes through `_filter2` + `_feedback2` (gain `fb`) back into `_delay` → exits `_delay` at `t = 3*T` with amplitude `fb^2` (through `_panL`)!
           - At `pingPong = 0` (`panL = 0, panR = 0`), the output is impulses at `T, 2T, 3T, 4T...` with amplitudes `1, fb, fb^2, fb^3...` — **100% identical** to the existing mono dub delay, and as `pingPong` moves from `0 → 1`, odd taps pan Left (`-1`) and even taps pan Right (`+1`) with **zero gain jump or phase cancellation**!
   - **Smooth `bpm` / `interval` changes:** In `set bpm(v)` and `set interval(v)`, update both `_delay.delayTime` and `_delayR.delayTime` with `setTargetAtTime(dt, this.ctx.currentTime, 0.02)` (also store `this._currentDelayTime = dt` so `get delayTime()` returns the target immediately).
   - Add `destroy()` stopping `this._lfo` and call `this.delay?.destroy()` in `FxChain.destroy()`.
2. **`FxChain` & `<wam-fx-unit>`:**
   - Wire `delayPingPong` in `FxChain` (`options.delayPingPong ?? 0`, `set()`, `toJSON()`).
   - Add `PingPong` knob to `Delay` section in `<wam-fx-unit>` + `restore("delayPingPong", obj.delayPingPong)`.
3. **Tests (`tests/fx-chain.test.js`):**
   - Add `delayPingPong: 0.85` to `SAMPLE_FX`.
   - Test that changing `fx.bpm` updates both delay lines smoothly and `delayPingPong` updates stereo pan values (`-0.85` / `+0.85`).

---

### Packet 3 — Stereo 4-Stage Phaser (`src/web-audio/fx/fx-phaser.js`)

**Goal:** Add a lush, zero-worklet stereo 4-stage all-pass phaser between `filter` and `delay`.

**Files to create/modify:**
- Create `src/web-audio/fx/fx-phaser.js` (`export default class WebAudioFxPhaser`)
- Modify `src/web-audio/fx/fx-chain.js`
- Modify `src/web-audio/fx/fx-unit.js`
- Modify `tests/fx-chain.test.js`

**Exact specification:**
1. **`WebAudioFxPhaser` (`fx-phaser.js`):**
   - Stereo architecture:
     - Dry path: `_in → _dry (gain = 1) → _out`.
     - Wet path (connected to `_in` only when `wet > 0` to save CPU, just like `fx-delay.js`):
       - Two parallel 4-stage `BiquadFilterNode` (`type = "allpass"`, `Q = 0.7`) chains: Left (`_stagesL[0..3]`, panned `-spread` via `StereoPannerNode`) and Right (`_stagesR[0..3]`, panned `+spread` via `StereoPannerNode`), summed into `_wetGain → _out`.
       - Feedback per side: `_stagesL[3] → _fbL (gain = feedback) → _stagesL[0]` and `_stagesR[3] → _fbR (gain = feedback) → _stagesR[0]` (clamped `0..0.85` for unconditional stability).
       - Staggered all-pass center frequencies around `center` Hz (multipliers `[0.5, 0.85, 1.35, 2.1]` × `center`, clamped `60..16000 Hz`).
       - Single sine LFO (`_lfo`) driving `_lfoGainL` (`+depth * center * 0.8`) into `_stagesL[*].frequency` and `_lfoGainR` (`+depth * center * 0.8 * (1 - 2 * spread)`, so at `spread = 1` Left and Right sweep in opposite stereo phase!).
   - Parameters & ranges:
     | Flat `FxChain` param | Prop | Min | Max | Step | Default | Scale | UI Label |
     |---|---|---|---|---|---|---|---|
     | `phaserWet` | `wet` | `0` | `1` | `0.01` | `0` | linear | `Wet` |
     | `phaserRate` | `rate` | `0.05` | `8` | `0.01` | `0.4` | `"log"` | `Rate` |
     | `phaserDepth` | `depth` | `0` | `1` | `0.01` | `0.7` | linear | `Depth` |
     | `phaserFeedback` | `feedback` | `0` | `0.85` | `0.01` | `0.4` | linear | `Feedbk` |
     | `phaserCenter` | `center` | `200` | `4000` | `1` | `900` | `"log"` | `Center` |
     | `phaserSpread` | `spread` | `0` | `1` | `0.01` | `1` | linear | `Spread` |
   - Implement `destroy()` to stop `_lfo`.
2. **`FxChain` & `<wam-fx-unit>`:**
   - Splice `this.phaser` after `this.filter` (`filter → phaser → delay`), call `this.phaser?.destroy()` in `FxChain.destroy()`, add `mkFxSection("Phaser")` + `restore(...)` lines in `fromJSON()`.
3. **Tests (`tests/fx-chain.test.js`):**
   - Add all 6 `phaser*` keys to `SAMPLE_FX`; test `destroy()` and feedback clamping (`<= 0.85`).

---

### Packet 4 — BPM-Synced Stereo Tremolo / Auto-Pan (`src/web-audio/fx/fx-tremolo.js`)

**Goal:** Add a musical amplitude-modulation + stereo auto-pan effect with free Hz or tempo-synced beat divisions and waveform selection (`sine` / `triangle` / `square` chopper).

**Files to create/modify:**
- Create `src/web-audio/fx/fx-tremolo.js` (`export default class WebAudioFxTremolo`)
- Modify `src/web-audio/fx/fx-chain.js`
- Modify `src/web-audio/fx/fx-unit.js`
- Modify `tests/fx-chain.test.js`

**Exact specification:**
1. **`WebAudioFxTremolo` (`fx-tremolo.js`):**
   - `static SHAPES = ["sine", "triangle", "square"];`
   - `static DIVISIONS = FxChain.RELEASE_DIVISIONS;` (`1/1, 1/2, 1/4, 1/8, 1/8T, 1/16`, `beats: [4, 2, 1, 0.5, 1/3, 0.25]`).
   - Audio graph:
     - `_in` → `_ampGain` (`GainNode`) → `_panner` (`StereoPannerNode`) → `_out`.
     - Amplitude modulation: base `_ampGain.gain` sits at `1 - depth * 0.5`, modulated by `_lfo` → `_ampModGain` (`gain = depth * 0.5 * (1 - spread)`), so gain swings cleanly inside `[1 - depth, 1]` without ever inverting phase or exceeding `1.0`!
     - Stereo auto-pan blend: `_lfo` → `_panModGain` (`gain = depth * spread`) → `_panner.pan`!
       - At `spread = 0`: pure classic amplitude tremolo (`gain` swings `1 - depth .. 1`, `pan = 0`).
       - At `spread = 1`: pure stereo Rhodes/autopan (`pan` swings `-depth .. +depth`, `gain = 1 - depth*0.5` or unity `1`).
       - At `depth = 0` (default): `_ampGain.gain = 1`, `_ampModGain.gain = 0`, `_panModGain.gain = 0`, `_panner.pan = 0` — 100% transparent!
     - Rate computation: when `sync` is true, `freqHz = (bpm / 60) / division.beats`; when `sync` is false, `freqHz = rate`. Update `_lfo.frequency` via `setTargetAtTime(freqHz, t, 0.02)`.
   - Parameters & ranges:
     | Flat `FxChain` param | Prop | Min | Max | Step | Default | Scale | UI Label |
     |---|---|---|---|---|---|---|---|
     | `tremoloDepth` | `depth` | `0` | `1` | `0.01` | `0` | linear | `Depth` |
     | `tremoloRate` | `rate` | `0.2` | `20` | `0.05` | `4` | `"log"` | `Rate` |
     | `tremoloSync` | `sync` (`0`/`1`) | `0` | `1` | `1` | `0` | linear | `Sync` |
     | `tremoloDiv` | `div` (`0..5`) | `0` | `5` | `1` | `3` (`1/8`) | linear | `Div` |
     | `tremoloShape` | `shape` (`0..2`) | `0` | `2` | `1` | `0` (`sine`) | linear | `Shape` |
     | `tremoloSpread` | `spread` | `0` | `1` | `0.01` | `0` | linear | `Pan/Sprd` |
   - Forward `this.tremolo.bpm = v` inside `FxChain`'s `set bpm(v)` and call `this.tremolo?.destroy()` in `FxChain.destroy()`.
2. **`FxChain` & `<wam-fx-unit>`:**
   - Splice `this.tremolo` between `this.phaser` (or `this.filter` if Phaser isn't merged yet) and `this.delay`.
   - Add `mkFxSection("Tremolo")` + `restore(...)` lines in `fromJSON()`. (Also normalize string `tremoloShape` in `FxChain.normalize()` just like `chorusShape`.)
3. **Tests (`tests/fx-chain.test.js`):**
   - Add all 6 `tremolo*` keys to `SAMPLE_FX`.
   - Add a BPM-sync test verifying `tremoloSync: 1, tremoloDiv: 2` (`1/4` = 1 beat) sets LFO rate to `2 Hz` at `120 BPM` and `1 Hz` when `fx.bpm = 60`.

---

### Packet 5 — Envelope-Follower + LFO Auto-Wah (`src/web-audio/fx/fx-wah.js`) & Docs Sync

**Goal:** Add an expressive funk/synth Auto-Wah (audio-rate envelope follower + LFO) after `eq` and update project documentation.

**Files to create/modify:**
- Create `src/web-audio/fx/fx-wah.js` (`export default class WebAudioFxWah`)
- Modify `src/web-audio/fx/fx-chain.js`
- Modify `src/web-audio/fx/fx-unit.js`
- Modify `tests/fx-chain.test.js`
- Modify `docs/BACKEND.md`, `docs/exec-plans/roadmap.md`, `docs/exec-plans/tech-debt-tracker.md`, and run `npm run ai-sync`.

**Exact specification:**
1. **`WebAudioFxWah` (`fx-wah.js`) — Zero-Worklet Audio-Rate Envelope Follower:**
   - Dry/Wet mix: `_in → _dry (1 - wet * 0.7) → _out` and `_in → _wahFilter (peaking or bandpass, type = "bandpass") → _makeupGain (2.2) → _wetGain (wet) → _out` (connect wet + detector branch to `_in` only when `wet > 0` for zero idle CPU).
   - **Audio-rate envelope follower (no worklet, works in jsdom mock too):**
     - `_rectifier = ctx.createWaveShaper()` with a 257-sample `Float32Array` curve `curve[i] = Math.abs((i / 128) - 1)` (full-wave rectification `|x|`).
     - `_smoother = ctx.createBiquadFilter()` (`type = "lowpass"`, `frequency = 18` Hz — smooths `|x|` into a punchy ~9 ms attack/release amplitude envelope!).
     - `_envDepth = ctx.createGain()` (`gain = sensitivity * 3500` Hz) connected straight into `_wahFilter.frequency`!
     - Routing: `_in → _rectifier → _smoother → _envDepth → _wahFilter.frequency`.
   - **LFO blend:** `_lfo` (`sine`, `rate` Hz) → `_lfoDepth` (`gain = lfoAmount * 1200` Hz) → `_wahFilter.frequency`.
   - Parameters & ranges:
     | Flat `FxChain` param | Prop | Min | Max | Step | Default | Scale | UI Label |
     |---|---|---|---|---|---|---|---|
     | `wahWet` | `wet` | `0` | `1` | `0.01` | `0` | linear | `Wet` |
     | `wahBaseFreq` | `baseFreq` | `150` | `1500` | `1` | `320` | `"log"` | `Freq` |
     | `wahSensitivity` | `sensitivity` | `0` | `1` | `0.01` | `0.65` | linear | `Env Sens` |
     | `wahQ` | `q` | `1` | `18` | `0.1` | `6` | linear | `Reso Q` |
     | `wahLfo` | `lfoAmount` | `0` | `1` | `0.01` | `0` | linear | `LFO Amt` |
     | `wahRate` | `rate` | `0.1` | `8` | `0.05` | `1.5` | `"log"` | `LFO Rate` |
   - Implement `destroy()` stopping `_lfo` and call `this.wah?.destroy()` in `FxChain.destroy()`.
2. **`FxChain` & `<wam-fx-unit>`:**
   - Splice `this.wah` right after `this.eq` (`_in → eq → wah → filter → ...`).
   - Add `mkFxSection("Auto-Wah")` + `restore(...)` lines in `fromJSON()`.
3. **Tests & Docs:**
   - Add all 6 `wah*` keys to `SAMPLE_FX` in `tests/fx-chain.test.js`.
   - Update the Effects table in [`docs/BACKEND.md`](../../BACKEND.md), mark Tech Debt #3 resolved in [`docs/exec-plans/tech-debt-tracker.md`](../tech-debt-tracker.md) (once Packet 2's smoothed `delayTime` lands), update [`docs/exec-plans/roadmap.md`](../roadmap.md), and run `npm run ai-sync`.
