import { describe, it, expect, afterEach, vi } from "vitest";
import { Events } from "../src/web-audio/global/events.js";
import { installSelectTouchScrub } from "../src/web-audio/ui/drag-control.js";
import { injectControlsCSS } from "../src/web-audio/ui/controls-css.js";
import "../src/web-audio/ui/value-hud.js";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import "../src/web-audio/ui/hardware-map.js";
import "../src/web-audio/ui/launchkey-map.js";
import "../src/web-audio/ui/mixer-panel.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";

function pointerEvt(type, opts = {}) {
  return new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...opts });
}

describe("Drag controls: knob stability & universal 5× Shift-drag precision", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("<wam-knob> moves monotonically across the 45° up-left diagonal without jumping", () => {
    const knob = document.createElement("wam-knob");
    knob.setAttribute("param", "cutoff");
    knob.setAttribute("label", "Cutoff");
    knob.setAttribute("min", "0");
    knob.setAttribute("max", "1");
    knob.setAttribute("step", "0.01");
    knob.setAttribute("value", "0.2");
    document.body.appendChild(knob);

    const svg = knob.querySelector(".wam-knob-svg");
    const values = [];
    knob.addEventListener("knob-input", (e) => values.push(e.detail.value));

    svg.dispatchEvent(pointerEvt("pointerdown", { clientX: 100, clientY: 100 }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 80, clientY: 78 }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 68, clientY: 67 }));
    window.dispatchEvent(pointerEvt("pointerup", { clientX: 68, clientY: 67 }));

    expect(values.length).toBe(2);
    expect(values[0]).toBeGreaterThan(0.2);
    expect(values[1]).toBeGreaterThan(values[0]);
  });

  it("<wam-knob> supports 5× finer Shift-drag with zero jump when toggling Shift mid-drag", () => {
    const mk = () => {
      const k = document.createElement("wam-knob");
      k.setAttribute("param", "mix");
      k.setAttribute("label", "Mix");
      k.setAttribute("min", "0");
      k.setAttribute("max", "1");
      k.setAttribute("step", "0.001");
      k.setAttribute("value", "0.5");
      document.body.appendChild(k);
      return k;
    };

    const normalKnob = mk();
    const normalSvg = normalKnob.querySelector(".wam-knob-svg");
    normalSvg.dispatchEvent(pointerEvt("pointerdown", { clientX: 100, clientY: 100 }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 50 })); // +50px -> +0.25
    window.dispatchEvent(pointerEvt("pointerup", { clientX: 100, clientY: 50 }));
    expect(normalKnob.value).toBeCloseTo(0.75, 3);

    const shiftKnob = mk();
    const shiftSvg = shiftKnob.querySelector(".wam-knob-svg");
    shiftSvg.dispatchEvent(pointerEvt("pointerdown", { clientX: 100, clientY: 100, shiftKey: true }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 50, shiftKey: true })); // +50px * 1/5 -> +0.05
    expect(shiftKnob.value).toBeCloseTo(0.55, 3);

    // Releasing Shift mid-drag continues smoothly from 0.55 without jumping to 0.75
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 40, shiftKey: false })); // +10px -> +0.05
    expect(shiftKnob.value).toBeCloseTo(0.6, 3);
    window.dispatchEvent(pointerEvt("pointerup", { clientX: 100, clientY: 40 }));
  });

  it("<wam-knob> reverses immediately after hitting max, ignores right-click, and handles log-scale 0 safely", () => {
    const knob = document.createElement("wam-knob");
    knob.setAttribute("param", "freq");
    knob.setAttribute("label", "Freq");
    knob.setAttribute("min", "0");
    knob.setAttribute("max", "100");
    knob.setAttribute("step", "1");
    knob.setAttribute("scale", "log");
    knob.setAttribute("value", "0");
    document.body.appendChild(knob);

    const svg = knob.querySelector(".wam-knob-svg");
    // Right-click ignored
    svg.dispatchEvent(pointerEvt("pointerdown", { button: 2, clientX: 100, clientY: 100 }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 20 }));
    window.dispatchEvent(pointerEvt("pointerup", { clientX: 100, clientY: 20 }));
    expect(knob.value).toBe(0);

    // Log knob starting at 0 drags smoothly without NaN and reverses immediately past max
    svg.dispatchEvent(pointerEvt("pointerdown", { clientX: 100, clientY: 500 }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 100 })); // +400px -> clamped at max
    expect(knob.value).toBe(100);
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 120 })); // -20px -> immediately < 100
    expect(Number.isFinite(knob.value)).toBe(true);
    expect(knob.value).toBeLessThan(100);
    window.dispatchEvent(pointerupEvt(100, 120));
  });

  it("<wam-slider> supports Shift-drag 5× precision without jumping to click X", () => {
    const slider = document.createElement("wam-slider");
    slider.setAttribute("param", "bpm");
    slider.setAttribute("label", "BPM");
    slider.setAttribute("min", "0");
    slider.setAttribute("max", "100");
    slider.setAttribute("step", "0.1");
    slider.setAttribute("value", "50");
    document.body.appendChild(slider);

    const inputs = [];
    slider.addEventListener("slider-input", (e) => inputs.push(e.detail.value));

    // Shift+pointerdown does NOT jump; moving past 4px threshold engages drag, then +60px up with Shift moves +5.0 (60 / (240 * 5) * 100)
    slider.dispatchEvent(pointerEvt("pointerdown", { clientX: 10, clientY: 100, shiftKey: true }));
    expect(slider.value).toBeCloseTo(50, 1);
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 10, clientY: 94, shiftKey: true }));
    expect(slider.value).toBeCloseTo(50, 1);
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 10, clientY: 34, shiftKey: true }));
    expect(slider.value).toBeCloseTo(55, 1);
    expect(inputs.at(-1)).toBeCloseTo(55, 1);
    window.dispatchEvent(pointerEvt("pointerup", { clientX: 10, clientY: 34 }));
  });

  it("<wam-hardware-map> and <wam-launchkey-map> support 5× fine Shift-drag on knobs and faders", () => {
    const setFader = vi.fn();
    const setLcxlKnob = vi.fn();
    const map = document.createElement("wam-hardware-map");
    map.surface = {
      state: {
        mode: "steps",
        focusedTitle: "Acid",
        page: 0,
        pageCount: 1,
        knobs: { knobA1: { param: "cutoff", label: "Cutoff", value: 0.5, display: "0.50" } },
        faders: [{ title: "Acid", volume: 0.5, picked: true }, ...Array(7).fill(null)],
        buttons: { top: Array(8).fill(""), bottom: Array(8).fill("") },
        steps: Array(16).fill({ active: false, playing: false }),
      },
      setFader,
      setKnob: setLcxlKnob,
    };
    document.body.appendChild(map);

    const faderTrack = map.querySelector('[data-fader-track="0"]');
    faderTrack.getBoundingClientRect = () => ({ top: 0, height: 100, left: 0, width: 14 });
    faderTrack.dispatchEvent(pointerEvt("pointerdown", { clientY: 90, shiftKey: true }));
    expect(setFader).not.toHaveBeenCalled(); // did not jump to 0.1
    window.dispatchEvent(pointerEvt("pointermove", { clientY: 40, shiftKey: true })); // +50px / (100 * 5) = +0.1
    expect(setFader).toHaveBeenLastCalledWith(0, 0.6);
    window.dispatchEvent(pointerEvt("pointerup", { clientY: 40 }));

    expect(map.querySelectorAll("wam-knob[data-midi-mirror]").length).toBeGreaterThan(0);
    expect(map.querySelectorAll(".wam-midi-dial")).toHaveLength(0);

    const lcxlKnob = map.querySelector('[data-knob="knobA1"]');
    lcxlKnob.dispatchEvent(pointerEvt("pointerdown", { clientY: 100, shiftKey: true }));
    window.dispatchEvent(pointerEvt("pointermove", { clientY: 45, shiftKey: true })); // +55px / (110 * 5) = +0.1
    expect(setLcxlKnob.mock.calls.at(-1)[0]).toBe("knobA1");
    expect(setLcxlKnob.mock.calls.at(-1)[1]).toBeCloseTo(0.6, 5);
    window.dispatchEvent(pointerEvt("pointerup", { clientY: 45 }));

    const setLkKnob = vi.fn();
    const lkMap = document.createElement("wam-launchkey-map");
    lkMap.controller = {
      state: {
        connected: false,
        mode: "jam",
        recordArmed: false,
        scaleSnap: true,
        baseMidi: 48,
        knobs: Array.from({ length: 8 }, (_, i) => ({ index: i, label: `K${i}`, value: 0.5, display: "50%" })),
        pads: Array.from({ length: 16 }, () => ({ empty: true, label: "" })),
      },
      setKnob: setLkKnob,
    };
    document.body.appendChild(lkMap);

    expect(lkMap.querySelectorAll("wam-knob[data-midi-mirror]")).toHaveLength(8);
    expect(lkMap.querySelectorAll(".wam-midi-dial")).toHaveLength(0);

    const lkKnob = lkMap.querySelector('[data-lk-knob="0"]');
    lkKnob.dispatchEvent(pointerEvt("pointerdown", { clientY: 100, shiftKey: true }));
    window.dispatchEvent(pointerEvt("pointermove", { clientY: 45, shiftKey: true })); // +55px / (110 * 5) = +0.1
    expect(setLkKnob.mock.calls.at(-1)[0]).toBe(0);
    expect(setLkKnob.mock.calls.at(-1)[1]).toBeCloseTo(0.6, 5);
    window.dispatchEvent(pointerEvt("pointerup", { clientY: 45 }));
  });

  it("<wam-mixer> faders / pan bars drag relative and slower than the pointer (no jump on grab); Shift is 5× finer", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });
    ctrl.setVolume(0.5);
    ctrl.setPan(0);

    const mixer = document.createElement("wam-mixer");
    mixer.setInstrumentsProvider(() => [ctrl]);
    document.body.appendChild(mixer);

    const faderTrack = mixer.querySelector(".wam-mix-fader-track");
    faderTrack.getBoundingClientRect = () => ({ top: 0, height: 100, left: 0, width: 26 });
    faderTrack.dispatchEvent(pointerEvt("pointerdown", { clientY: 90 }));
    expect(ctrl.volume).toBeCloseTo(0.5, 2); // grabbing near the bottom doesn't snap
    window.dispatchEvent(pointerEvt("pointermove", { clientY: 60 })); // +30px / 300 = +0.1
    expect(ctrl.volume).toBeCloseTo(0.6, 2);
    window.dispatchEvent(pointerEvt("pointermove", { clientY: 0, shiftKey: true })); // +60px / 1500 = +0.04
    expect(ctrl.volume).toBeCloseTo(0.64, 2);
    window.dispatchEvent(pointerEvt("pointerup", { clientY: 0 }));

    const panTrack = mixer.querySelector(".wam-mix-pan-track");
    panTrack.getBoundingClientRect = () => ({ top: 0, height: 14, left: 0, width: 100 });
    panTrack.dispatchEvent(pointerEvt("pointerdown", { clientX: 10 }));
    expect(ctrl.pan).toBeCloseTo(0, 2); // no jump
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 40 })); // +30px / 300 = +0.1 norm -> +0.2 pan
    expect(ctrl.pan).toBeCloseTo(0.2, 2);
    window.dispatchEvent(pointerEvt("pointerup", { clientX: 40 }));
  });

  it("<wam-knob> with min=0 and scale=log starts at 0, puts ~0.25 at 50% travel, and reaches max at 100%", () => {
    const knob = document.createElement("wam-knob");
    knob.setAttribute("param", "glide");
    knob.setAttribute("label", "Glide");
    knob.setAttribute("min", "0");
    knob.setAttribute("max", "2");
    knob.setAttribute("step", "0.01");
    knob.setAttribute("scale", "log");
    knob.setAttribute("value", "0");
    document.body.appendChild(knob);

    const svg = knob.querySelector(".wam-knob-svg");
    expect(knob.value).toBe(0);

    // Drag 50% of 200px (100px up) -> ~0.25s instead of linear 1.00s
    svg.dispatchEvent(pointerEvt("pointerdown", { clientX: 100, clientY: 300 }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 200 }));
    expect(knob.value).toBeCloseTo(0.25, 2);

    // Continue another 100px up (100% travel) -> reaches max 2.00s
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 100, clientY: 100 }));
    expect(knob.value).toBe(2);
    window.dispatchEvent(pointerEvt("pointerup", { clientX: 100, clientY: 100 }));
  });
});

