import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  padNumber,
  padCell,
  sideRow,
  SIDE,
  TOP,
  LOGO,
  parseLaunchpadMessage,
  rgbLedsMessage,
  programmerModeMessage,
  pickLaunchpadPort,
  pickLaunchpadUnits,
  hexToRgb127,
} from "../src/web-audio/midi/launchpad-mini-mk3.js";
import { LaunchpadSequencer, WINDOW_SIZE, DUAL_WINDOW_SIZE, MODES, HOLD_MS, SWAP_STORAGE_KEY } from "../src/web-audio/midi/launchpad-sequencer.js";

describe("launchpad-mini-mk3 map", () => {
  it("numbers pads from the top-left in programmer layout (81 top-left, 18 bottom-right)", () => {
    expect(padNumber(0, 0)).toBe(81);
    expect(padNumber(0, 7)).toBe(88);
    expect(padNumber(7, 0)).toBe(11);
    expect(padNumber(7, 7)).toBe(18);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) expect(padCell(padNumber(r, c))).toEqual({ row: r, col: c });
    expect(padCell(19)).toBeNull(); // side column
    expect(padCell(91)).toBeNull(); // top row
  });

  it("maps the right column top → bottom", () => {
    expect(SIDE[0]).toBe(89);
    expect(SIDE[7]).toBe(19);
    expect(sideRow(59)).toBe(3);
    expect(sideRow(55)).toBe(-1);
  });

  it("parses pads (note), side and top buttons (CC), press vs release", () => {
    expect(parseLaunchpadMessage([0x90, 81, 127])).toEqual({ kind: "pad", row: 0, col: 0, pressed: true });
    expect(parseLaunchpadMessage([0x90, 81, 0])).toEqual({ kind: "pad", row: 0, col: 0, pressed: false });
    expect(parseLaunchpadMessage([0x80, 18, 64])).toEqual({ kind: "pad", row: 7, col: 7, pressed: false });
    expect(parseLaunchpadMessage([0xb0, 79, 127])).toEqual({ kind: "side", row: 1, pressed: true });
    expect(parseLaunchpadMessage([0xb0, TOP.DOWN, 127])).toEqual({ kind: "top", number: TOP.DOWN, pressed: true });
    expect(parseLaunchpadMessage([0xb0, 99, 127])).toBeNull(); // logo isn't a button
    expect(parseLaunchpadMessage([0xf8])).toBeNull();
  });

  it("builds sysex: programmer mode + batched RGB lighting", () => {
    expect(programmerModeMessage(true)).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x0e, 0x01, 0xf7]);
    expect(programmerModeMessage(false)[7]).toBe(0);
    expect(rgbLedsMessage([[11, [127, 0, 64]], [99, [1, 2, 3]]])).toEqual([
      0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x03, 0x03, 11, 127, 0, 64, 0x03, 99, 1, 2, 3, 0xf7,
    ]);
  });

  it("scales hex colors to 0–127", () => {
    expect(hexToRgb127("#ff0000")).toEqual([127, 0, 0]);
    expect(hexToRgb127("#0f0", 0.5)).toEqual([0, 64, 0]);
    expect(hexToRgb127("nope")).toEqual([0, 0, 0]);
  });

  it("prefers the MIDI interface over the DAW one", () => {
    const mac = [{ name: "Launchpad Mini MK3 LPMiniMK3 DAW Out" }, { name: "Launchpad Mini MK3 LPMiniMK3 MIDI Out" }];
    expect(pickLaunchpadPort(mac).name).toMatch(/MIDI Out/);
    const win = [{ name: "LPMiniMK3 MIDI" }, { name: "MIDIOUT2 (LPMiniMK3 MIDI)" }];
    expect(pickLaunchpadPort(win).name).toMatch(/MIDIOUT2/);
    expect(pickLaunchpadPort([{ name: "Launch Control XL" }])).toBeNull();
  });

  it("groups multiple Launchpad Mini MK3 units cleanly on Windows and macOS", () => {
    const winUnits = pickLaunchpadUnits(
      [
        { name: "LPMiniMK3 MIDI", state: "connected" },
        { name: "MIDIIN2 (LPMiniMK3 MIDI)", state: "connected" },
        { name: "2- LPMiniMK3 MIDI", state: "connected" },
        { name: "MIDIIN2 (2- LPMiniMK3 MIDI)", state: "connected" },
      ],
      [
        { name: "LPMiniMK3 MIDI", state: "connected" },
        { name: "MIDIOUT2 (LPMiniMK3 MIDI)", state: "connected" },
        { name: "2- LPMiniMK3 MIDI", state: "connected" },
        { name: "MIDIOUT2 (2- LPMiniMK3 MIDI)", state: "connected" },
      ],
    );
    expect(winUnits).toHaveLength(2);
    expect(winUnits[0].output.name).toBe("MIDIOUT2 (LPMiniMK3 MIDI)");
    expect(winUnits[1].output.name).toBe("MIDIOUT2 (2- LPMiniMK3 MIDI)");

    const suffixUnits = pickLaunchpadUnits(
      [
        { name: "MIDIIN2 (LPMiniMK3 MIDI)", state: "connected" },
        { name: "MIDIIN2 (LPMiniMK3 MIDI) (2)", state: "connected" },
      ],
      [
        { name: "MIDIOUT2 (LPMiniMK3 MIDI)", state: "connected" },
        { name: "MIDIOUT2 (LPMiniMK3 MIDI) (2)", state: "connected" },
      ],
    );
    expect(suffixUnits).toHaveLength(2);

    const macUnits = pickLaunchpadUnits(
      [
        { id: "m1-daw", name: "Launchpad Mini MK3 LPMiniMK3 DAW In", state: "connected" },
        { id: "m1-midi", name: "Launchpad Mini MK3 LPMiniMK3 MIDI In", state: "connected" },
        { id: "m2-daw", name: "Launchpad Mini MK3 LPMiniMK3 DAW In", state: "connected" },
        { id: "m2-midi", name: "Launchpad Mini MK3 LPMiniMK3 MIDI In", state: "connected" },
      ],
      [
        { id: "o1-daw", name: "Launchpad Mini MK3 LPMiniMK3 DAW Out", state: "connected" },
        { id: "o1-midi", name: "Launchpad Mini MK3 LPMiniMK3 MIDI Out", state: "connected" },
        { id: "o2-daw", name: "Launchpad Mini MK3 LPMiniMK3 DAW Out", state: "connected" },
        { id: "o2-midi", name: "Launchpad Mini MK3 LPMiniMK3 MIDI Out", state: "connected" },
      ],
    );
    expect(macUnits).toHaveLength(2);
    expect(macUnits[0].output.id).toBe("o1-midi");
    expect(macUnits[1].output.id).toBe("o2-midi");
  });
});

