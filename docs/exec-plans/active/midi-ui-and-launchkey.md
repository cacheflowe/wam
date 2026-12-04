# Plan: MIDI Hardware UI Normalization & Launchkey 2-Mode Redesign

Status: Active (ready for packet execution)
Owner: Justin Gitlin
Created: 2026-12-01

## Goal

1. **Normalize the three MIDI hardware panels** in `.wam-hw-column` (`<wam-hardware-map>`, `<wam-sequencer-overview>`, `<wam-launchkey-map>`) so headers, mode tabs, action chips, sub-headers, device frames, mini-dials, and buttons share one visual language in [`src/web-audio/ui/midi-head.js`](../../../src/web-audio/ui/midi-head.js) (extending what commit `009b8dc` started).
2. **Simplify and fix the Novation Launchkey Mini [MK3] driver & mirror** ([`src/web-audio/midi/launchkey-mini-mk3.js`](../../../src/web-audio/midi/launchkey-mini-mk3.js), [`src/web-audio/midi/launchkey-controller.js`](../../../src/web-audio/midi/launchkey-controller.js), [`src/web-audio/ui/launchkey-map.js`](../../../src/web-audio/ui/launchkey-map.js)):
   - **Two pad modes only (`JAM` and `STEPS`)** — remove `GLOBAL` mode.
   - **Fix hardware Ch 10 Drum-mode pad mapping** (2×4 MPC banks, not linear `36..51`).
   - **Make `STEPS` mode instant and intuitive**: tapping a pad toggles the step immediately on press, while **holding a pad + pressing key(s)** (or latching a step pad on screen) sets `{ active: true, note }` for that step.
   - **Make the 25 keys play live**: whenever no step pad is held/latched, pressing keys plays ("jams") that MIDI pitch immediately on the focused instrument via `focused.playNote(...)`.

---

## Design Decisions & Invariants

| Topic | Rule |
|---|---|
| **Single `MIDIAccess`** | Never call `navigator.requestMIDIAccess()` outside `<wam-midi-input-picker>`. Drivers adopt via `adoptAccess(access)`. |
| **LED rate limiting** | Diff LEDs per `requestAnimationFrame` in `LaunchkeyController.refresh()`; never send MIDI/SysEx synchronously inside an input handler. |
| **Pad modes (`LK_MODES`)** | Drop `GLOBAL` (`LK_MODES.GLOBAL`). Keep `JAM` (`"jam"`) and `STEPS` (`"steps"`), plus the conditional `SLICES` (`"slices"`) mode added by Break Slicer (only included in mode cycling when the focused track is `slicer`). Hardware `Scene Launch` (`CC 104`) and the UI mode segmented control toggle through the active modes. |
| **JAM mode (`"jam"`, default)** | Pads `0..15` focus + trigger `jam()` on tracks, keeping panels collapsed (`keepCollapsed: true`) so LCXL immediately maps its 24 knobs to the tapped instrument. **16-track pinning (already implemented in `_windowInfo()`):** `offset` stays pinned at `0` (pads `1..16` = tracks `1..16`) until `all.length > 16` **and** focus or the Launchpad window passes the 16th track (`reachIdx >= 16`, shifting `offset = Math.min(all.length - 16, reachIdx - 15)`). Preserve this behavior! |
| **STEPS mode (`"steps"`)** | Edits the **focused instrument's currently selected pattern** (`focused.sequencer` / `focused.updateStep`).<br>• **Pad press (`pressPad`)**: adds `idx` to `_heldSteps`, records `wasActive = !!step?.active` in `_pressSnapshot`, and **immediately toggles** the step (`focused.sequencer?.toggleStep(idx)`).<br>• **Hold pad + press key (`_heldSteps.size > 0`)**: writes `{ active: true, note: playedNote, ...(hasAccent ? { accent: velocity >= 0.9 } : {}) }` to every held step via `focused.updateStep(idx, patch)`, marks `_heldStepEdited.add(idx)`, and auditions the note (`focused.playNote(playedNote, { velocity, snapToScale: false })`). On `releasePad`, because `_heldStepEdited.has(idx)` is true, release leaves the step active with the chosen pitch.<br>• **Screen latch (`toggleLatchStep(idx)` via Shift+click or right-click on `<wam-launchkey-map>`)**: sets `_latchedStep = idx` (without toggling off an active step) for one-handed mouse/touch pitch entry; clicking keys sets `{ active: true, note }` on `_latchedStep` and auditions it. Tapping the latched pad normally or switching focus/mode clears `_latchedStep`. |
| **25 Keys when no pad is held/latched** | **Always plays the focused instrument live** (`focused.playNote(playedNote, { velocity, snapToScale: false })`), whether the transport is stopped or playing.<br>• If `recordArmed` is true while the transport is playing (`playingStep >= 0`), also writes `{ active: true, note: playedNote }` into `playingStep`.<br>• Dispatches `Events.MIDI_NOTE` with **`playedLive: true`** so `<wam-tracker>` never double-triggers `playNote()`.<br>• In `<wam-tracker>` (`ui/tracker-view.js`), ignore `Events.MIDI_NOTE` when neither `armed` (`detail.recordArmed \|\| tracker.recordArmed`) nor `.wam-trk-grid` focus (` tracker.contains(document.activeElement)`) is active—so jamming keys in Split view doesn't overwrite Tracker cells by accident. |
| **Standalone Ch 10 Drum Pad Layout** | On physical Launchkey Mini MK3 when pads are in standalone Drum mode (Channel 10, e.g. before DAW mode handshake or after user hits Shift+Pad), notes are laid out in two 4×2 MPC banks:<br>• Top row (`row = 0, col = 0..7`): `[40, 41, 42, 43, 48, 49, 50, 51]`<br>• Bottom row (`row = 1, col = 0..7`): `[36, 37, 38, 39, 44, 45, 46, 47]`<br>`parseLaunchkeyMidiMessage()` must map those exact arrays to `{ kind: "drumPad", row, col, index: row * 8 + col, note, velocity, pressed }`. |
| **Shared MIDI Chrome (`ui/midi-head.js`)** | Rename/extend `midi-head.js` exports (keep `MIDI_HEAD_CSS` and `setMidiStatus` exported so imports stay clean) to define shared classes used across all 3 hardware panels:<br>• `.wam-midi-head` / `.wam-midi-head-title` / `.wam-midi-status` (`Connected ●` when `connected` is true, `Virtual` when disconnected — standardize wording across all 3 panels!)<br>• `.wam-midi-tabs` + `.wam-midi-tab` (`[data-active]` amber `#e6c229` dark text `#111`) for mode switchers (LCXL `Steps / Mixer / Perform`, Launchpad `Steps / Jam`, Launchkey `Jam / Steps`)<br>• `.wam-midi-chip` (`[data-active]`, plus `data-tone="rec" \| "snap"`) for compact header buttons (`▲`/`▼` scroll, `● Rec`, `Scale`, `Oct −/+`)<br>• `.wam-midi-sub` for the secondary context line under `.wam-midi-head` (e.g. LCXL `Knobs → Lead · page 1/2`, Launchkey `Steps (Lead) · Tap toggle · Hold pad + key sets pitch` + `Oct − C3–C5 Oct +`)<br>• `.wam-midi-frame` for the dark rounded hardware chassis (`background: #15151d; border: 1px solid #2a2a3a; border-radius: 8px; padding: 7px 6px;`). |

