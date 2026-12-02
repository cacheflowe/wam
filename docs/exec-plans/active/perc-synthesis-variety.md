# Plan: Percussion Synthesis & Drum Groove Variety (Kick, Snare, Hi-Hat)

Status: Complete (all 4 packets implemented & verified)
Owner: Justin Gitlin
Created: 2026-12-01

## Goal

Expand the sonic and rhythmic range of the three core drum instruments ([`perc-kick.js`](../../../src/web-audio/instruments/perc-kick.js), [`perc-snare.js`](../../../src/web-audio/instruments/perc-snare.js), [`perc-hihat.js`](../../../src/web-audio/instruments/perc-hihat.js)) and drum pattern generation ([`pattern-gen.js`](../../../src/web-audio/global/pattern-gen.js)) so sound randomization, presets, and pattern generation cover classic 808/909, techno FM, industrial wavefold, rimshots, 12-bit lo-fi percussion, cowbell/ride chimes, and modern drum grooves.

---

## Global Rules & Invariants

1. **Read `.ai/skills/wam-controls-and-params.md` before coding any instrument packet.**
2. **Strict backward compatibility (`legacyDefault`):** Every new parameter added to an existing instrument's `static PARAMS` **must** specify a `legacyDefault` equal to its neutral/v1-equivalent value (`bodyMode: "sine"`, `clickTone: 2400`, `scoop: 0`, `voiceMode: "snare"`, `noiseType: "white"`, `shellRatio: 1.58`, `metalBank: "808"`, `spread: 0`). Existing songs and `tests/legacy-song-compat.test.js` must remain 100% identical.
3. **Complete presets:** Whenever you add a sound param to `static PARAMS`, add that key to **every** existing preset in `src/web-audio/presets/perc-<name>.json` (using `legacyDefault` on `"Default"` so `tests/synth-dsp-snapshot.test.js` stays stable) alongside new showcase presets. `tests/presets.test.js` enforces completeness.
4. **Valid schema tokens:** Every `group` and `role` must exist in `GROUPS` / `ROLES` in [`src/web-audio/global/param-schema.js`](../../../src/web-audio/global/param-schema.js). (`pitch`, `body`, `filter`, `character`; `wave`, `tone`, `body`, `noise`, `detune` are all valid.)
5. **Controls placement:** Place every new param via `mkSlider("<param>")` in `_buildControls()` (and check `_syncExtraControls()` / `_restoreParam()` so enum/numeric controls restore cleanly).
6. **Windows Vitest rule:** Always run `npm test` from an uppercase `D:\workspace\wam` path.

---

## Work Packets (Execute in Order, 1 Commit per Packet)

### Packet 1 — Kick Synthesis Variety (`src/web-audio/instruments/perc-kick.js`)

**Goal:** Add body synthesis modes (`sine`, `triangle`, `fm`, `fold`), tunable beater click frequency, and club mid-scoop EQ without breaking `legacyDefault` or `"Default"` DSP snapshots.

**Files to modify:**
- `src/web-audio/instruments/perc-kick.js`
- `src/web-audio/presets/perc-kick.json`
- `tests/param-schema.test.js` / `tests/presets.test.js` / `tests/legacy-song-compat.test.js` (verify; add unit test in `tests/dsp.test.js` or `tests/sound-design.test.js` if helpful)

**Exact changes:**
1. **`static PARAMS` additions (with `legacyDefault`):**
   - `{ param: "bodyMode", label: "Mode", type: "enum", options: ["sine", "triangle", "fm", "fold"], legacyDefault: "sine", group: "pitch", role: "wave", priority: 2, rand: { weights: [4, 2, 2, 1] }, tooltip: "Body waveform / synthesis character: sine, triangle, FM knock, or wavefolder." }`
   - `{ param: "clickTone", label: "ClickHz", min: 800, max: 9000, step: 10, scale: "log", legacyDefault: 2400, group: "body", role: "tone", priority: 3, rand: { min: 1100, max: 6500 }, tooltip: "Beater click bandpass frequency (low = woody thud, high = 909 plastic snap)." }`
   - `{ param: "scoop", label: "Scoop", min: 0, max: 1, step: 0.01, legacyDefault: 0, group: "filter", role: "body", priority: 3, rand: { min: 0, max: 0.65 }, tooltip: "Mid-scoop cut around 300 Hz for modern club kick clarity." }`
