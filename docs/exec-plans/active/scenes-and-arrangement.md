# Plan: Scenes & Arrangement (Pattern Blocks for Performing and Song Writing)

Status: Step 1 built & committed (2026-12-10), pending Justin's testing; Step 2 next
Owner: Justin Gitlin
Created: 2026-12-10

## Goal

Lay out blocks of patterns across every track, so a song can be **performed** (launch sections live) and **written** (an ordered list of sections that plays to the end). This is the "Song mode / pattern matrix" step of [tracker-mode.md](tracker-mode.md) (option A: keep per-track patterns, add a song-level layer on top) and the roadmap's "Scene / Sequence-Bank combos" item.

## Model

Two layers over the existing per-track patterns + chains:

1. **Scenes (performing).** A scene is one row across all tracks. Each cell, keyed by track `instanceId`:

   | Cell | Meaning |
   |---|---|
   | `{ chain:[…] }` | Play that chain from its top, counted from the scene's launch tick |
   | `{ silent:true }` | Sit out: no new triggers; ringing notes and FX tails finish |
   | `{ hold:true }` / missing | Keep doing whatever the track is doing now |

   Any cell may carry a **sound snapshot** (`params` without volume, `fx` without sidechain source). Launching re-applies it, so knob tweaks made during a scene reset at the next one.

2. **Arrangement (writing).** An ordered list of `{ scene, bars }`; song mode launches each scene when the previous one's bars run out. *(Step 3, not built.)*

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
| Orientation | Time runs down (rows = scenes, columns = tracks), matching the tracker. |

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

### Step 2 — Hardware + polish
- [ ] Launchpad Session view as the scene grid (rows = scenes, side buttons launch, queued blink, current lit).
- [ ] LCXL: repurpose `Pattern A–D` → scene launch, `Keep / Return` → back to the previous scene.
- [ ] Undo for scene edits (add / delete / cell edits / recapture).
- [ ] Bar countdown on a queued scene; current-scene label in the transport.
- [ ] Sync scene launches across Oversite clients (AppStore key, public API only).
- [ ] Decide: should Evolve variations reset at scene launch?

### Step 3 — Arrangement & song mode
- [ ] `arrangement: [{ sceneIndex, bars }]` in song JSON; vertical block list beside the scene grid.
- [ ] Loop vs Song mode; song mode auto-queues the next block; loop a range of blocks.
- [ ] **Record a performance into the arrangement**: log each live launch with its bar count.
- [ ] `SongPlayer` plays song mode headless; listen-only mode plays the whole song ([roadmap](../roadmap.md)).

## Known gaps

- Scene param restores fire at lookahead time (~25–100 ms before the downbeat), so live `AudioParam`s on notes still ringing from the previous scene change slightly early. Fine for now; revisit with sample-accurate envelopes ([tracker-mode.md](tracker-mode.md) Step 5).
- Instruments added on a bar boundary while a scene is active reset their own `origin` to 0 on activation.
- A silent track still shows its playhead moving (only triggers stop).
