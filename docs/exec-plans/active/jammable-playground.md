# Plan: Jammable Playground (Param Schema, Mutate, Preset Store, LCXL Performance Layout)

Status: In progress. The engine work is done; curation and on-device verification remain.
Owner: Justin Gitlin
Created: 2026-11-15 · Trimmed 2026-11-25 (finished-phase detail is in git history)

## Goal

Make the Instrument Playground *the* app in this repo: a jammable loop-writing tool that grows into a performance tool driven from the Launch Control XL. Other apps keep using the engine (important for client work), but product effort centers on the playground.

1. **Hardware you can learn.** The same knob does the same kind of thing on every instrument, faders are always the mixer, and button modes switch between Steps / Mixer / Perform.
2. **Randomize that sounds good, plus Mutate and undo.**
3. **Presets as data,** written back to the repo from the dev server.

## Locked decisions (2026-11-15)

- Faders are always the mixer.
- Curated randomize ranges per param, plus Mutate.
- Knob rows are placed semantically by param `role`, plus button modes.
- Presets live in JSON files.

## Done (where it lives now)

- **Param schema:** `static PARAMS` on instruments (`global/param-schema.js`; how-to in [.ai/skills/wam-controls-and-params.md](../../../.ai/skills/wam-controls-and-params.md)).
  - Migrated: acid, poly, mono, pad, fm, 808, kick, snare, hihat.
  - Enum/bool params in snare, acid, fm, mono, pad and poly: their selects/toggles are generated from the schema and saved automatically.
- **Sound-design engine:** `global/sound-design.js` (randomize, mutate, `SoundHistory` undo/redo), section locks, Mutate Subtle/Medium/Wild.
- **Preset store:** `src/web-audio/presets/*.json`, complete for sound params (tests enforce this). The dev-only `vite-plugins/wam-preset-store.js` writes to the repo, with tag grouping and ◀ ▶ stepping.
- **LCXL performance layout:**
  - Role-based auto-map (`midi/auto-map.js`) and faders → mixer.
  - Steps / Mixer / Perform modes (`midi/performance-surface.js`) and `<wam-hardware-map>`.
  - Documented in [references/launch-control-xl.md](../../references/launch-control-xl.md).
- **Envelope fix** for notes shorter than attack+decay (`scheduleEnvelope`, per-instrument `gate`).

## Remaining

- [ ] **Schema migration:** blipfx (reconcile its procedural `randomize()`), sample player, loop player. Tracked as Phase 2 in [architecture-refactor.md](architecture-refactor.md), together with generating selects/toggles from the schema.
- [ ] **Listening pass on `rand` ranges** for every instrument except acid (approved 2026-11-15).
- [ ] **Level safety:** per-instrument gain trim after randomize. Idea: render a test note in an `OfflineAudioContext` and measure RMS.
- [ ] **On-device verification** (Justin): [testing/lcxl-performance-walkthrough.md](../../testing/lcxl-performance-walkthrough.md). Everything so far was verified with simulated channel-13 MIDI only.
- [ ] **Curation:** per instrument, jam, save keepers, delete weak presets, tag everything. Every instrument should ship ≥ 6 strong presets.

## Open questions

- More than 8 instruments: fader banks via ←/→ in Mixer mode?
- Keep the Device button as play/stop, or make it a shift modifier?
- Pad's default `gate` of 4 steps: confirm by ear. Acid's fixed `hold = 0.7 × step` could become its `gate`.
- Per-step `gate` (ties)? Per-instrument is enough for now.

## Out of scope

- Per-step parameter locks (Elektron p-locks).
- Non-LCXL controller layouts (the role-based map makes them cheap to add later).