function pointerupEvt(clientX, clientY) {
  return pointerEvt("pointerup", { clientX, clientY });
}

function touchEvt(type, touches, changedTouches = touches) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "touches", { value: touches });
  Object.defineProperty(ev, "changedTouches", { value: changedTouches });
  return ev;
}

describe("Mobile <select> touch-scrub (installSelectTouchScrub)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function makeWrappedSelect({ values = ["a", "b", "c", "d"], disabledIndices = [], noScrub = false } = {}) {
    const wrap = document.createElement("div");
    wrap.className = "wam-ctrl";
    const label = document.createElement("label");
    label.textContent = "Wave";
    const select = document.createElement("select");
    select.className = "wam-select";
    if (noScrub) select.setAttribute("data-no-scrub", "");
    values.forEach((v, idx) => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v.toUpperCase();
      if (disabledIndices.includes(idx)) opt.disabled = true;
      select.appendChild(opt);
    });
    select.selectedIndex = 0;
    wrap.append(label, select);
    document.body.appendChild(wrap);
    return select;
  }

  it("leaves plain taps untouched so native select picker opens normally", () => {
    installSelectTouchScrub();
    const select = makeWrappedSelect();
    const clicks = [];
    select.addEventListener("click", (e) => clicks.push(e.defaultPrevented));

    const start = touchEvt("touchstart", [{ identifier: 1, clientX: 50, clientY: 100 }]);
    const move = touchEvt("touchmove", [{ identifier: 1, clientX: 52, clientY: 96 }]); // < 10px slop
    const end = touchEvt("touchend", [], [{ identifier: 1, clientX: 52, clientY: 96 }]);
    select.dispatchEvent(start);
    select.dispatchEvent(move);
    select.dispatchEvent(end);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    select.dispatchEvent(click);

    expect(start.defaultPrevented).toBe(false);
    expect(move.defaultPrevented).toBe(false);
    expect(end.defaultPrevented).toBe(false);
    expect(click.defaultPrevented).toBe(false);
    expect(clicks).toEqual([false]);
    expect(select.selectedIndex).toBe(0);
    expect(select.hasAttribute("data-scrubbing")).toBe(false);
  });

  it("scrubs options on vertical touch slide, emits VALUE_HUD with hint & reset, and suppresses synthetic click", () => {
    injectControlsCSS();
    installSelectTouchScrub();
    const hud = document.createElement("wam-value-hud");
    document.body.appendChild(hud);
    const select = makeWrappedSelect({ values: ["sine", "tri", "saw", "sq"] });
    const changes = [];
    const hudEvents = [];
    const clickSpy = vi.fn();
    select.addEventListener("change", () => changes.push(select.value));
    select.addEventListener("click", clickSpy);
    const onHud = (e) => hudEvents.push(e.detail);
    document.addEventListener(Events.VALUE_HUD, onHud);

    try {
      const styleText = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
      expect(styleText).toContain(".wam-select:not([data-no-scrub]):not(:disabled)");
      expect(styleText).toContain("--wam-select-scrub-icon");

      select.dispatchEvent(touchEvt("touchstart", [{ identifier: 7, clientX: 50, clientY: 100 }]));
      const move1 = touchEvt("touchmove", [{ identifier: 7, clientX: 50, clientY: 74 }]); // -26px -> +1 option
      select.dispatchEvent(move1);
      expect(move1.defaultPrevented).toBe(true);
      expect(select.hasAttribute("data-scrubbing")).toBe(true);
      expect(select.selectedIndex).toBe(1);
      expect(changes).toEqual(["tri"]);
      const hudDetail = hudEvents.at(-1);
      expect(hudDetail).toMatchObject({
        key: "select-scrub:Wave",
        label: "Wave",
        display: "TRI",
        startDisplay: "SINE",
        note: "↕ slide to scrub · tap for list",
      });
      expect(typeof hudDetail.reset).toBe("function");
      expect(hud.querySelector(".wam-vh-note")?.hidden).toBe(false);
      expect(hud.querySelector(".wam-vh-note")?.textContent).toBe("↕ slide to scrub · tap for list");

      const move2 = touchEvt("touchmove", [{ identifier: 7, clientX: 50, clientY: 50 }]); // -50px -> +2 options
      select.dispatchEvent(move2);
      expect(select.selectedIndex).toBe(2);
      expect(changes).toEqual(["tri", "saw"]);

      const end = touchEvt("touchend", [], [{ identifier: 7, clientX: 50, clientY: 50 }]);
      select.dispatchEvent(end);
      expect(end.defaultPrevented).toBe(true);
      expect(select.hasAttribute("data-scrubbing")).toBe(false);

      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      select.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(clickSpy).not.toHaveBeenCalled();

      // HUD reset callback reverts selectedIndex back to startDisplay
      hudEvents.at(-1).reset();
      expect(select.selectedIndex).toBe(0);
      expect(changes).toEqual(["tri", "saw", "sine"]);
    } finally {
      document.removeEventListener(Events.VALUE_HUD, onHud);
    }
  });

  it("skips disabled options and clamps at bounds during vertical scrub", () => {
    installSelectTouchScrub();
    const select = makeWrappedSelect({ values: ["a", "b", "c"], disabledIndices: [1] });

    select.dispatchEvent(touchEvt("touchstart", [{ identifier: 2, clientX: 20, clientY: 100 }]));
    select.dispatchEvent(touchEvt("touchmove", [{ identifier: 2, clientX: 20, clientY: 75 }])); // next enabled is index 2 ("c")
    expect(select.selectedIndex).toBe(2);
    select.dispatchEvent(touchEvt("touchmove", [{ identifier: 2, clientX: 20, clientY: -200 }])); // clamp at last enabled
    expect(select.selectedIndex).toBe(2);
    select.dispatchEvent(touchEvt("touchend", [], [{ identifier: 2, clientX: 20, clientY: -200 }]));
  });

  it("aborts scrub on horizontal swipe so horizontal scrolling still works", () => {
    installSelectTouchScrub();
    const select = makeWrappedSelect();

    select.dispatchEvent(touchEvt("touchstart", [{ identifier: 3, clientX: 50, clientY: 100 }]));
    const horizMove = touchEvt("touchmove", [{ identifier: 3, clientX: 80, clientY: 102 }]);
    select.dispatchEvent(horizMove);
    const vertAfter = touchEvt("touchmove", [{ identifier: 3, clientX: 80, clientY: 40 }]);
    select.dispatchEvent(vertAfter);
    select.dispatchEvent(touchEvt("touchend", [], [{ identifier: 3, clientX: 80, clientY: 40 }]));

    expect(horizMove.defaultPrevented).toBe(false);
    expect(vertAfter.defaultPrevented).toBe(false);
    expect(select.selectedIndex).toBe(0);
    expect(select.hasAttribute("data-scrubbing")).toBe(false);
  });

  it("respects data-no-scrub attribute opt-out", () => {
    installSelectTouchScrub();
    const select = makeWrappedSelect({ noScrub: true });

    select.dispatchEvent(touchEvt("touchstart", [{ identifier: 4, clientX: 50, clientY: 100 }]));
    const move = touchEvt("touchmove", [{ identifier: 4, clientX: 50, clientY: 40 }]);
    select.dispatchEvent(move);
    select.dispatchEvent(touchEvt("touchend", [], [{ identifier: 4, clientX: 50, clientY: 40 }]));

    expect(move.defaultPrevented).toBe(false);
    expect(select.selectedIndex).toBe(0);
  });

  it("scrubs options on desktop mouse pointer vertical drag across .wam-select and .wass-note dropdowns", () => {
    installSelectTouchScrub();
    const noteSel = document.createElement("select");
    noteSel.className = "wass-note";
    for (const lbl of ["C3", "D3", "E3", "F3"]) {
      const opt = document.createElement("option");
      opt.value = lbl;
      opt.textContent = lbl;
      noteSel.appendChild(opt);
    }
    noteSel.selectedIndex = 0;
    document.body.appendChild(noteSel);

    const changes = [];
    noteSel.addEventListener("change", () => changes.push(noteSel.value));

    noteSel.dispatchEvent(pointerEvt("pointerdown", { clientX: 40, clientY: 100, pointerId: 1 }));
    window.dispatchEvent(pointerEvt("pointermove", { clientX: 40, clientY: 50, pointerId: 1 }));
    expect(noteSel.hasAttribute("data-scrubbing")).toBe(true);
    expect(noteSel.selectedIndex).toBe(2);
    expect(changes.at(-1)).toBe("E3");

    window.dispatchEvent(pointerEvt("pointerup", { clientX: 40, clientY: 50, pointerId: 1 }));
    expect(noteSel.hasAttribute("data-scrubbing")).toBe(false);
  });
});

