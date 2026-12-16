# Plan: Scenes & Arrangement (Pattern Blocks for Performing and Song Writing)

Status: Steps 1–3 built (2026-12-10/11). Step 1 committed and liked; Step 2 (Launchpad) and Step 3 (song mode) are uncommitted and untested on devices / in a browser
Owner: Justin Gitlin
Created: 2026-12-10

## Goal

Lay out blocks of patterns across every track, so a song can be **performed** (launch sections live) and **written** (an ordered list of sections that plays to the end). This is the "Song mode / pattern matrix" step of [tracker-mode.md](tracker-mode.md) (option A: keep per-track patterns, add a song-level layer on top) and the roadmap's "Scene / Sequence-Bank combos" item.

## Model

A single unified **Scenes** list over the existing per-track patterns + chains, played in **Free** mode (performing live) or **Song** mode (ordered sequence):

1. **Scene rows.** Each scene is one row across all tracks, with `name`, bar length (`bars`, default 4), optional pause (`hold`), and per-track cells keyed by `instanceId`:

   | Cell | Meaning |
   |---|---|
   | `{ chain:[…] }` | Play that chain from its top, counted from the scene's launch tick |
   | `{ silent:true }` | Sit out: no new triggers; ringing notes and FX tails finish |
   | `{ hold:true }` / missing | Keep doing whatever the track is doing now |

   Any cell may carry a **sound snapshot** (`params` without volume, `fx` without sidechain source). Launching re-applies it, so knob tweaks made during a scene reset at the next one.

2. **Free vs Song mode.**
   - **Free** plays whatever scene you cue (`▶` or Launchpad) indefinitely until you launch another.
   - **Song** steps through the same scene list top-to-bottom by each row's `bars` (or pauses on `hold` `∞` rows until `⏭ Next`), wrapping with `⟲ Loop` or stopping at the end. Repeating a section is just duplicating a row (`⧉`). Clicking a row while Song plays jumps there on the quantize boundary. *(Step 3, unified Option 1 — built.)*

## Decisions (2026-12-10)

| Question | Decision |
|---|---|
| What does silent do? | Let tails finish; stop triggering new notes. Implemented as `PatternTrack.silent` (steps never fire), not as a mute. |
| Live tweaks vs scenes | Instrument params / FX **can** be tweaked live but reset to the scene's snapshot at the next scene launch. Solo / volume / pan are never part of a scene. |
| Mute at capture | A muted track captures as **silent** (muting is how you take a track out of a section). Its sound snapshot is still saved. |
| Mute at launch (option A, revised 2026-12-10) | Mute follows the scene like params: a cell that **plays unmutes** the track. A silent cell does **not** mute (that would cut its tails, since FX are pre-fader); it stops new triggers and the Mute button shows a dashed "out for this scene" outline. Hold cells leave mute alone. Live mute still works within a scene. |
| Launch quantize | Default **4 bars** (a phrase; also exactly one 64-step pattern, so it lines up with every track length). Selector 1 / 2 / 4 / 8; Shift-click ▶ = next bar. Boundaries are on the global bar grid from Play. |
| Where counting starts | Each launched track counts from the scene's launch tick (`PatternTrack.origin`), so chains, rotation and trig conditions start fresh per section. |
| First scope | Scene grid + Capture first, then Launchpad, then arrangement / song mode. |
| Orientation & single list (2026-12-13) | Unified Option 1 (Elektron / Tracker Song style): one vertical scene table with a `[ Free | Song ]` toggle in a single header. Each row owns `bars` and `hold` (`∞`), duplicates via `⧉`, and drags to reorder — no separate horizontal arrangement strip or lane grid. |
| Hold / Next performing (2026-12-11) | Any row can toggle `hold` (`∞`) to pause advancing in Song mode until **Next** (`⏭ Next` on screen or Launchpad `User`), which launches the next row on the quantize boundary (Shift = next bar). |
| Mute / Free Jam (2026-12-11) | Pressing Mute on a scene-silent track (or hand-launching a pattern) brings that track back in immediately without muting it. A `⏹ Free Jam` button exits scene / song mode and un-silences every track. |
| Mobile layout (2026-12-11) | Below 640px: sticky scene names, icon-only toolbar labels, lanes collapsed by default, and a `✎` edit toggle that hides secondary row tools and exposes `←`/`→` block reorder buttons. |
| 808 Follow + scene-silent (2026-12-12) | Scene-silent tracks still emit `NOTE_OUT` (`silentFire` → `_silentTrigger`) without creating audio voices or `wam-trigger` events, so 808 Follow keeps playing under a scene-silent source while FX tails ring; a scene-silent 808 suppresses its own follow notes. |

