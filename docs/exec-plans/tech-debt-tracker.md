# Tech Debt Tracker

Owner: Justin Gitlin
Last reviewed: 2026-11-25

## Active

| # | Item | Impact | Priority |
|---|---|---|---|
| 1 | Almost no ARIA on controls (only `drawer.js` and `midi-input-picker.js` use `aria-*`) | Keyboard-only and screen-reader users can't use the UI | Medium |
| 2 | No AudioWorklet error recovery: `addModule` failures in pitch-shift / time-stretch / compressor aren't caught | Those effects fail silently | Medium |
| 3 | Delay clicks when BPM changes while it's active [UNVERIFIED still present] | Audible click | Low |
| 4 | Most effect classes lack JSDoc | Harder to use the FX API | Low |
| 5 | A knob draws an SVG circle with NaN cx/cy when all instrument types are added and mutated or preset-stepped. Predates the Phase 3 split | Console noise; possibly a blank knob | Low |
| 6 | User presets and autosaved songs live in localStorage (~5 MB per origin). Move them to IndexedDB | A full store makes saves fail | Low |
| 7 | oversite ≤ 1.0.11 `AppStoreDistributed.set()` labels object/array values `"type": "number"` (upstream bug). wam still sends `trigger` / `transport.beat` / `instruments.list` through `set()` (API-only rule) | Strongly-typed receivers (Java/Arduino) mis-type these keys | Low (upstream) |
| 8 | oversite `AppStoreDistributed` has no `dispose()`/`close()`. Switching server/channel leaves the old WebSocket open until page unload | A ghost idle client on the old server | Low (upstream) |
| 9 | The MIDI layer reads the private `controls._paramBindings` (`midi/auto-map.js` ~L243–258, `midi/performance-surface.js` ~L269). Expose a public getter | Couples hardware code to Controls internals | Low |
| 10 | Command bindings (play/stop, prev/next instrument) are hard-coded defaults in `playground.js`, not learnable or persisted | Users can't remap transport/navigation | Low |
| 11 | MIDI focus and the per-instrument seq-button-enabled flag aren't persisted in `toJSON/fromJSON` [UNVERIFIED] | Hardware state resets on reload | Low |
| 12 | Switching LCXL templates mid-session doesn't repaint LEDs for the newly shown template [UNVERIFIED] | Stale LEDs | Low |
| 13 | Confirm on hardware that the LCXL Device/arrow buttons transmit on factory template 5; otherwise fall back to the side buttons | Commands may not fire | Low |
| 14 | The LCXL tester demo (`src/app/launch-control-xl.js`) doesn't exercise the performance-surface flows | Harder manual testing | Low |

## Resolved

Recorded in git history. Recent: test suite (Vitest, `tests/`), `src/site/app.js` harness, loop-player load errors surfaced via `controls-error`.

## Adding items

When you introduce a known shortcut or limitation, add a row with its **impact** and **priority**. Delete the row when it's fixed and mention it in the commit message.
