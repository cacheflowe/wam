# Novation Launch Control XL — MIDI Map

Reference for [`src/web-audio/midi/launch-control-xl.js`](../../src/web-audio/midi/launch-control-xl.js), a zero-dependency ES module with the full control map plus LED/sysex message builders. Sources: Novation's *Launch Control XL Programmer's Reference* (LED + sysex protocol) and the standard factory template assignments.

## Templates & channels

The device has 16 template slots: **0–7 user**, **8–15 factory**. Every template uses the same control layout; the only difference is the MIDI channel, which is `slot + 1` (1-indexed). The module defaults to **factory template 5** (slot 12, channel 13) — select it on the device by holding *Factory* and pressing channel button 5. This avoids channel-1 collisions with other gear and is consistent across devices.

## Control map (all templates)

| Control | Type | Numbers (left → right) |
|---|---|---|
| Knobs row 1 (Send A) | CC | 13, 14, 15, 16, 17, 18, 19, 20 |
| Knobs row 2 (Send B) | CC | 29, 30, 31, 32, 33, 34, 35, 36 |
| Knobs row 3 (Pan/Device) | CC | 49, 50, 51, 52, 53, 54, 55, 56 |
| Faders 1–8 | CC | 77, 78, 79, 80, 81, 82, 83, 84 |
| Buttons row 1 (Track Focus) | Note | 41, 42, 43, 44, 57, 58, 59, 60 |
| Buttons row 2 (Track Control) | Note | 73, 74, 75, 76, 89, 90, 91, 92 |
| Device / Mute / Solo / Record Arm | Note | 105, 106, 107, 108 |
| Up / Down / Left / Right | CC | 104, 105, 106, 107 |

Buttons send velocity 127 on press, 0 on release. Note the type disambiguation: CC 105 is the Down arrow while note 105 is the Device button.

