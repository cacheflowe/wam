/**
 * Novation Launchkey Mini [MK3] — pure port matching, message builders, and parsers.
 *
 * No DOM or Web MIDI calls (matches launch-control-xl.js & launchpad-mini-mk3.js).
 * See docs/references/launchkey-mini-mk3.md.
 */

export const PADS_TOP = Object.freeze([96, 97, 98, 99, 100, 101, 102, 103]);
export const PADS_BOTTOM = Object.freeze([112, 113, 114, 115, 116, 117, 118, 119]);
export const DRUM_PADS_TOP = Object.freeze([40, 41, 42, 43, 48, 49, 50, 51]);
export const DRUM_PADS_BOTTOM = Object.freeze([36, 37, 38, 39, 44, 45, 46, 47]);
export const KNOB_CCS = Object.freeze([21, 22, 23, 24, 25, 26, 27, 28]);

export const DAW_BUTTONS = Object.freeze({
  TRACK_NEXT: 102,
  TRACK_PREV: 103,
  SCENE_LAUNCH: 104,
  STOP_SOLO_MUTE: 105,
  PLAY: 115,
  RECORD: 117,
});

/** Novation MK3 128-entry velocity LED palette indices (verified values marked [UNVERIFIED] where hardware-dependent). */
export const PALETTE = Object.freeze({
  OFF: 0,
  WHITE: 3,
  RED: 5,
  RED_DIM: 7,
  ORANGE: 9,
  YELLOW: 13,
  GREEN: 21,
  GREEN_DIM: 23,
  CYAN: 37,
  BLUE: 45,
  PURPLE: 53,
  PINK: 57,
});

const DAW_BUTTON_BY_CC = new Map([
  [DAW_BUTTONS.TRACK_NEXT, "trackNext"],
  [DAW_BUTTONS.TRACK_PREV, "trackPrev"],
  [DAW_BUTTONS.SCENE_LAUNCH, "sceneLaunch"],
  [DAW_BUTTONS.STOP_SOLO_MUTE, "stopSoloMute"],
  [DAW_BUTTONS.PLAY, "play"],
  [DAW_BUTTONS.RECORD, "record"],
]);

/**
 * True when a MIDI port belongs to a Novation Launchkey Mini [MK3].
 * Matches macOS/Linux ("Launchkey Mini MK3 ...") and Windows class-compliant /
 * Novation driver names ("LKMK3 MIDI", "MIDIIN2 (LKMK3 MIDI)", "Launchkey Mini [MK3]").
 */
export function isLaunchkeyMiniPort(port) {
  return /Launchkey\s*Mini|LKMK3|LKMini|LK\s*Mini/i.test(port?.name ?? "");
}

function isDawPortName(name = "") {
  return /DAW|MIDI(?:IN|OUT)2|\bMIDI\s*2\b/i.test(name);
}

/**
 * Pick the Launchkey Mini MK3 MIDI (keys/pots) and DAW (pads/transport/LEDs) ports.
 * Gracefully falls back when a system exposes only a single port pair.
 */
export function pickLaunchkeyPorts(inputs = [], outputs = []) {
  const ins = [...inputs].filter(isLaunchkeyMiniPort);
  const outs = [...outputs].filter(isLaunchkeyMiniPort);

  const dawIn = ins.find((p) => isDawPortName(p.name)) ?? null;
  const midiIn = ins.find((p) => p !== dawIn) ?? dawIn ?? null;
  const dawOut = outs.find((p) => isDawPortName(p.name)) ?? outs[0] ?? null;

  return { midiIn, dawIn, dawOut };
}

/** Enter (`true`) or leave (`false`) Launchkey Mini MK3 DAW/InControl mode (Ch 16 Note 12). */
export function dawModeMessage(on) {
  return [0x9f, 0x0c, on ? 0x7f : 0x00];
}

/** Set DAW pad mode (default 0x02 = Session layout, top 96–103 / bottom 112–119). */
export function padModeMessage(mode = 0x02) {
  return [0xbf, 0x03, mode & 0x7f];
}

