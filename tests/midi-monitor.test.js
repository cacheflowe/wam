import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../src/web-audio/ui/midi-input-picker.js";
import "../src/web-audio/ui/midi-monitor.js";
import { LedFeedback } from "../src/web-audio/midi/led-feedback.js";
import { LaunchpadSequencer } from "../src/web-audio/midi/launchpad-sequencer.js";
import { LaunchkeyController } from "../src/web-audio/midi/launchkey-controller.js";
import { ensureMidiInputSource } from "../src/web-audio/input/midi-source.js";

function makeMockPort(id, name, { manufacturer = "Test", state = "connected", connection = "closed", failOpen = false } = {}) {
  const listeners = new Map();
  const port = {
    id,
    name,
    manufacturer,
    state,
    connection,
    onmidimessage: null,
    sent: [],
    open: vi.fn(async () => {
      if (failOpen) throw new Error(`Busy lock on ${name}`);
      port.connection = "open";
      return port;
    }),
    send: vi.fn((bytes) => {
      port.sent.push([...bytes]);
    }),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emitMidi(bytes) {
      const ev = { data: new Uint8Array(bytes) };
      if (typeof port.onmidimessage === "function") port.onmidimessage(ev);
      for (const fn of listeners.get("midimessage") ?? []) fn(ev);
    },
    _listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return port;
}

function make4DeviceAccess() {
  const lcxlIn = makeMockPort("in-lcxl", "Launch Control XL");
  const lcxlOut = makeMockPort("out-lcxl", "MIDIOUT2 (Launch Control XL)");
  const lpIn = makeMockPort("in-lp", "LPMiniMK3 MIDI");
  const lpOut = makeMockPort("out-lp", "LPMiniMK3 MIDI");
  const lkIn = makeMockPort("in-lk", "LKMK3 MIDI");
  const lkDawIn = makeMockPort("in-lk-daw", "MIDIIN2 (LKMK3 MIDI)");
  const lkDawOut = makeMockPort("out-lk-daw", "MIDIOUT2 (LKMK3 MIDI)");
  const arturiaIn = makeMockPort("in-arturia", "Arturia BeatStep", { manufacturer: "Arturia" });
  const arturiaOut = makeMockPort("out-arturia", "Arturia BeatStep", { manufacturer: "Arturia" });

  const stateListeners = new Set();
  const access = {
    sysexEnabled: true,
    onstatechange: null,
    inputs: new Map([
      [lcxlIn.id, lcxlIn],
      [lpIn.id, lpIn],
      [lkIn.id, lkIn],
      [lkDawIn.id, lkDawIn],
      [arturiaIn.id, arturiaIn],
    ]),
    outputs: new Map([
      [lcxlOut.id, lcxlOut],
      [lpOut.id, lpOut],
      [lkDawOut.id, lkDawOut],
      [arturiaOut.id, arturiaOut],
    ]),
    addEventListener(type, fn) {
      if (type === "statechange") stateListeners.add(fn);
    },
    removeEventListener(type, fn) {
      stateListeners.delete(fn);
    },
    emitStateChange() {
      const ev = { port: null };
      if (typeof access.onstatechange === "function") access.onstatechange(ev);
      for (const fn of stateListeners) fn(ev);
    },
  };

  return {
    access,
    ports: { lcxlIn, lcxlOut, lpIn, lpOut, lkIn, lkDawIn, lkDawOut, arturiaIn, arturiaOut },
  };
}

describe("<wam-midi-monitor> device inventory and debug controls", () => {
  let origReqMidi;
  let driversToStop = [];

  beforeEach(() => {
    localStorage.clear();
    origReqMidi = navigator.requestMIDIAccess;
    driversToStop = [];
  });

  afterEach(() => {
    document.body.innerHTML = "";
    for (const d of driversToStop) d.stop?.();
    driversToStop = [];
    localStorage.clear();
    if (origReqMidi === undefined) delete navigator.requestMIDIAccess;
    else navigator.requestMIDIAccess = origReqMidi;
  });

  it("lists all 4 connected controllers with driver ownership badges via single shared MIDIAccess", async () => {
    const { access } = make4DeviceAccess();
    const reqSpy = vi.fn(async () => access);
    navigator.requestMIDIAccess = reqSpy;

    const ledFeedback = new LedFeedback(document);
    const launchpadSequencer = new LaunchpadSequencer(document);
    const launchkeyController = new LaunchkeyController(document);
    launchpadSequencer.start();
    launchkeyController.start();
    driversToStop.push(ledFeedback, launchpadSequencer, launchkeyController);

    const picker = document.createElement("wam-midi-input-picker");
    picker.setAttribute("sysex", "");
    picker.addEventListener("midi-access-ready", (e) => {
      ledFeedback.adoptAccess(e.detail.access);
      launchpadSequencer.adoptAccess(e.detail.access);
      launchkeyController.adoptAccess(e.detail.access);
    });

    const monitor = document.createElement("wam-midi-monitor");
    monitor.configure({ picker, drivers: { ledFeedback, launchpadSequencer, launchkeyController } });
    document.body.append(picker, monitor);

    // Before connecting, status shows disconnected and Connect / Rescan acquires access
    expect(monitor.querySelector("[data-wmm-status]").textContent).toContain("Not connected");
    monitor.querySelector("[data-wmm-rescan]").click();
    await picker._requestPromise;
    await Promise.resolve();

    expect(reqSpy).toHaveBeenCalledTimes(1);
    expect(monitor.querySelector("[data-wmm-status]").textContent).toContain("Connected · 5 in / 4 out · SysEx: on");

    // All 5 inputs + 4 outputs (all 4 devices, including unclaimed Arturia BeatStep) are listed
    const rows = [...monitor.querySelectorAll("[data-wmm-port-id]")];
    expect(rows).toHaveLength(9);

    const rowFor = (id) => rows.find((r) => r.getAttribute("data-wmm-port-id") === id);
    expect(rowFor("in-lcxl").textContent).toContain("PICKER");
    expect(rowFor("out-lcxl").textContent).toContain("LCXL LED");
    expect(rowFor("in-lp").textContent).toContain("LAUNCHPAD");
    expect(rowFor("in-lk").textContent).toContain("LK KEYS");
    expect(rowFor("in-lk-daw").textContent).toContain("LK DAW");
    expect(rowFor("in-arturia").textContent).toContain("UNCLAIMED");
    expect(rowFor("out-arturia").textContent).toContain("UNCLAIMED");

    // Rescan button re-runs driver rescan without opening a second MIDIAccess
    const rescanSpy = vi.spyOn(launchpadSequencer, "rescanPorts");
    monitor.querySelector("[data-wmm-rescan]").click();
    await Promise.resolve();
    expect(rescanSpy).toHaveBeenCalledTimes(1);
    expect(reqSpy).toHaveBeenCalledTimes(1);
  });

  it("supports Listen All raw sniffing without clobbering onmidimessage, plus Open error, Use, Ping, and Test Signal", async () => {
    vi.useFakeTimers();
    const { access, ports } = make4DeviceAccess();
    const busyIn = makeMockPort("in-busy", "Busy Windows Synth", { failOpen: true });
    access.inputs.set(busyIn.id, busyIn);
    navigator.requestMIDIAccess = vi.fn(async () => access);

    ensureMidiInputSource();

    const ledFeedback = new LedFeedback(document);
    const launchpadSequencer = new LaunchpadSequencer(document);
    const launchkeyController = new LaunchkeyController(document);
    launchpadSequencer.start();
    launchkeyController.start();
    driversToStop.push(ledFeedback, launchpadSequencer, launchkeyController);

    const picker = document.createElement("wam-midi-input-picker");
    picker.setAttribute("sysex", "");
    const monitor = document.createElement("wam-midi-monitor");
    monitor.configure({ picker, drivers: { ledFeedback, launchpadSequencer, launchkeyController } });
    document.body.append(picker, monitor);

    await picker.requestAccess();

    // 1. Listen All captures incoming signal on the unclaimed 4th controller & preserves picker's onmidimessage
    const origPickerHandler = ports.lcxlIn.onmidimessage;
    expect(typeof origPickerHandler).toBe("function");

    monitor.querySelector("[data-wmm-sniff]").click();
    await vi.runAllTicks();
    expect(monitor.querySelector("[data-wmm-sniff]").dataset.active).toBe("true");
    expect(ports.lcxlIn.onmidimessage).toBe(origPickerHandler);

    ports.arturiaIn.emitMidi([0x90, 64, 110]);
    const arturiaRow = monitor.querySelector('[data-wmm-port-id="in-arturia"]');
    expect(arturiaRow.querySelector("[data-wmm-port-last]").textContent).toContain("ch1 note 64 vel 110 [90 40 6e]");
    expect(monitor.querySelector(".wmm-log").textContent).toContain("raw:Arturia BeatStep");

    // Busy Windows port open error surfaces inline on that row
    const busyRow = monitor.querySelector('[data-wmm-port-id="in-busy"]');
    expect(busyRow.querySelector("[data-wmm-port-error]").textContent).toContain("Busy lock on Busy Windows Synth");

    // 2. Per-port Use selects the unclaimed non-dedicated device in the picker
    arturiaRow.querySelector("[data-wmm-port-use]").click();
    expect(picker.selectedInput).toBe(ports.arturiaIn);

    // 3. Per-port Ping sends Note On then Note Off after 120ms on output port
    const artOutRow = monitor.querySelector('[data-wmm-port-id="out-arturia"]');
    artOutRow.querySelector("[data-wmm-port-ping]").click();
    await vi.runAllTicks();
    expect(ports.arturiaOut.sent).toHaveLength(1);
    expect(ports.arturiaOut.sent[0]).toEqual([0x90, 60, 0x40]);
    vi.advanceTimersByTime(130);
    expect(ports.arturiaOut.sent).toHaveLength(2);
    expect(ports.arturiaOut.sent[1]).toEqual([0x80, 60, 0x00]);

    // 4. Test Signal injects synthetic wam-midi-message through MidiInputSource -> monitor log
    monitor.querySelector("[data-wmm-test-signal]").click();
    expect(monitor.querySelector(".wmm-log").textContent).toContain("midi:M60");

    // 5. Disconnecting removes raw sniff listeners cleanly
    expect(ports.arturiaIn._listenerCount("midimessage")).toBeGreaterThan(0);
    monitor.remove();
    expect(ports.arturiaIn._listenerCount("midimessage")).toBe(0);

    vi.useRealTimers();
  });
});