2. **Audio synthesis (`WebAudioPercKick`):**
   - Initialize defaults `this.bodyMode = "sine"; this.clickTone = 2400; this._scoop = 0;` before `this.applyPreset(preset)`.
   - Add an optional peaking filter `_scoopFilter` (`type = "peaking"`, `frequency = 300`, `Q = 1.4`, `gain = -this._scoop * 9`) spliced only when `this._scoop > 0.01` (or kept inline with `gain = 0` when routed through `_syncRouting()`, bypassing cleanly at `scoop === 0`).
   - In `trigger()` (modern path, and honor `bodyMode` / `clickTone` when non-default even if `punch === 0 && body === 0`):
     - `bodyMode === "triangle"`: `osc.type = "triangle"`.
     - `bodyMode === "fm"`: keep `osc.type = "sine"` and add a short FM modulator oscillator (`type = "sine"`, `frequency = startF * 2.2` → `endF * 2.2`, `fmGain` decaying from `startF * 1.4` to `0.001` over `0.018s`) connected to `osc.frequency` for tight rubbery techno/psy knock.
     - `bodyMode === "fold"`: insert a per-voice `WaveShaperNode` (or reusable `_foldNode` with `Math.sin(x * 3.2)` asymmetric fold curve) between `amp` and `dest` for industrial/hard-techno harmonics.
     - Use `this.clickTone ?? 2400` on the beater noise bandpass filter (`clickBpf.frequency.value = this.clickTone ?? 2400`).
3. **Controls & Presets:**
   - Add `mkSlider("bodyMode")` to the `"Pitch"` section, `mkSlider("clickTone")` to `"Body & Grit"`, and `mkSlider("scoop")` to `"Body & Grit"`.
   - Update every preset in `src/web-audio/presets/perc-kick.json` with `bodyMode`, `clickTone`, `scoop` (`"Default"` keeps `"sine"`, `2400`, `0`), and add 3–4 new presets (`"FM Techno"`, `"Industrial Fold"`, `"Club Scooped"`, `"Warm Triangle"`).

---

### Packet 2 — Snare Synthesis Variety (`src/web-audio/instruments/perc-snare.js`)

**Goal:** Expand snare synthesis with `voiceMode` (`snare` | `clap` | `rim` | `fm`), selectable `noiseType` (`white` | `pink` | `lofi` 12-bit), and tunable `shellRatio` (tom-like `1.2` through 909 `1.58` up to piccolo `2.4`).

**Files to modify:**
- `src/web-audio/instruments/perc-snare.js`
- `src/web-audio/presets/perc-snare.json`

**Exact changes:**
1. **`static PARAMS` additions (with `legacyDefault`) & `clapMode` compatibility:**
   - Keep existing `clapMode` working seamlessly for legacy JSONs (`fromJSON` / `SongPlayer`): when `clapMode` is set to `true` via legacy data and `voiceMode` wasn't explicitly set, treat mode as `"clap"`. Keep `clapMode` in `PARAMS` (or sync `clapMode` getter/setter with `voiceMode === "clap"` so presets & old saves stay consistent without breaking `tests/presets.test.js` or `tests/param-schema.test.js`).
   - Add:
     - `{ param: "voiceMode", label: "Mode", type: "enum", options: ["snare", "clap", "rim", "fm"], legacyDefault: "snare", group: "body", role: "body", priority: 2, rand: { weights: [5, 2, 2, 1] }, tooltip: "Percussion voice: layered snare, 909 clap, woody rimshot, or FM electro snare." }`
     - `{ param: "noiseType", label: "Noise", type: "enum", options: ["white", "pink", "lofi"], legacyDefault: "white", group: "character", role: "noise", priority: 3, rand: { weights: [4, 2, 2] }, tooltip: "Noise texture: crisp white, warm pink, or 12-bit sample-and-hold crunch." }`
     - `{ param: "shellRatio", label: "Overtone", min: 1.15, max: 2.6, step: 0.01, legacyDefault: 1.58, group: "body", role: "detune", priority: 3, rand: { min: 1.25, max: 2.2 }, tooltip: "Second shell mode pitch ratio (1.2 = tom body, 1.58 = 909 snare, 2.3 = piccolo)." }`
