# Novation Launchkey Mini [MK3] — MIDI Map

Pure byte builders, port selectors, and message parsers live in [src/web-audio/midi/launchkey-mini-mk3.js](../../src/web-audio/midi/launchkey-mini-mk3.js). The live hardware driver lives in [src/web-audio/midi/launchkey-controller.js](../../src/web-audio/midi/launchkey-controller.js).

## Ports

- **MIDI port** (`Launchkey Mini MK3 MIDI` on macOS/Linux, **`LKMK3 MIDI`** or **`Launchkey Mini [MK3]`** on Windows): 25 velocity keys (`Note On/Off`), Channel 10 standalone Drum pads in two 4×2 MPC banks (top row `[40, 41, 42, 43, 48, 49, 50, 51]`, bottom row `[36, 37, 38, 39, 44, 45, 46, 47]`), and pots (`CC 21–28`).
- **DAW port** (`Launchkey Mini MK3 DAW` on macOS, **`MIDIIN2 (LKMK3 MIDI)`** / **`MIDIOUT2 (LKMK3 MIDI)`** on Windows, `MIDI 2` on Linux): DAW/InControl handshake, 16 RGB Session pads, 8 DAW pots, transport/nav buttons, and pad LED feedback.
- **Picker isolation**: `<wam-midi-input-picker>` excludes dedicated Launchkey Mini MK3 and Launchpad Mini MK3 ports (`isDedicatedControllerPort`) so their keys/pads never enter the generic `wam-midi-message` / LCXL channel-button / `PLAY_STOP` command pipeline.

> [!NOTE]
> The DAW port handshake (`9F 0C 7F` enter DAW mode, `BF 03 02` Session pads, `BF 09 02` Device pots) and RGB palette indices are based on the Novation MK3 Programmer's Reference Guide and marked `[UNVERIFIED]` on physical hardware until exercised live.

## Division of Labor with Launch Control XL & Launchpad Mini MK3

| Controller | Owns | Why |
|---|---|---|
| **Launchkey Mini MK3** | **Global Bus + Live Keys + Sequencer/Tracker Input + Active Window Jam** | 25 keys always play the focused instrument live (`playNote`), write step pitches in `Steps` mode (pad hold/latch + key), and record into `<wam-tracker>` when **● Rec** is armed or the Tracker grid is focused; 8 knobs control Master Vol, Master Filter, Master Delay, Master Reverb, Master Chorus, Evolve Energy, Evolve Drift, and Focused Track Swing; 16 pads switch between **Jam** (default, following Launchpad's active instrument window), **Steps**, and conditional **Slices** (when a Break Slicer track is focused). |
| **Launch Control XL** | **Focused Instrument + Per-Track Mix** | Leaves all 24 LCXL knobs free for `AutoMap` sculpting of the focused instrument and 8 faders for track volumes (unchanged). |
| **Launchpad Mini MK3** | **Multi-Track Grid** | Displays 4 sequenced tracks × 16 steps (or 4×4 Jam grid) and provides the active instrument window tracked by Launchkey's Jam pads (unchanged). |

## Hardware Map & Pad Modes (`Scene Launch` cycles modes)

| Control | Message | Action in WAM |
|---|---|---|
| **25 Keys** | MIDI port `0x90`/`0x80` | **Always plays focused instrument live** (`playNote`, never triggers transport/LCXL buttons); in `Steps` mode while holding/latching a step pad, forces that step `{ active: true, note }` and auditions; when **● Rec** is armed while playing, records into `activeStep`; records into `<wam-tracker>` only when **● Rec** is armed or `.wam-trk-grid` is focused |
| **Knobs 1–5** | `CC 21–25` | Master Volume, Master Filter Sweep, Master Delay Mix, Master Reverb Wet, Master Chorus Wet |
| **Knobs 6–7** | `CC 26–27` | Evolve Conductor Energy, Evolve Drift |
| **Knob 8** | `CC 28` | Focused Track `Swing%` (`0–75%`) |
| **16 Pads — `JAM` (default)** | DAW Notes `96–103`, `112–119` (or Ch 10 Drum banks) | Focuses & jams tracks starting at Launchpad's current active window `offset` (highlighting Launchpad's active window tracks) |
| **16 Pads — `SLICES` (Break Slicer)** | DAW Notes `96–103`, `112–119` | Conditional mode shown only when a Break Slicer track is focused; pads trigger slices `S1..S16` (and live-record when **● Rec** is armed) |
| **16 Pads — `STEPS`** | DAW Notes `96–103`, `112–119` (or Ch 10 Drum banks) | Active Sequence Editor for the focused instrument's 16 steps: press immediately toggles active; **hold step pad + hit key** forces `{ active: true, note }` and auditions |
| **Transport / Nav** | DAW `CC 115, 117, 102–105` | Play (`115`), Rec Arm (`117`), Track ◀/▶ (`103`/`102`), Cycle Pad Mode (`104` Scene Launch), Mute Focused (`105`) |

## On-Screen Mirror (`<wam-launchkey-map>`)

[`<wam-launchkey-map>`](../../src/web-audio/ui/launchkey-map.js) mounts in the right-hand `.wam-side-column` below LCXL (`<wam-hardware-map>`) and Launchpad (`<wam-sequencer-overview>`), toggleable via the **Launchkey** button in the toolbar's MIDI group (`wam_col_lk_open`), and falls back into the MIDI drawer on narrow screens. Works with no physical Launchkey attached: drag any of the 8 knobs, tap/hold/right-click the 16 pads, and click the 25 mini-keys (with `Oct −/+`). The key row is the shared `<wam-piano-keys>` element, which also opens on its own (bigger, multi-touch) from the playground's **Keys** button.
