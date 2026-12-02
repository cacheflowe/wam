import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/value-hud.js";
import "../src/web-audio/ui/mixer-panel.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import { Conductor, TrackEvolver } from "../src/web-audio/global/evolver.js";
import { Events } from "../src/web-audio/global/events.js";
import { UndoHistory, undoHistory } from "../src/web-audio/global/undo-history.js";
import { flushGestures, recordValueChange, startUndoRecording } from "../src/web-audio/global/undo-recorder.js";
import { LaunchkeyController } from "../src/web-audio/midi/launchkey-controller.js";
import { markUserGesture } from "../src/web-audio/global/user-gesture.js";
import "../src/web-audio/ui/transport.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mkKnob(value = 0.2) {
  const knob = document.createElement("wam-knob");
  knob.setAttribute("label", "Cutoff");
  knob.setAttribute("param", "cutoff");
  knob.setAttribute("min", "0");
  knob.setAttribute("max", "1");
  knob.setAttribute("step", "0.01");
  knob.setAttribute("value", String(value));
  document.body.appendChild(knob);
  return knob;
}

/** What a hardware controller does: mark the gesture, set the value, then announce it. */
function moveLikeHardware(knob, v) {
  markUserGesture(knob);
  knob.value = v;
  knob.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param: "cutoff", value: v } }));
}

describe("UndoHistory", () => {
  it("undoes, redoes, drops a redo branch on new edits and skips invalid entries", () => {
    const h = new UndoHistory();
    let v = 0;
    const entry = (from, to, valid) => ({ label: `${from}→${to}`, undo: () => (v = from), redo: () => (v = to), valid });
    v = 1;
    h.push(entry(0, 1));
    v = 2;
    h.push(entry(1, 2));
    expect(h.canUndo).toBe(true);
    expect(h.undo()).toBe("1→2");
    expect(v).toBe(1);
    expect(h.redo()).toBe("1→2");
    expect(v).toBe(2);

    h.undo();
    h.push(entry(1, 9)); // new edit clears redo
    expect(h.canRedo).toBe(false);

    h.push(entry(9, 5, () => false)); // target vanished → skipped
    expect(h.undo()).toBe("1→9");
    expect(h.undo()).toBe("0→1");
    expect(h.undo()).toBe(null);
  });
});

describe("undo recorder, value HUD feed & <wam-value-hud>", () => {
  let stop;
  beforeEach(() => {
    undoHistory.clear();
    stop = startUndoRecording(document);
  });
  afterEach(() => {
    vi.useRealTimers();
    flushGestures();
    stop();
    undoHistory.clear();
    document.body.innerHTML = "";
  });

  it("coalesces a knob drag into one undo step that remembers where it started, and announces start + live values", () => {
    const knob = mkKnob(0.2);
    const huds = [];
    document.addEventListener(Events.VALUE_HUD, (e) => huds.push(e.detail));

    moveLikeHardware(knob, 0.5);
    moveLikeHardware(knob, 0.8);

    const last = huds.at(-1);
    expect(last.label).toBe("Cutoff");
    expect(last.display).toBe("0.80");
    expect(last.startDisplay).toBe("0.20");

    undoHistory.undo(); // flushes the open gesture first
    expect(knob.value).toBeCloseTo(0.2, 5);
    undoHistory.redo();
    expect(knob.value).toBeCloseTo(0.8, 5);

    // HUD Reset goes back to the start value through the normal path (so it is undoable too)
    last.reset();
    expect(knob.value).toBeCloseTo(0.2, 5);
    undoHistory.undo();
    expect(knob.value).toBeCloseTo(0.8, 5);
  });

  it("undoes and redoes a sequencer step edit from any source", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Bass", color: "#0f0" });

    const seq = ctrl.sequencer;
    seq.updateStep(5, { active: false, note: 48 });
    flushGestures();
    undoHistory.clear();

    seq.updateStep(5, { active: true, note: 55 });
    flushGestures();
    expect(seq.steps[5]).toMatchObject({ active: true, note: 55 });

    undoHistory.undo();
    expect(seq.steps[5]).toMatchObject({ active: false, note: 48 });
    undoHistory.redo();
    expect(seq.steps[5]).toMatchObject({ active: true, note: 55 });
  });

  it("records the Launchkey global knobs (Energy) so they can be undone", () => {
    const conductor = new Conductor({ tracks: () => [] });
    conductor.energy = 0.3;
    const driver = new LaunchkeyController(document);
    driver.setContext({ instruments: () => [], conductor });

    const huds = [];
    document.addEventListener(Events.VALUE_HUD, (e) => huds.push(e.detail));
    driver.setKnob(5, 0.9);
    expect(conductor.energy).toBeCloseTo(0.9, 5);
    expect(huds.at(-1)).toMatchObject({ label: "Energy", display: "90%", startDisplay: "30%" });

    undoHistory.undo();
    expect(conductor.energy).toBeCloseTo(0.3, 5);
  });

  it("<wam-value-hud> keeps its top undo/redo nub visible, slides open for live + 'was' values, resets, and drives undo / redo", () => {
    vi.useFakeTimers();
    const hud = document.createElement("wam-value-hud");
    document.body.appendChild(hud);
    expect(hud.hidden).toBe(false);
    expect(hud.hasAttribute("data-active")).toBe(false);
    expect(hud.querySelector(".wam-vh-nub")).toBeTruthy();
    expect(hud.querySelectorAll(".wam-vh-nub .wam-vh-btn").length).toBe(2);

    let resets = 0;
    document.dispatchEvent(
      new CustomEvent(Events.VALUE_HUD, { detail: { key: "k", label: "Kick · Volume", display: "0.70", startDisplay: "0.25", reset: () => resets++ } }),
    );
    expect(hud.hasAttribute("data-active")).toBe(true);
    expect(hud.querySelector(".wam-vh-value").textContent).toBe("0.70");
    expect(hud.querySelector(".wam-vh-was").textContent).toBe("was 0.25");

    // a later update in the same burst keeps the ORIGINAL start value
    document.dispatchEvent(
      new CustomEvent(Events.VALUE_HUD, { detail: { key: "k", label: "Kick · Volume", display: "0.90", startDisplay: "0.70", reset: () => resets += 10 } }),
    );
    expect(hud.querySelector(".wam-vh-was").textContent).toBe("was 0.25");
    hud.querySelectorAll(".wam-vh-btn")[0].dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    expect(resets).toBe(1);

    // undo button + Ctrl+Z
    const knob = mkKnob(0.2);
    moveLikeHardware(knob, 0.9);
    flushGestures();
    hud.querySelectorAll(".wam-vh-btn")[1].dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    expect(knob.value).toBeCloseTo(0.2, 5);
    expect(hud.querySelector(".wam-vh-label").textContent).toBe("↶ Undid");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true, bubbles: true }));
    expect(knob.value).toBeCloseTo(0.9, 5);

    // Auto-collapses readout drawer after HIDE_MS while keeping the nub visible
    vi.advanceTimersByTime(3100);
    expect(hud.hasAttribute("data-active")).toBe(false);
    expect(hud.hidden).toBe(false);
  });
});