2. **Audio synthesis (`WebAudioPercSnare`):**
   - Pre-bake three reusable 0.7s buffers in constructor: `_noiseBuffer` (white, existing), `_pinkBuffer` (Paul Kellet pink noise filter), and `_lofiBuffer` (quantized to 12-bit levels and held every 6 samples for crunchy vintage aliasing). Add `_pickNoiseBuffer()` returning the buffer for `this.noiseType`.
   - Replace hardcoded `1.58` on `osc2` with `this.shellRatio ?? 1.58`.
   - Resolve `const mode = this.voiceMode && this.voiceMode !== "snare" ? this.voiceMode : (this.clapMode ? "clap" : "snare");`
   - Implement `"rim"`: fire two short high-Q resonant shell pings (`targetFreq * 2.2`, `targetFreq * 6.8` triangle/sine, ~18 ms decay) + crisp short bandpass click (`2600 Hz`, ~12 ms), skipping long wire buzz tail.
   - Implement `"fm"`: add a short inharmonic FM modulator (`targetFreq * (this.shellRatio ?? 1.58) * 1.16`, decaying over `0.045s`) feeding `osc.frequency` for metallic/electro snare punch.
3. **Controls & Presets:**
   - Place `mkSlider("voiceMode")`, `mkSlider("noiseType")`, and `mkSlider("shellRatio")` via `mkSlider()` in `_buildControls()`.
   - Update every preset in `src/web-audio/presets/perc-snare.json` (preserving `"Default"` with `"snare"`, `"white"`, `1.58`) and add 3–4 new presets (`"Rimshot"`, `"12-Bit Crunch"`, `"FM Electro"`, `"Piccolo"`).

---

### Packet 3 — Hi-Hat Synthesis Variety (`src/web-audio/instruments/perc-hihat.js`)

**Goal:** Add selectable metallic synthesis banks (`808`, `909`, `fm`, `bell`, `lofi`), harmonic ratio `spread`, and velocity-to-tone/decay dynamics.

**Files to modify:**
- `src/web-audio/instruments/perc-hihat.js`
- `src/web-audio/presets/perc-hihat.json`

**Exact changes:**
1. **`static PARAMS` additions (with `legacyDefault`):**
   - `{ param: "metalBank", label: "Circuit", type: "enum", options: ["808", "909", "fm", "bell", "lofi"], legacyDefault: "808", group: "body", role: "wave", priority: 2, rand: { weights: [4, 3, 2, 1, 2] }, tooltip: "Metallic source: 808 6-osc, 909 bright cymbal, FM ring, bell perc, or 12-bit lo-fi." }`
   - `{ param: "spread", label: "Spread", min: 0, max: 1, step: 0.01, legacyDefault: 0, group: "body", role: "detune", priority: 2, rand: { min: 0, max: 0.8 }, tooltip: "Warps metallic oscillator ratios from tight chime to wide trashy wash." }`
