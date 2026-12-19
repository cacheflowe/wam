import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/knob.js";
import WamValueHud from "../src/web-audio/ui/value-hud.js";
import "../src/web-audio/ui/mixer-panel.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import Kick808 from "../src/web-audio/instruments/perc-kick.js";
import { Conductor, TrackEvolver } from "../src/web-audio/global/evolver.js";
import { Events } from "../src/web-audio/global/events.js";
import { UndoHistory, undoHistory } from "../src/web-audio/global/undo-history.js";
import { flushGestures, recordValueChange, startUndoRecording } from "../src/web-audio/global/undo-recorder.js";
import { LaunchkeyController } from "../src/web-audio/midi/launchkey-controller.js";
import { markUserGesture } from "../src/web-audio/global/user-gesture.js";
import "../src/web-audio/ui/transport.js";
import "../src/web-audio/ui/tracker-view.js";
import "../src/web-audio/fx/fx-unit.js";
import "../src/app/playground.js";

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

  it("supports scoped undo / redo and pending gesture reporting without losing chronological order", () => {
    const h = new UndoHistory();
    let seqA = 0;
    let seqB = 0;
    let knob = 0;
    const scopeA = { id: "a" };
    const scopeB = { id: "b" };

    seqA = 1;
    h.push({ label: "A · Step 1", scope: scopeA, undo: () => (seqA = 0), redo: () => (seqA = 1) });
    seqB = 1;
    h.push({ label: "B · Step 2", scope: scopeB, undo: () => (seqB = 0), redo: () => (seqB = 1) });
    knob = 5;
    h.push({ label: "Filter", scope: null, undo: () => (knob = 0), redo: () => (knob = 5) });

    expect(h.canUndoFor(scopeA)).toBe(true);
    expect(h.nextUndoLabelFor(scopeA)).toBe("A · Step 1");
    expect(h.canRedoFor(scopeA)).toBe(false);

    // Scoped undo pops only scopeA even when other scopes are on top
    expect(h.undo({ scope: scopeA })).toBe("A · Step 1");
    expect(seqA).toBe(0);
    expect(seqB).toBe(1);
    expect(knob).toBe(5);
    expect(h.canUndoFor(scopeA)).toBe(false);
    expect(h.canRedoFor(scopeA)).toBe(true);
    expect(h.nextRedoLabelFor(scopeA)).toBe("A · Step 1");

    expect(h.redo({ scope: scopeA })).toBe("A · Step 1");
    expect(seqA).toBe(1);

    // Pending provider enables undo immediately before flush
    let pending = [{ label: "A · Pending Step", scope: scopeA }];
    const unsub = h.onPending(() => pending);
    expect(h.canUndoFor(scopeA)).toBe(true);
    expect(h.nextUndoLabelFor(scopeA)).toBe("A · Pending Step");
    expect(h.nextUndoLabel).toBe("A · Pending Step");
    unsub();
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
    localStorage.removeItem("wam-value-hud-tucked");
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
    expect(hud.querySelector(".wam-vh-label svg.wam-icon")).toBeTruthy();
    expect(hud.querySelector(".wam-vh-label").textContent.trim()).toBe("Undid");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true, bubbles: true }));
    expect(knob.value).toBeCloseTo(0.9, 5);

    // Auto-collapses readout drawer after HIDE_MS while keeping the nub visible
    vi.advanceTimersByTime(3100);
    expect(hud.hasAttribute("data-active")).toBe(false);
    expect(hud.hidden).toBe(false);
  });

  it("<wam-value-hud> dismisses immediately via ✕, tucks/hides persistently via ▴/▾, and sets wide non-wrapping mobile CSS", () => {
    const hud = document.createElement("wam-value-hud");
    document.body.appendChild(hud);

    document.dispatchEvent(
      new CustomEvent(Events.VALUE_HUD, {
        detail: { key: "k", label: "Acid Synth · Filter Cutoff", display: "950 Hz", startDisplay: "400 Hz" },
      }),
    );
    expect(hud.hasAttribute("data-active")).toBe(true);

    // Clicking ✕ dismisses immediately
    const dismissBtn = hud.querySelector("[data-vh-dismiss]");
    expect(dismissBtn).toBeTruthy();
    dismissBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    expect(hud.hasAttribute("data-active")).toBe(false);

    // Tapping ▴ tucks/hides the HUD, persists to localStorage, and suppresses incoming popups
    const tuckBtn = hud.querySelector("[data-vh-tuck]");
    expect(tuckBtn).toBeTruthy();
    tuckBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    expect(hud.tucked).toBe(true);
    expect(hud.hasAttribute("data-tucked")).toBe(true);
    expect(localStorage.getItem("wam-value-hud-tucked")).toBe("1");

    document.dispatchEvent(
      new CustomEvent(Events.VALUE_HUD, {
        detail: { key: "k2", label: "Kick · Drive", display: "50%", startDisplay: "10%" },
      }),
    );
    expect(hud.hasAttribute("data-active")).toBe(false);

    // Ctrl+Z keyboard undo still works while tucked
    const knob = mkKnob(0.3);
    moveLikeHardware(knob, 0.8);
    flushGestures();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    expect(knob.value).toBeCloseTo(0.3, 5);
    expect(hud.hasAttribute("data-active")).toBe(false);

    // Remounting picks up persisted tucked state, and tapping ▾ untucks cleanly
    hud.remove();
    const hud2 = document.createElement("wam-value-hud");
    document.body.appendChild(hud2);
    expect(hud2.tucked).toBe(true);
    expect(hud2.hasAttribute("data-tucked")).toBe(true);

    hud2.querySelector("[data-vh-tuck]").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    expect(hud2.tucked).toBe(false);
    expect(hud2.hasAttribute("data-tucked")).toBe(false);
    expect(localStorage.getItem("wam-value-hud-tucked")).toBeNull();

    // Verify wide mobile card & single-line non-wrapping label CSS rules
    const cssText = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    expect(cssText).toContain("width: calc(100vw - 12px); max-width: 560px;");
    expect(cssText).toMatch(/\.wam-vh-label\s*\{[^}]*white-space:\s*nowrap;/);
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
    localStorage.removeItem("wam-value-hud-tucked");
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

describe("robust sequencer undo / redo (clear, copy, chain, cross-pattern, scoping)", () => {
  const clone = (s) => JSON.parse(JSON.stringify(s));
  let stop;

  function mkAcid(title = "Bass") {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { title, color: "#0f0" });
    return ctrl;
  }

  beforeEach(() => {
    undoHistory.clear();
    stop = startUndoRecording(document);
  });

  afterEach(() => {
    vi.useRealTimers();
    flushGestures();
    stop();
    undoHistory.clear();
    localStorage.removeItem("wam-value-hud-tucked");
    document.body.innerHTML = "";
  });

  it("undoes and redoes clearActivePattern via seqUndoBtn, seqRedoBtn, global undo, HUD Reset, and switches back to cleared pattern tab", () => {
    const ctrl = mkAcid("Acid");
    const panel = ctrl._seqPanel;
    panel.seq.updateStep(0, { active: true, note: 40 });
    panel.seq.updateStep(4, { active: true, note: 45 });
    flushGestures();
    undoHistory.clear();

    const originalA = clone(panel.patterns.A.steps);
    expect(originalA.filter((s) => s.active).length).toBeGreaterThanOrEqual(2);

    const huds = [];
    document.addEventListener(Events.VALUE_HUD, (e) => huds.push(e.detail));

    // Clear pattern A
    panel.clearActivePattern();
    expect(panel.patterns.A.steps.every((s) => !s.active)).toBe(true);
    expect(panel.seqUndoBtn.disabled).toBe(false);
    expect(panel.seqUndoBtn.title).toContain("Clear Pat A");

    // HUD Reset restores immediately
    const clearHud = huds.at(-1);
    expect(clearHud.label).toBe("Acid · Clear Pat A");
    expect(typeof clearHud.reset).toBe("function");
    clearHud.reset();
    expect(clone(panel.patterns.A.steps)).toEqual(originalA);

    // Redo re-clears via seqRedoBtn
    expect(panel.seqRedoBtn.disabled).toBe(false);
    panel.seqRedoBtn.click();
    expect(panel.patterns.A.steps.every((s) => !s.active)).toBe(true);

    // Switch to Pattern B, then click seqUndoBtn → switches back to Pattern A and restores steps
    panel.addPattern({ select: true, recordUndo: false });
    expect(panel.editedPatternName()).toBe("B");
    panel.seqUndoBtn.click();
    expect(panel.editedPatternName()).toBe("A");
    expect(clone(panel.patterns.A.steps)).toEqual(originalA);
    expect(clone(ctrl._instrument.steps)).toEqual(originalA);

    // Global undoHistory.undo() / redo() works identically
    panel.clearActivePattern();
    expect(panel.patterns.A.steps.every((s) => !s.active)).toBe(true);
    undoHistory.undo();
    expect(clone(panel.patterns.A.steps)).toEqual(originalA);

    // Clearing an already-empty pattern is a no-op
    const patC = panel.addPattern({ select: true, recordUndo: false });
    panel.patterns[patC].steps = panel.patterns[patC].steps.map((s) => ({ ...s, active: false }));
    undoHistory.clear();
    panel.clearActivePattern();
    expect(undoHistory.canUndo).toBe(false);
  });

  it("copies the active pattern to the next empty slot or dynamically creates a new pattern (undoable)", () => {
    const ctrl = mkAcid("Acid");
    const panel = ctrl._seqPanel;
    panel.addPattern({ select: false, recordUndo: false }); // B
    panel.addPattern({ select: false, recordUndo: false }); // C
    panel.seq.updateStep(1, { active: true, note: 43 });
    panel.selectPattern("B");
    panel.seq.updateStep(2, { active: true, note: 50 });
    panel.selectPattern("A");
    flushGestures();
    undoHistory.clear();

    const initialA = clone(panel.patterns.A.steps);
    const initialB = clone(panel.patterns.B.steps);
    const emptyC = clone(panel.patterns.C.steps);

    // First copy skips non-empty B and copies A → C only
    expect(panel.copyActivePattern()).toBe("C");
    expect(clone(panel.patterns.B.steps)).toEqual(initialB);
    expect(clone(panel.patterns.C.steps)).toEqual(initialA);
    expect(panel.patterns.D).toBeUndefined();

    // Second copy creates D dynamically when C is occupied
    expect(panel.copyActivePattern()).toBe("D");
    expect(clone(panel.patterns.D.steps)).toEqual(initialA);

    // Third copy creates E dynamically (unlimited patterns beyond 4)
    expect(panel.copyActivePattern()).toBe("E");
    expect(clone(panel.patterns.E.steps)).toEqual(initialA);

    // Undo removes E, then D, then restores C to empty; redo brings them back
    undoHistory.undo();
    expect(panel.patterns.E).toBeUndefined();
    undoHistory.undo();
    expect(panel.patterns.D).toBeUndefined();
    undoHistory.undo();
    expect(clone(panel.patterns.C.steps)).toEqual(emptyC);

    undoHistory.redo();
    expect(clone(panel.patterns.C.steps)).toEqual(initialA);
    undoHistory.redo();
    expect(clone(panel.patterns.D.steps)).toEqual(initialA);
    undoHistory.redo();
    expect(clone(panel.patterns.E.steps)).toEqual(initialA);
  });

  it("undoes and redoes all chain operations (add, cycle, remove, duplicate, reset)", () => {
    const ctrl = mkAcid("Acid");
    const panel = ctrl._seqPanel;
    panel.addPattern({ select: false, recordUndo: false }); // B

    panel.addChainEntry();
    expect(panel.chain).toEqual([0, 0]);
    panel._cycleChainEntry(1);
    expect(panel.chain).toEqual([0, 1]);
    panel.duplicateChain();
    expect(panel.chain).toEqual([0, 1, 0, 1]);
    panel.removeChainEntry(2);
    expect(panel.chain).toEqual([0, 1, 1]);
    panel.selectPattern("B");
    panel.resetChain();
    expect(panel.chain).toEqual([0]);
    expect(panel.editedPatternName()).toBe("A");

    undoHistory.undo(); // undo reset
    expect(panel.chain).toEqual([0, 1, 1]);
    expect(panel.editedPatternName()).toBe("B");

    undoHistory.undo(); // undo remove
    expect(panel.chain).toEqual([0, 1, 0, 1]);

    undoHistory.undo(); // undo duplicate
    expect(panel.chain).toEqual([0, 1]);

    undoHistory.undo(); // undo cycle
    expect(panel.chain).toEqual([0, 0]);

    undoHistory.undo(); // undo add
    expect(panel.chain).toEqual([0]);

    // Redo back up
    undoHistory.redo();
    expect(panel.chain).toEqual([0, 0]);
    undoHistory.redo();
    expect(panel.chain).toEqual([0, 1]);
    undoHistory.redo();
    expect(panel.chain).toEqual([0, 1, 0, 1]);
    undoHistory.redo();
    expect(panel.chain).toEqual([0, 1, 1]);
    undoHistory.redo();
    expect(panel.chain).toEqual([0]);
  });

  it("undoes a step edit after switching pattern tabs and switches back to the edited tab", () => {
    const ctrl = mkAcid("Acid");
    const panel = ctrl._seqPanel;
    const seq = panel.seq;

    seq.updateStep(5, { active: false, note: 48 });
    flushGestures();
    undoHistory.clear();

    seq.updateStep(5, { active: true, note: 55 });
    flushGestures();

    // Switch to Pattern B, capture its initial step 5, edit Step 5 there too so B differs from A
    panel.addPattern({ select: true, recordUndo: false }); // B
    const initialB5 = clone(panel.patterns.B.steps[5]);
    seq.updateStep(5, { active: true, note: 60 });
    flushGestures();

    // Undo B Step 5, then Undo A Step 5 across the tab boundary
    undoHistory.undo();
    expect(panel.patterns.B.steps[5]).toMatchObject({ active: initialB5.active, note: initialB5.note });

    undoHistory.undo();
    expect(panel.editedPatternName()).toBe("A");
    expect(panel.patterns.A.steps[5]).toMatchObject({ active: false, note: 48 });

    undoHistory.redo();
    expect(panel.patterns.A.steps[5]).toMatchObject({ active: true, note: 55 });
  });

  it("enables seqUndoBtn immediately within < 700ms of a step edit and reverts on click", () => {
    vi.useFakeTimers();
    const ctrl = mkAcid("Acid");
    const panel = ctrl._seqPanel;
    const seq = panel.seq;

    seq.updateStep(2, { active: false, note: 48 });
    flushGestures();
    undoHistory.clear();

    expect(panel.seqUndoBtn.disabled).toBe(true);
    seq.updateStep(2, { active: true, note: 52 });
    // Before IDLE_MS (700ms) elapses, the button must already be enabled
    vi.advanceTimersByTime(100);
    expect(panel.seqUndoBtn.disabled).toBe(false);

    panel.seqUndoBtn.click();
    expect(panel.patterns.A.steps[2]).toMatchObject({ active: false, note: 48 });
    expect(seq.steps[2]).toMatchObject({ active: false, note: 48 });
  });

  it("scopes sequencer Undo to its own instrument even after knobs on another instrument move", () => {
    const acid = mkAcid("Acid");
    const other = mkAcid("Lead");

    const originalAcid = clone(acid._seqPanel.patterns.A.steps);
    acid._seqPanel.clearActivePattern();
    expect(acid._seqPanel.patterns.A.steps.every((s) => !s.active)).toBe(true);

    // Tweak a cutoff knob on the second instrument
    const cutoffKnob = other.querySelector('wam-knob[param="cutoff"]');
    expect(cutoffKnob).toBeTruthy();
    const origCutoff = cutoffKnob.value;
    moveLikeHardware(cutoffKnob, 1500);
    flushGestures();
    expect(cutoffKnob.value).toBeCloseTo(1500, 1);

    // Acid's sequencer Undo restores Acid's pattern without reverting Lead's knob
    expect(acid._seqPanel.seqUndoBtn.disabled).toBe(false);
    acid._seqPanel.seqUndoBtn.click();
    expect(clone(acid._seqPanel.patterns.A.steps)).toEqual(originalAcid);
    expect(cutoffKnob.value).toBeCloseTo(1500, 1);

    // Global undo still holds Lead's knob change
    expect(undoHistory.canUndo).toBe(true);
    undoHistory.undo();
    expect(cutoffKnob.value).toBeCloseTo(origCutoff, 1);
  });

  it("records a Humanize Swing knob move once and scopes it to that sequencer", () => {
    const acid = mkAcid("Acid");
    const swing = acid._seqPanel.swingKnob;
    expect(swing).toBeTruthy();
    expect(swing.value).toBe(0);

    markUserGesture(swing);
    swing.value = 35;
    swing.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param: "seqSwing", value: 35 } }));
    flushGestures();

    expect(acid._seqPanel.seq.getPatternParams().swing).toBe(35);
    expect(acid._seqPanel.seqUndoBtn.disabled).toBe(false);

    // Single click undoes it (no double-record)
    acid._seqPanel.seqUndoBtn.click();
    expect(acid._seqPanel.seq.getPatternParams().swing).toBe(0);
    expect(acid._seqPanel.seqUndoBtn.disabled).toBe(true);
    expect(undoHistory.canUndo).toBe(false);
  });

  it("invalidates pre-restore pattern undo entries after fromJSON()", () => {
    const acid = mkAcid("Acid");
    const panel = acid._seqPanel;
    const saved = acid.toJSON();

    panel.seq.updateStep(3, { active: true, note: 48 });
    flushGestures();
    panel.clearActivePattern();
    expect(undoHistory.canUndoFor(panel)).toBe(true);

    acid.fromJSON(saved);
    const afterLoad = clone(panel.patterns.A.steps);

    // Undoing returns null (entries invalidated) and does not corrupt loaded state
    expect(panel.seqUndoBtn.click() || undoHistory.undo({ scope: panel })).toBe(null);
    expect(clone(panel.patterns.A.steps)).toEqual(afterLoad);
  });

  it("shifts active pattern steps left/right cleanly and supports scoped undo/redo", () => {
    const acid = mkAcid("Acid");
    const panel = acid._seqPanel;
    panel.clearActivePattern();
    panel.seq.updateStep(0, { active: true, note: 36 });
    panel.seq.updateStep(3, { active: true, note: 43 });
    flushGestures();
    undoHistory.clear();

    const initial = clone(panel.patterns.A.steps);
    panel.shiftRightBtn.click();
    expect(panel.patterns.A.steps[1]).toMatchObject({ active: true, note: 36 });
    expect(panel.patterns.A.steps[4]).toMatchObject({ active: true, note: 43 });
    expect(panel.patterns.A.steps[0].active).toBe(false);

    panel.shiftLeftBtn.click();
    expect(clone(panel.patterns.A.steps)).toEqual(initial);

    // Scoped undo restores right-shifted state, next undo restores initial
    panel.seqUndoBtn.click();
    expect(panel.patterns.A.steps[1]).toMatchObject({ active: true, note: 36 });
    panel.seqUndoBtn.click();
    expect(clone(panel.patterns.A.steps)).toEqual(initial);
    panel.seqRedoBtn.click();
    expect(panel.patterns.A.steps[1]).toMatchObject({ active: true, note: 36 });
  });

  it("randomizes notes only on pitched instruments (keeping active steps intact), and hides ♪ on unpitched drums", () => {
    const acid = mkAcid("Acid");
    const panel = acid._seqPanel;
    expect(panel.randNotesBtn).toBeTruthy();

    const activeMask = panel.patterns.A.steps.map((s) => s.active);
    const meta = acid.randomizeNotes({ seed: 123, rng: () => 0.37 });
    expect(meta).toBeTruthy();
    expect(panel.patterns.A.steps.map((s) => s.active)).toEqual(activeMask);
    expect(panel.seqUndoBtn.disabled).toBe(false);

    // Undo restores previous notes, redo re-applies randomized notes
    const afterNotes = clone(panel.patterns.A.steps.map((s) => s.note));
    panel.seqUndoBtn.click();
    expect(panel.patterns.A.steps.map((s) => s.active)).toEqual(activeMask);
    panel.seqRedoBtn.click();
    expect(panel.patterns.A.steps.map((s) => s.note)).toEqual(afterNotes);

    // Unpitched drum hides notes-only randomize button
    const ctx2 = new AudioContext();
    const kickCtrl = document.createElement("wam-perc-kick-controls");
    document.body.appendChild(kickCtrl);
    kickCtrl.bind(new Kick808(ctx2), ctx2, { title: "Kick", color: "#f44" });
    expect(kickCtrl._seqPanel.randNotesBtn).toBeNull();
    expect(kickCtrl.randomizeNotes()).toBeNull();
  });
});

