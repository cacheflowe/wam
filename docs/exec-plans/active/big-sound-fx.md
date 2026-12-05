# Plan: Big Sound FX (Drive, Punch Compressor, Stereo Width, Limiter Drive)

Status: Active (self-contained packets for lesser-agent execution)
Owner: Justin Gitlin
Created: 2026-12-04

## Goal

Give every channel and the Master bus optional "big sound" processing in `FxChain` ([`src/web-audio/fx/fx-chain.js`](../../../src/web-audio/fx/fx-chain.js)) and [`MasterLimiter`](../../../src/web-audio/fx/fx-limiter.js) without cluttering the UI (idle stages stay tucked behind `<wam-fx-unit>` pill tabs):

1. **Packet 1 — Saturator / Drive (`fx-saturator.js`)**: Tape / Tube / Clip waveshaping with pre-drive, auto-makeup gain, tone filter, and parallel `Mix`.
2. **Packet 2 — Punch / Parallel Compressor (`fx-punch.js`)**: Self-compressing dynamics stage (`punch*`) for drum snap, NY parallel crush (`Mix`), and Master bus glue (distinct from sidechain `comp*`).
3. **Packet 3 — Stereo Width & Mono Bass (`fx-width.js`)**: Optional mono-below-crossover sub tightening, Haas micro-delay, and Mid/Side stereo width.
4. **Packet 4 — Master Limiter Drive (`fx-limiter.js` + `transport.js`)**: Clean `0..12 dB` input boost before `MasterLimiter` so users can push mix loudness into the soft-knee ceiling.

*(Companion tone/space packets already specced: [New Effects Batch](new-effects-batch.md) — Packet 1 `3-Band EQ` and Packet 2 `Ping-Pong Delay`.)*

---

## Global Rules & Checklist (Read Before Coding Any Packet)

1. **Read [`.ai/skills/wam-add-effect.md`](../../../.ai/skills/wam-add-effect.md) first.**
2. **Transparent bypass defaults:** `new FxChain(ctx)` with default options **must** leave dry audio untouched (`driveMix = 0`, `punchMix = 0`, `widthAmount = 1`, `widthHaas = 0`, `widthMonoBass = 0`, limiter `drive = 0`). Existing bundled songs and presets must sound identical unless a user/preset engages the stage.
3. **Click-free `AudioParam` updates:** Never assign `.value = x` inside a setter that changes while audio plays. Use `param.setTargetAtTime(val, this.ctx.currentTime, 0.02)` and store a shadow field (`this._mix`, etc.) clamped to `[min, max]` so getters return exact numbers immediately in JS and Vitest.
4. **Routing contract:** Every effect class exposes `get input() { return this._in; }` and `connect(node) { this._out.connect(node.input ?? node); return this; }`. Call `stage?.destroy()` inside `FxChain.destroy()` if the stage allocates resources that need cleanup.
5. **Target serial `FxChain` signal order:**
   ```
   _in → [eq] → filter → drive → punch → delay → chorus → reverb → width → compressor (sidechain) → _out
   ```
   *(If `eq` from `new-effects-batch.md` is not present yet, connect `_in → filter` and splice `drive`, `punch`, `width` into their exact slots around existing stages.)*
6. **Wire every new flat param in 6 places:**
   - Effect class getter / smoothed setter / constructor option
   - `FxChain` constructor option (`options.<flatName> ?? default`) + serial connection
   - `FxChain.set(param, value)` `switch` case
   - `FxChain.toJSON()` flat key (`?? default`)
   - `<wam-fx-unit>` ([`src/web-audio/fx/fx-unit.js`](../../../src/web-audio/fx/fx-unit.js)):
     - Build section with `mkFxSection("<id>", "<Label>")` + `this._addSlider(...)` (every knob needs `tooltip`)
     - **Add `restore("<param>", obj.<param>)`** (plus any `checkbox` / `select` restore) in `fromJSON()`
     - Add `case "<id>":` to `isStageEngaged(id)` so idle stages start hidden and engaged stages auto-open!
   - Update tests:
     - Add non-default values to `SAMPLE_FX` in [`tests/fx-chain.test.js`](../../../tests/fx-chain.test.js)
     - Update the expected idle `[data-fx-stage]` list/count in [`tests/section-masonry.test.js`](../../../tests/section-masonry.test.js) and [`tests/ui-polish-batch.test.js`](../../../tests/ui-polish-batch.test.js) (currently asserting 5 stages — increment by 1 per new stage!)