2. **Audio synthesis (`WebAudioPercHihat`):**
   - Add `static BANKS = { "808": [1, 1.4471, 1.617, 1.9265, 2.5028, 2.6637], "909": [1, 1.342, 1.618, 2.091, 2.743, 3.317], "bell": [1, 1.504, 2.01, 2.99] }`.
   - Pre-bake `_lofiNoiseBuffer` (12-bit sample-and-hold noise, step size 5) in constructor.
   - Compute warped ratio: when `spread <= 0.001`, use exact `r`; otherwise `1 + (r - 1) * (0.7 + spread * 0.8)`.
   - When `metalBank === "fm"`: build 2 FM pairs (modulator `sine` at `tone * 1.414` and `tone * 2.718` driving carriers at `tone * 2.1` and `tone * 3.4 * (1 + spread * 0.5)`) into `metalFormant`.
   - When `metalBank === "lofi"`: feed `_lofiNoiseBuffer` through a resonant bandpass (`tone * 10`, `Q = 2.2`) into `metalFormant`.
   - In the modern voice path, apply subtle **velocity-to-tone & decay**: scale `hpf.frequency` by `0.78 + velocity * 0.32` (clamped `<= 18000`) and `decay` by `0.78 + velocity * 0.28`, so soft ghost hits naturally sound darker and tighter.
3. **Controls & Presets:**
   - Place `mkSlider("metalBank")` and `mkSlider("spread")` in `_buildControls()`.
   - Update every preset in `src/web-audio/presets/perc-hihat.json` (`"Default"` keeps `"808"`, `0`) and add 3–4 new presets (`"909 Crisp"`, `"FM Ride"`, `"Cowbell Perc"`, `"12-Bit Crunchy"`).

---

### Packet 4 — Drum Sequence Groove Variety (`src/web-audio/global/pattern-gen.js`)

**Goal:** Give `kick`, `snare`, and `hat` pattern generation richer rhythmic archetypes, ghost-hit injection, and multi-bar conditional turnarounds.

**Files to modify:**
- `src/web-audio/global/pattern-gen.js`
- `tests/pattern-gen.test.js`

**Exact changes:**
1. **Add curated rhythm archetypes to `RHYTHMS`:**
   - `breakbeat(o, rng)`: picks from classic funk/breakbeat kick/snare cells (e.g., `[[0, 10], [0, 2, 10], [0, 6, 10, 13], [0, 3, 10, 14]]`).
   - `twoStep(o, rng)`: UK garage / 2-step syncopation (`[[0, 6, 10], [0, 3, 10], [0, 7, 10]]`).
   - `halftime(o, rng)`: heavy step-8 anchor (`[8]` with optional pickup on `6`, `11`, or `15`).
   - `dembow(o, rng)`: dancehall/reggaeton snare syncopation (`[3, 6, 11, 14]` or `[3, 7, 11, 15]`).
   - `rollingHat(o, rng)`: 8ths or 16ths with 1–3 carved gaps (`[2, 6, 10, 14]` / `16ths`) and an `o.accentSteps` hint.
   - `polyHat(o, rng)`: 3-over-4 rotated pulse (`[0, 3, 6, 9, 12, 15]` shifted by `rotation`).
2. **Upgrade `decorate(steps, d, rng)`:**
   - Add `d.ghostAdd` (probability `0..1` to activate 1–2 inactive weak steps with `probability: 0.45..0.65` for real ghost snares/kicks).
   - Add `d.turnaround` (`0..1` chance to add a `"2:2"` or `"4:4"` conditional hit/fill on step `14` or `15`).
   - Allow `d.open` hats to also land on step `14` or `15` (anticipation) occasionally instead of strictly `i % 4 === 2`.
3. **Rebalance `RECIPES.kick`, `RECIPES.snare`, `RECIPES.hat`:**
   - Drop `techno` (kick) and `backbeat` (snare) dominance down to ~20–25% so `breakbeat`, `twoStep`, `halftime`, `dembow`, `clave`, `rollingHat`, `polyHat`, and `euclid` appear regularly on `⚄ Rand`.
   - Enable `conditions: 0.08` on `kick` and `hat`, and `ghostAdd: 0.35` on `snare` / `0.2` on `kick`.
4. **Tests (`tests/pattern-gen.test.js`):**
   - Test every new `RHYTHMS` generator with `seededRng` (verify 16 steps, active counts, determinism).
   - Test `decorate` `ghostAdd` and `turnaround` behaviors.
