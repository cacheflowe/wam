# Plan: Global Toast/Undo Bus & Sequencer Controls Cleanup

Status: Completed (2026-12-02) — Packets 1-4 landed; commit 593e7d74c6
Owner: Justin Gitlin
Created: 2026-12-01

## Status

- **Packet 1 — Global Undo & Toast Bus**: Done (capture-phase listeners, recordAction(), native select/number auto-record, user-gesture selector, value-hud reset guard).
- **Packet 2 — Bridge Preset / Sound Rand / Mutate**: Done (recordAction in controls-factory / preset-panel).
- **Packet 3 — Selected-Pattern-Only Randomize/Evolve & Sequencer Controls Cleanup**: Done (commit 593e7d74c6). Humanize/Generate sections, knob aliasing, setPatternSteps, selected-pattern targeting in evolver/EvolveControls, duplicate rand removal, launchkey/serialization knob-path wiring, docs+sync.
- **Packet 4 — Docs & Skills**: Done (docs/FRONTEND.md, .ai/skills/wam-controls-and-params.md, npm run ai-sync).

Tests passing: sequencer-panel, undo-and-hud, launchkey-mini-mk3, track-name-humanize (25/25).

## Goal

1. **Make `<wam-value-hud>` + `undoHistory` truly global** across practically every interactive control and action in the playground—fixing `stopPropagation()` blind spots (Channel Volume, Pan, Transport BPM/Master Volume), auto-recording native `<select>` and `<input type="number">` controls, and unifying discrete actions (Preset load, Sound Rand/Mutate, Pattern Rand/Evolve/Keep/Return/Clear/Copy, Chain edits, Mute/Solo) onto one shared undo/toast bus.
2. **Clean up and regroup Sequencer controls** in [`SequencerPanel`](../../../src/web-audio/ui/controls/sequencer-panel.js):
   - Convert `Swing%`, `Jitter`, and `Vel±%` from number boxes into **grouped `<wam-knob>` controls** (`Humanize` section).
   - Group **`⚄ Rand`, `✨ Evolve`, `✓ Keep`, `⌂ Return`, and `↶ Undo`** together (`Generate` section), removing any duplicate `.wass-rand-btn` under `<wam-step-seq>`.
   - Enforce **selected-pattern-only** behavior: `Rand`, `Evolve`, `Keep`, and `Return` in the panel must **only modify the currently selected pattern tab (`editedPatternName()`)**, never clobbering a different pattern currently playing in a chain (`A → B → C`).

---

## Root-Cause Findings from Code Audit

