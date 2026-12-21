# Plan: Auto-Arrange (Randomized Song From the Current Loops)

Status: Built (2026-12-17), pending Justin's testing in a browser. Tests green (`tests/auto-arrange.test.js`)
Owner: Justin Gitlin
Created: 2026-12-16

## Goal

Set up loops on your instruments, press **Auto**, and the playground brings tracks in and out on phrase boundaries, so the loop sounds like a song where parts come and go. Drums mostly stay; everything else comes and goes more freely.

This is separate from [scenes-and-arrangement.md](scenes-and-arrangement.md): no scenes are needed. Auto works on **every instrument in the song**, each playing whatever pattern or chain it has now. It reuses only the engine's "sit out" mechanism (`PatternTrack.silent`) that scenes introduced.

## Model (proposed)

- **A screen-only mode: one `Auto` toggle** at playground level (transport area), with no hardware mapping. It has its own phrase interval: 4 bars by default, with 2 / 4 / 8 / 16 options. On every boundary of the global bar grid it rolls a new **in / out set** over all tracks.
- **In / out = silent / playing**, set through `Playback.setSceneSilent()`. Tails and FX ring out, new triggers stop, and no mute is used, so solo / mute / volume / pan stay the user's. Each track keeps the chain it is playing; Auto never changes patterns.
- **Per-role "stay in" weights**, from `patternRole ?? PATTERN_ROLE` (the Sampler's dynamic role included):

  | Group | Roles | Default behaviour |
  |---|---|---|
  | Anchor drums | `kick` | In ~90% of phrases. It can drop, but rarely: only for an occasional breakdown on a 16-bar boundary, and back in within 1–2 phrases |
  | Drums | `snare`, `hat`, `slicer` | In ~75%; flips correlated with the kick (breakdowns take them out together) |
  | Bass | `bass` | In ~65% |
  | Melodic | `keys`, `lead`, `pad` | In ~50%, each rolled independently |
  | Texture | `fx` | In ~35% |
  | No role | anything else | ~50% |

- **Musical guard rails**, so it feels arranged rather than flickering:
  - **Min dwell:** a track stays in or out for at least 2 phrases.
  - **Max flips per boundary:** about 1–2 tracks change at once. Bigger changes (breakdown, full drop) happen only on 16-bar boundaries.
  - **Floor / ceiling:** at least 2 tracks are always playing, and at least 1 track is out so the full mix is saved for drops (skipped when there are ≤3 tracks).
  - **Energy curve (optional):** a slow random walk or sine over 32–64 bars biases how many tracks are in, giving build → peak → breakdown → rebuild.
- **No per-track pins or overrides.** Every track is in play; behaviour comes only from role weights and the guard rails. To keep a track out, mute it: mute stays the user's and Auto never touches it.
- **Seeded RNG:** the seed is shown and can be rerolled, so a good run can be played again.
- **Countdown hint:** a track about to come in or drop out shows it on the phrase before (the strip edge blinks), which helps when performing.

## Interaction with other features

- **Scenes / Song mode:** turning Auto on leaves scene / song mode (like `⏹ Free Jam`). Launching a scene or starting Song mode turns Auto off. Only one system owns `silent` at a time.
- **Turning Auto off** un-silences every track (same as Free Jam).
- **Stop / Play:** Stop keeps Auto armed; Play restarts the phrase counter from bar 1 with every track in.
- **Adding / removing a track** while Auto runs: a new track joins as "in" with fresh dwell; a removed track drops out of the state.
- **Hand overrides:** pressing Mute or launching a pattern does not pin anything. A hand-launched pattern brings a silent track back in (existing `PatternTrack` behaviour), and Auto counts that as a fresh "in" with new dwell.
- **Optional, later: Bake to scenes.** Each rolled set could be logged as a scene row, turning a good random run into an editable Song arrangement. This is the only link to the scenes feature.

## Code shape

- [x] Headless pure function, `src/web-audio/global/auto-arrange.js`: `nextInSet({ tracks: [{ id, role, inFor, outFor }], prev, phrase, opts, rng }) → Set<id>` and a small `AutoArranger` class holding state (seed, dwell counters, energy phase) and `due(tick)` / `step(tick)`. No DOM.
- [x] Playground: call the arranger from the `clock.onTick` handler on the phrase boundary, before steps (same spot as the scene `due()` check), and apply through `setSceneSilent()`. Handle mutual exclusion with `SceneBank`.
- [x] Persistence: `state.autoArrange = { on?, bars?, seed?, energy? }` in song JSON (omitted when default). No per-track data, so no instance-id remap.
- [x] UI (screen only): an `Auto` toggle plus a settings popover (interval, density, energy curve, reroll seed).
- [x] Tests (`tests/auto-arrange.test.js`): role weights bias outcomes over many seeds, dwell respected, flip limit, floor / ceiling, kick drops are rare and short, drum correlation, same seed → same sequence, mutual exclusion with scenes.
- [x] Docs: orientation skill (where to look).

## Decisions (2026-12-17)

| Question | Decision |
|---|---|
| Which tracks? | Every instrument in the song, independent of scenes |
| Can the kick drop? | Yes, but rarely (occasional short breakdowns) |
| Per-track pins? | No. Role weights and guard rails only; mute stays the user's |
| Hardware? | None. Auto is a special screen-only mode |

## As built (2026-12-17)

- **UI:** an `Auto` toggle in the view bar's Song group (back from the toolbar's Perform group 2026-12-21) (shows `· in/total` while on); while on, its settings show as a full-width panel under the view bar (accent border, flashes on open): Every 2 / 4 / 8 / 16 bars, Density slider, Energy curve, Seed + `🎲 Reroll`.
- **Timing:** the next phrase is planned at the start of the phrase's last bar, so tracks about to come in (green) or drop out (amber) blink on their left edge (`[data-auto-next]`); the plan is applied on the boundary.
- **Applying:** `setSceneSilent(on, { quiet: true })`, which doesn't fire a change event, so Auto never marks the song "(edited)" or triggers autosave.
- **Mute:** pressing Mute on a track Auto has out brings it back in (existing scene-silent behaviour); press again to mute and keep it out.
- **Breakdown floor:** if a breakdown leaves fewer than 2 tracks, non-drum tracks are brought back first, so a breakdown never brings the snare back without the kick.

## Open questions

- [ ] Tune the default weights and dwell by ear once it runs.
- [ ] Later: also vary which pattern plays (A ↔ B), and fire fills or Evolve on the phrase before a big change.