---

## Work Packets (Ordered, Self-Contained)

Run Vitest from an **uppercase drive path** on Windows (`D:\workspace\wam`, `npm test`). Every packet must leave the full test suite green.

### Packet 1 — Fix Launchkey Ch 10 Drum Pads & Simplify Driver to 2 Modes + Live Keys

**Goal:** Fix the physical Drum-pad note mapping bug, remove `GLOBAL` mode, make `STEPS` pads toggle immediately on press while supporting hold/latch + key pitch assignment, and make the 25 keys always play live on the focused instrument.

**Files to modify:**
- [`src/web-audio/midi/launchkey-mini-mk3.js`](../../../src/web-audio/midi/launchkey-mini-mk3.js)
- [`src/web-audio/midi/launchkey-controller.js`](../../../src/web-audio/midi/launchkey-controller.js)
- [`src/web-audio/ui/tracker-view.js`](../../../src/web-audio/ui/tracker-view.js)

**Exact changes:**
1. **`launchkey-mini-mk3.js`:**
   - Export `DRUM_PADS_TOP = Object.freeze([40, 41, 42, 43, 48, 49, 50, 51])` and `DRUM_PADS_BOTTOM = Object.freeze([36, 37, 38, 39, 44, 45, 46, 47])`.
   - In `parseLaunchkeyMidiMessage(data)`, when `channel === 10`: check `DRUM_PADS_TOP.indexOf(d1)` (`row = 0`) and `DRUM_PADS_BOTTOM.indexOf(d1)` (`row = 1`). When matched, return `{ kind: "drumPad", row, col, index: row * 8 + col, note: d1, velocity: d2 / 127, pressed }`.
