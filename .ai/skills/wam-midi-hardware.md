---
name: wam-midi-hardware
description: Map + recipes for MIDI input, learn, commands, and hardware controllers in wam (Novation Launch Control XL, Launchpad Mini MK3) — the normalized input pipeline, bindings, auto-map by param role, the performance surface, LED output through the single MIDIAccess + batched MidiOutput, and how to add or test a controller. Use whenever you touch src/web-audio/input/, src/web-audio/midi/, input-learn, midi-input-picker, hardware-map, sequencer-overview, or keyboard/MIDI shortcuts.
---

# MIDI input, learn & hardware controllers

Components never see raw device bytes. Each source is normalized into one event shape, and hardware drivers act only through Controls' public API (`launchPattern`, `toggleMute`, `setSoloed`, `mutate`, …), never their private state.

## Input flow

```
Web MIDI ─ <wam-midi-input-picker> (ui/midi-input-picker.js) — owns the page's ONE MIDIAccess
   │  parseMidiMessage() → `wam-midi-message` {binding:{type,channel,controller|note}, value|velocity}
   ▼
MidiInputSource (input/midi-source.js, ensureMidiInputSource())      KeyboardInputSource (input/keyboard-source.js)
   │  binding gets source:"midi"; commandForBinding() checked FIRST         │ same contract, source:"keyboard"
   ├─ match → dispatchCommand → `wam-command` {command}   (once, on press; CC release 0 dropped)
   └─ else  → dispatchControlInput → `wam-control-input` {binding, value 0..1, kind "absolute"|"trigger", pressed, raw}
                   │                                   │
     InputLearnMixin (ui/input-learn.js) on every      PerformanceSurface (midi/performance-surface.js)
     Controls panel + transport: learn / apply         faders → mixer, channel buttons by mode, side buttons
```

Raw `wam-midi-message` still broadcasts, so device-specific listeners (LED template tracking in `LedFeedback`) can read it too. All of these events go to `document`.

## Bindings & commands (input/input-bindings.js)

