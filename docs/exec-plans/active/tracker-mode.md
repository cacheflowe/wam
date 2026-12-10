# Plan: Tracker Mode — Vertical Pattern Editor, Song Arrangement, Parameter Envelopes

Status: Draft (discussion)
Owner: Justin Gitlin
Created: 2026-11-23

## Goal

Add a **tracker view** (Impulse Tracker / Renoise style: time runs down, tracks are columns, keyboard-first editing) alongside the existing per-instrument panels, and grow it into a way to **write full, linear tracks**, not just loops.

Two payoffs, in order:

1. **A better loop editor now.** One grid showing every instrument's steps side by side, as a second view of the same song data. Useful even if the linear-song features never ship.
2. **Full-song writing later.** Arrangement (order list), longer/variable patterns, note-offs, and parameter envelopes.

## Decisions so far (2026-11-23)

| Question | Decision |
|---|---|
| Purpose | Writing full tracks, while keeping loop-style editing (the tracker grid should improve that too). |
| View vs replacement | The tracker is a **second view** next to the instrument panels, editing the same data. Not a separate mode with its own song format. |
| Automation | **Envelopes are wanted**: parameter changes over time, not just per-step values. |
| Sequencing of work | After architecture-refactor Phase 3 step 2 (`SequencerPanel` with an explicit interface), so the tracker becomes a sibling view instead of more code in `controls-base`. |
| Pattern ownership | **Start with option A** (pattern matrix over per-track patterns); expected to change once we're using it. See [Open question: pattern ownership](#open-question-pattern-ownership). |
| First deliverable | An all-instruments sequence overview in the right column (under the LCXL map) plus Launchpad Mini MK3 support, before the tracker view itself. |

## Mapping tracker concepts onto wam

| Tracker | wam today | Gap |
|---|---|---|
| Channel / Track | Instrument entry (`playground.js` + [registry.js](../../../src/web-audio/instruments/registry.js)) | A **Track** should be the first-class owner of an optional `trackName` (shown alongside instrument type), mixer `Channel`, patterns, and its assigned `Instrument`. Chord instruments (`chordSize`) also need multiple note columns per track (Renoise-style). |
| Pattern (rows) | Per-track A–D, `STEPS = 16` ([pattern-track.js](../../../src/web-audio/global/pattern-track.js)) | Fixed length; `STEPS` appears in ~39 places across `src/web-audio`. |
| Order list | Per-track `chain` | No song-level arrangement; no linear "play to end" mode. |
| Note length / note-off | `gate` param (note length in steps, [instrument-base.js](../../../src/web-audio/global/instrument-base.js)) | Tracker notes sustain until the next event; no per-step length or note-off. |
| `Exx` retrigger | Ratchets | Fine as-is. |
| Note delay / cut | — | Easy: `trigger()` already takes a `time`. |
| Portamento / slide | Acid slide, `glide` params | Needs a per-step slide flag across mono instruments. |
| Effect column / automation | — | `PARAMS` schema ([param-schema.js](../../../src/web-audio/global/param-schema.js)) gives a headless list of every automatable param. |
| Speed / tempo `Fxx` | Global BPM on the clock | Tempo changes mid-song are new; BPM easing is already a "later" item in the refactor plan. |
| Note display `C-4` | Scale-degree storage (refactor Phase 1b, not yet done) | The tracker shows resolved pitches. Out-of-scale entry uses `accidental` or absolute `midi`. Finish degree storage first. |

## Open question: pattern ownership

In a classic tracker, one pattern spans every channel. In wam, every track has its own A–D and its own chain: a song is a set of parallel loops. Options:

**A. Pattern matrix (keep per-track patterns).** Add a song-level order list where each row picks a pattern for each track (`row 3: kick=A, bass=C, pad=—`). Renoise's pattern matrix / M8 song view.
- + No change to the current per-track data; loops keep working exactly as they do.
- + Per-track chains still make sense inside a row (or are ignored in song mode).
- − The tracker grid shows N different patterns at once; "the current pattern" is per column.