## Implementation (Step 1)

- [x] `PatternTrack.origin` / `silent` / `applySceneCell(cell, tick)` ([pattern-track.js](../../../src/web-audio/global/pattern-track.js)). A hand-launched pattern un-silences; `reset()` (Play) returns `origin` to 0 and keeps silence.
- [x] Headless `SceneBank` ([scene-bank.js](../../../src/web-audio/global/scene-bank.js)): scenes, `queue(id, nextTick, {bars})` → `due(tick)`, `launchNow`, `forgetTrack`, song JSON (`state.scenes = { quantizeBars?, list:[{ name, cells }] }`, omitted when empty) with instance-id remap on load.
- [x] Controls: `captureSceneCell()`, `applySceneCell(cell, tick)` (only changed params / FX are re-applied), `sceneSilent` + `data-scene-silent` attribute ([playback.js](../../../src/web-audio/ui/controls/playback.js)).
- [x] `<wam-scene-grid>` ([scene-grid.js](../../../src/web-audio/ui/scene-grid.js)): ▶ launch (blinks while queued), ● Capture, quantize select, cell click-cycle (hold → each pattern → silent; Shift reverses), right-click = capture this track now, per-row recapture / move / delete, double-click rename.
- [x] Playground: `▤ Scenes` view toggle, `launchScene()`, `captureScene()`, due check in the clock handler before steps, Stop cancels a pending launch, save/load + id remap, removing a track drops its cells.
- [x] Tests: [tests/scenes.test.js](../../../tests/scenes.test.js).

## Handoff (for the next agent)

State at 2026-12-10: Step 1 is committed and green (`tests/scenes.test.js`; the 3 failures in `ui-polish-batch` / `compact-ui-layout` predate this work). Not yet tried by Justin in a browser — ask how it felt before building on it.

Read first: [.ai/skills/wam-orientation.md](../../../.ai/skills/wam-orientation.md), then this plan's Model + Decisions. Key code:

| Piece | Where |
|---|---|
| Engine: scene start tick + silence | `PatternTrack.origin` / `silent` / `applySceneCell()` in [pattern-track.js](../../../src/web-audio/global/pattern-track.js) |
| Scene data, quantize, song JSON | [scene-bank.js](../../../src/web-audio/global/scene-bank.js) (headless, no DOM) |
| Per-track capture / apply (sound snapshot, mute rule) | `captureSceneCell()` / `applySceneCell()` / `sceneSilent` in [playback.js](../../../src/web-audio/ui/controls/playback.js) |
| App wiring | `launchScene()`, `_applyScene()`, `captureScene()`, `due()` check in the `clock.onTick` handler, save/load via `_instanceIdRemap()` in [playground.js](../../../src/app/playground.js) |
| UI | [scene-grid.js](../../../src/web-audio/ui/scene-grid.js) (`cellLabel`, `cycleCell` are exported + tested) |

Rules to keep: scenes never touch solo / volume / pan; a silent cell must not mute (tails ring); playing cells unmute; scene param restores go through `_restoreParam` (no undo entries, only changed values); all hardware LED output goes through the batched `MidiOutput` (skill `wam-midi-hardware`); sync traffic only through AppStoreDistributed's public API.

Suggested order for Step 2: Launchpad Session scene grid (also show scene-silent tracks on the mute LEDs) → LCXL `Pattern A–D` / `Keep / Return` → undo for scene edits → queued-scene bar countdown.

## Next steps