- **Binding shape:** `{ source, ...identity }`, e.g. `{ source: "midi", type: "cc", channel: 13, controller: 13 }` or `{ source: "keyboard", key: " " }`. Compare with `bindingsEqual()`, label with `formatBinding()`. Never compare fields directly. A new source calls `registerBindingType(source, { equals, format })` once.
- `migrateLegacyBinding()` upgrades old saves (no `source` → midi).
- **Commands:** `registerCommandBinding(binding, command)` / `commandForBinding()` (canonicalized keys, so property order doesn't matter). The vocabulary is `COMMANDS` in `midi/launch-control-xl.js`: `play-stop`, `next-/prev-instrument`, `mode-steps|mixer|perform`, `page-prev|next`.
- **LCXL defaults:** `DEFAULT_COMMAND_CONTROLS` maps Device → play-stop, Mute/Solo/Record Arm → the three modes, ↑/↓ → prev/next instrument, ←/→ → knob page.
- **Keyboard defaults:** Space, arrows. Both sets are registered in `PlaygroundApp` init (`src/app/playground.js`, via `bindingFor(id, DEFAULT_TEMPLATE)`).
- Listeners: the playground handles play-stop and instrument nav (`_handleCommand`); `PerformanceSurface` also listens to `wam-command` (modes, pages).

## Learn & auto-map

- **Manual learn (currently disabled by default):** `INPUT_LEARN_GESTURES_ENABLED` in `ui/input-learn.js` is set to `false` so click-and-hold / right-click learn gestures on knobs, sliders, and Jam buttons stay off while LCXL auto-mapping is active (see [docs/exec-plans/roadmap.md](docs/exec-plans/roadmap.md)). Modifier/lock keys (`IGNORED_KEYBOARD_KEYS`, e.g. `Shift`, `Control`, `Alt`, `Meta`, `CapsLock`) are filtered in both `KeyboardInputSource` and `isUnlearnableBinding()` so Shift fine-drag can never trigger or bind `Shift`. Persistent manual bindings (`_paramBindings`, `_jamBinding`, saved in `midiParamBindings`) and programmatic `_startInputLearn` still work when `controls.paramBindings` / `controls.hasManualBinding(param)` / `controls.hasControlBinding(id, fn)` are used, and learned/exposed controls expose `learnRegistry`, `paramSchema`, `hasChoiceParam()`, `paramLabel()`, `paramDisplay()`, and `fxParamDefs` for MIDI drivers (FX-unit knobs are included).
- **Auto-map (midi/auto-map.js):** on `wam-instrument-focus-change`, the 24 LCXL knobs bind to the focused instrument's params via `controls._autoBindings`. These are ephemeral, and a manual binding for the same param or knob wins.
  - Layout is by schema `role` → `ROLE_SLOTS`: row 1 tone, row 2 envelopes, row 3 movement. Remaining params fill their `group`'s home row in `priority` order, and the overflow spills onto pages (←/→).
  - Registered `<select>`s map as **choice knobs** (travel split into one zone per option). FX knobs come after the instrument's pages.
  - `RESERVED_KNOBS` keeps knob C8 for Energy (Evolve).
- **Focus** (`ui/focus-manager.js` `focusManager`) decides which instrument the hardware targets.

## Launch Control XL

- **Map:** `midi/launch-control-xl.js` has no Web MIDI calls; it returns plain byte arrays.
  - It provides `CONTROLS` (56), `getControl`, `bindingFor`, `findControl`, the LED helpers (`LED`, `ledVelocity`, `ledColorByPercent`) and the sysex builders (`setLedsMessage`, `selectTemplateMessage`).
  - **Template:** standard is factory template 5 = slot `DEFAULT_TEMPLATE` 12 = MIDI channel 13 (`templateChannel()`). LEDs only show on the template the device is *displaying*, so `LedFeedback` follows the incoming channel (`templateFromChannel`).
- **PerformanceSurface (`performanceSurface` singleton):**
  - Modes: `MODES` STEPS / MIXER / PERFORM.
  - Faders always mix slots 1–8, with soft takeover.
  - The 16 channel buttons depend on the mode; in STEPS mode, `midi/sequencer-hardware.js` toggles steps.
  - It publishes `state` via `wam-hardware-state`. `<wam-hardware-map>` (`ui/hardware-map.js`, `el.surface = performanceSurface`) renders it one-to-one and is clickable through the same code paths.
- **LEDs:** `LedFeedback` (`ledFeedback`) owns the one `MidiOutput`; `sequencerHardware` and the surface share it via `ledFeedback.output`.

## Launchpad Mini MK3

- **Map:** `midi/launchpad-mini-mk3.js`. Programmer mode, `padNumber(row, col)`, `rgbLedsMessage`, port picking.
- **Driver:** `midi/launchpad-sequencer.js` (`launchpadSequencer`).
  - STEPS mode shows 4 instruments × 2 rows of steps, with side buttons for focus and mute (hold = momentary solo). JAM mode gives each instrument a 2×2 pad.
  - It diffs LEDs per frame. The app calls `setInstrumentsProvider()`, `start()`, `adoptAccess()` and `requestRefresh()` on add/remove.
- **On-screen mirror:** `<wam-sequencer-overview>` (`el.driver = launchpadSequencer`) repaints via `driver.subscribe(fn)` and works with no device. Its Steps / Jam bodies are the standalone `<wam-step-matrix>` and `<wam-jam-pads>` (`ui/step-matrix.js`, `ui/jam-pads.js`), also used by the playground's Pads / Steps dock sheets. Change them there, not in the overview.

## Launchkey Mini MK3

- **Map:** `midi/launchkey-mini-mk3.js`. `isLaunchkeyMiniPort()` (including Windows `LKMK3 MIDI` / `MIDIIN2 (LKMK3 MIDI)` / `[MK3]`), `pickLaunchkeyPorts()`, `DRUM_PADS_TOP` / `DRUM_PADS_BOTTOM` (Ch 10 2×4 MPC pad banks), `dawModeMessage()`, `parseLaunchkeyDawMessage()`, `parseLaunchkeyMidiMessage()`, `padLedMessage()`. `<wam-midi-input-picker>` filters out dedicated Launchkey and Launchpad ports (`isDedicatedControllerPort`) so their notes never leak into `wam-midi-message` / LCXL button & transport commands.
- **Driver:** `midi/launchkey-controller.js` (`launchkeyController`).
  - **25 keys**: always play the focused instrument live via `focused.playNote(...)` (dispatched with `playedLive: true`, never triggering transport/LCXL buttons); in `STEPS` mode while holding/latching a step pad, forces `{ active: true, note }`; when `recordArmed` is true while playing, records into `activeStep` (`recordedLiveStep: true`); `<wam-tracker>` records MIDI notes only when `Rec` is armed or `.wam-trk-grid` has focus.
  - **8 knobs**: bound to global/shared controls (Master Vol/Filter/Delay/Rev/Chorus, Evolve Energy/Drift, Focused Track Swing), keeping LCXL's 24 knobs purely for the focused instrument.
  - **16 DAW pads** (`Scene Launch` cycles `LK_MODES`: `JAM` ↔ `STEPS`, plus conditional `SLICES` when a Break Slicer track is focused): `JAM` (default) follows Launchpad's active instrument window; `SLICES` exposes 16 slice pads for Break Slicer; `STEPS` edits the focused instrument's 16 steps (press toggles immediately; hold + key forces active with that pitch). For 32/64-step patterns every step surface (LCXL buttons, Launchpad rows, Launchkey pads, on-screen maps) edits the bar shown in the step grid: index = `sequencer.pageOffset + pad`, repaint on `Events.STEP_PAGE_CHANGE`; the playhead stays an absolute step index. Diffed palette LED writes per frame via `adoptAccess`.
- **On-screen mirror:** `<wam-launchkey-map>` (`ui/launchkey-map.js`, `el.controller = launchkeyController`) mounts in `.wam-side-column` below LCXL (`<wam-hardware-map>`) and Launchpad (`<wam-sequencer-overview>`) and works without hardware connected. Its 25-key row is the shared `<wam-piano-keys>` (`ui/piano-keys.js`, plays through `launchkeyController.pressKey/releaseKey`, multi-touch by pointerId), also shown standalone in the playground's Keys dock sheet.

## Rules (break these and hardware fails in ways that are hard to see)

- **One MIDIAccess per page.** `<wam-midi-input-picker sysex>` requests it. Everything else gets it from the picker's `midi-access-ready` event → `adoptAccess(access)` (see `playground.js`). Never call `navigator.requestMIDIAccess` again.
- **Never send a sysex per input event.** On Windows, bursts of small sysex wedge the device's *input* until a physical replug (docs/RELIABILITY.md §6). Queue LCXL LEDs through `MidiOutput.queueLed` / `queueControlLed`: deduped and flushed at most once per animation frame as one multi-LED sysex. New drivers must diff and batch the same way.
- Keep device maps pure (bytes in, bytes out). Keep driver behavior on Controls' **public** API (`paramSchema`, `learnRegistry`, `hasManualBinding`, `hasControlBinding`, `hasChoiceParam`, `paramLabel`, `paramDisplay`, `fxParamDefs`, `bindAutoParams`, `hasPresets`, `hasSoundSchema`, `randomizeSound`, `canRandomizePattern`).
- Commands fire once on press. Don't act on CC release or note-off.

## Recipe: add a controller

1. **Map file** `midi/<device>.js`: control ids, note/CC numbers, LED/sysex builders, port-name matching. Pure functions only.
2. **Driver** (singleton): `start/stop`, `adoptAccess(access)`, input parsing → either `dispatchControlInput` / `dispatchCommand` (so learn and commands work), or calls into Controls' public API. LEDs diffed and batched per frame.
3. **Wire it in `playground.js`:** start/stop next to the other drivers, `adoptAccess` in the `midi-access-ready` handler, `requestRefresh()` where instruments change, and default `registerCommandBinding`s if any.
4. **Tests** (no hardware needed): feed parsed messages or `wam-control-input` events, and use a fake access/port (`{ outputs, send(b) { sent.push(b) } }`; see `tests/led-feedback.test.js`, `tests/launchpad-sequencer.test.js`). Assert on the bytes sent and on Controls state.
5. **Docs:** a reference map in `docs/references/<device>.md` and a manual checklist in `docs/testing/`. Mark behavior you haven't confirmed on the device as `[UNVERIFIED]`.

## Checklist

- [ ] Input becomes `wam-control-input` / `wam-command`, never component-specific listeners on raw MIDI
- [ ] Uses `adoptAccess`, with no second `requestMIDIAccess`
- [ ] LED/sysex output diffed and batched (≤ 1 message per frame)
- [ ] Manual learn still wins over auto-map; focus changes repaint
- [ ] On-screen mirror works with the device disconnected
- [ ] `npm test` passes (from an uppercase `D:\` path on Windows); manual checklist updated

## Related

- [docs/references/launch-control-xl.md](docs/references/launch-control-xl.md), [docs/references/launchpad-mini-mk3.md](docs/references/launchpad-mini-mk3.md), [docs/references/launchkey-mini-mk3.md](docs/references/launchkey-mini-mk3.md)
- [docs/testing/midi-input-and-led-testing.md](docs/testing/midi-input-and-led-testing.md), [docs/testing/lcxl-performance-walkthrough.md](docs/testing/lcxl-performance-walkthrough.md)
- [docs/RELIABILITY.md](docs/RELIABILITY.md) (MIDI wedge), [docs/FRONTEND.md](docs/FRONTEND.md) (input layer, right column)
- Param `role` / `priority` and choice params: [.ai/skills/wam-controls-and-params.md](.ai/skills/wam-controls-and-params.md)