describe("press guard (taps must not be lost to re-renders)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("<wam-mixer> keeps its DOM while a finger is down and re-renders after release", async () => {
    const mixer = document.createElement("wam-mixer");
    mixer.setInstrumentsProvider(() => []);
    document.body.appendChild(mixer);
    await sleep(40);

    const head = mixer.querySelector(".wam-mix-head");
    expect(head).toBeTruthy();

    mixer.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    document.dispatchEvent(new CustomEvent(Events.CONTROLS_CHANGE));
    await sleep(40);
    expect(head.isConnected).toBe(true); // not torn down under the finger

    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    await sleep(40);
    expect(head.isConnected).toBe(false); // deferred render ran after release
    expect(mixer.querySelector(".wam-mix-head")).toBeTruthy();
  });
});

describe("evolve / undo wiring", () => {
  const clone = (s) => JSON.parse(JSON.stringify(s));

  function mkCtrl() {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Bass", color: "#0f0" });
    // deterministic evolver (bypasses the lazy default, seeding rng)
    const ev = new TrackEvolver(ctrl._evolveAdapter(), { rng: () => 0.42 });
    ctrl.__evolver = ev;
    return { ctrl, ev };
  }

  beforeEach(() => { undoHistory.clear(); });
  afterEach(() => { undoHistory.clear(); document.body.innerHTML = ""; });

  it("evolveNow records an undoable entry: undo restores steps and home, redo re-applies", () => {
    const { ctrl, ev } = mkCtrl();
    const beforeSteps = clone(ctrl._seqPanel.patterns.A.steps);
    const beforeHome = clone(ev.home("A"));

    const op = ctrl.evolveNow(0.5);
    expect(op).toBeTruthy();

    const afterSteps = clone(ctrl._seqPanel.patterns.A.steps);
    const afterHome = clone(ev.home("A"));
    expect(afterSteps).not.toEqual(beforeSteps);
    expect(afterHome).not.toEqual(beforeHome);
    expect(afterSteps).toEqual(afterHome); // no variation: home === steps

    undoHistory.undo();
    expect(clone(ctrl._seqPanel.patterns.A.steps)).toEqual(beforeSteps);
    expect(clone(ev.home("A"))).toEqual(beforeHome);

    undoHistory.redo();
    expect(clone(ctrl._seqPanel.patterns.A.steps)).toEqual(afterSteps);
    expect(clone(ev.home("A"))).toEqual(afterHome);
  });

  it("keepVariation adopts the variation as home: undo restores pre-keep state", () => {
    const { ctrl, ev } = mkCtrl();
    const op = ev.vary({ energy: 0.5 });
    expect(op).toBeTruthy();
    expect(ev.variation?.name).toBe("A");

    const beforeKeep = {
      steps: clone(ctrl._seqPanel.patterns.A.steps),
      home: clone(ev.home("A")),
    };
    expect(beforeKeep.steps).not.toEqual(beforeKeep.home); // temporary variation

    ctrl.keepVariation();
    expect(ev.variation).toBeNull();
    expect(clone(ev.home("A"))).toEqual(beforeKeep.steps); // home = temporary steps

    undoHistory.undo();
    expect(clone(ctrl._seqPanel.patterns.A.steps)).toEqual(beforeKeep.steps);
    expect(clone(ev.home("A"))).toEqual(beforeKeep.home); // original home back
    expect(ev.variation?.name).toBe("A"); // variation restored

    undoHistory.redo();
    expect(clone(ctrl._seqPanel.patterns.A.steps)).toEqual(beforeKeep.steps);
    expect(clone(ev.home("A"))).toEqual(beforeKeep.steps);
    expect(ev.variation).toBeNull();
  });

  it("returnHome snaps home back to the song steps: undo restores the evolved home", () => {
    const { ctrl, ev } = mkCtrl();
    const originalSteps = clone(ctrl._seqPanel.patterns.A.steps);

    ctrl.evolveNow(0.5);
    const evolvedSteps = clone(ctrl._seqPanel.patterns.A.steps);
    expect(evolvedSteps).not.toEqual(originalSteps);
    const evolvedHome = clone(ev.home("A"));

    ctrl.returnHome();
    expect(clone(ctrl._seqPanel.patterns.A.steps)).toEqual(originalSteps);
    expect(clone(ev.home("A"))).toEqual(originalSteps);

    undoHistory.undo();
    expect(clone(ctrl._seqPanel.patterns.A.steps)).toEqual(evolvedSteps);
    expect(clone(ev.home("A"))).toEqual(evolvedHome);

    undoHistory.redo();
    expect(clone(ctrl._seqPanel.patterns.A.steps)).toEqual(originalSteps);
  });
});