1. **Why Channel Volume, Pan, and Transport BPM/Volume never triggered the Toast/Undo:**
   - [`controls-base.js:311,314`](../../../src/web-audio/ui/controls-base.js#L311-L314) (`volume`, `pan`) and [`transport.js:204`](../../../src/web-audio/ui/transport.js#L204) call `e.stopPropagation()` on `knob-input` / `slider-input`.
   - [`undo-recorder.js:241-243`](../../../src/web-audio/global/undo-recorder.js#L241-L243) attaches listeners on `document` in the **bubble** phase (`false`), so stopped events never reach `undo-recorder.js`!
   - **Fix:** Attach `KNOB_INPUT`, `SLIDER_INPUT`, `STEP_CHANGE`, and native `change` listeners in `undo-recorder.js` in the **capture** phase (`true`)—after the control has updated its value and dispatched the event, before ancestor containers call `stopPropagation()`.
2. **Why native `<select>` and `<input type="number">` controls were missed:**
   - [`user-gesture.js:19`](../../../src/web-audio/global/user-gesture.js#L19) only matched `"wam-knob, wam-slider, select, button"` (missing `input[type="number"]`), and `undo-recorder.js` only listened to `KNOB_INPUT` / `SLIDER_INPUT` (so unregistered selects like Transport Root/Scale or Sequencer Speed, and number inputs like Density/Rotate, never fired `KNOB_INPUT`).
3. **Why Undo was split into 4 silos:**
   - `undoHistory` (`global/undo-history.js`), `PresetPanel.history` (`SoundHistory`), `TrackEvolver.history`, and `<wam-tracker>`'s grid history were separate. Bridging `PresetPanel` (Preset change / Sound Rand / Mutate) and `SequencerPanel` / `EvolveControls` onto `recordAction()` gives one unified `Ctrl/Cmd+Z` + HUD experience while keeping local panel `↶` buttons working seamlessly.
4. **Why Chained Patterns got clobbered by Rand/Evolve:**
   - In [`sequencer-panel.js:207-212`](../../../src/web-audio/ui/controls/sequencer-panel.js#L207-L212), `Events.PATTERN_CHANGE` (fired when `swing`/`playEvery`/etc. change) wrongly sets `this.playingPattern = this.editedPatternName()`.
   - In [`evolver.js:149-187`](../../../src/web-audio/global/evolver.js#L149-L187), `evolve()`, `keep()`, and `returnHome()` always target `this.a.playing()` (the **actively-playing** pattern in the chain) instead of accepting `name = editedPatternName()`.
   - Meanwhile, `randomize()` (`playback.js:79`) mutates `this._instrument.steps = steps` directly instead of routing through an explicit `setPatternSteps(editedPatternName(), steps)` method.

---

## Core API Contract: `recordAction()` in `src/web-audio/global/undo-recorder.js`

Add a first-class helper alongside `recordValueChange()` for discrete (non-coalesced) actions:

```js
/**
 * Record an immediate, discrete user action into `undoHistory` and show it in `<wam-value-hud>`.
 * Flushes any open continuous gesture first so ordering stays exact.
 *
 * @param {object} o
 * @param {string} o.label            e.g. "Acid · Pat B Rand" or "Poly · Preset"
 * @param {string} o.display          current state summary shown in HUD, e.g. "Euclid 5/16" or "Warm Pad"
 * @param {string} [o.beforeDisplay]  optional "was …" summary; when provided & different, HUD shows Reset
 * @param {() => void} o.undo         reverts to the pre-action state
 * @param {() => void} o.redo         re-applies the post-action state
 * @param {(action: "undo"|"redo") => boolean} [o.valid]  optional liveness check (e.g. `() => host.isConnected`)
 */
export function recordAction({ label, display, beforeDisplay = null, undo, redo, valid = null })
```

Behavior of `recordAction`:
- No-ops if `undoHistory.suspended` is true or `!undo || !redo`.
- Calls `flushGestures()` first so a half-open knob drag closes before the discrete action lands on the stack.
- Calls `undoHistory.push({ label, undo, redo, valid })`.
- Emits `Events.VALUE_HUD` with `{ key: Symbol-or-unique-string, label, display, startDisplay: beforeDisplay, reset: beforeDisplay != null ? () => undoHistory.undo() : null }` so `<wam-value-hud>` pops up for discrete actions too (`"Kick · Pat A Rand — Euclid 4/16"`, `"Poly · Mutate — Medium"`, `"Kick · Mute — Muted (was On)"`).
- Update `<wam-value-hud>` (`ui/value-hud.js`): only show `_resetBtn` when `changed && typeof s.reset === "function"`.

---

## Work Packets (Ordered, Self-Contained)

Run Vitest from an **uppercase drive path** on Windows (`D:\workspace\wam`, `npm test`). Every packet must leave all tests passing.

### Packet 1 — Global Undo & Toast Bus (`undo-recorder.js`, `user-gesture.js`, `value-hud.js`)

**Goal:** Fix capture-phase event interception so Volume, Pan, and Transport controls appear in the HUD + Undo, auto-record native `<select>` and `<input type="number">` controls, and ship `recordAction()`.

**Files to modify:**
- [`src/web-audio/global/user-gesture.js`](../../../src/web-audio/global/user-gesture.js)
- [`src/web-audio/global/undo-recorder.js`](../../../src/web-audio/global/undo-recorder.js)
- [`src/web-audio/ui/value-hud.js`](../../../src/web-audio/ui/value-hud.js)
- [`src/web-audio/ui/controls-base.js`](../../../src/web-audio/ui/controls-base.js)
- [`src/web-audio/ui/controls-factory.js`](../../../src/web-audio/ui/controls-factory.js)

**Exact changes:**
1. **`user-gesture.js`:**
   - Update `CONTROL_SELECTOR` to `"wam-knob, wam-slider, select, input[type='number'], input[type='range'], button"`.
   - In `snapshotOf(el)`: return `el.value` when `el.tagName === "SELECT"` **or** `(el.tagName === "INPUT" && (el.type === "number" || el.type === "range"))`.
   - In `onFocusIn` / `onChange`: track `engaged` for `SELECT` and number/range `INPUT` elements alike so typing or clicking spinner arrows captures `before` accurately.
2. **`controls-base.js` (`_registerSelect`):**
   - Tag registered schema/custom param selects with `el.dataset.wamParam = param;` so `undo-recorder.js` knows `KNOB_INPUT` already handles them (preventing duplicate entries on `change`).
3. **`undo-recorder.js`:**
   - Export `recordAction(...)` as specified above.
   - Switch `target.addEventListener(Events.KNOB_INPUT, onValueInput, true)`, `SLIDER_INPUT` (`true`), and `STEP_CHANGE` (`true`) to **capture phase** (`true`)—and remove with `true` in `stopFn`!
   - Improve `trackTitle(el)`: if no ancestor has `trackTitle`, check `el.closest("wam-transport")` → `"Master"`, `el.closest("wam-mixer")` → `"Mixer"`, else `null`.
   - Add `onNativeChange(e)` on `target` (`"change"`, capture phase `true`):
     - Ignore if `undoHistory.suspended`, `!el?.tagName`, `el.hasAttribute("data-no-undo")`, `el.hasAttribute("data-wam-param")`, `el.closest(".wam-trk-bar, .wam-curator")`, or `el.classList.contains("wass-note")` / `wass-ratchet` / `wass-cond` / `wass-prob` (step-seq internal inputs already fire `STEP_CHANGE`).
     - Handle `el.tagName === "SELECT"` (unregistered selects: Transport Key/Scale, Sequencer Speed, Loop Player mode/root, etc.) and `el.tagName === "INPUT" && el.type === "number"` (Density, Rotate, Rot.Bars, etc.) using `consumeUserGesture(el)` to read `before = gesture.snap`, formatting `<select>` with selected option text and `<input type="number">` with `String(v)`, and restoring via `el.value = String(v); el.dispatchEvent(new Event("change", { bubbles: true }))`.
4. **`controls-factory.js`:**
   - Refactor channel-strip Mute and Solo undo pushes (added in `f717e00`) to call `recordAction({ label: `${name} · Mute`, display: nowMuted ? "Muted" : "On", beforeDisplay: nowMuted ? "On" : "Muted", undo: ..., redo: ..., valid: () => parentEl.isConnected })` so Mute/Solo also show in `<wam-value-hud>`!
5. **`value-hud.js`:**
   - Guard Reset button visibility with `const canReset = changed && typeof s.reset === "function"; this._resetBtn.hidden = !canReset;`.

**Tests to add (`tests/undo-and-hud.test.js`):**
- Channel-strip `volume` and `pan` drags reach `undoHistory` + `VALUE_HUD` despite `controls-base.js` calling `stopPropagation()`.
- Transport BPM slider and Key/Scale `<select>` changes reach `undoHistory` + `VALUE_HUD` and undo/redo cleanly.
- Unregistered `<input type="number">` (e.g. Sequencer `Density`) records into `undoHistory` + `VALUE_HUD` and undoes cleanly.
- `recordAction()` flushes open gestures, pushes to `undoHistory`, shows HUD, and `Ctrl+Z` / `Ctrl+Shift+Z` undo/redo it.

---

### Packet 2 — Bridge Preset / Sound Rand / Mutate into Global Undo

**Goal:** Make Preset selection, `⚄ Rand` (sound), and `≈ Mutate` push into global `undoHistory` + `<wam-value-hud>` via `recordAction()`, while keeping `PresetPanel`'s `↶`/`↷` buttons working.

**Files to modify:**
- [`src/web-audio/ui/controls/preset-panel.js`](../../../src/web-audio/ui/controls/preset-panel.js)

**Exact changes:**
1. Add `data-no-undo` to `this.select` (since `PresetPanel` will record full param-snapshot undo via `recordAction` when a preset is chosen) and to `this.mutateAmountSelect` (UI preference, not an audio edit).
2. Extract a helper `_captureSnapshot()` returning `{ values: captureValues(inst, schema), preset: this.select?.value ?? "" }` and `_applySnapshot(snap)` that restores `snap.values` (via `_applyValues(snap.values)`), restores `this.select.value = snap.preset`, calls `this._host._syncExtraControls()`, and calls `this._host._emitChange()`.
3. In `select` `"change"`, `stepPreset(dir)`, `randomize()`, and `mutate(amount)`:
   - Capture `before = this._captureSnapshot()` before applying, and `after = this._captureSnapshot()` after applying.
   - Keep `this.history` updated (or delegate `this.undo()` / `this.redo()` to `undoHistory.undo()` / `undoHistory.redo()` while also listening to `Events.UNDO_CHANGE` on `document` to sync `this.undoBtn.disabled = !undoHistory.canUndo` and `this.redoBtn.disabled = !undoHistory.canRedo`!).
   - Call `recordAction({ label: `${this._host.trackTitle} · ${kindLabel}`, display: afterSummary, beforeDisplay: beforeSummary, valid: () => this._host.isConnected, undo: () => this._applySnapshot(before), redo: () => this._applySnapshot(after) })`.
   - Note: Wrap internal `_restoreParam` / `syncSliders` writes so they don't have a user gesture mark (they already don't, so `undo-recorder` won't double-record individual knobs).

**Tests to add (`tests/undo-and-hud.test.js` or `tests/sound-design.test.js`):**
- Calling `ctrl.mutate()`, `ctrl.randomizeSound()`, and `ctrl.stepPreset(1)` each emit `Events.VALUE_HUD` and can be undone/redone via global `undoHistory.undo()` / `redo()`.

---

### Packet 3 — Selected-Pattern-Only Randomize/Evolve & Sequencer Controls Cleanup

**Goal:** Fix the chained-pattern bugs, convert `Swing%` / `Jitter` / `Vel±%` into grouped `<wam-knob>`s, group `Rand / Evolve / Keep / Return / Undo` together, remove duplicate `step-seq` Rand buttons, and wire every pattern/chain action into global Undo + HUD.

**Files to modify:**
- [`src/web-audio/global/evolver.js`](../../../src/web-audio/global/evolver.js)
- [`src/web-audio/ui/controls/evolve.js`](../../../src/web-audio/ui/controls/evolve.js)
- [`src/web-audio/ui/controls/playback.js`](../../../src/web-audio/ui/controls/playback.js)
- [`src/web-audio/ui/controls/sequencer-panel.js`](../../../src/web-audio/ui/controls/sequencer-panel.js)
- [`src/web-audio/ui/controls-base.js`](../../../src/web-audio/ui/controls-base.js)
- [`src/web-audio/ui/controls/serialization.js`](../../../src/web-audio/ui/controls/serialization.js)
- [`src/web-audio/ui/step-seq.js`](../../../src/web-audio/ui/step-seq.js)
- [`src/web-audio/midi/launchkey-controller.js`](../../../src/web-audio/midi/launchkey-controller.js)

**Exact changes:**
1. **Fix `PATTERN_CHANGE` stomping `playingPattern` (`sequencer-panel.js:207-213`):**
   - Replace the `Events.PATTERN_CHANGE` listener body with `this._host._emitChange();` ONLY. Changing `swing` / `playEvery` / `rotationOffset` must never set `this.playingPattern = this.editedPatternName()`.
2. **Selected-pattern targeting in `TrackEvolver` (`global/evolver.js`) & `EvolveControls` (`ui/controls/evolve.js`):**
   - In `TrackEvolver`:
     - `isAway(name = this.a.playing())` already accepts `name`!
     - Update `evolve({ name = null, energy = 0.5, tick } = {})`: resolve `const target = name ?? this.variation?.name ?? this.a.playing(tick);`. If `this.variation?.name === target`, call `this.restore()`. Run the evolution on `target` (`this.home(target)`, `this._setHome(target, steps, ...)`, `this.a.set(target, clone(steps))`).
     - Update `keep({ name = null, reason = "keep" } = {})`: `const target = name ?? this.variation?.name ?? this.a.playing();` If `this.variation?.name === target`, clear `this.variation = null`. Call `this._setHome(target, clone(this.a.get(target)), reason)`.
     - Update `returnHome({ name = null } = {})`: `const target = name ?? this.variation?.name ?? this.a.playing();` If `this.variation?.name === target`, clear `this.variation = null`. Reset home of `target` to `this.original(target)` and `this.a.set(target, ...)`.
     - Note: `vary(...)` (used by background `Conductor`) continues defaulting to `this.a.playing(tick)` untouched!
   - In `EvolveControls` (`ui/controls/evolve.js`):
     - `evolveNow(energy = 0.5, name = this._editedPatternName())`: snapshot `beforeSteps` of `name`, call `const op = this.evolver?.evolve({ name, energy })`, snapshot `afterSteps`, and call `recordAction(...)` (`"${this.trackTitle} · Pat ${name} Evolve"`, display `op`, undo/redo via `_applyPatternSnapshot(name, ...)`).
     - `keepVariation(name = this._editedPatternName())` and `returnHome(name = this._editedPatternName())`: target `name` and record via `recordAction(...)`.
     - In `SequencerPanel._refreshEvolveButtons()`: check `const ed = this.editedPatternName();` so `keepBtn.disabled = !(ev?.variation?.name === ed)` and `homeBtn.disabled = !ev || (!(ev.variation?.name === ed) && !ev.isAway(ed))`. Also refresh when switching pattern tabs in `selectPattern(name)`!
3. **Selected-pattern-only `randomize()` (`ui/controls/playback.js`) + sampler/subclass safety:**
   - Add helper `SequencerPanel.setPatternSteps(name, steps)` that updates `this.patterns[name].steps` (deep copy), refreshes `this.refreshMiniStrip(name)`, and **only if `name === this.editedPatternName()`** updates `this.seq.steps = copy` and `this._host._instrument.steps = copy`. It must **never** touch `this.playingPattern`, `this.chain`, or any other pattern in `this.patterns`!
   - In `Playback.randomize(opts = {})`:
     - Resolve `const targetName = this._seqPanel.editedPatternName();` and `const beforeSteps = (this._seqPanel.patterns?.[targetName]?.steps ?? this._instrument.steps).map((s) => ({ ...s }));`.
     - Generate `steps` + `meta`, call `this._seqPanel.setPatternSteps(targetName, steps)`, notify `evolver?.userEdited(targetName)`, emit `Events.PATTERN_GENERATED`, `_emitChange()`, and call `recordAction({ label: `${this.trackTitle} · Pat ${targetName} Rand`, display: describePattern(meta), valid: () => this.isConnected, undo: () => { this._seqPanel.setPatternSteps(targetName, beforeSteps); this._emitChange(); }, redo: () => { this._seqPanel.setPatternSteps(targetName, steps); this._emitChange(); } })`.
     - Audit subclass `randomize()` overrides (e.g. `sample-player.js`) to ensure pattern randomization on Sample Player also writes through `setPatternSteps(editedPatternName(), ...)` and records undo!
4. **Convert `Swing%`, `Jitter`, `Vel±%` to `<wam-knob>`s & Regroup Sequencer Controls (`sequencer-panel.js`, `controls-base.js`, `serialization.js`, `launchkey-controller.js`):**
   - Remove the secondary `.wass-rand-row` button render in `step-seq.js` when `patternControls` is false (`else if (this._onRandomize)` block at lines 344–353 of `step-seq.js`), eliminating duplicate `⚄ Rand` buttons under step grids across all instruments. (Keep `this.randBtn` in `SequencerPanel`!)
   - In `SequencerPanel.buildSection(seqControls, { onRandomize = null } = {})`, build three clean sibling sections appended into `seqControls` (or inside `.wam-pattern-row` before `Patterns` / `Chain` / `Actions` so masonry/flex packs them cleanly):
     - **`Sequencer` section**: `Speed` (`<select>`), `Density` (`1–16`), `Rotate` (`0–15`), `Rot.Bars` (`1–16`), `Compact` toggle.
     - **`Humanize` section**: 3 `<wam-knob>` elements:
       - `swingKnob`: `label="Swing"`, `param="seqSwing"`, `min="0"`, `max="75"`, `step="1"`, `value="0"` (tooltip: `"Delay off-beat 16th steps by 0–75% of a step (33 = triplet shuffle)."`). Keep `this.swingInput = this.swingKnob` alias so any legacy `.value` readers keep working!
       - `jitterKnob`: `label="Jitter"`, `param="seqJitter"`, `min="0"`, `max="20"`, `step="1"`, `value="0"` (tooltip: `"Humanize timing by ±0–20 ms per hit."`). Alias `this.jitterInput = this.jitterKnob`.
       - `velVarKnob`: `label="Vel±%"`, `param="seqVelVar"`, `min="0"`, `max="20"`, `step="1"`, `value="0"` (tooltip: `"Humanize hit velocity by ±0–20%."`). Alias `this.velVarInput = this.velVarKnob`.
       - Register `seqSwing`, `seqJitter`, `seqVelVar` in `this._host._learnRegistry` so MIDI learn works on them!
       - In `controls-base.js` (`_wireControlInput`), intercept `param === "seqSwing" | "seqJitter" | "seqVelVar"` and route to `this._seqPanel.setHumanizeParam(param, value)` (which calls `this.seq?.setPatternParams({ [mapKey]: Math.round(value) })` and `this._emitChange()`), instead of writing onto `this._instrument`!
     - **`Generate` section** (shown whenever `onRandomize` or `canEvolve` is truthy): a single horizontal button row (`.wam-evolve-row`) containing:
       - `⚄` (`this.randBtn`, `"Randomize selected pattern"`) — if `onRandomize` provided
       - `✨` (`this.evolveBtn`, `"Evolve selected pattern"`) — if `canEvolve`
       - `✓` (`this.keepBtn`, `"Keep variation on selected pattern"`) — if `canEvolve`
       - `⌂` (`this.homeBtn`, `"Return selected pattern to original"`) — if `canEvolve`
       - `↶` (`this.seqUndoBtn`, `"Undo last edit (Ctrl/Cmd+Z)"`, calls `undoHistory.undo()`, synced on `Events.UNDO_CHANGE` via `disabled = !undoHistory.canUndo`)
   - Wire `copyActivePattern()`, `clearActivePattern()`, `duplicateChain()`, `resetChain()`, `_cycleChainEntry()`, chain `+`, and chain `×` in `SequencerPanel` into `recordAction(...)` so every pattern/chain button shows in `<wam-value-hud>` and is undoable!
   - Update `serialization.js` (`fromJSON` lines 120–125) and `launchkey-controller.js` (`_applyGlobalKnob` case `7`) to set `swingKnob.value` (with `markUserGesture` + `KNOB_INPUT` in Launchkey so Knob 8 uses the exact same knob event path!).

**Tests to add/update (`tests/sequencer-panel.test.js` or `tests/pattern-track.test.js`, `tests/evolver.test.js`, `tests/undo-and-hud.test.js`):**
- **Chained-pattern isolation test:** Set up patterns `A` (active step 0) and `B` (active step 4) with chain `[0, 1]` (`A → B`). Advance clock so `playingPattern === "B"`, while keeping selected tab on `"A"` (`selectPattern("A")`). Trigger `ctrl.randomize()` and `ctrl.evolveNow(0.5)`:
  - Assert `patterns.A.steps` changed, **`patterns.B.steps` is 100% unchanged**, and `playingPattern` is still `"B"`.
  - Call `undoHistory.undo()` twice: assert `patterns.A.steps` returns to its exact initial state!
- **Humanize knobs test:** Verify `<wam-knob param="seqSwing">`, `seqJitter`, `seqVelVar` exist in the `Humanize` section, update `seq.getPatternParams()`, serialize/restore via `toJSON()`/`fromJSON()`, and record into `undoHistory` + `VALUE_HUD` when turned.
- **No duplicate Rand button:** Mount `wam-perc-kick-controls` and `wam-synth-acid-controls`; assert `.wass-rand-btn` count is `0` and `SequencerPanel.randBtn` count is `1`.

---

### Packet 4 — Update Docs & Skills

**Goal:** Reflect the unified Undo/HUD architecture and Sequencer Humanize/Generate sections in project docs and agent skills.

**Files to modify:**
- [`docs/FRONTEND.md`](../../FRONTEND.md) (document `recordAction` / `recordValueChange` global HUD+Undo contract and Sequencer sections)
- [`.ai/skills/wam-controls-and-params.md`](../../../.ai/skills/wam-controls-and-params.md) (note automatic capture-phase undo + `data-no-undo` opt-out)
- Run `npm run ai-sync`.