/** Set DAW pot mode (default 0x02 = Device/DAW CC 21–28). */
export function potModeMessage(mode = 0x02) {
  return [0xbf, 0x09, mode & 0x7f];
}

/** Light a DAW pad or button using the 128-entry MK3 palette (ch 0 = static, 1 = flash, 2 = pulse). */
export function padLedMessage(note, colorIdx, channel = 0) {
  return [0x90 | (channel & 0x0f), note & 0x7f, colorIdx & 0x7f];
}

/** Light a CC button on the DAW port (e.g. Play / Record LEDs). */
export function buttonLedMessage(cc, colorIdx, channel = 0) {
  return [0xb0 | (channel & 0x0f), cc & 0x7f, colorIdx & 0x7f];
}

/**
 * Parse a raw MIDI message arriving on the DAW InControl port.
 * Returns `{ kind: "pad", row, col, note, pressed, velocity }`,
 * `{ kind: "knob", index, value }`, or `{ kind: "button", id, pressed }`, or `null`.
 */
export function parseLaunchkeyDawMessage(data) {
  if (!data || data.length < 3) return null;
  const [status, d1, d2] = data;
  const cmd = status & 0xf0;

  if (cmd === 0x90 || cmd === 0x80) {
    const pressed = cmd === 0x90 && d2 > 0;
    const topCol = PADS_TOP.indexOf(d1);
    if (topCol >= 0) {
      return { kind: "pad", row: 0, col: topCol, note: d1, pressed, velocity: d2 / 127 };
    }
    const botCol = PADS_BOTTOM.indexOf(d1);
    if (botCol >= 0) {
      return { kind: "pad", row: 1, col: botCol, note: d1, pressed, velocity: d2 / 127 };
    }
    return null;
  }

  if (cmd === 0xb0) {
    const knobIdx = KNOB_CCS.indexOf(d1);
    if (knobIdx >= 0) {
      return { kind: "knob", index: knobIdx, value: Math.max(0, Math.min(1, d2 / 127)) };
    }
    const id = DAW_BUTTON_BY_CC.get(d1);
    if (id) {
      return { kind: "button", id, pressed: d2 > 0 };
    }
  }

  return null;
}

/**
 * Parse a raw MIDI message arriving on the primary MIDI port (keys, standalone pads, pots).
 * Returns `{ kind: "key", note, velocity, pressed, channel }`,
 * `{ kind: "drumPad", row, col, index, note, velocity, pressed }`, or `{ kind: "knob", index, value }`.
 */
export function parseLaunchkeyMidiMessage(data) {
  if (!data || data.length < 3) return null;
  const [status, d1, d2] = data;
  const cmd = status & 0xf0;
  const channel = (status & 0x0f) + 1;

  if (cmd === 0x90 || cmd === 0x80) {
    const pressed = cmd === 0x90 && d2 > 0;
    // Channel 10 pads in Drum mode send two 4x2 MPC banks (top: 40-43,48-51 / bottom: 36-39,44-47)
    if (channel === 10) {
      const topCol = DRUM_PADS_TOP.indexOf(d1);
      if (topCol >= 0) {
        return { kind: "drumPad", row: 0, col: topCol, index: topCol, note: d1, velocity: d2 / 127, pressed };
      }
      const botCol = DRUM_PADS_BOTTOM.indexOf(d1);
      if (botCol >= 0) {
        return { kind: "drumPad", row: 1, col: botCol, index: 8 + botCol, note: d1, velocity: d2 / 127, pressed };
      }
    }
    return { kind: "key", note: d1, velocity: d2 / 127, pressed, channel };
  }

  if (cmd === 0xb0) {
    const knobIdx = KNOB_CCS.indexOf(d1);
    if (knobIdx >= 0) {
      return { kind: "knob", index: knobIdx, value: Math.max(0, Math.min(1, d2 / 127)) };
    }
  }

  return null;
}