// ---- Driver ----

class FakeCtrl extends EventTarget {
  constructor(color, active = []) {
    super();
    this.color = color;
    this.muted = false;
    this.focused = false;
    const steps = Array.from({ length: 16 }, (_, i) => ({ active: active.includes(i) }));
    this.sequencer = {
      get steps() {
        return steps.map((s) => ({ ...s }));
      },
      toggleStep: (i) => {
        steps[i].active = !steps[i].active;
      },
    };
  }
  toggleMute() {
    this.muted = !this.muted;
  }
  soloed = false;
  jams = 0;
  setSoloed(on) {
    this.soloed = !!on;
  }
  jam() {
    this.jams++;
  }
}

function fakePort(name) {
  const p = new EventTarget();
  p.name = name;
  p.state = "connected";
  p.sent = [];
  p.send = (b) => p.sent.push(b);
  p.open = () => Promise.resolve(p);
  return p;
}

function fakeAccess(ports) {
  const a = new EventTarget();
  a.inputs = new Map(ports.inputs.map((p, i) => [`in${i}`, p]));
  a.outputs = new Map(ports.outputs.map((p, i) => [`out${i}`, p]));
  return a;
}

/** Last color sent for each LED, from all RGB sysex messages on a port. */
function ledsSent(port) {
  const leds = new Map();
  for (const m of port.sent) {
    if (m[6] !== 0x03) continue;
    for (let i = 7; i < m.length - 1; i += 5) leds.set(m[i + 1], [m[i + 2], m[i + 3], m[i + 4]]);
  }
  return leds;
}

const press = (input, bytes) => input.dispatchEvent(Object.assign(new Event("midimessage"), { data: new Uint8Array(bytes) }));