describe("Tracker, FX Reset & Playground session undo", () => {
  beforeEach(() => {
    undoHistory.clear();
  });
  afterEach(() => {
    flushGestures();
    undoHistory.clear();
    document.body.innerHTML = "";
  });

  it("unifies <wam-tracker> edits into global undoHistory with scoped and global undo/redo", () => {
    const ctx = new AudioContext();
    const acid = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(acid);
    acid.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Bass", color: "#0f0" });
    acid.sequencer.updateStep(0, { active: false, note: 48 });
    flushGestures();
    undoHistory.clear();

    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => [acid]);
    document.body.appendChild(tracker);
    tracker.setCursor(0, 0);

    // Toggle step via Enter key on tracker grid -> pushed to global undoHistory scoped to tracker
    const grid = tracker.querySelector(".wam-trk-grid");
    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(acid.sequencer.steps[0].active).toBe(true);
    expect(undoHistory.canUndo).toBe(true);
    expect(undoHistory.canUndoFor(tracker)).toBe(true);
    expect(tracker._undoBtn.disabled).toBe(false);

    // Undo via global undoHistory (not duplicated)
    expect(undoHistory.undo()).toBe("Toggle step");
    expect(acid.sequencer.steps[0].active).toBe(false);
    expect(tracker._redoBtn.disabled).toBe(false);

    // Redo via tracker.redo() -> pops the scoped redo entry from undoHistory
    expect(tracker.redo()).toBe(true);
    expect(acid.sequencer.steps[0].active).toBe(true);

    // Undo via tracker.undo()
    expect(tracker.undo()).toBe(true);
    expect(acid.sequencer.steps[0].active).toBe(false);
  });

  it("provides per-stage undoable Reset buttons inside FX sections instead of one global Reset pill", () => {
    const ctx = new AudioContext();
    const fx = document.createElement("wam-fx-unit");
    document.body.appendChild(fx);
    fx.init(ctx, { bpm: 128 });

    expect(fx.querySelector(".wam-fx-bar [data-fx-reset]")).toBeNull();
    const revReset = fx.querySelector('[data-fx-reset="reverb"]');
    const delReset = fx.querySelector('[data-fx-reset="delay"]');
    expect(revReset).toBeTruthy();
    expect(delReset).toBeTruthy();
    expect(revReset.disabled).toBe(true);
    expect(delReset.disabled).toBe(true);

    // Engage reverb and delay
    fx.fromJSON({ reverbWet: 0.45, delayMix: 0.35 });
    expect(revReset.disabled).toBe(false);
    expect(delReset.disabled).toBe(false);
    expect(fx.isStageEngaged("reverb")).toBe(true);
    expect(fx.isStageEngaged("delay")).toBe(true);
    expect(fx.isStageOpen("reverb")).toBe(true);

    // Resetting Reverb resets ONLY reverb, keeps Reverb section open, and leaves Delay intact
    undoHistory.clear();
    revReset.click();

    expect(fx.chain.reverb.wet).toBeCloseTo(0, 5);
    expect(fx.chain.delay.wet).toBeCloseTo(0.35, 5);
    expect(revReset.disabled).toBe(true);
    expect(delReset.disabled).toBe(false);
    expect(fx.isStageOpen("reverb")).toBe(true);
    expect(undoHistory.canUndo).toBe(true);
    expect(undoHistory.nextUndoLabel).toBe("Reset Reverb");

    undoHistory.undo();
    expect(fx.chain.reverb.wet).toBeCloseTo(0.45, 5);
    expect(fx.chain.delay.wet).toBeCloseTo(0.35, 5);
    expect(revReset.disabled).toBe(false);

    undoHistory.redo();
    expect(fx.chain.reverb.wet).toBeCloseTo(0, 5);
    expect(fx.chain.delay.wet).toBeCloseTo(0.35, 5);
    expect(revReset.disabled).toBe(true);
  });

  it("undoes and redoes Playground track add, remove, and song load cleanly", async () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    await app._applyState({
      songName: "Song One",
      transport: { bpm: 120 },
      instruments: [{ id: "kick", trackName: "Main Kick", state: { volume: 0.6 } }],
    }, { save: false });
    expect(app._instruments).toHaveLength(1);
    undoHistory.clear();

    // 1. Add instrument via "+ Add" palette button -> undo removes, redo restores
    const addSnareBtn = [...app.querySelectorAll(".wam-palette-btn")].find((b) => b.textContent.includes("Snare"));
    expect(addSnareBtn).toBeTruthy();
    addSnareBtn.click();
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare"]);
    expect(undoHistory.nextUndoLabel).toBe("Add Snare");

    undoHistory.undo();
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick"]);

    undoHistory.redo();
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare"]);

    // 2. Paste instrument JSON -> undo removes, redo restores
    const clipJson = JSON.stringify({
      v: 1,
      id: "hihat",
      trackName: "Pasted Hat",
      state: { volume: 0.5 },
    });
    app.pasteInstrumentJSON(clipJson);
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare", "hihat"]);
    expect(undoHistory.nextUndoLabel).toBe("Paste Pasted Hat");
    undoHistory.undo();
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare"]);
    undoHistory.redo();
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare", "hihat"]);

    // 3. Remove first track -> undo restores it at original index 0 with trackName & state
    const firstEntry = app._instruments[0];
    app._removeInstrument(firstEntry, firstEntry.row);
    expect(app._instruments.map((e) => e.def.id)).toEqual(["snare", "hihat"]);
    expect(undoHistory.nextUndoLabel).toBe("Remove Main Kick");

    undoHistory.undo();
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare", "hihat"]);
    expect(app._instruments[0].ctrl.trackName).toBe("Main Kick");

    // 4. Load song -> undo restores previous session ("Song One", ["kick", "snare", "hihat"])
    app._setCurrentSongName("Song One");
    await app._applyState({
      songName: "Song Two",
      transport: { bpm: 138 },
      instruments: [{ id: "acid", trackName: "303 Line", state: {} }],
    }, { save: true });
    expect(app._currentSongName).toBe("Song Two");
    expect(app._instruments.map((e) => e.def.id)).toEqual(["acid"]);
    expect(undoHistory.nextUndoLabel).toBe("Load song");

    await undoHistory.undo();
    expect(app._currentSongName).toBe("Song One");
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare", "hihat"]);

    await undoHistory.redo();
    expect(app._currentSongName).toBe("Song Two");
    expect(app._instruments.map((e) => e.def.id)).toEqual(["acid"]);

    app.remove();
  });

  it("does not mount <wam-value-hud> on visualizer routes (#visuals-app / #hud-visuals-app)", () => {
    const prevHash = location.hash;
    try {
      const stale = WamValueHud.ensure();
      expect(stale).toBeTruthy();
      expect(document.querySelector("wam-value-hud")).toBeTruthy();

      location.hash = "#hud-visuals-app";
      expect(WamValueHud.ensure()).toBeNull();
      expect(document.querySelector("wam-value-hud")).toBeNull();

      location.hash = "#visuals-app";
      expect(WamValueHud.ensure()).toBeNull();
      expect(document.querySelector("wam-value-hud")).toBeNull();
    } finally {
      location.hash = prevHash;
    }
  });
});

