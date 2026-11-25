# Event-Driven Bidirectional Control

Status: Active (expected to change for tracker automation; see below)
Owner: Justin Gitlin
Last reviewed: 2026-11-25

## Decision

**When a Controls panel is bound,** every parameter change goes through the same UI event path, whether it comes from user interaction, automation (LFOs), presets, MIDI CC, restore, or randomize/mutate. The control element is the source of truth.

```
[Source] → control.value = v → dispatch "knob-input" {param, value}
        → WebAudioControlsBase handleInput → _onSliderInput → instrument[param] = v → _emitChange()
```

Selects and toggles join this path once they're registered with `_registerSelect` / `_registerToggle`.

## Why

- **One code path.** Drags, LFO ticks, preset loads, MIDI CC and restore behave identically.
- **The UI always reflects state.** The control is updated first, so there are no UI/engine sync bugs.
- **Decoupled automation.** An LFO only needs the control element, not the audio engine.
- **Listeners see everything.** `param-display`, autosave (`controls-change`) and input learn observe automation too.

## Rules

1. Inside a bound panel, automation never writes instrument properties directly. It goes through the control + event.
2. A control's `.value` setter must not dispatch events; only explicit `dispatchEvent` does. This prevents loops.
3. Rate-limit continuous automation with `requestAnimationFrame`.
4. The control element is the authority: if the knob says 800 Hz, the instrument is at 800 Hz.

## Exception: headless engine code

Instruments must work without any UI. Engine-level code with no Controls attached writes instruments directly:

- `randomizeInstrument` / `mutateInstrument` → `applyValues()` in `global/sound-design.js` sets `instrument[param]` for headless use (generative apps, client projects). The Controls Rand/Mutate buttons still use the event path.
- `applyPreset()` on `WebAudioInstrumentBase`, and `SongPlayer` (`global/song-player.js`) loading a song.

When a panel *is* bound and engine code changes the instrument behind its back, the panel has to be re-synced (e.g. through `_restoreParam`), or the rule above breaks.

## Upcoming change: automation envelopes

[Tracker mode](../exec-plans/active/tracker-mode.md) plans parameter envelopes that must also run headless in `SongPlayer`. That needs a first-class engine-side param-set path, with the knob *reflecting* the engine during playback rather than driving it. Rewrite this rule before building envelopes.

## Related

- [sync-architecture.md](sync-architecture.md): how these local events relate to cross-client AppStore sync
- [../DESIGN.md](../DESIGN.md): design principles (instruments first, Controls companion)
- [.ai/skills/wam-controls-and-params.md](../../.ai/skills/wam-controls-and-params.md): the knob → instrument flow in practice