### Step 2 — Hardware + polish (built 2026-12-10; hardware paths `[UNVERIFIED]` on real devices)
- [x] Launchpad **SCENES mode** (Keys button toggles; needs ≥1 scene): rows = scenes, columns = tracks, side buttons / pads launch, queued side button blinks, current lit; ▲▼ scroll scenes, ◀▶ tracks. `setScenesProvider()` in [launchpad-sequencer.js](../../../src/web-audio/midi/launchpad-sequencer.js).
- [x] On-screen mirror: the Launchpad overview has a **Scenes** tab (shown when the song has scenes) that paints the driver's own LED frame, launches on click, and scrolls with the same chips. The scene grid (▶ per row, current / queued, countdown) is the full editor.
- [x] **Decision (2026-12-10): scenes are cued from the Launchpad, not the LCXL.** The LCXL scene mapping was tried and removed; PERFORM keeps Pattern A–D.
- [x] Undo for scene edits: `SceneBank.onRecord(before, after)` pushes whole-bank snapshots onto `undoHistory`; `restore()` puts them back (recapture is one edit via `replaceCells`).
- [x] Bar countdown on a queued scene (grid header "launching in N bars"), current / queued scene in the ▤ Scenes chip (`_updateSceneStatus`), and a live `Measure.Beat` + quantize phrase pip meter in both `<wam-transport>` and `<wam-scene-grid>`.
- [x] `SceneBank.previousId` + `launchPreviousScene()`.
- [ ] Sync scene launches across Oversite clients (AppStore key, public API only).
- [ ] Decide: should Evolve variations reset at scene launch?
- [x] Scene-silent tracks on the Launchpad mute LEDs (amber `[64, 30, 0]`, distinct from red mute and gold solo; `isSilenced` dims steps/jam pads; tapping Mute brings the track back in).

### Step 3 — Unified Song mode (Option 1: single scene list)
- [x] `list: [{ name, bars?, hold?, cells }]` (+ `songLoop: false` when off) in song JSON (`SceneBank`, part of undo snapshots). Built 2026-12-13, replaces the earlier two-layer `arrangement` strip.
- [x] Unified `<wam-scene-grid>` header & table: `● Capture`, `[ Free | Song ]` segmented toggle (`.wam-seg`), `⏭ Next` & `⟲ Loop` shown in Song mode, `⏺ Rec`, `Quantize` + live `Bar` phrase pip meter, mobile `✎` edit toggle, `⏹ Free Jam`, and single `.wam-scn-help` legend. Rows have live `.wam-scn-prog` fill + `[data-song-left]` (`2b` / `HOLD` / `NEXT`), `bars` selector, `∞` Hold, `⧉` Duplicate, drag-to-reorder, and `.wam-btn` / `.wam-select` / `[data-tooltip]` styling.
- [x] Song mode: toggling `Song` arms `SceneBank` (starts transport when stopped; next quantize boundary when playing). `SceneBank.songTick(tick)` advances down `this.scenes` by each row's `bars` (or holds on `hold` rows until `⏭ Next` / `songNext()`), wrapping with `⟲ Loop` or stopping at the end. Clicking a row while Song plays queues a jump to that index; Launchpad scene pads jump too; Stop re-arms from the first row. `♪ 2/5` in the Scenes chip.
- [x] Launchpad `User` button (in SCENES mode, or single-unit STEPS while song plays) + `<wam-sequencer-overview>` chip start Song mode or trigger **Next**, lit by state (ready / playing / hold amber / advancing blink).
- [ ] Loop a *range* of rows, per-row repeat counts.
- [x] **Record a performance**: `⏺ Rec` logs every scene launch (the current scene counts as the first row). Stopping (`⏺` again or transport Stop) replaces `scenes` with cloned rows sized to each scene's held bar count in one undo step.
- [ ] `SongPlayer` plays song mode headless; listen-only mode plays the whole song ([roadmap](../roadmap.md)).

## Known gaps

- Scene param restores fire at lookahead time (~25–100 ms before the downbeat), so live `AudioParam`s on notes still ringing from the previous scene change slightly early. Fine for now; revisit with sample-accurate envelopes ([tracker-mode.md](tracker-mode.md) Step 5).
- Instruments added on a bar boundary while a scene is active reset their own `origin` to 0 on activation.
- A silent track still shows its playhead moving (only triggers stop).