describe("Ctrl+Z global undo shortcuts & Playground New Song", () => {
  let stop;
  beforeEach(() => {
    undoHistory.clear();
    stop = startUndoRecording(document);
  });
  afterEach(() => {
    flushGestures();
    stop?.();
    undoHistory.clear();
    document.body.innerHTML = "";
  });

  it("Ctrl+Z / Cmd+Z undoes from <select>, range slider, and checkbox, while preserving native text input undo", () => {
    const hud = WamValueHud.ensure();
    expect(hud).toBeTruthy();

    const knob = mkKnob(0.2);
    const select = document.createElement("select");
    select.innerHTML = `<option value="a">A</option><option value="b">B</option>`;
    const range = document.createElement("input");
    range.type = "range";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    const textInput = document.createElement("input");
    textInput.type = "text";
    const textarea = document.createElement("textarea");
    document.body.append(select, range, checkbox, textInput, textarea);

    const press = (target, opts) => {
      const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...opts });
      target.dispatchEvent(ev);
      return ev;
    };

    // Works when focus is on <select>, <input type="range">, <input type="checkbox">
    for (const [el, mod] of [
      [select, { ctrlKey: true }],
      [range, { metaKey: true }],
      [checkbox, { ctrlKey: true }],
    ]) {
      moveLikeHardware(knob, 0.75);
      flushGestures();
      expect(knob.value).toBeCloseTo(0.75, 5);

      const undoEv = press(el, { key: "z", ...mod });
      expect(undoEv.defaultPrevented).toBe(true);
      expect(knob.value).toBeCloseTo(0.2, 5);

      const redoEv = press(el, { key: "y", ctrlKey: true });
      expect(redoEv.defaultPrevented).toBe(true);
      expect(knob.value).toBeCloseTo(0.75, 5);
    }

    // Preserves native undo inside <input type="text"> and <textarea>
    moveLikeHardware(knob, 0.9);
    flushGestures();
    const textEv = press(textInput, { key: "z", ctrlKey: true });
    expect(textEv.defaultPrevented).toBe(false);
    expect(knob.value).toBeCloseTo(0.9, 5);

    const taEv = press(textarea, { key: "z", ctrlKey: true });
    expect(taEv.defaultPrevented).toBe(false);
    expect(knob.value).toBeCloseTo(0.9, 5);
  });

  it("<wam-tracker> Ctrl+Z falls back to global undoHistory when no tracker-scoped entries remain", () => {
    const knob = mkKnob(0.2);
    moveLikeHardware(knob, 0.65);
    flushGestures();

    const ctx = new AudioContext();
    const acid = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(acid);
    acid.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Bass", color: "#0f0" });
    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => [acid]);
    document.body.appendChild(tracker);

    const grid = tracker.querySelector(".wam-trk-grid");
    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(knob.value).toBeCloseTo(0.2, 5);

    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    expect(knob.value).toBeCloseTo(0.65, 5);
  });

  it("Playground New Song button clears instruments/scenes/name and restores them on Ctrl+Z", async () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    await app._applyState(
      {
        songName: "Neuro Sketch",
        transport: { bpm: 172 },
        instruments: [
          { id: "kick", trackName: "Sub Kick", state: { volume: 0.7 } },
          { id: "acid", trackName: "Main 303", state: { volume: 0.6 } },
        ],
      },
      { save: false },
    );
    app.captureScene();
    expect(app._instruments).toHaveLength(2);
    expect(app._scenes.scenes).toHaveLength(1);
    undoHistory.clear();

    const toolbarBtn = app.querySelector("[data-new-song]");
    const drawerBtn = app.querySelector("[data-new-song-drawer]");
    expect(toolbarBtn).toBeTruthy();
    expect(drawerBtn).toBeTruthy();
    expect(toolbarBtn.disabled).toBe(false);
    expect(drawerBtn.disabled).toBe(false);

    // Cancelling the confirmation keeps the current song intact
    toolbarBtn.click();
    const cancelBtn = document.querySelector(".wam-confirm-popover [data-confirm-cancel]");
    expect(cancelBtn).toBeTruthy();
    cancelBtn.click();
    await sleep(0);
    expect(app._instruments).toHaveLength(2);
    expect(app._currentSongName).toBe("Neuro Sketch");
    expect(app._scenes.scenes).toHaveLength(1);

    // Confirming clears everything and pushes an undoable New song step
    toolbarBtn.click();
    const okBtn = document.querySelector(".wam-confirm-popover [data-confirm-ok]");
    expect(okBtn).toBeTruthy();
    okBtn.click();
    await sleep(0);

    expect(app._instruments).toHaveLength(0);
    expect(app._pendingInstruments).toHaveLength(0);
    expect(app._emptyMsg.hidden).toBe(false);
    expect(app._currentSongName).toBeNull();
    expect(app._libraryEl._nameInput.value).toBe("");
    expect(app._scenes.scenes).toHaveLength(0);
    expect(toolbarBtn.disabled).toBe(true);
    expect(drawerBtn.disabled).toBe(true);
    expect(undoHistory.nextUndoLabel).toBe("New song");

    // Ctrl+Z restores the entire song
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    await sleep(0);

    expect(app._currentSongName).toBe("Neuro Sketch");
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "acid"]);
    expect(app._instruments[0].ctrl.trackName).toBe("Sub Kick");
    expect(app._scenes.scenes).toHaveLength(1);
    expect(toolbarBtn.disabled).toBe(false);
    expect(drawerBtn.disabled).toBe(false);

    // Ctrl+Shift+Z re-applies New song
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await sleep(0);

    expect(app._instruments).toHaveLength(0);
    expect(app._currentSongName).toBeNull();
    expect(toolbarBtn.disabled).toBe(true);

    app.remove();
  });
});