**B. Global scenes.** A pattern is a slice of time across all tracks (classic tracker). Per-track A–D become a view of "this track's slice of scene X".
- + Matches tracker mental model exactly; copy/paste of whole sections is natural.
- − Breaks the per-track A–D/chain model, LCXL pattern launch, and Evolve's per-track variations; needs a migration.

**C. Linear timeline per track.** No patterns in song mode: each track is one long row list, and loops are just short songs.
- + Simplest for writing linear music.
- − Loses pattern reuse; huge for long songs; furthest from today.

Leaning: **A**. It keeps everything that works today and adds arrangement on top. Revisit after Step 1–2 when we've used the grid.

## Envelopes

Two related but different features:

1. **Per-step parameter locks** (Elektron style / tracker effect column). A step sets `param = value` for that note. Stepwise, simple, works with fire-and-forget voices because the value is applied at trigger time.
2. **Automation envelopes.** A breakpoint curve for one param across a pattern or song section, drawn as a lane next to the track column (Renoise automation, DAW lanes). Interpolated between points.

Design constraints to resolve:

- **Event-driven control.** [event-driven-control.md](../../design-docs/event-driven-control.md) says param changes go through the control element. Envelopes must also run headless (`SongPlayer`), so the engine needs a first-class param-set path, with the knob reflecting the engine during playback. This changes that design doc; write the new rule before building.
- **Sample-accurate vs per-step.** Some params map to live `AudioParam`s that could take `linearRampToValueAtTime`; others are only read at trigger time. Which params are which per instrument is `[UNVERIFIED]`: audit the instruments before choosing. Likely: sample envelopes at step resolution (or ratchet sub-steps) for everything, ramp `AudioParam`s where available.
- **Interaction with knobs, LFOs and Evolve.** Who wins when an envelope and a hand on a knob both move cutoff? Probably: envelope sets a base value, a touched knob overrides until release (or until the next pattern), like DAW "touch" automation.
- **Storage.** Envelopes live with the pattern (option A: per track per pattern) and reference params by schema name, so presets and instrument changes don't silently break them.

## Phases