7. **Windows Vitest rule:** Always run `npm test` from an uppercase `D:\workspace\wam` path, and run `npm run build` after changes. Every Web Audio node used below (`WaveShaperNode`, `DynamicsCompressorNode`, `DelayNode`, `BiquadFilterNode`, `GainNode`, `ChannelSplitterNode`, `ChannelMergerNode`) is already mocked in [`tests/setup.js`](../../../tests/setup.js).

---

## Work Packets (1 Self-Contained Commit per Packet)

### Packet 1 — Saturator / Drive (`src/web-audio/fx/fx-saturator.js`)

**Goal:** Add warm harmonic saturation (`Tape` / `Tube` / `Clip`) with pre-drive gain, automatic level compensation (`1 / Math.sqrt(driveGain)`), a post-shaper tone lowpass, and parallel `Mix` blending.

**Files to create/modify:**
- Create `src/web-audio/fx/fx-saturator.js` (`export default class WebAudioFxSaturator`)
- Modify `src/web-audio/fx/fx-chain.js`
- Modify `src/web-audio/fx/fx-unit.js`
- Modify `tests/fx-chain.test.js`, `tests/section-masonry.test.js`, `tests/ui-polish-batch.test.js`

**Audio graph:**
```
_in ─→ _dryGain ──────────────────────────────────→ _out
    └─→ _preGain → _shaper (4x) → _toneLpf → _compGain → _wetGain → _out
```
- When `mix === 0` (within `<= 0.001`), disconnect `_in` from `_preGain` (lazy connect on `mix > 0`, just like `fx-distortion.js`) so bypassed tracks burn zero oversampling CPU.
- Static `MODES = Object.freeze(["tape", "tube", "clip"])`:
  - `"tape"`: symmetric warm tanh (`Math.tanh(x * k) / Math.tanh(k)` with `k = 1 + amount * 5`).
  - `"tube"`: subtle asymmetric even-harmonic curve (`Math.tanh((x + bias) * k) - Math.tanh(bias * k)` normalized, `bias = 0.12 * amount`).
  - `"clip"`: firmer cubic/hard clip (`Math.max(-1, Math.min(1, x * (1 + amount * 6)))`).
- Pre-build curve in constructor and rebuild lazily via debounced or synchronous helper (`n = 1024`, clamping curve output to `[-1, 1]`).
- Auto-compensation: `preGain = 1 + amount * 3`, `_compGain = 1 / Math.sqrt(preGain)` (smoothed with `setTargetAtTime`).

**Parameters & UI (`mkFxSection("drive", "Drive")` placed after Filter):**

| Flat `FxChain` param | Prop | Min | Max | Step | Default | Scale | UI Label | Tooltip |
|---|---|---|---|---|---|---|---|---|
| `driveMix` | `wet` | `0` | `1` | `0.01` | `0` | linear | `Mix` | Parallel saturation mix (0 = clean bypass, 0.3 = thick glue, 1 = full drive). |
| `driveAmount` | `amount` | `0` | `1` | `0.01` | `0.35` | linear | `Drive` | Harmonic saturation intensity and pre-drive gain. |
| `driveTone` | `tone` | `1200` | `16000` | `10` | `12000` | `"log"` | `Tone` | Post-saturation high-frequency rolloff (tames fizz on harsh synths). |
| `driveMode` | `mode` (enum index `0..2`) | `0` | `2` | `1` | `0` | linear | `Mode` | `0=Tape`, `1=Tube` (asymmetric warmth), `2=Clip` (hard punch). |

**Checklist additions:**
- `isStageEngaged("drive")`: `return (this.chain?.saturator?.wet ?? 0) > 0.001;`
- Tests: add `driveMix: 0.4, driveAmount: 0.6, driveTone: 5500, driveMode: 1` to `SAMPLE_FX`, plus unit tests verifying finite waveshaper curves for all 3 modes and lazy disconnect when `wet === 0`.

---

### Packet 2 — Punch / Parallel Compressor (`src/web-audio/fx/fx-punch.js`)

**Goal:** Add a dedicated self-compressing dynamics stage (`punch*`) before Delay/Reverb so individual channels (drums, bass, breaks) hit harder and `<wam-transport>` gets a Master bus glue compressor for free.

> ⚠️ **Important:** Do **not** name params `comp*` — the sidechain compressor in `FxChain` already owns `compAmount`, `compAttack`, `compRelease`, `compSync`, `compReleaseBeats`, `compThreshold`! Use the **`punch*`** prefix everywhere.