describe("ranged sliders and selects reach undo + HUD", () => {
  let stop;
  beforeEach(() => {
    undoHistory.clear();
    stop = startUndoRecording(document);
  });
  afterEach(() => {
    vi.useRealTimers();
    flushGestures();
    stop();
    undoHistory.clear();
    document.body.innerHTML = "";
  });

  it("records a transport BPM slider gesture: HUD shows live value, undo restores the previous one", () => {
    const ctx = new AudioContext();
    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 128, color: "#fff" });
    const slider = transport._bpmSlider;
    expect(Number(slider.value)).toBe(128);

    const huds = [];
    document.addEventListener(Events.VALUE_HUD, (e) => huds.push(e.detail));

    markUserGesture(slider);
    slider.value = 160;
    slider.dispatchEvent(new CustomEvent("slider-input", { bubbles: true, detail: { param: "bpm", value: 160 } }));

    const last = huds.at(-1);
    expect(last.label).toBe("Master · BPM");
    expect(last.display).toBe("160");
    expect(transport.bpm).toBe(160);

    flushGestures();
    expect(undoHistory.canUndo).toBe(true);
    undoHistory.undo();
    expect(Number(slider.value)).toBe(128);
    expect(transport.bpm).toBe(128);
    undoHistory.redo();
    expect(Number(slider.value)).toBe(160);
    expect(transport.bpm).toBe(160);
  });

  it("records a transport Key select gesture: undo/redo restore the root", () => {
    const ctx = new AudioContext();
    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 128, color: "#fff" });
    const select = transport._rootSelect;
    expect(select.value).toBe("29"); // default root (A)

    const huds = [];
    document.addEventListener(Events.VALUE_HUD, (e) => huds.push(e.detail));

    markUserGesture(select);
    select.value = "24"; // -> C
    select.dispatchEvent(new Event("change", { bubbles: true }));

    const last = huds.at(-1);
    expect(last.label).toBe("Master · Key");
    expect(last.display).toBe("C");

    flushGestures();
    expect(undoHistory.canUndo).toBe(true);
    undoHistory.undo();
    expect(select.value).toBe("29");
    undoHistory.redo();
    expect(select.value).toBe("24");
  });

  it("records the transport Scale select gesture and undoes it", () => {
    const ctx = new AudioContext();
    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 128, color: "#fff" });
    const select = transport._scaleSelect;
    const original = select.value;
    const other = [...select.options].find((o) => o.value !== original).value;

    const huds = [];
    document.addEventListener(Events.VALUE_HUD, (e) => huds.push(e.detail));

    markUserGesture(select);
    select.value = other;
    select.dispatchEvent(new Event("change", { bubbles: true }));

    expect(huds.at(-1).label).toBe("Master · Scale");

    flushGestures();
    undoHistory.undo();
    expect(select.value).toBe(original);
    undoHistory.redo();
    expect(select.value).toBe(other);
  });
});