### Step 0 — Sequence overview + Launchpad (2026-11-23)
- [x] `<wam-sequencer-overview>` ([ui/sequencer-overview.js](../../../src/web-audio/ui/sequencer-overview.js)): every step-sequenced instrument's 16 steps, one row each, playhead, click to toggle / focus / mute. Always in the right column (`.wam-side-column`, under the transport and LCXL map) on wide screens; MIDI drawer on narrow ones.
- [x] Launchpad Mini MK3 ([midi/launchpad-sequencer.js](../../../src/web-audio/midi/launchpad-sequencer.js), [reference](../../references/launchpad-mini-mk3.md)): 4 instruments × 2 rows, ▲▼ scroll one / ◀▶ a page, side buttons focus + mute, Session = play/stop, track-colored RGB LEDs, window follows focus. 15 tests.
- [x] Public Controls getters `color`, `trackTitle`, `focused`.
- [x] Launchpad mute button: tap = mute, hold = momentary solo (Controls `soloed` / `setSoloed` / `toggleSolo`).
- [x] Jam mode (Launchpad Drums button + overview tab): 2×2 pad per instrument, flashes when it plays; plays immediately while stopped.
- [x] `<wam-instrument-minimap>`: sticky vertical map of the instrument list right of the panels (focus highlight, on-screen bracket, activity dots, click to jump). *(Follow-up on [../roadmap.md](../roadmap.md): fold into `<wam-sequencer-overview>` so there isn't a redundant vertical map next to the right-column grid.)*
- [x] Optional per-track `trackName` (track owns instrument + custom label; shared across channel strip, sequencer overview, routing pickers, hardware map, mixer, and tracker column headers).
- [ ] Hardware walkthrough on a real device (port names, programmer-mode switch, colors).

### Step 1 — Read-only tracker view
- [x] `<wam-tracker>` component ([ui/tracker-view.js](../../../src/web-audio/ui/tracker-view.js)): columns = tracks (instrument color header + `trackName` + M/S + A–D pattern tabs), rows = steps `00..15`, playhead follows live `step-active`.
- [x] Cell columns per track: note (resolved pitch `C-3` / `HIT`), accent (`!`), probability (`%`), ratchet (`2x/3x`), condition.
- [x] Shows the pattern currently edited & playing per track (option A).
- [x] Toggle between `🎛 Rack`, `▦ Tracker`, and `◫ Split` in the playground; all reflect the same data.

### Step 2 — Editing Fluency & MIDI Recording
- [x] Cursor + keyboard nav; QWERTY piano note entry (`Z–M` / `Q–U`) with octave selection; `[`/`]` scale pitch transpose; `A` accent, `R` ratchet, `P` probability, `Enter` toggle, `Del` clear; edit step jump (`+0/+1/+2/+4`).
- [x] Block selection (`Shift+Arrows`), Copy/Paste (`Ctrl/Cmd+C`/`V`), Transpose selection (`Alt+↑↓`), and 40-step Undo/Redo (`Ctrl/Cmd+Z`/`Y`).
- [x] Record mode (`● Rec` + Launchkey Mini MK3): live MIDI note playing + step/real-time note entry into the cursor column or active playhead step (`Events.MIDI_NOTE`).
- [x] Edits go through `SequencerPanel` / `WebAudioStepSeq.updateStep()` APIs (no private reach-ins); grid and tracker stay in sync.
- [ ] Value interpolation across a selection (linear ramps for probability/velocity/locks) and expandable multi-column chord view (Poly/Pad).

### Step 3 — Expressive Tracker Engine & Song Performance (song format v2)
- [x] *(Done 2026-12-08: Length select, bar-paged grid + Follow, page-aware hardware, tracker rows; see "Pattern length" in [docs/FRONTEND.md](../../FRONTEND.md))* Variable pattern length (16/32/64) **per instrument** (decided 2026-12-08: no mixed lengths within one chain, so chain/cycle math stays uniform); remove the `STEPS = 16` assumption from engine and UI. Known 16-step assumptions: `pattern-track.js` cycle/rotation, `pattern-gen.js` OPS + `STEP_WEIGHTS`, tracker rows, mini pattern strips, Launchpad / LCXL / Launchkey step pages. UI idea: one bar of 16 at a time with bar tabs (keeps phones at 2 rows), hardware follows the playing bar.
- [ ] Per-step note length and explicit note-off (`===`); column lookahead so "sustain until next event" stays compatible with [fire-and-forget voices](../../DESIGN.md#4-fire-and-forget-voices).
- [ ] Note delay (`DLY`), note cut (`CUT`), per-step mono slide (`SLD`), and per-step FX parameter locks on any `PARAMS` control (e.g. `CUT 75`).
- [ ] Multiple note columns per track for chord instruments (`chordSize`).
- [ ] Live-performance Tracker tools: bar-quantized Pattern/Row Jump, **Follow Playhead** lock toggle (edit future bars while current loops), and instant **Clone & Branch** while performing.

### Step 4 — Song mode

*Now planned in [scenes-and-arrangement.md](scenes-and-arrangement.md) (option A: scenes over per-track patterns, then an arrangement of scenes). Step 1 (scene launcher) built 2026-12-10.*

- [ ] Order list / pattern matrix (per the pattern-ownership decision).
- [ ] Loop mode vs song mode (play to end, loop a range of rows).
- [ ] Jump / break / tempo commands; tempo changes on the global clock.
- [ ] `SongPlayer` plays song mode headless.

### Step 5 — Automation envelopes
- [ ] Envelope lanes in the tracker (envelope part 2), constrained by the decisions above.
- [ ] Update event-driven-control design doc with the engine param-set rule.

### Maybe later
- `.mod` / `.it` import onto `sample-player` (substantial; its own plan).
- Text export of a pattern (readable, diffable, easy for generators to emit).

## Dependencies

- architecture-refactor Phase 3 step 2 (`SequencerPanel`): before Step 1.
- architecture-refactor Phase 1b scale-degree storage: before Step 2 note entry.
- architecture-refactor Phase 4 (public APIs): before Step 2 editing.

## Out of scope (for now)

- Replacing the instrument panels or the 16-step grid.
- Sample editor / instrument editor inside the tracker.