**Files to create/modify:**
- Create `src/web-audio/fx/fx-punch.js` (`export default class WebAudioFxPunch`)
- Modify `src/web-audio/fx/fx-chain.js`
- Modify `src/web-audio/fx/fx-unit.js`
- Modify `tests/fx-chain.test.js`, `tests/section-masonry.test.js`, `tests/ui-polish-batch.test.js`

**Audio graph:**
```
_in ─→ _dryGain (1 - mix) ──────────────────→ _out
    └─→ _comp (DynamicsCompressorNode) → _makeupGain → _wetGain (mix) → _out
```
- `_comp` initial `knee.value = 6`.
- `makeup` stored in `dB` (`0..18`): linear gain `Math.pow(10, makeupDb / 20)` applied via `setTargetAtTime(..., 0.02)`.
- Expose `get reduction()` reading `this._comp.reduction` (number or AudioParam safe helper, same as `MasterLimiter`).

**Parameters & UI (`mkFxSection("punch", "Punch")` placed after Drive / Filter):**

| Flat `FxChain` param | Prop | Min | Max | Step | Default | UI Label | Tooltip |
|---|---|---|---|---|---|---|---|
| `punchMix` | `mix` | `0` | `1` | `0.01` | `0` | `Mix` | Parallel mix (0 = bypass, 0.4 = NY parallel crush, 1 = full compression). |
| `punchThreshold` | `threshold` | `-48` | `0` | `1` | `-18` | `Thresh` | Level in dB where compression starts. |
| `punchRatio` | `ratio` | `1` | `20` | `0.5` | `4` | `Ratio` | Gain reduction ratio (2:1 glue, 4:1 punch, 10:1+ smash). |
| `punchAttack` | `attack` (sec in class, ms in `FxChain`) | `1` | `100` | `1` | `15` | `Attack` | Attack in ms (15–30 ms lets transients snap before clamping). |
| `punchRelease` | `release` (sec in class, ms in `FxChain`) | `20` | `600` | `5` | `120` | `Release` | Recovery time in ms after peaks drop. |
| `punchMakeup` | `makeup` | `0` | `18` | `0.5` | `0` | `Makeup` | Post-compressor gain boost in dB (+0 to +18 dB). |

**Checklist additions:**
- `isStageEngaged("punch")`: `return (this.chain?.punch?.mix ?? 0) > 0.001;`
- Tests: add `punch*` keys to `SAMPLE_FX` and verify clamping (`ratio` in `[1, 20]`, `threshold` in `[-48, 0]`, `makeup` converts dB cleanly).

---

### Packet 3 — Stereo Width & Mono Bass (`src/web-audio/fx/fx-width.js`)

**Goal:** Widen mono synths/drums/breaks without muddying low-end sub frequencies using a pure Web Audio crossover + Haas micro-delay + Mid/Side gain matrix.

**Files to create/modify:**
- Create `src/web-audio/fx/fx-width.js` (`export default class WebAudioFxWidth`)
- Modify `src/web-audio/fx/fx-chain.js`
- Modify `src/web-audio/fx/fx-unit.js`
- Modify `tests/fx-chain.test.js`, `tests/section-masonry.test.js`, `tests/ui-polish-batch.test.js`

**Audio graph:**
- **When `monoBass > 0.5`**: split signal via `_lpL` / `_lpR` (`lowpass` at `monoFreq`) summed equally (`0.5` each) to both L & R of `_out`, plus highpassed highs (`highpass` at `monoFreq`) routed through the Haas + M/S stage. (Or simpler: always maintain the parallel low-sum path + high path when `monoBass` is active, and route full-band directly to Haas + M/S when `monoBass === 0` so transparent bypass matches exact bit-neutral gain!).
- **Haas micro-delay (on R channel only, 0..18 ms)**:
  `splitter → L straight; R → _haasDelay (delayTime = haasMs / 1000) → merger`