**App command defaults:** the **Device** button drives `play-stop`, and the **↑ / ↓** arrows step `prev` / `next-instrument` (see `DEFAULT_COMMAND_CONTROLS` in `launch-control-xl.js` and the [command layer](../FRONTEND.md#commands)). These fire on press only — the value-0 release is ignored. The computer keyboard mirrors them: **Space** = play/stop, **↑ / ↓** = prev/next instrument.

## LED control

Faders have no LEDs. Knobs and channel buttons mix red + green (→ amber); Device/Mute/Solo/Record Arm are yellow-only; arrows are red-only.

**Velocity byte** packs both colors: `16 * green + red + flags`, where red/green are brightness 0–3 and flags are 12 (normal), 8 (flash, when flashing mode is on), or 0 (double-buffering). Precomputed values: off 12, red 13/15, amber 29/63, yellow 62, green 28/60; flashing full-brightness: red 11, amber 59, yellow 58, green 56.

**Sysex set-LED** (works on any template, even unselected):

```
F0 00 20 29 02 11 78 <template> [<index> <velocity>]... F7
```

LED indices: 0–7 / 8–15 / 16–23 knob rows top→bottom; 24–31 top channel buttons; 32–39 bottom channel buttons; 40–43 Device/Mute/Solo/Record Arm; 44–47 Up/Down/Left/Right.

> **Gotcha — match the template the device is displaying.** Sysex LED messages are addressed by template byte, not channel, but the device only *shows* LEDs for the template it is currently on. Writing LEDs to any other template succeeds silently and displays nothing. Since each template transmits on `channel = slot + 1`, read the incoming channel and target that template (`templateFromChannel(message.channel)`) rather than assuming a fixed slot. On Windows the LED output is usually the secondary **"MIDIOUT2 (Launch Control XL)"** port, not the plain "Launch Control XL".

Other messages (`t` = template slot):

| Purpose | Bytes |
|---|---|
| Set toggle-button states | `F0 00 20 29 02 11 7B t [<index> <0|127>]... F7` (toggle indices 0–15 channel buttons, 16–19 side, 20–23 arrows) |
| Select template | `F0 00 20 29 02 11 77 t F7` (also sent *by* the device on template change) |
| Reset template LEDs | `B(t) 00 00` |
| LED test all-on | `B(t) 00 7D–7F` |
| Auto-flash on | `B(t) 00 28` |
| Double-buffer control | `B(t) 00 20–3D` (see programmer's reference appendix) |

## Playground performance layout

The Instrument Playground turns the XL into a performance controller (factory template 5 / channel 13). Source: [midi/performance-surface.js](../../src/web-audio/midi/performance-surface.js), [midi/auto-map.js](../../src/web-audio/midi/auto-map.js). An on-screen copy (`<wam-hardware-map>`) shows what every control does right now and is clickable. Placement (MIDI drawer → Hardware map): **Auto** (default — a right-hand column while an XL is connected, otherwise in the drawer), Right column, Bottom, or Drawer only; the column falls back to the bottom dock below ~1100px. The drawing is one-to-one with the device in every placement — three knob rows, faders, two button rows, and the side buttons (▲▼ ◀▶, Device / Mute / Solo / Record Arm) where they physically are — plus an Evolve strip (Energy + recent events) underneath. Knob cells show a live dial + value (they move as you turn the hardware or the on-screen control); in Steps mode the 16 button cells mirror the pattern and playhead like the LEDs.

| Control | Function |
|---|---|
| **Knobs** | Focused instrument, **role-based**: each musical role has a fixed knob on every instrument. Row 1 *tone*: cutoff · resonance · env amount · drive · wave · tone · noise · keytrack. Row 2 *envelope*: attack · decay · sustain · release · gate · filter attack · filter decay · filter release. Row 3 *movement*: detune · unison · LFO rate · LFO depth · glide · pitch · pitch amount · pitch decay. Params without a fixed slot fill empty knobs in their group's row; overflow goes to later pages. The focused track's FX unit follows the instrument pages on its own page(s), with the same bindings available to MIDI learn. **Choice params** (waveform, filter type, LFO shape/sync/destination — anything with a select) are on knobs too: the knob's travel is split into one zone per option (blue dial on screen). LEDs: amber = auto-mapped, red = manual MIDI-learn (manual always wins). |
| **Knob C8** | **Energy** (global, for Evolve — see [BACKEND.md → Evolve](../BACKEND.md)). Reserved from auto-map; LED shows the level. A manual MIDI-learn on C8 takes it over. |
| **← / →** | Previous / next knob page (lit when the focused instrument or its FX unit has more than 24 mapped controls). |
| **↑ / ↓** | Previous / next instrument. |
| **Faders 1–8** | **Mixer** — volume of instrument slots 1–8 (row order), in every mode. *Soft takeover*: a fader only grabs a slot once it passes through the current level, so levels never jump. A fader you MIDI-learn to a param leaves the mixer. |
| **Device** | Play / stop. |
| **Mute / Solo / Record Arm** | Button mode **Steps / Mixer / Perform** (lit = current). |
| **16 buttons — Steps** | Toggle steps 1–16 of the focused pattern; playhead follows. |
| **16 buttons — Mixer** | Top: mute slot 1–8 (green = on, red = muted) · Bottom: **jam** slot 1–8 (plays that instrument's jam hit on the next step, or right away while the transport is stopped; amber = focused). Focus moves with ↑ / ↓. |
| **16 buttons — Perform** | Top: launch pattern A–D (switches at the next bar; green = playing, amber = queued) · prev preset · next preset · random pattern · **evolve** (one permanent evolution step of the playing pattern, shaped by Energy). Bottom: mutate subtle / medium / wild · randomize sound · undo · redo (lit when available) · **keep** (adopt the playing variation; amber while one plays) · **return home** (back to the original pattern; red while away). |

Keyboard mirrors: Space play/stop, ↑/↓ instruments, ←/→ knob pages.

## Usage in wam

```js
import {
  bindingFor, findControl, setLedMessage, LED,
} from "../web-audio/midi/launch-control-xl.js";

// Pre-bind a param instead of MIDI-learning it:
controls._paramBindings.cutoff = bindingFor("knobA1"); // { source: "midi", type: "cc", channel: 13, controller: 13 }

// Identify hardware from the app's normalized messages:
document.addEventListener("wam-midi-message", (e) => {
  const control = findControl(e.detail.binding);
  if (control?.id === "device") console.log("Device button:", e.detail.velocity);
});

// Light an LED. Sending sysex needs a sysex-enabled MIDIAccess + MIDIOutput.
// Add the `sysex` attribute to <wam-midi-input-picker> to get one, then reuse
// its `.midiAccess` for output (see "Reliability" — do NOT open a second access).
output.send(setLedMessage("focus1", LED.GREEN_FULL));
```

All message helpers return plain byte arrays, so the module also works outside this app (Node, Max, etc.).

## Reliability — hard-won lessons (Windows especially)

These three rules came out of debugging a live device. Ignore any of them and the **device's MIDI input goes dead while output keeps working**, and it stays dead across page reloads — only physically **unplugging and replugging the device** clears it (the stall is in the OS/driver layer, not the page).

1. **Rate-limit and batch LED output — never send a sysex per input event.** A knob sweep emits a stream of CC messages; echoing a separate sysex for each one floods the port. Bursts of tiny `F0…F7` messages stall the device's input callback on Windows (a long-standing Chromium behavior). Instead, **queue LED changes and flush at most once per animation frame as a single multi-pair sysex** (`setLedsMessage` accepts many `[index, velocity]` pairs). Also dedupe on the quantized color so an unchanged LED never re-sends. This is implemented once in `MidiOutput` ([src/web-audio/midi/midi-output.js](../../src/web-audio/midi/midi-output.js)), which the app and drivers share.

2. **Use exactly one `MIDIAccess` for the whole page.** Two `MIDIAccess` objects contending for the same device ports also breaks input on Windows. The input picker owns the single access; consumers that need to send LEDs should reuse `picker.midiAccess` rather than calling `navigator.requestMIDIAccess()` themselves. Sending sysex requires that access to be sysex-enabled, so set the `sysex` attribute on the picker (it's opt-in; other apps are unaffected).

3. **Sysex permission is a separate browser grant.** Plain MIDI access no longer prompts, but `{ sysex: true }` does — and once granted to an origin, Chrome won't re-prompt (so "no permission dialog appeared" usually means it was already granted, not that it failed). Check `access.sysexEnabled` to confirm.

**Recovery:** if input is already wedged, code changes won't fix it — unplug and replug the device (or restart the browser) to reset the stuck OS port handle.

**Templates and LEDs:** LEDs only display on the template the device is *currently showing*. Derive the target template from the incoming channel (`templateFromChannel`) rather than assuming a fixed slot, and re-send LED state after a template switch.
