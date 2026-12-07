/**
 * Novation Launchpad Mini MK3 — programmer-mode map + message builders.
 *
 * Pure data and byte builders (no DOM, no ports), like launch-control-xl.js.
 * Reference: Novation "Launchpad Mini [MK3] Programmer's Reference Manual".
 * See docs/references/launchpad-mini-mk3.md.
 *
 * Programmer mode layout (what this module assumes):
 *
 *        91  92  93  94  95  96  97  98  [99 logo]   ← top row (CC): ▲ ▼ ◀ ▶ Session Drums Keys User
 *   row8 81  82  83  84  85  86  87  88   89          ← right column (CC): 89 … 19, top → bottom
 *   row7 71  …                        78   79
 *   …
 *   row1 11  12  13  14  15  16  17  18   19
 *
 * Grid pads send Note On (velocity > 0 = press, 0 = release); top row and
 * right column send CC (127 = press, 0 = release). We accept either message
 * type for every number, so a device that reports buttons as notes still works.
 */

export const SYSEX_HEADER = Object.freeze([0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d]);

/** Top-row button numbers. */
export const TOP = Object.freeze({
  UP: 91,
  DOWN: 92,
  LEFT: 93,
  RIGHT: 94,
  SESSION: 95,
  DRUMS: 96,
  KEYS: 97,
  USER: 98,
});

export const LOGO = 99;

/** Right-column button numbers, top → bottom (row 8 … row 1). */
export const SIDE = Object.freeze([89, 79, 69, 59, 49, 39, 29, 19]);

/**
 * Grid pad number for a cell, counted from the TOP-left (row 0 = top row).
 * @param {number} row  0–7, top → bottom
 * @param {number} col  0–7, left → right
 */
export function padNumber(row, col) {
  return (8 - row) * 10 + (col + 1);
}

/**
 * Which top-left-origin cell a pad number is, or null if it isn't a grid pad.
 * @returns {{row:number, col:number}|null}
 */
export function padCell(number) {
  const r = Math.floor(number / 10);
  const c = number % 10;
  if (r < 1 || r > 8 || c < 1 || c > 8) return null;
  return { row: 8 - r, col: c - 1 };
}

/** Side-button row (0 = top) for a number, or -1. */
export function sideRow(number) {
  return SIDE.indexOf(number);
}

/** Enter (true) / leave (false, back to Live mode) programmer mode. */
export function programmerModeMessage(on) {
  return [...SYSEX_HEADER, 0x0e, on ? 1 : 0, 0xf7];
}

/**
 * One sysex lighting many LEDs with RGB colors (lighting spec type 3).
 * @param {Array<[number, [number, number, number]]>} leds  [ledNumber, [r,g,b] 0–127]
 */
export function rgbLedsMessage(leds) {
  const bytes = [...SYSEX_HEADER, 0x03];
  for (const [index, [r, g, b]] of leds) bytes.push(0x03, index & 0x7f, r & 0x7f, g & 0x7f, b & 0x7f);
  bytes.push(0xf7);
  return bytes;
}

/** The device accepts at most this many lighting specs per sysex. */
export const MAX_LEDS_PER_MESSAGE = 81;

/** Port names the Launchpad Mini MK3 shows up under (macOS, Windows, Linux). */
export function isLaunchpadMiniPort(port) {
  return /LPMiniMK3|Launchpad Mini MK3/i.test(port?.name ?? "");
}

/**
 * Pick the port that carries programmer-mode traffic. The device exposes two
 * interfaces: "DAW" (for Ableton integration) and "MIDI". Programmer mode uses
 * the MIDI one. On macOS/Linux the names contain "DAW" / "MIDI"; on Windows the
 * second interface usually gets a "MIDIIN2 (…)" / "MIDIOUT2 (…)" prefix.
 * Falls back to the first match. [UNVERIFIED on hardware: see the reference doc.]
 * @param {Array<{name?:string}>} ports
 */
export function pickLaunchpadPort(ports) {
  const lp = ports.filter(isLaunchpadMiniPort);
  if (lp.length <= 1) return lp[0] ?? null;
  const notDaw = lp.filter((p) => !/DAW/i.test(p.name));
  const numbered = notDaw.find((p) => /MIDI(IN|OUT)2/i.test(p.name));
  return numbered ?? (notDaw.length < lp.length ? notDaw[0] : null) ?? lp[0];
}

