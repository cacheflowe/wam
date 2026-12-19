# Tech Debt Tracker

Owner: Justin Gitlin
Last reviewed: 2026-12-05

## Active

| # | Item | Impact | Priority |
|---|---|---|---|
| 1 | Almost no ARIA on controls (only `drawer.js` and `midi-input-picker.js` use `aria-*`) | Keyboard-only and screen-reader users can't use the UI | Medium |
| 4 | Most effect classes lack JSDoc | Harder to use the FX API | Low |
| 7 | oversite ≤ 1.0.11 `AppStoreDistributed.set()` labels object/array values `"type": "number"` (upstream bug). wam still sends `trigger` / `transport.beat` / `instruments.list` through `set()` (API-only rule) | Strongly-typed receivers (Java/Arduino) mis-type these keys | Low (upstream) |
| 8 | oversite `AppStoreDistributed` has no `dispose()`/`close()`. Switching server/channel leaves the old WebSocket open until page unload | A ghost idle client on the old server | Low (upstream) |
| 10 | Command bindings (play/stop, prev/next instrument) are hard-coded defaults in `playground.js`, not learnable or persisted | Users can't remap transport/navigation | Low |
| 11 | MIDI focus and the per-instrument seq-button-enabled flag aren't persisted in `toJSON/fromJSON` [UNVERIFIED] | Hardware state resets on reload | Low |
| 12 | Switching LCXL templates mid-session doesn't repaint LEDs for the newly shown template [UNVERIFIED] | Stale LEDs | Low |
| 13 | Confirm on hardware that the LCXL Device/arrow buttons transmit on factory template 5; otherwise fall back to the side buttons | Commands may not fire | Low |
| 14 | The LCXL tester demo (`src/app/launch-control-xl.js`) doesn't exercise the performance-surface flows | Harder manual testing | Low |
| 15 | Reverb is a convolver per channel: bundled songs run 4–6 at once, with 2.5 s IRs (8 s in glissline). This is the heaviest audio-thread load, and Health reports showed underrun bursts in busy sections. Fix: shared reverb returns keyed by IR settings (decay/damping/width). preDelay/HP/LP are linear and time-invariant, so they move to the per-channel send. Trade-off: the channel fader/pan/mute/width no longer shape the tail (mute lets it ring out). It changes how existing songs sound, so it is deferred until we decide on that | Audio underruns / glitches with many reverbed tracks | Medium |

## Resolved

Recorded in git history. Recent: test suite (Vitest, `tests/`), `src/site/app.js` harness, loop-player load errors surfaced via `controls-error`, smooth BPM/interval `delayTime` ramps (`fx-delay.js` #3), lazy FX activation + pooled waveform loop + batched song loading, AudioWorklet dry-bypass/failure recovery in `pitch-shift.js` & `time-stretch.js` (#2), `<wam-knob>` finite SVG `cx`/`cy` guard (#5), and the autosave (with embedded media) and user presets moved from localStorage to IndexedDB, with saved songs in the same database (#6, 2026-12-19, [completed/indexeddb-storage.md](completed/indexeddb-storage.md)).

## Adding items

When you introduce a known shortcut or limitation, add a row with its **impact** and **priority**. Delete the row when it's fixed and mention it in the commit message.