- **Mid/Side matrix (`widthAmount = 0..2`, default `1`)**:
  For stereo channels `L`, `R`:
  - `L_out = ((1 + width) / 2) * L + ((1 - width) / 2) * R`
  - `R_out = ((1 - width) / 2) * L + ((1 + width) / 2) * R`
  Check special cases:
  - `width = 1`: `L_out = L`, `R_out = R` (100% transparent!)
  - `width = 0`: `L_out = 0.5 * (L + R)`, `R_out = 0.5 * (L + R)` (true mono sum)
  - `width = 2`: `L_out = 1.5 L - 0.5 R`, `R_out = -0.5 L + 1.5 R` (wide M/S boost)
  Built with 1 `ChannelSplitterNode(2)`, 4 `GainNode`s (`_ll`, `_lr`, `_rl`, `_rr` smoothed via `setTargetAtTime`), and 1 `ChannelMergerNode(2)`.

**Parameters & UI (`mkFxSection("width", "Width")` placed after Reverb, before Sidechain):**

| Flat `FxChain` param | Prop | Min | Max | Step | Default | Scale | UI Label | Tooltip |
|---|---|---|---|---|---|---|---|---|
| `widthAmount` | `width` | `0` | `2` | `0.01` | `1` | linear | `Width` | Stereo spread (0 = mono, 1 = normal, 2 = ultra-wide Mid/Side). |
| `widthHaas` | `haasMs` | `0` | `18` | `0.5` | `0` | linear | `Haas` | Right-channel micro-delay in ms (adds instant width to mono sources). |
| `widthMonoBass` | `monoBass` | `0` | `1` | `1` | `0` | linear | `MonoBass` | `1` sums sub bass below Crossover to mono so kicks/subs stay centered. |
| `widthMonoFreq` | `monoFreq` | `60` | `300` | `5` | `120` | `"log"` | `BassHz` | Crossover frequency below which bass is summed to mono. |

**Checklist additions:**
- `isStageEngaged("width")`:
  ```js
  return (
    Math.abs((this.chain?.width?.width ?? 1) - 1) > 0.01 ||
    (this.chain?.width?.haasMs ?? 0) > 0.1 ||
    (this.chain?.width?.monoBass ?? 0) >= 0.5
  );
  ```
- Tests: add `widthAmount: 1.5, widthHaas: 6, widthMonoBass: 1, widthMonoFreq: 140` to `SAMPLE_FX`, plus unit tests verifying the M/S gains at `width = 0` (`0.5` all), `width = 1` (`1, 0, 0, 1`), and `width = 2` (`1.5, -0.5, -0.5, 1.5`).

---

### Packet 4 — Master Limiter Input Drive (`fx-limiter.js`, `transport.js`, `song-player.js`)

**Goal:** Let users push the whole mix louder into [`MasterLimiter`](../../../src/web-audio/fx/fx-limiter.js)'s `-0.1 dBFS` soft-knee ceiling instead of having a fixed `0 dB` input ceiling.

**Files to modify:**
- [`src/web-audio/fx/fx-limiter.js`](../../../src/web-audio/fx/fx-limiter.js)
- [`src/web-audio/ui/transport.js`](../../../src/web-audio/ui/transport.js)
- [`src/web-audio/global/song-player.js`](../../../src/web-audio/global/song-player.js)
- [`tests/fx-limiter.test.js`](../../../tests/fx-limiter.test.js)

**Exact changes:**
1. **`fx-limiter.js`**:
   - Accept `{ enabled = true, drive = 0 }` in `constructor(ctx, ...)`.
   - Replace plain `this.input` passthrough with `this.input` (`GainNode`) holding smoothed `drive` gain (`Math.pow(10, this._driveDb / 20)` via `setTargetAtTime`), clamped to `[0, 12]` dB (`default = 0`, unity `1.0`).
   - Expose `get drive()` / `set drive(db)` clamped to `[0, 12]`.
2. **`transport.js`**:
   - Add a compact `<wam-knob param="limiterDrive" label="Drive" min="0" max="12" step="0.5" value="0">` next to the `Limit` toggle inside the transport strip (`register` on undo/HUD, call `this._limiter.drive = v`, dim/bypass naturally when `Limit` is off).
   - Persist `limiterDrive` in `transport.toJSON()` (`?? 0`) and restore in `transport.fromJSON()` (default `0` when missing so existing songs stay untouched).
3. **`song-player.js`**:
   - Pass `drive: t.limiterDrive ?? 0` into `new MasterLimiter(ctx, { enabled: t.limiter ?? true, drive: t.limiterDrive ?? 0 })`.
4. **`tests/fx-limiter.test.js`**:
   - Test `drive` clamping (`0..12 dB`), default unity gain (`1`), `transport.toJSON()` / `fromJSON()` round-trip, and `SongPlayer` forwarding `transport.limiterDrive`.
