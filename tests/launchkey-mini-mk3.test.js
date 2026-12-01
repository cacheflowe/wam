import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/transport.js";
import "../src/web-audio/ui/tracker-view.js";
import "../src/web-audio/ui/launchkey-map.js";
import WamMidiInputPicker from "../src/web-audio/ui/midi-input-picker.js";
import "../src/app/playground.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import Kick808 from "../src/web-audio/instruments/perc-kick.js";
import { Conductor } from "../src/web-audio/global/evolver.js";
import {
  DAW_BUTTONS,
  PADS_TOP,
  PADS_BOTTOM,
  dawModeMessage,
  parseLaunchkeyDawMessage,
  parseLaunchkeyMidiMessage,
  pickLaunchkeyPorts,
} from "../src/web-audio/midi/launchkey-mini-mk3.js";
import { LaunchkeyController, LK_MODES } from "../src/web-audio/midi/launchkey-controller.js";

describe("Novation Launchkey Mini MK3 map, controller & <wam-launchkey-map>", () => {
  const origMatchMedia = window.matchMedia;

  afterEach(() => {
    document.body.innerHTML = "";
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
  });

  it("picks MIDI vs DAW ports cleanly and parses keys, pads, knobs, and transport buttons", () => {
    const inputs = [
      { id: "1", name: "Launchkey Mini MK3 MIDI" },
      { id: "2", name: "Launchkey Mini MK3 DAW Port" },
      { id: "3", name: "Launch Control XL" },
    ];
    const outputs = [
      { id: "4", name: "Launchkey Mini MK3 MIDI" },
      { id: "5", name: "Launchkey Mini MK3 DAW Port" },
    ];
    const picked = pickLaunchkeyPorts(inputs, outputs);
    expect(picked.midiIn.id).toBe("1");
    expect(picked.dawIn.id).toBe("2");
    expect(picked.dawOut.id).toBe("5");

    expect(dawModeMessage(true)).toEqual([0x9f, 0x0c, 0x7f]);
    expect(dawModeMessage(false)).toEqual([0x9f, 0x0c, 0x00]);

    expect(parseLaunchkeyMidiMessage([0x90, 60, 100])).toMatchObject({ kind: "key", note: 60, pressed: true });
    expect(parseLaunchkeyMidiMessage([0x99, 36, 110])).toMatchObject({ kind: "drumPad", index: 0, pressed: true });
    expect(parseLaunchkeyMidiMessage([0xb0, 21, 64]).kind).toBe("knob");

    expect(parseLaunchkeyDawMessage([0x90, PADS_TOP[1], 127])).toMatchObject({ kind: "pad", row: 0, col: 1, pressed: true });
    expect(parseLaunchkeyDawMessage([0x90, PADS_BOTTOM[2], 127])).toMatchObject({ kind: "pad", row: 1, col: 2, pressed: true });
    expect(parseLaunchkeyDawMessage([0xbf, 115, 127])).toEqual({ kind: "button", id: "play", pressed: true });
    expect(parseLaunchkeyDawMessage([0xb0, 28, 127])).toEqual({ kind: "knob", index: 7, value: 1 });
  });

  it("defaults to Jam pads tracking Launchpad window, cycles Jam -> Steps -> Global, and edits step pitch on pad-hold + key", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Acid", color: "#8f0" });
    ctrl.classList.add("wam-focused");

    const kick = new Kick808(ctx);
    const kickCtrl = document.createElement("wam-perc-kick-controls");
    document.body.appendChild(kickCtrl);
    kickCtrl.bind(kick, ctx, { title: "Kick", color: "#f50" });

    const tracks = [kickCtrl, ctrl];
    let windowOffset = 0;

    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 120, color: "#fff" });

    const conductor = new Conductor({ tracks: () => tracks });

    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => tracks);
    document.body.appendChild(tracker);

    const midiIn = { id: "lk-m", name: "Launchkey Mini MK3 MIDI", onmidimessage: null };
    const dawIn = { id: "lk-d", name: "Launchkey Mini MK3 DAW", onmidimessage: null };
    const sent = [];
    const dawOut = { id: "lk-o", name: "Launchkey Mini MK3 DAW", send: (bytes) => sent.push(bytes) };

    const access = {
      inputs: new Map([["1", midiIn], ["2", dawIn]]),
      outputs: new Map([["3", dawOut]]),
    };

    let focused = ctrl;
    const driver = new LaunchkeyController(document);
    driver.setContext({
      instruments: () => tracks,
      transport,
      conductor,
      getFocused: () => focused,
      getWindow: () => ({ offset: windowOffset, size: 4, tracks }),
    });
    driver.start();
    driver.adoptAccess(access);

    // Default mode is JAM: pads 1–16 stay pinned at offset 0 while <= 16 tracks exist
    expect(driver.mode).toBe(LK_MODES.JAM);
    expect(driver.state.pads[0].label).toBe("Kick");
    expect(driver.state.pads[0].inWindow).toBe(true);
    expect(driver.state.pads[1].label).toBe("Acid");

    windowOffset = 1;
    expect(driver.state.pads[0].label).toBe("Kick"); // does NOT shift when <= 16 instruments
    expect(driver.state.pads[0].inWindow).toBe(false);
    expect(driver.state.pads[1].label).toBe("Acid");
    expect(driver.state.pads[1].inWindow).toBe(true);

    // Once > 16 instruments exist AND focus/window passes the 16th (index >= 16), pads shift to reveal 17+
    const extraTracks = Array.from({ length: 16 }, (_, i) => ({ trackTitle: `Extra${i + 3}`, color: "#999" }));
    tracks.push(...extraTracks); // 18 tracks total (indices 0..17)
    windowOffset = 4; // Launchpad window at 4..7 (still <= 16th) -> still offset 0!
    expect(driver.state.windowOffset).toBe(0);
    expect(driver.state.pads[0].label).toBe("Kick");
    expect(driver.state.pads[15].label).toBe("Extra16");

    focused = tracks[16]; // 17th instrument (index 16) -> shifts by 1 (pads show tracks 2..17)
    expect(driver.state.windowOffset).toBe(1);
    expect(driver.state.pads[0].label).toBe("Acid");
    expect(driver.state.pads[15].label).toBe("Extra17");

    // Restore 2-track fixture for remaining assertions
    tracks.length = 2;
    focused = ctrl;
    windowOffset = 0;

    // Hardware Record button arms recording -> syncs to Tracker
    dawIn.onmidimessage({ data: [0xbf, DAW_BUTTONS.RECORD, 127] });
    expect(driver.recordArmed).toBe(true);
    expect(tracker.recordArmed).toBe(true);

    // Global Knobs 1, 6, 8 -> Master Vol, Evolve Energy, Focused Swing
    dawIn.onmidimessage({ data: [0xbf, 21, 64] });
    expect(transport.masterVolume).toBeCloseTo(0.5, 2);
    dawIn.onmidimessage({ data: [0xbf, 26, 127] });
    expect(conductor.energy).toBe(1);
    dawIn.onmidimessage({ data: [0xbf, 28, 127] });
    expect(ctrl._seqPanel.swingInput.value).toBe("75");

    // Live MIDI key while record-armed writes Tracker row & advances cursor
    tracker.setCursor(1, 4);
    tracker.editStep = 1;
    midiIn.onmidimessage({ data: [0x90, 60, 118] });
    expect(ctrl.sequencer.steps[4].active).toBe(true);
    expect(ctrl.sequencer.steps[4].accent).toBe(true);
    expect(tracker.cursorRow).toBe(5);

    // Scene Launch cycles JAM -> STEPS (Active Sequence Editor)
    dawIn.onmidimessage({ data: [0xbf, DAW_BUTTONS.SCENE_LAUNCH, 127] });
    expect(driver.mode).toBe(LK_MODES.STEPS);

    // Tap step 3 (row 0, col 2) without hitting a key -> toggles step on/off
    const initialActive = ctrl.sequencer.steps[2].active;
    dawIn.onmidimessage({ data: [0x90, PADS_TOP[2], 127] });
    dawIn.onmidimessage({ data: [0x80, PADS_TOP[2], 0] });
    expect(ctrl.sequencer.steps[2].active).toBe(!initialActive);

    // Hold step 7 (row 0, col 6) and press MIDI key 62 (with Scale Snap off) -> activates step 7, sets note=62, release keeps it active, and does NOT write to tracker cursor!
    driver.setScaleSnap(false);
    ctrl.sequencer.updateStep(6, { active: false, note: 48 });
    tracker.setCursor(1, 0);
    dawIn.onmidimessage({ data: [0x90, PADS_TOP[6], 127] });
    midiIn.onmidimessage({ data: [0x90, 62, 100] });
    dawIn.onmidimessage({ data: [0x80, PADS_TOP[6], 0] });
    expect(ctrl.sequencer.steps[6].active).toBe(true);
    expect(ctrl.sequencer.steps[6].note).toBe(62);
    expect(tracker.cursorRow).toBe(0); // tracker ignored consumedByStepHold note

    // Scene Launch again cycles STEPS -> GLOBAL -> JAM
    dawIn.onmidimessage({ data: [0xbf, DAW_BUTTONS.SCENE_LAUNCH, 127] });
    expect(driver.mode).toBe(LK_MODES.GLOBAL);
    dawIn.onmidimessage({ data: [0x90, PADS_BOTTOM[6], 127] }); // Global pad 15 = Mute focused
    expect(ctrl.muted).toBe(true);

    dawIn.onmidimessage({ data: [0xbf, DAW_BUTTONS.SCENE_LAUNCH, 127] });
    expect(driver.mode).toBe(LK_MODES.JAM);

    sent.length = 0;
    driver.refresh();
    expect(sent.length).toBeGreaterThan(0);

    driver.stop();
    expect(sent.at(-1)).toEqual([0x9f, 0x0c, 0x00]);
  });

  it("renders interactive <wam-launchkey-map> without hardware (knobs, step hold/latch + 25-key pitch entry)", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Lead", color: "#38bdf8" });

    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 120, color: "#fff" });

    const driver = new LaunchkeyController(document);
    driver.setContext({ instruments: () => [ctrl], transport, getFocused: () => ctrl });
    driver.setScaleSnap(false);
    driver.start();

    const map = document.createElement("wam-launchkey-map");
    map.controller = driver;
    document.body.appendChild(map);

    expect(map.querySelectorAll("[data-lk-knob]").length).toBe(8);
    expect(map.querySelectorAll("[data-lk-pad]").length).toBe(16);
    expect(map.querySelectorAll("[data-lk-key]").length).toBe(25);

    // Switch to Steps mode on screen, right-click pad 10 (index 9) to latch it, click key semitone 7 (G3 = 55)
    map.querySelector('[data-lk-mode="steps"]').click();
    expect(driver.mode).toBe(LK_MODES.STEPS);

    const pad10 = map.querySelector('[data-lk-pad="9"]');
    pad10.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(driver.state.latchedStep).toBe(9);
    expect(pad10.hasAttribute("data-latched")).toBe(true);

    const g3Key = map.querySelector('[data-lk-key="7"]');
    g3Key.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(ctrl.sequencer.steps[9].active).toBe(true);
    expect(ctrl.sequencer.steps[9].note).toBe(55);

    // Drag Knob 0 (Master Vol) upward -> increases transport.masterVolume
    const masterKnob = map.querySelector('[data-lk-knob="0"]');
    masterKnob.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientY: 100 }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientY: 10 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientY: 10 }));
    expect(transport.masterVolume).toBe(1);

    driver.stop();
  });

  it("mounts <wam-launchkey-map> in the right column below Launchpad (<wam-sequencer-overview>) on wide screens", () => {
    window.matchMedia = vi.fn((query) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    const col = document.body.querySelector(".wam-hw-column");
    expect(col).toBeTruthy();

    const overview = col.querySelector("wam-sequencer-overview");
    const lkMap = col.querySelector("wam-launchkey-map");
    expect(overview).toBeTruthy();
    expect(lkMap).toBeTruthy();

    const children = [...col.children];
    expect(children.indexOf(lkMap)).toBeGreaterThan(children.indexOf(overview));

    app.remove();
  });

  it("live-records played MIDI notes directly into focused sequencer step when Rec is armed (even without Tracker mounted)", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Bass", color: "#22c55e" });

    const driver = new LaunchkeyController(document);
    driver.setContext({ instruments: () => [ctrl], getFocused: () => ctrl });
    driver.setScaleSnap(false);
    driver.start();

    // No <wam-tracker> in DOM (Rack view): stopped -> audition only, does not touch step 11
    ctrl.sequencer.updateStep(11, { active: false, note: 48 });
    driver.setRecordArmed(true);
    driver.pressKey(57, 0.95);
    expect(ctrl.sequencer.steps[11].active).toBe(false);

    // Playing on step 11 -> writes pitch + active + accent directly to step 11
    ctrl.sequencer.setActiveStep(11);
    driver.pressKey(57, 0.95);
    expect(ctrl.sequencer.steps[11].active).toBe(true);
    expect(ctrl.sequencer.steps[11].note).toBe(57);
    expect(ctrl.sequencer.steps[11].accent).toBe(true);

    // With <wam-tracker> mounted & visible, live recording writes step 8 without advancing Tracker cursor
    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => [ctrl]);
    document.body.appendChild(tracker);
    tracker.recordArmed = true;
    tracker.setCursor(0, 2);
    tracker.editStep = 1;

    ctrl.sequencer.updateStep(2, { active: false, note: 48 });
    ctrl.sequencer.updateStep(8, { active: false, note: 48 });
    ctrl.sequencer.setActiveStep(8);
    driver.pressKey(64, 0.75);
    expect(ctrl.sequencer.steps[8].active).toBe(true);
    expect(ctrl.sequencer.steps[8].note).toBe(64);
    expect(ctrl.sequencer.steps[2].active).toBe(false);
    expect(tracker.cursorRow).toBe(2);

    driver.stop();
  });

  it("matches Windows LKMK3 port names, isolates Launchkey from <wam-midi-input-picker>, and never toggles transport or plays when idle", async () => {
    const winPicked = pickLaunchkeyPorts(
      [
        { id: "k1", name: "LKMK3 MIDI" },
        { id: "k2", name: "MIDIIN2 (LKMK3 MIDI)" },
      ],
      [
        { id: "o1", name: "LKMK3 MIDI" },
        { id: "o2", name: "MIDIOUT2 (LKMK3 MIDI)" },
      ],
    );
    expect(winPicked.midiIn.id).toBe("k1");
    expect(winPicked.dawIn.id).toBe("k2");
    expect(winPicked.dawOut.id).toBe("o2");

    // Stale saved Launchkey port in localStorage is cleared by <wam-midi-input-picker> so keys never hit wam-midi-message / PLAY_STOP
    const lkPort = { id: "k1", name: "LKMK3 MIDI", state: "connected", onmidimessage: null };
    localStorage.setItem(WamMidiInputPicker.STORAGE_KEY, "k1");
    const origReq = navigator.requestMIDIAccess;
    navigator.requestMIDIAccess = () =>
      Promise.resolve({
        inputs: new Map([["k1", lkPort]]),
        outputs: new Map(),
        onstatechange: null,
      });

    const picker = new WamMidiInputPicker();
    document.body.appendChild(picker);
    await Promise.resolve();
    await picker._requestPromise;
    expect(picker.value).toBeNull();
    expect(lkPort.onmidimessage).toBeNull();
    expect(localStorage.getItem(WamMidiInputPicker.STORAGE_KEY)).toBeNull();
    navigator.requestMIDIAccess = origReq;

    // Keys do NOT trigger playNote/jams/transport when idle in Rack view, and DO edit visible Tracker without DOM focus
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Acid", color: "#0f0" });
    const playSpy = vi.spyOn(ctrl, "playNote");

    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 120, color: "#fff" });

    const driver = new LaunchkeyController(document);
    driver.setContext({ instruments: () => [ctrl], transport, getFocused: () => ctrl });
    driver.setScaleSnap(false);
    driver.start();
    driver.adoptAccess({ inputs: new Map([["k1", lkPort]]), outputs: new Map() });

    // Send Note 60, Note 96 (DAW pad 0 number), and Ch 13 Note 105 (LCXL PLAY_STOP number) on the keyboard port
    lkPort.onmidimessage({ data: [0x90, 60, 100] });
    lkPort.onmidimessage({ data: [0x90, 96, 100] });
    lkPort.onmidimessage({ data: [0x9c, 105, 127] });
    expect(transport.playing).toBe(false);
    expect(playSpy).not.toHaveBeenCalled();

    // Open <wam-tracker> (without focusing .wam-trk-grid): key press immediately sets cursor step note
    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => [ctrl]);
    document.body.appendChild(tracker);
    tracker.setCursor(0, 3);
    lkPort.onmidimessage({ data: [0x90, 66, 100] }); // F#4 (chromatic, outside F minor)
    expect(ctrl.sequencer.steps[3].active).toBe(true);
    expect(ctrl.sequencer.steps[3].note).toBe(66);
    expect(playSpy).toHaveBeenCalledTimes(1);

    driver.stop();
  });
});