/**
 * Normalize a Launchpad Mini MK3 port name to a physical-unit bucket key so
 * interfaces belonging to the same hardware unit group together across OSes:
 *   Windows unit 1: "LPMiniMK3 MIDI" / "MIDIIN2 (LPMiniMK3 MIDI)" -> "lpminimk3"
 *   Windows unit 2: "2- LPMiniMK3 MIDI" / "MIDIIN2 (2- LPMiniMK3 MIDI)" -> "2- lpminimk3"
 *   macOS unit 1:   "Launchpad Mini MK3 LPMiniMK3 DAW Out" / "... MIDI In" -> "launchpad mini mk3 lpminimk3"
 */
export function launchpadUnitKey(name = "") {
  const raw = String(name ?? "").trim();
  if (!raw) return "lpminimk3";
  const unwrapped = raw.replace(/\bMIDI(?:IN|OUT)\d*\s*\(([^)]+)\)/gi, "$1");
  const key = unwrapped
    .replace(/\b(?:DAW|MIDI)\b/gi, " ")
    .replace(/\b(?:In|Out)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return key || raw.toLowerCase();
}

/**
 * Group Launchpad Mini MK3 inputs and outputs into per-device descriptors:
 * `[{ key, inputs, output }]`.
 */
export function pickLaunchpadUnits(inputs = [], outputs = []) {
  const ins = [...inputs].filter((p) => p?.state !== "disconnected" && isLaunchpadMiniPort(p));
  const outs = [...outputs].filter((p) => p?.state !== "disconnected" && isLaunchpadMiniPort(p));

  const buckets = new Map();
  const getBucket = (key) => {
    let b = buckets.get(key);
    if (!b) {
      b = { key, ins: [], outs: [] };
      buckets.set(key, b);
    }
    return b;
  };
  for (const p of ins) getBucket(launchpadUnitKey(p.name)).ins.push(p);
  for (const p of outs) getBucket(launchpadUnitKey(p.name)).outs.push(p);

  const units = [];
  for (const { key, ins: bIns, outs: bOuts } of buckets.values()) {
    const numberedOuts = bOuts.filter((p) => /MIDIOUT2/i.test(p.name));
    const notDawOuts = bOuts.filter((p) => !/\bDAW\b/i.test(p.name));
    const progOuts = numberedOuts.length
      ? numberedOuts
      : notDawOuts.length > 0 && notDawOuts.length < bOuts.length
        ? notDawOuts
        : bOuts;

    if (progOuts.length > 1) {
      const midiIns = bIns.filter((p) => !/\bDAW\b/i.test(p.name));
      const dawIns = bIns.filter((p) => /\bDAW\b/i.test(p.name));
      for (let i = 0; i < progOuts.length; i++) {
        const unitIns = midiIns.length || dawIns.length
          ? [midiIns[i], dawIns[i]].filter(Boolean)
          : bIns[i]
            ? [bIns[i]]
            : [];
        units.push({ key: `${key}#${i + 1}`, inputs: unitIns, output: progOuts[i] ?? null });
      }
    } else {
      units.push({ key, inputs: [...bIns], output: progOuts[0] ?? null });
    }
  }
  return units;
}

/**
 * Parse a raw MIDI message from the device into a button event.
 * @param {Uint8Array|number[]} data
 * @returns {{kind:"pad", row:number, col:number, pressed:boolean} |
 *           {kind:"side", row:number, pressed:boolean} |
 *           {kind:"top", number:number, pressed:boolean} | null}
 */
export function parseLaunchpadMessage(data) {
  if (!data || data.length < 3) return null;
  const type = data[0] & 0xf0;
  if (type !== 0x90 && type !== 0x80 && type !== 0xb0) return null;
  const number = data[1];
  const pressed = type !== 0x80 && data[2] > 0;
  const cell = padCell(number);
  if (cell) return { kind: "pad", ...cell, pressed };
  const side = sideRow(number);
  if (side >= 0) return { kind: "side", row: side, pressed };
  if (number >= TOP.UP && number <= TOP.USER) return { kind: "top", number, pressed };
  return null;
}

/** "#rrggbb" / "#rgb" → [r,g,b] in 0–127, scaled by `level` (0–1). */
export function hexToRgb127(hex, level = 1) {
  let h = String(hex ?? "").replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  if (Number.isNaN(n) || h.length !== 6) return [0, 0, 0];
  const k = Math.max(0, Math.min(1, level));
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round((v / 255) * 127 * k));
}
