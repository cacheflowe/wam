# Novation Launchkey Mini [MK3] — MIDI Map

Pure byte builders, port selectors, and message parsers live in [src/web-audio/midi/launchkey-mini-mk3.js](../../src/web-audio/midi/launchkey-mini-mk3.js). The live hardware driver lives in [src/web-audio/midi/launchkey-controller.js](../../src/web-audio/midi/launchkey-controller.js).

## Ports

- **MIDI port** (`Launchkey Mini MK3 MIDI` on macOS/Linux, **`LKMK3 MIDI`** or **`Launchkey Mini [MK3]`** on Windows): 25 velocity keys (`Note On/Off`), Channel 10 standalone Drum pads (`36–51`), and pots (`CC 21–28`).
- **DAW port** (`Launchkey Mini MK3 DAW` on macOS, **`MIDIIN2 (LKMK3 MIDI)`** / **`MIDIOUT2 (LKMK3 MIDI)`** on Windows, `MIDI 2` on Linux): DAW/InControl handshake, 16 RGB Session pads, 8 DAW pots, transport/nav buttons, and pad LED feedback.
- **Picker isolation**: `<wam-midi-input-picker>` excludes dedicated Launchkey Mini MK3 and Launchpad Mini MK3 ports (`isDedicatedControllerPort`) so their keys/pads never enter the generic `wam-midi-message` / LCXL channel-button / `PLAY_STOP` command pipeline.

> [!NOTE]
> The DAW port handshake (`9F 0C 7F` enter DAW mode, `BF 03 02` Session pads, `BF 09 02` Device pots) and RGB palette indices are based on the Novation MK3 Programmer's Reference Guide and marked `[UNVERIFIED]` on physical hardware until exercised live.

## Division of Labor with Launch Control XL & Launchpad Mini MK3

| Controller | Owns | Why |
|---|---|---|
| **Launchkey Mini MK3** | **Global Bus + Sequencer/Tracker Note Input + Active Window Jam** | 25 keys strictly edit step pitches in `<wam-tracker>` or the focused step sequencer (`Steps` pad hold/latch or live **● Rec**); 8 knobs control Master Vol, Master Filter, Master Delay, Master Reverb, Master Chorus, Evolve Energy, Evolve Drift, and Focused Track Swing; 16 pads default to **Jam** (following Launchpad's active instrument window) and cycle through **Steps** and **Global** perform actions. |
| **Launch Control XL** | **Focused Instrument + Per-Track Mix** | Leaves all 24 LCXL knobs free for `AutoMap` sculpting of the focused instrument and 8 faders for track volumes (unchanged). |
| **Launchpad Mini MK3** | **Multi-Track Grid** | Displays 4 sequenced tracks × 16 steps (or 4×4 Jam grid) and provides the active instrument window tracked by Launchkey's Jam pads (unchanged). |

## Hardware Map & Pad Modes (`Scene Launch` cycles modes)

| Control | Message | Action in WAM |
|---|---|---|
| **25 Keys** | MIDI port `0x90`/`0x80` | **Sequencer / Tracker note entry only** (never triggers transport commands, LCXL buttons, or idle jams): sets held/latched step pitches in `Steps` mode, live-records into the focused track's `activeStep` when **● Rec** is armed while playing, or sets notes directly at `<wam-tracker>`'s cursor whenever Tracker/Split view is visible |
| **Knobs 1–5** | `CC 21–25` | Master Volume, Master Filter Sweep, Master Delay Mix, Master Reverb Wet, Master Chorus Wet |
| **Knobs 6–7** | `CC 26–27` | Evolve Conductor Energy, Evolve Drift |
| **Knob 8** | `CC 28` | Focused Track `Swing%` (`0–75%`) |
| **16 Pads — `JAM` (default)** | DAW Notes `96–103`, `112–119` | Focuses & jams tracks starting at Launchpad's current active window `offset` (highlighting Launchpad's active window tracks) |
| **16 Pads — `STEPS`** | DAW Notes `96–103`, `112–119` | Active Sequence Editor for the focused instrument's 16 steps: tap toggles active; **hold step pad + hit key** sets step pitch & activates it |
| **16 Pads — `GLOBAL`** | DAW Notes `96–103`, `112–119` | Top: Play/Stop, Rec Arm, Scale Snap, View Cycle, Evolve, Mutate, Rand Pat, Undo Sound · Bottom: Prev/Next Preset, Pat A–D, Mute, Solo |
| **Transport / Nav** | DAW `CC 115, 117, 102–105` | Play (`115`), Rec Arm (`117`), Track ◀/▶ (`103`/`102`), Cycle Pad Mode (`104` Scene Launch), Mute Focused (`105`) |

## On-Screen Mirror (`<wam-launchkey-map>`)

[`<wam-launchkey-map>`](../../src/web-audio/ui/launchkey-map.js) mounts in the right-hand `.wam-hw-column` below LCXL (`<wam-hardware-map>`) and Launchpad (`<wam-sequencer-overview>`), toggleable via the `🎹 Launchkey` column chip (`wam_col_lk_open`), and falls back into the MIDI drawer on narrow screens. Works with no physical Launchkey attached: drag any of the 8 knobs, tap/hold/right-click the 16 pads, and click the 25 mini-keys (with `Oct −/+`).