describe("LaunchpadSequencer", () => {
  let target, lp, ctrls, inPort, outPort;

  beforeEach(() => {
    localStorage.clear();
    target = new EventTarget();
    lp = new LaunchpadSequencer(target);
    ctrls = Array.from({ length: 6 }, (_, i) => new FakeCtrl(["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff"][i], [i]));
    lp.setInstrumentsProvider(() => ctrls);
    lp.start();
    inPort = fakePort("LPMiniMK3 MIDI In");
    outPort = fakePort("LPMiniMK3 MIDI Out");
    lp.adoptAccess(fakeAccess({ inputs: [inPort], outputs: [outPort] }));
  });

  afterEach(() => {
    lp?.stop?.();
    localStorage.clear();
  });

  it("enters programmer mode on connect", () => {
    expect(lp.connected).toBe(true);
    expect(outPort.sent[0]).toEqual(programmerModeMessage(true));
  });

  it("lays out 4 instruments × 2 rows; active steps full color, lanes faint", () => {
    lp.refresh();
    const leds = ledsSent(outPort);
    expect(leds.get(padNumber(0, 0))).toEqual([127, 0, 0]); // inst 0 step 1 active
    expect(leds.get(padNumber(2, 1))).toEqual([0, 127, 0]); // inst 1 step 2 active
    expect(leds.get(padNumber(1, 0))[0]).toBeGreaterThan(0); // inst 0 step 9: faint red lane
    expect(leds.get(padNumber(1, 0))[0]).toBeLessThan(20);
    expect(leds.get(TOP.UP)).toEqual([0, 0, 0]); // can't scroll up at offset 0
    expect(leds.get(TOP.DOWN)).not.toEqual([0, 0, 0]);
  });

  it("pad presses toggle the right instrument + step (lower row = steps 9–16)", () => {
    press(inPort, [0x90, padNumber(3, 2), 127]); // slot 1, lower row, col 2 → step 10
    expect(ctrls[1].sequencer.steps[10].active).toBe(true);
    press(inPort, [0x90, padNumber(3, 2), 0]); // release ignored
    expect(ctrls[1].sequencer.steps[10].active).toBe(true);
  });

  it("scrolls with ▲▼ (1) and ◀▶ (page), clamped to the list", () => {
    press(inPort, [0xb0, TOP.DOWN, 127]);
    expect(lp.offset).toBe(1);
    press(inPort, [0xb0, TOP.RIGHT, 127]);
    expect(lp.offset).toBe(ctrls.length - WINDOW_SIZE);
    press(inPort, [0xb0, TOP.UP, 127]);
    expect(lp.offset).toBe(1);
    // Pads now address the scrolled window.
    press(inPort, [0x90, padNumber(0, 5), 127]);
    expect(ctrls[1].sequencer.steps[5].active).toBe(true);
  });

  it("side buttons: upper focuses, lower tap mutes (on release)", () => {
    let focused = null;
    ctrls[2].addEventListener("wam-instrument-focus", (e) => (focused = e.detail.controls));
    press(inPort, [0xb0, SIDE[4], 127]);
    expect(focused).toBe(ctrls[2]);
    press(inPort, [0xb0, SIDE[5], 127]);
    expect(ctrls[2].muted).toBe(false); // decided on release (tap vs hold)
    press(inPort, [0xb0, SIDE[5], 0]);
    expect(ctrls[2].muted).toBe(true);
    lp.refresh();
    expect(ledsSent(outPort).get(SIDE[5])).toEqual([127, 0, 0]);
  });

  it("holding mute solos while held; others dim; holding a soloed one un-solos it", () => {
    vi.useFakeTimers();
    try {
      press(inPort, [0xb0, SIDE[1], 127]); // inst 0 mute button down
      vi.advanceTimersByTime(HOLD_MS + 10);
      expect(ctrls[0].soloed).toBe(true);
      expect(ctrls[0].muted).toBe(false);
      lp.refresh();
      const leds = ledsSent(outPort);
      expect(leds.get(SIDE[1])).toEqual([127, 100, 0]); // solo = yellow
      expect(leds.get(padNumber(2, 1))[1]).toBeLessThan(127); // inst 1's active step dimmed (silenced by solo)
      press(inPort, [0xb0, SIDE[1], 0]);
      expect(ctrls[0].soloed).toBe(false); // momentary

      ctrls[1].soloed = true; // latched on screen
      press(inPort, [0xb0, SIDE[3], 127]);
      vi.advanceTimersByTime(HOLD_MS + 10);
      press(inPort, [0xb0, SIDE[3], 0]);
      expect(ctrls[1].soloed).toBe(false);
      expect(ctrls[1].muted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Drums toggles jam mode: 2×2 pad per instrument, tap plays its jam", () => {
    press(inPort, [0xb0, TOP.DRUMS, 127]);
    expect(lp.mode).toBe(MODES.JAM);
    // instrument 5 = second row of blocks (grid rows 2–3), second column (cols 2–3)
    press(inPort, [0x90, padNumber(3, 3), 127]);
    expect(ctrls[5].jams).toBe(1);
    expect(lp.isFlashing(ctrls[5])).toBe(true);
    lp.refresh();
    const leds = ledsSent(outPort);
    expect(leds.get(padNumber(2, 2))).toEqual([0, 127, 127]); // flashing full color (#00ffff)
    expect(leds.get(padNumber(0, 0))[0]).toBeGreaterThan(0); // inst 0 idle pad, dim red
    expect(leds.get(padNumber(0, 0))[0]).toBeLessThan(127);
    expect(leds.get(padNumber(4, 0))).toEqual([0, 0, 0]); // no instrument 8
    expect(leds.get(TOP.DRUMS)[0]).toBe(127); // mode lit
    // Side buttons do nothing in jam mode.
    press(inPort, [0xb0, SIDE[1], 127]);
    press(inPort, [0xb0, SIDE[1], 0]);
    expect(ctrls[0].muted).toBe(false);
    press(inPort, [0xb0, TOP.DRUMS, 127]);
    expect(lp.mode).toBe(MODES.STEPS);
  });

  it("jam mode scrolls by rows of 4 and pages of 16", () => {
    for (let i = 0; i < 20; i++) ctrls.push(new FakeCtrl("#fff"));
    lp.setMode(MODES.JAM);
    press(inPort, [0xb0, TOP.DOWN, 127]);
    expect(lp.offset).toBe(4);
    press(inPort, [0xb0, TOP.RIGHT, 127]);
    expect(lp.offset).toBe(12); // 26 instruments → 7 rows, last page starts at row 3
    press(inPort, [0x90, padNumber(0, 0), 127]);
    expect(ctrls[12].jams).toBe(1);
    target.dispatchEvent(new CustomEvent("wam-instrument-focus-change", { detail: { controls: ctrls[1] } }));
    expect(lp.offset).toBe(0);
  });

  it("follows focus out of the window", () => {
    target.dispatchEvent(new CustomEvent("wam-instrument-focus-change", { detail: { controls: ctrls[5] } }));
    expect(lp.offset).toBe(2);
    target.dispatchEvent(new CustomEvent("wam-instrument-focus-change", { detail: { controls: ctrls[0] } }));
    expect(lp.offset).toBe(0);
  });

  it("only sends LEDs that changed, and lights the playhead white", () => {
    lp.refresh();
    const before = outPort.sent.length;
    lp.refresh();
    expect(outPort.sent.length).toBe(before); // nothing changed → nothing sent

    const seqEl = new EventTarget();
    ctrls[0].sequencer = Object.assign(seqEl, { steps: ctrls[0].sequencer.steps, toggleStep() {} });
    // step-active bubbles from the step-seq element (its e.target); a plain
    // EventTarget can't bubble to `target`, so record the playhead directly.
    lp._playheads.set(seqEl, 0);
    lp.refresh();
    expect(outPort.sent.length).toBe(before + 1);
    expect(ledsSent(outPort).get(padNumber(0, 0))).toEqual([127, 127, 127]);
  });

  it("skips instruments without a sequencer and lights the logo for focus", () => {
    const loop = new FakeCtrl("#888");
    loop.sequencer = null;
    ctrls.splice(1, 0, loop);
    expect(lp.instruments).not.toContain(loop);
    ctrls[0].focused = true;
    lp.refresh();
    expect(ledsSent(outPort).get(LOGO)[0]).toBeGreaterThan(0);
  });

  it("leaves programmer mode on stop", () => {
    lp.stop();
    expect(outPort.sent.at(-1)).toEqual(programmerModeMessage(false));
    expect(lp.connected).toBe(false);
  });

  it("spreads 16 steps across 2 Launchpads (8 instruments × 1 row) with swap L↔R and dual JAM", () => {
    lp.stop();
    localStorage.clear();

    const dualTarget = new EventTarget();
    const dualLp = new LaunchpadSequencer(dualTarget);
    const tenCtrls = Array.from({ length: 10 }, (_, i) =>
      new FakeCtrl("#ff4400", i === 5 ? [0, 10] : [i % 8]),
    );
    dualLp.setInstrumentsProvider(() => tenCtrls);
    dualLp.start();

    const inL = fakePort("LPMiniMK3 MIDI");
    const outL = fakePort("MIDIOUT2 (LPMiniMK3 MIDI)");
    const inR = fakePort("2- LPMiniMK3 MIDI");
    const outR = fakePort("MIDIOUT2 (2- LPMiniMK3 MIDI)");
    dualLp.adoptAccess(fakeAccess({ inputs: [inL, inR], outputs: [outL, outR] }));

    expect(dualLp.dual).toBe(true);
    expect(dualLp.unitCount).toBe(2);
    expect(dualLp.windowSize).toBe(DUAL_WINDOW_SIZE);
    expect(outL.sent[0]).toEqual(programmerModeMessage(true));
    expect(outR.sent[0]).toEqual(programmerModeMessage(true));

    dualLp.refresh();
    const ledsL = ledsSent(outL);
    const ledsR = ledsSent(outR);
    // Instrument 5 sits on row 5 across both units: step 0 on Left, step 10 (col 2) on Right
    expect(ledsL.get(padNumber(5, 0))[0]).toBe(127);
    expect(ledsR.get(padNumber(5, 2))[0]).toBe(127);

    // Pad presses: Left row 5 col 3 -> step 3; Right row 5 col 4 -> step 12 (8 + 4)
    press(inL, [0x90, padNumber(5, 3), 127]);
    press(inR, [0x90, padNumber(5, 4), 127]);
    expect(tenCtrls[5].sequencer.steps[3].active).toBe(true);
    expect(tenCtrls[5].sequencer.steps[12].active).toBe(true);

    // Side buttons: Left SIDE[5] = Focus, Right SIDE[5] = Mute/Solo
    let focused = null;
    tenCtrls[5].addEventListener("wam-instrument-focus", (e) => (focused = e.detail.controls));
    press(inL, [0xb0, SIDE[5], 127]);
    expect(focused).toBe(tenCtrls[5]);

    press(inR, [0xb0, SIDE[5], 127]);
    press(inR, [0xb0, SIDE[5], 0]);
    expect(tenCtrls[5].muted).toBe(true);

    // Hold Right SIDE[5] for HOLD_MS solos instrument 5 momentarily
    vi.useFakeTimers();
    try {
      press(inR, [0xb0, SIDE[5], 127]);
      vi.advanceTimersByTime(HOLD_MS + 10);
      expect(tenCtrls[5].soloed).toBe(true);
      press(inR, [0xb0, SIDE[5], 0]);
      expect(tenCtrls[5].soloed).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    // Pressing TOP.USER swaps L <-> R roles and persists to localStorage
    press(inL, [0xb0, TOP.USER, 127]);
    expect(dualLp.swapped).toBe(true);
    expect(localStorage.getItem(SWAP_STORAGE_KEY)).toBe("1");
    expect(dualLp.boundPorts.units[0].output).toBe(outR);
    expect(dualLp.boundPorts.units[1].output).toBe(outL);

    // Now inR owns steps 1..8 (row 1 col 6 -> step 6)
    press(inR, [0x90, padNumber(1, 6), 127]);
    expect(tenCtrls[1].sequencer.steps[6].active).toBe(true);

    // Swap back cleanly
    dualLp.swapUnits();
    expect(dualLp.swapped).toBe(false);
    expect(localStorage.getItem(SWAP_STORAGE_KEY)).toBeNull();

    // Dual JAM spans 32 instruments (0..15 Left, 16..31 Right)
    for (let i = 0; i < 20; i++) tenCtrls.push(new FakeCtrl("#fff"));
    dualLp.setMode(MODES.JAM);
    expect(dualLp.windowSize).toBe(32);
    press(inR, [0x90, padNumber(0, 0), 127]);
    expect(tenCtrls[16].jams).toBe(1);

    dualLp.stop();
    expect(outL.sent.at(-1)).toEqual(programmerModeMessage(false));
    expect(outR.sent.at(-1)).toEqual(programmerModeMessage(false));
  });
});