describe("Multi-touch UI control handling", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function ptEvt(type, opts = {}) {
    const { pointerId, pointerType, ...rest } = opts;
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...rest });
    if (pointerId != null) Object.defineProperty(ev, "pointerId", { value: pointerId });
    if (pointerType != null) Object.defineProperty(ev, "pointerType", { value: pointerType });
    return ev;
  }

  function mkSelect() {
    const wrap = document.createElement("div");
    wrap.className = "wam-ctrl";
    const lbl = document.createElement("label");
    lbl.textContent = "Wave";
    const sel = document.createElement("select");
    sel.className = "wam-select";
    for (const v of ["Sine", "Tri", "Saw", "Square", "Pulse"]) {
      sel.appendChild(new Option(v, v.toLowerCase()));
    }
    sel.selectedIndex = 0;
    wrap.append(lbl, sel);
    document.body.appendChild(wrap);
    return sel;
  }

  it("supports simultaneous independent drags on two <wam-knob>s and two <wam-slider>s", () => {
    const makeKnob = (param) => {
      const k = document.createElement("wam-knob");
      k.setAttribute("param", param);
      k.setAttribute("min", "0");
      k.setAttribute("max", "1");
      k.setAttribute("step", "0.01");
      k.setAttribute("value", "0.5");
      document.body.appendChild(k);
      return k;
    };
    const k1 = makeKnob("a");
    const k2 = makeKnob("b");
    const s1 = k1.querySelector(".wam-knob-svg");
    const s2 = k2.querySelector(".wam-knob-svg");

    s1.dispatchEvent(ptEvt("pointerdown", { pointerId: 1, clientX: 50, clientY: 100 }));
    s2.dispatchEvent(ptEvt("pointerdown", { pointerId: 2, clientX: 150, clientY: 100 }));
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 1, clientX: 50, clientY: 60 })); // +0.2
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 2, clientX: 150, clientY: 140 })); // -0.2
    expect(k1.value).toBeCloseTo(0.7, 2);
    expect(k2.value).toBeCloseTo(0.3, 2);

    // Lifting finger 1 does not end finger 2's drag
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 1, clientX: 50, clientY: 60 }));
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 2, clientX: 150, clientY: 160 }));
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 1, clientX: 50, clientY: 20 }));
    expect(k1.value).toBeCloseTo(0.7, 2);
    expect(k2.value).toBeCloseTo(0.2, 2);
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 2, clientX: 150, clientY: 160 }));

    const makeSlider = (param) => {
      const s = document.createElement("wam-slider");
      s.setAttribute("param", param);
      s.setAttribute("min", "0");
      s.setAttribute("max", "1");
      s.setAttribute("step", "0.01");
      s.setAttribute("value", "0.5");
      document.body.appendChild(s);
      return s;
    };
    const sl1 = makeSlider("x");
    const sl2 = makeSlider("y");
    sl1.dispatchEvent(ptEvt("pointerdown", { pointerId: 11, clientX: 20, clientY: 100 }));
    sl2.dispatchEvent(ptEvt("pointerdown", { pointerId: 12, clientX: 200, clientY: 100 }));
    // First move past 4px engages drag mode; subsequent moves change value
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 11, clientX: 20, clientY: 94 }));
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 12, clientX: 200, clientY: 106 }));
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 11, clientX: 20, clientY: 50 }));
    window.dispatchEvent(ptEvt("pointermove", { pointerId: 12, clientX: 200, clientY: 150 }));
    expect(sl1.value).toBeGreaterThan(0.5);
    expect(sl2.value).toBeLessThan(0.5);
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 11, clientX: 20, clientY: 50 }));
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 12, clientX: 200, clientY: 150 }));
  });

  it("keeps <wam-mixer> _dragging true until all concurrent fader drags end, and keeps PressGuard pressed", async () => {
    const { PressGuard } = await import("../src/web-audio/ui/press-guard.js");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onRelease = vi.fn();
    const guard = new PressGuard(host, onRelease);
    guard.connect();
    host.dispatchEvent(ptEvt("pointerdown", { pointerId: 1 }));
    host.dispatchEvent(ptEvt("pointerdown", { pointerId: 2 }));
    expect(guard.pressed).toBe(true);
    expect(guard.shouldDefer()).toBe(true);
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 1 }));
    expect(guard.pressed).toBe(true);
    expect(onRelease).not.toHaveBeenCalled();
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 2 }));
    expect(guard.pressed).toBe(false);
    expect(onRelease).toHaveBeenCalledTimes(1);
    guard.disconnect();

    const ctx = new AudioContext();
    const c1 = document.createElement("wam-synth-acid-controls");
    const c2 = document.createElement("wam-synth-acid-controls");
    document.body.append(c1, c2);
    c1.bind(new WebAudioSynthAcid(ctx), ctx, { title: "A", color: "#8f0" });
    c2.bind(new WebAudioSynthAcid(ctx), ctx, { title: "B", color: "#0af" });
    const mixer = document.createElement("wam-mixer");
    mixer.setInstrumentsProvider(() => [c1, c2]);
    document.body.appendChild(mixer);
    const tracks = mixer.querySelectorAll(".wam-mix-fader-track");
    expect(tracks.length).toBeGreaterThanOrEqual(2);
    tracks[0].dispatchEvent(ptEvt("pointerdown", { pointerId: 5, clientY: 100 }));
    tracks[1].dispatchEvent(ptEvt("pointerdown", { pointerId: 6, clientY: 100 }));
    expect(mixer._dragging).toBe(true);
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 5, clientY: 100 }));
    expect(mixer._dragging).toBe(true);
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 6, clientY: 100 }));
    expect(mixer._dragging).toBe(false);
  });

  it("allows scrubbing a <select> while another touch is active on screen", () => {
    installSelectTouchScrub();
    const select = mkSelect();
    const other = document.createElement("div");
    document.body.appendChild(other);

    // Finger 1 is already down elsewhere (touches.length === 2 on select touchstart)
    const startEv = new Event("touchstart", { bubbles: true, cancelable: true });
    Object.defineProperty(startEv, "touches", {
      value: [{ identifier: 1, target: other, clientX: 10, clientY: 10 }, { identifier: 2, target: select, clientX: 50, clientY: 100 }],
    });
    Object.defineProperty(startEv, "changedTouches", {
      value: [{ identifier: 2, target: select, clientX: 50, clientY: 100 }],
    });
    select.dispatchEvent(startEv);

    const moveEv = new Event("touchmove", { bubbles: true, cancelable: true });
    Object.defineProperty(moveEv, "touches", {
      value: [{ identifier: 1, target: other, clientX: 10, clientY: 10 }, { identifier: 2, target: select, clientX: 50, clientY: 40 }],
    });
    Object.defineProperty(moveEv, "changedTouches", {
      value: [{ identifier: 2, target: select, clientX: 50, clientY: 40 }],
    });
    select.dispatchEvent(moveEv);
    expect(select.hasAttribute("data-scrubbing")).toBe(true);
    expect(select.selectedIndex).toBeGreaterThan(0);

    // Lifting finger 1 does NOT end finger 2's scrub
    const end1 = new Event("touchend", { bubbles: true, cancelable: true });
    Object.defineProperty(end1, "touches", { value: [{ identifier: 2, target: select, clientX: 50, clientY: 40 }] });
    Object.defineProperty(end1, "changedTouches", { value: [{ identifier: 1, target: other, clientX: 10, clientY: 10 }] });
    select.dispatchEvent(end1);
    expect(select.hasAttribute("data-scrubbing")).toBe(true);

    const end2 = new Event("touchend", { bubbles: true, cancelable: true });
    Object.defineProperty(end2, "touches", { value: [] });
    Object.defineProperty(end2, "changedTouches", { value: [{ identifier: 2, target: select, clientX: 50, clientY: 40 }] });
    select.dispatchEvent(end2);
    expect(select.hasAttribute("data-scrubbing")).toBe(false);
  });

  it("filters pointerId on <wam-launchkey-map> pads and <wam-step-matrix> mute holds", async () => {
    const pressPad = vi.fn();
    const releasePad = vi.fn();
    const lkMap = document.createElement("wam-launchkey-map");
    lkMap.controller = {
      state: {
        connected: false,
        mode: "jam",
        recordArmed: false,
        scaleSnap: true,
        baseMidi: 48,
        knobs: Array.from({ length: 8 }, (_, i) => ({ index: i, label: `K${i}`, value: 0.5, display: "50%" })),
        pads: Array.from({ length: 16 }, (_, i) => ({ empty: false, label: `P${i}` })),
      },
      pressPad,
      releasePad,
    };
    document.body.appendChild(lkMap);
    const pad0 = lkMap.querySelector('[data-lk-pad="0"]');
    pad0.dispatchEvent(ptEvt("pointerdown", { pointerId: 21 }));
    expect(pressPad).toHaveBeenCalledWith(0, 0);
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 22 }));
    expect(releasePad).not.toHaveBeenCalled();
    window.dispatchEvent(ptEvt("pointerup", { pointerId: 21 }));
    expect(releasePad).toHaveBeenCalledWith(0, 0);

    await import("../src/web-audio/ui/step-matrix.js");
    const muteDown = vi.fn();
    const muteUp = vi.fn();
    const matrix = document.createElement("wam-step-matrix");
    matrix.driver = {
      subscribe: () => () => {},
      allInstruments: [{ trackTitle: "Kick", color: "#f44", sequencer: { steps: Array(16).fill({ active: false }) } }],
      instruments: [],
      state: { offset: 0, size: 4, mode: "steps" },
      playheadOf: () => -1,
      muteDown,
      muteUp,
    };
    matrix.driver.instruments = matrix.driver.allInstruments;
    document.body.appendChild(matrix);
    const muteBtn = matrix.querySelector(".wam-so-mute");
    muteBtn.dispatchEvent(ptEvt("pointerdown", { pointerId: 31 }));
    expect(muteDown).toHaveBeenCalledWith(0);
    document.dispatchEvent(ptEvt("pointerup", { pointerId: 32 }));
    expect(muteUp).not.toHaveBeenCalled();
    document.dispatchEvent(ptEvt("pointerup", { pointerId: 31 }));
    expect(muteUp).toHaveBeenCalledWith(0);
  });
});