2. **`launchkey-controller.js`:**
   - Remove `LK_MODES.GLOBAL`, `GLOBAL_TOP_PADS`, `GLOBAL_BOTTOM_PADS`, and `_runGlobalPad()`. `LK_MODES` has only `JAM: "jam"` and `STEPS: "steps"`; `MODE_ORDER = [LK_MODES.JAM, LK_MODES.STEPS]`.
   - In `_handleMidiPortMessage(data)`: for `msg.kind === "drumPad"`, pass `msg.row, msg.col` directly to `pressPad` / `releasePad`.
   - Update `STEPS` mode pad interaction:
     - `pressPad(row, col)`:
       - If `idx === this._latchedStep`: clear `this._latchedStep = null`, emit/refresh, and return (tap latched pad to unlatch without flipping step state).
       - Clear any *other* `this._latchedStep = null`.
       - `this._heldSteps.add(idx);`
       - Toggle immediately: `this._focusedCtrl()?.sequencer?.toggleStep?.(idx);`
       - Emit state & `requestRefresh()`.
     - `releasePad(row, col)`:
       - Delete `idx` from `_heldSteps` and `_heldStepEdited`. Do **not** toggle on release (already toggled on press, or explicitly written active+pitched while held).
       - Emit state & `requestRefresh()`.
   - Update `_handleNoteInput(rawNote, velocity = 0.85)`:
     - Resolve `focused = this._focusedCtrl()` and `playedNote = this._resolveNote(focused, rawNote)`.
     - **Case A — Step hold or latch (`focused && this._mode === LK_MODES.STEPS && (this._heldSteps.size > 0 || this._latchedStep != null)`):**
       - `targets = this._heldSteps.size > 0 ? [...this._heldSteps] : [this._latchedStep];`
       - Call `this._writeNoteSteps(focused, targets, playedNote, velocity)` (which sets `active: true, note: playedNote`, overriding the initial toggle-off if the pad started active!).
       - Mark `this._heldStepEdited.add(stepIdx)` for held steps.
       - Always audition: `focused.playNote?.(playedNote, { velocity, snapToScale: false })`.
       - Set `consumedByStepHold = true`, `playedLive = true`.
     - **Case B — Normal keyboard play (no step pad held or latched):**
       - If `focused`: always play the note immediately via `focused.playNote?.(playedNote, { velocity, snapToScale: false })` and set `playedLive = true`.
       - If `focused && this._recordArmed && (focused.sequencer?.activeStep ?? -1) >= 0`: write `[playingStep]` via `_writeNoteSteps(...)` and set `recordedLiveStep = true`.
     - Include `playedLive` in the `Events.MIDI_NOTE` detail payload.
   - In `refresh()`: `sceneColor` is `PALETTE.CYAN` for `STEPS` and `PALETTE.GREEN` for `JAM`.
3. **`tracker-view.js` (`_handleMidiNote`):**
   - Check `const armed = !!(detail.recordArmed || this.recordArmed);` and `const gridFocused = this.contains(document.activeElement);`.
   - If `!armed && !gridFocused`, return early (so jamming keys in Split view doesn't write into Tracker cells unless Rec is armed or the user focused the Tracker grid).
   - Change line 522 from `if (playingStep < 0 ...)` to `if (!detail.playedLive && playingStep < 0 ...)` so notes already played live by `LaunchkeyController` never double-trigger audio.

**Tests to update/add (`tests/launchkey-controller.test.js`, `tests/tracker-view.test.js`):**
- Verify `parseLaunchkeyMidiMessage` maps Ch 10 notes `40` → `(row 0, col 0)`, `51` → `(row 0, col 7)`, `36` → `(row 1, col 0)`, `47` → `(row 1, col 7)`.
- Verify `cyclePadMode()` toggles `jam` ↔ `steps` only (2 modes).
- Verify `pressPad` in `STEPS` mode toggles the step immediately on **press** (not release).
- Verify holding an **already-active** step pad (which toggles off on press) + pressing a key restores `active: true` with the new MIDI `note`, and releasing the pad leaves it `active: true` with that `note`.
- Verify pressing a key with no pad held calls `focused.playNote(...)` both when stopped and when playing, without overwriting unselected Tracker cells when `recordArmed` is false and Tracker is unfocused.

---

### Packet 2 — Shared MIDI Chrome Tokens & Normalize All 3 Hardware Panels ✅ (Done)

**Status:** Shipped. `src/web-audio/ui/midi-head.js`, `hardware-map.js`, `sequencer-overview.js`, `launchkey-map.js`, and `launchkey-map-css.js` now share an identical 4-row card layout:
1. `.wam-midi-head` — strictly Title (left) + `● Connected` / `Virtual` pill (right)
2. `.wam-midi-toolbar` — segmented mode toggle tabs (`.wam-midi-tabs`) first, followed by global/device state & nav chips (`.wam-midi-actions`)
3. `.wam-midi-sub` — mode & target info summary (`.wam-midi-info`)
4. `.wam-midi-frame` — hardware chassis (sharing `.wam-midi-8x-grid` and `.wam-midi-knob` dials)

Verified in `tests/compact-ui-layout.test.js`. Note: `<wam-launchkey-map>` conditionally renders `Global` only while `LK_MODES.GLOBAL` exists, so removing `LK_MODES.GLOBAL` in Packet 1 automatically trims the UI tabs to `[Jam | Steps]` (just update `_modeSideBtn` title/hints as needed).

---

### Packet 3 — Sync Reference Docs & Skills

**Goal:** Keep project docs and `.ai/skills/` accurate after the 2-mode Launchkey change and shared MIDI chrome refactor.

**Files to modify:**
- [`docs/references/launchkey-mini-mk3.md`](../../references/launchkey-mini-mk3.md)
- [`.ai/skills/wam-midi-hardware.md`](../../../.ai/skills/wam-midi-hardware.md)
- Run `npm run ai-sync` to propagate `.ai/skills/` to `.claude/`, `.github/`, `.agents/`, `AGENTS.md`, and `CLAUDE.md`.
