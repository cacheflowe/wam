# Novation Launchpad Mini MK3 — Sequencer Mapping

Reference for [`src/web-audio/midi/launchpad-mini-mk3.js`](../../src/web-audio/midi/launchpad-mini-mk3.js) (device map + message builders, pure) and [`src/web-audio/midi/launchpad-sequencer.js`](../../src/web-audio/midi/launchpad-sequencer.js) (the driver). Protocol source: Novation's *Launchpad Mini [MK3] Programmer's Reference Manual*. The protocol details below come from that manual. The port-name heuristics and the end-to-end behavior are `[UNVERIFIED]` on real hardware until the walkthrough at the bottom has been run.

## What it does

All step-sequenced instruments, 4 at a time, 2 grid rows each:

```
 ▲    ▼    ◀    ▶   Play  ·    ·    ·    [logo = focused instrument color]
 inst 1: steps 1–8                      [focus]
 inst 1: steps 9–16                     [mute]
 inst 2: steps 1–8                      [focus]
 inst 2: steps 9–16                     [mute]
 … inst 3, inst 4
```

Two modes, toggled with **Drums** (lit orange in Jam mode):

**Steps mode**

| Control | Action |
|---|---|
| Grid pad | Toggle that step on the instrument's step grid (the pattern its panel is editing) |
| Side button, upper row of a pair | Focus the instrument (LCXL knobs follow) |
| Side button, lower row of a pair | **Tap** = mute / unmute · **hold** (≥ 350 ms) = solo while held. Holding an instrument that's already soloed (e.g. latched on screen) un-solos it. |
| ▲ / ▼ | Scroll the window one instrument |
| ◀ / ▶ | Scroll the window a page (4 instruments) |

**Jam mode**: a 2×2 pad per instrument, 4 × 4 instruments per page.

| Control | Action |
|---|---|
| Pad block | Play the instrument's jam hit: immediately while stopped, on the next step while playing |
| ▲ / ▼ | Scroll one row (4 instruments) |
| ◀ / ▶ | Scroll a page (16) |
| Side buttons | Unused |

**Both modes:** Session = play / stop.

LEDs, Steps: an instrument's lanes are lit faintly in its track color; active steps at full color; the playhead white (dim white on an empty step). The mute button is red when muted, yellow when soloed. Jam: idle pads are dim track color (the focused one a bit brighter) and flash to full color whenever the instrument plays (pressed, sequenced, or jammed from anywhere). In both modes, instruments silenced by mute or by another instrument's solo are dimmed. ▲▼◀▶ light when they can scroll. Focusing an instrument anywhere (panel click, minimap, LCXL ▲▼, keyboard) scrolls the window to include it.

The Launchpad Mini MK3's pads aren't velocity-sensitive, so jam hits always use the instrument's normal jam velocity.

Instruments without a step sequencer (loop players, vocoder) are skipped. Their rows don't take up grid space.

On screen, [`<wam-sequencer-overview>`](../../src/web-audio/ui/sequencer-overview.js) mirrors both modes (Steps / Jam tabs) with the Launchpad window outlined, using the shared `<wam-step-matrix>` / `<wam-jam-pads>` elements (32/64-step patterns show every bar stacked, with the bar the Launchpad shows marked): tap/hold on **M** works like the side buttons, and Jam pads are touch-friendly for tapping out beats on a phone. It's always in the right column on wide screens (under the transport and LCXL map; MIDI drawer on narrow screens), and works without a Launchpad or MIDI.

## Protocol used

| What | Bytes |
|---|---|
| Sysex header | `F0 00 20 29 02 0D` |
| Enter / leave programmer mode | `… 0E 01 F7` / `… 0E 00 F7` (sent on connect / on `stop()` and `pagehide`) |
| Light LEDs (RGB) | `… 03` then per LED `03 <index> <r> <g> <b>` (0–127 each), `F7`; max 81 LEDs per message |
| Grid pads (programmer layout) | Note On, `11`–`88`: row 1 at the bottom (`11`–`18`), row 8 at the top (`81`–`88`) |
| Top row | CC `91`–`98`: ▲ ▼ ◀ ▶ Session Drums Keys User |
| Right column | CC `89, 79, …, 19` (top → bottom) |
| Logo LED | index `99` |

Presses: velocity/value > 0; releases: 0. The parser accepts note or CC for any number.

## Ports and reliability

- Uses the page's single `MIDIAccess` (from `<wam-midi-input-picker>`, requested with sysex). Never request a second one (see [RELIABILITY.md](../RELIABILITY.md)).
- The device has two interfaces, **DAW** and **MIDI**. Programmer mode is driven on the **MIDI** one: names containing `DAW` are skipped, and on Windows the `MIDIOUT2 (…)` port is preferred. The driver listens on **every** Launchpad input, so presses arrive whichever interface sends them.
- LED changes are diffed against what was last sent and flushed at most once per animation frame as one sysex (same rule as the LCXL).
- The Launchpad does **not** go through `wam-midi-message`, so its pads never trigger instruments or MIDI learn. Don't pick the Launchpad as the main MIDI input in the picker, or its pad notes will also play the focused instrument.

## Manual walkthrough

1. Plug in the Launchpad Mini MK3, open the playground, enable MIDI (MIDI drawer). The Sequences panel in the right column status reads "Launchpad ●".
2. The grid lights in track colors; pressing a pad toggles the matching step in both the panel and the overview.
3. Play: a white playhead sweeps each instrument's two rows.
4. ▲▼◀▶ move the outlined window in the overview; side buttons focus / mute.
5. Hold a mute button: that instrument plays alone (button yellow, other rows dim) until you let go. A quick tap mutes instead.
6. Press Drums: the grid becomes 2×2 color blocks. With the transport stopped, tap them to play each instrument right away. Press Play: blocks flash with what's playing, and taps land on the next step. Drums again returns to Steps.
7. Reload or close the tab: the device returns to Live mode.

If nothing lights, check the MIDI monitor for the port names and compare with `pickLaunchpadPort()`.

## Future: Dual Launchpad (8 Tracks × 16 Steps)

Right now a single Launchpad splits each instrument's 16 steps across 2 grid rows (`STEPS_PER_ROW = 8`), yielding `WINDOW_SIZE = 4` visible tracks at a time. With a second Launchpad Mini MK3 connected side-by-side (`16 × 8` pads total), each instrument's 16 steps fit on a single row (`8` tracks visible at once across both devices). `LaunchkeyController` already consumes `{ offset, size, tracks }` from the active window provider, so expanding `WINDOW_SIZE` / `size` to `8` for dual-Launchpad setups will automatically track all 8 visible tracks in Launchkey `JAM` mode.
