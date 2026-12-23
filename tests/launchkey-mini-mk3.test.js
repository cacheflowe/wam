import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/transport.js";
import "../src/web-audio/ui/tracker-view.js";
import "../src/web-audio/ui/launchkey-map.js";
import WamMidiInputPicker from "../src/web-audio/ui/midi-input-picker.js";
import "../src/app/playground.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynthBlipFX from "../src/web-audio/instruments/synth-blipfx.js";
import Kick808 from "../src/web-audio/instruments/perc-kick.js";
import { ensureMidiInputSource } from "../src/web-audio/input/midi-source.js";
import { SequencerHardware } from "../src/web-audio/midi/sequencer-hardware.js";
import { PerformanceSurface, MODES as PS_MODES } from "../src/web-audio/midi/performance-surface.js";
import { bindingFor, COMMANDS } from "../src/web-audio/midi/launch-control-xl.js";
import { COMMAND_EVENT, registerCommandBinding } from "../src/web-audio/input/input-bindings.js";
import { Conductor } from "../src/web-audio/global/evolver.js";
import {
  DAW_BUTTONS,
  DRUM_PADS_TOP,
  DRUM_PADS_BOTTOM,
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
    expect(parseLaunchkeyMidiMessage([0x99, 40, 110])).toMatchObject({ kind: "drumPad", row: 0, col: 0, index: 0, pressed: true });
    expect(parseLaunchkeyMidiMessage([0x99, 48, 110])).toMatchObject({ kind: "drumPad", row: 0, col: 4, index: 4, pressed: true });
    expect(parseLaunchkeyMidiMessage([0x99, 51, 110])).toMatchObject({ kind: "drumPad", row: 0, col: 7, index: 7, pressed: true });
    expect(parseLaunchkeyMidiMessage([0x99, 36, 110])).toMatchObject({ kind: "drumPad", row: 1, col: 0, index: 8, pressed: true });
    expect(parseLaunchkeyMidiMessage([0x99, 47, 110])).toMatchObject({ kind: "drumPad", row: 1, col: 7, index: 15, pressed: true });
    expect(DRUM_PADS_TOP).toEqual([40, 41, 42, 43, 48, 49, 50, 51]);
    expect(DRUM_PADS_BOTTOM).toEqual([36, 37, 38, 39, 44, 45, 46, 47]);
    expect(parseLaunchkeyMidiMessage([0xb0, 21, 64]).kind).toBe("knob");

    expect(parseLaunchkeyDawMessage([0x90, PADS_TOP[1], 127])).toMatchObject({ kind: "pad", row: 0, col: 1, pressed: true });
    expect(parseLaunchkeyDawMessage([0x90, PADS_BOTTOM[2], 127])).toMatchObject({ kind: "pad", row: 1, col: 2, pressed: true });
    expect(parseLaunchkeyDawMessage([0xbf, 115, 127])).toEqual({ kind: "button", id: "play", pressed: true });
    expect(parseLaunchkeyDawMessage([0xb0, 28, 127])).toEqual({ kind: "knob", index: 7, value: 1 });
  });

  it("defaults to Jam pads tracking Launchpad window, cycles Jam <-> Steps, toggles Steps on press, and edits pitch on hold+key", () => {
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
    expect(ctrl._seqPanel.swingInput.value).toBe(75);

    // Live MIDI key while record-armed writes Tracker row & advances cursor
    tracker.setCursor(1, 4);
    tracker.editStep = 1;
    midiIn.onmidimessage({ data: [0x90, 60, 118] });
    expect(ctrl.sequencer.steps[4].active).toBe(true);
    expect(ctrl.sequencer.steps[4].accent).toBe(true);
    expect(tracker.cursorRow).toBe(5);

    // Scene Launch cycles JAM -> STEPS (Active Sequence Editor)
    expect(LK_MODES.GLOBAL).toBeUndefined();
    dawIn.onmidimessage({ data: [0xbf, DAW_BUTTONS.SCENE_LAUNCH, 127] });
    expect(driver.mode).toBe(LK_MODES.STEPS);

    // Tap step 3 (row 0, col 2) toggles immediately on PRESS (not release)
    const initialActive = ctrl.sequencer.steps[2].active;
    dawIn.onmidimessage({ data: [0x90, PADS_TOP[2], 127] });
    expect(ctrl.sequencer.steps[2].active).toBe(!initialActive);
    dawIn.onmidimessage({ data: [0x80, PADS_TOP[2], 0] });
    expect(ctrl.sequencer.steps[2].active).toBe(!initialActive);

    // Standalone Ch 10 Drum-mode pad note 40 maps to row 0, col 0 (step 1) and toggles immediately on press
    const step0Before = ctrl.sequencer.steps[0].active;
    midiIn.onmidimessage({ data: [0x99, 40, 115] });
    expect(ctrl.sequencer.steps[0].active).toBe(!step0Before);
    midiIn.onmidimessage({ data: [0x89, 40, 0] });
    expect(ctrl.sequencer.steps[0].active).toBe(!step0Before);

    // Hold an already-active step 7 (press toggles it off temporarily) and press MIDI key 62 -> forces step 7 active with note=62, release leaves it active!
    driver.setScaleSnap(false);
    ctrl.sequencer.updateStep(6, { active: true, note: 48 });
    tracker.setCursor(1, 0);
    dawIn.onmidimessage({ data: [0x90, PADS_TOP[6], 127] });
    expect(ctrl.sequencer.steps[6].active).toBe(false); // immediate press toggle
    midiIn.onmidimessage({ data: [0x90, 62, 100] });
    expect(ctrl.sequencer.steps[6].active).toBe(true);
    expect(ctrl.sequencer.steps[6].note).toBe(62);
    dawIn.onmidimessage({ data: [0x80, PADS_TOP[6], 0] });
    expect(ctrl.sequencer.steps[6].active).toBe(true);
    expect(ctrl.sequencer.steps[6].note).toBe(62);
    expect(tracker.cursorRow).toBe(0); // tracker ignored consumedByStepHold note

    // Scene Launch again cycles STEPS -> JAM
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
    expect(map.querySelectorAll("wam-knob[data-midi-mirror]").length).toBe(8);
    expect(map.querySelectorAll(".wam-midi-dial").length).toBe(0);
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

    const col = document.body.querySelector(".wam-side-column");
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

  it("matches Windows LKMK3 port names, isolates Launchkey from <wam-midi-input-picker>, plays 25 keys live, and guards Tracker recording", async () => {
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

    // Keys play focused instrument live (even stopped in Rack view) without triggering transport commands!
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
    expect(playSpy).toHaveBeenCalledTimes(3);

    // Mount <wam-tracker> UNFOCUSED and NOT armed: live keys do NOT overwrite Tracker cells!
    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => [ctrl]);
    document.body.appendChild(tracker);
    ctrl.sequencer.updateStep(3, { active: false, note: 48 });
    tracker.setCursor(0, 3);
    lkPort.onmidimessage({ data: [0x90, 66, 100] }); // F#4
    expect(ctrl.sequencer.steps[3].active).toBe(false);
    expect(playSpy).toHaveBeenCalledTimes(4);

    // Focus Tracker grid: key press writes cursor step AND does NOT double-trigger ctrl.playNote (detail.playedLive = true)
    tracker.querySelector(".wam-trk-grid").focus();
    lkPort.onmidimessage({ data: [0x90, 66, 100] });
    expect(ctrl.sequencer.steps[3].active).toBe(true);
    expect(ctrl.sequencer.steps[3].note).toBe(66);
    expect(playSpy).toHaveBeenCalledTimes(5);

    driver.stop();
  });

  it("prevents Launchkey notes on focused Acid from leaking into BlipFX in Tracker, non-LCXL ports, or stale section focus", () => {
    const ctx = new AudioContext();
    const blipCtrl = document.createElement("wam-synth-blipfx-controls");
    const acidCtrl = document.createElement("wam-synth-acid-controls");
    document.body.append(blipCtrl, acidCtrl);
    blipCtrl.bind(new WebAudioSynthBlipFX(ctx), ctx, { title: "BlipFX", color: "#c0f" });
    acidCtrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#0f0" });

    // 1. Tracker grid focused with cursor on BlipFX (col 0), while Acid is focused on Launchkey (recordArmed = false)
    blipCtrl.sequencer.updateStep(2, { active: false });
    const blipBefore = blipCtrl.sequencer.steps.map((s) => ({ ...s }));
    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => [blipCtrl, acidCtrl]);
    document.body.appendChild(tracker);
    tracker.setCursor(0, 2);
    tracker.querySelector(".wam-trk-grid").focus();

    const driver = new LaunchkeyController(document);
    driver.setContext({ instruments: () => [blipCtrl, acidCtrl], getFocused: () => acidCtrl });
    driver.setScaleSnap(false);
    driver.start();

    const acidPlaySpy = vi.spyOn(acidCtrl, "playNote");
    driver.pressKey(60, 0.9);
    expect(acidPlaySpy).toHaveBeenCalledTimes(1);
    expect(blipCtrl.sequencer.steps).toEqual(blipBefore);

    // 2. Non-LCXL keyboard selected in generic MIDI input must NEVER drive SequencerHardware, PerformanceSurface, or LCXL commands
    const blipToggleSpy = vi.spyOn(blipCtrl.sequencer, "toggleStep");
    const sh = new SequencerHardware({ queueControlLed() {} }, document);
    sh.start();
    sh.setSequencer(blipCtrl.sequencer);
    const ps = new PerformanceSurface({ output: null, sequencerHardware: sh, target: document });
    ps.setInstrumentsProvider(() => [blipCtrl, acidCtrl]);
    ps.start();
    ps.setMode(PS_MODES.PERFORM);

    registerCommandBinding(bindingFor("device"), COMMANDS.PLAY_STOP);
    const onCmd = vi.fn();
    document.addEventListener(COMMAND_EVENT, onCmd);
    ensureMidiInputSource();
    const randSpy = vi.spyOn(blipCtrl, "randomizePattern");

    // Note 41 = LCXL focus1 / button, Note 59 = LCXL button, Note 105 = LCXL device (PLAY_STOP)
    document.dispatchEvent(new CustomEvent("wam-midi-message", {
      detail: { type: "note", channel: 13, note: 41, velocity: 100, inputName: "Generic USB Keyboard", binding: bindingFor("focus1") },
    }));
    document.dispatchEvent(new CustomEvent("wam-midi-message", {
      detail: { type: "note", channel: 13, note: 59, velocity: 100, inputName: "Generic USB Keyboard", binding: bindingFor("focus7") },
    }));
    document.dispatchEvent(new CustomEvent("wam-midi-message", {
      detail: { type: "note", channel: 13, note: 105, velocity: 127, inputName: "Generic USB Keyboard", binding: bindingFor("device") },
    }));
    expect(blipToggleSpy).not.toHaveBeenCalled();
    expect(randSpy).not.toHaveBeenCalled();
    expect(onCmd).not.toHaveBeenCalled();

    // True Launch Control XL port still drives SequencerHardware, PerformanceSurface, and LCXL commands
    ps.setMode(PS_MODES.STEPS);
    document.dispatchEvent(new CustomEvent("wam-midi-message", {
      detail: { type: "note", channel: 13, note: 41, velocity: 100, inputName: "Launch Control XL", binding: bindingFor("focus1") },
    }));
    expect(blipToggleSpy).toHaveBeenCalledWith(0);
    document.dispatchEvent(new CustomEvent("wam-midi-message", {
      detail: { type: "note", channel: 13, note: 105, velocity: 127, inputName: "Launch Control XL", binding: bindingFor("device") },
    }));
    expect(onCmd).toHaveBeenCalledOnce();

    // 3. Expanding / interacting inside Acid's sections emits preserveLayout focus event for Acid
    const focusEvents = [];
    acidCtrl.addEventListener("wam-instrument-focus", (e) => focusEvents.push(e.detail));
    acidCtrl._seqBtn.click();
    expect(focusEvents.length).toBeGreaterThanOrEqual(1);
    expect(focusEvents.at(-1).controls).toBe(acidCtrl);
    expect(focusEvents.at(-1).preserveLayout).toBe(true);

    document.removeEventListener(COMMAND_EVENT, onCmd);
    ps.stop();
    sh.stop();
    driver.stop();
  });

  it("holds live keys via noteOn until releaseKey / MIDI Note Off and records sustained step length when Rec-armed", () => {
    vi.useFakeTimers();
    try {
      const ctx = new AudioContext();
      const synth = new WebAudioSynthAcid(ctx);
      const ctrl = document.createElement("wam-synth-acid-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(synth, ctx, { title: "Acid", color: "#8f0" });
      ctrl.classList.add("wam-focused");

      const midiIn = { id: "lk-m", name: "Launchkey Mini MK3 MIDI", onmidimessage: null };
      const dawOut = { id: "lk-o", name: "Launchkey Mini MK3 DAW", send: vi.fn() };
      const access = {
        inputs: new Map([["1", midiIn]]),
        outputs: new Map([["2", dawOut]]),
      };

      const driver = new LaunchkeyController(document);
      driver.setContext({
        instruments: () => [ctrl],
        transport: { playing: true, bpm: 120 },
        getFocused: () => ctrl,
      });
      driver.setScaleSnap(false);
      driver.start();
      driver.adoptAccess(access);

      const playSpy = vi.spyOn(ctrl, "playNote");
      const offSpy = vi.spyOn(ctrl, "noteOff");
      const noteOnSpy = vi.spyOn(synth, "noteOn");
      const synthOffSpy = vi.spyOn(synth, "noteOff");

      // Note On via hardware MIDI (0x90) triggers sustain hold, Note Off (0x80) releases
      midiIn.onmidimessage({ data: [0x90, 48, 100] });
      expect(playSpy).toHaveBeenCalledWith(48, expect.objectContaining({ hold: true }));
      expect(noteOnSpy).toHaveBeenCalledTimes(1);
      expect(offSpy).not.toHaveBeenCalled();

      midiIn.onmidimessage({ data: [0x80, 48, 0] });
      expect(offSpy).toHaveBeenCalledWith(48);
      expect(synthOffSpy).toHaveBeenCalledTimes(1);

      // Rec-armed live hold across ~4 sixteenth steps (at 120 BPM, 1 step = 125ms) writes length=4
      ctrl.sequencer.setActiveStep(2);
      driver.toggleRecordArm();
      driver.pressKey(52, 0.9);
      vi.advanceTimersByTime(500);
      driver.releaseKey(52);
      const step = ctrl.sequencer.steps[2];
      expect(step.active).toBe(true);
      expect(step.note).toBe(52);
      expect(step.length).toBe(4);

      driver.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
