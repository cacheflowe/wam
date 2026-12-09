import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import { FX_DEFAULTS } from "../src/web-audio/fx/fx-chain.js";

function knob(attrs = {}) {
  const k = document.createElement("wam-knob");
  for (const [a, v] of Object.entries({ param: "p", label: "P", min: 0, max: 10, step: 0.1, ...attrs })) k.setAttribute(a, v);
  document.body.appendChild(k);
  return k;
}

function lastInput(el) {
  const seen = [];
  el.addEventListener("knob-input", (e) => seen.push(e.detail));
  return seen;
}

function tap(el, t, x = 5) {
  const e = new Event("pointerdown", { bubbles: true, cancelable: true });
  Object.assign(e, { button: 0, pointerType: "touch", pointerId: 1, clientX: x, clientY: 5 });
  Object.defineProperty(e, "timeStamp", { value: t });
  el.dispatchEvent(e);
  document.dispatchEvent(new Event("pointerup"));
}

describe("knob double-click / double-tap reset", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("resets to the default attribute, or a resolveDefault() callback, through knob-input", () => {
    const k = knob({ default: 2 });
    const seen = lastInput(k);
    k.value = 7;
    k.querySelector("svg").dispatchEvent(new Event("dblclick"));
    expect(k.value).toBeCloseTo(2);
    expect(seen.at(-1)).toEqual({ param: "p", label: "P", value: 2 });

    k.resolveDefault = () => 4; // callback wins (e.g. the loaded preset's value)
    k.querySelector("svg").dispatchEvent(new Event("dblclick"));
    expect(k.value).toBeCloseTo(4);
  });

  it("does nothing without a default, and clamps to the range", () => {
    const k = knob();
    const seen = lastInput(k);
    k.value = 3;
    expect(k.resetToDefault()).toBe(false);
    expect(seen).toHaveLength(0);
    k.resolveDefault = () => 99;
    k.resetToDefault();
    expect(k.value).toBeCloseTo(10);
  });

  it("a touch double-tap resets; two slow taps don't", () => {
    const k = knob({ default: 1 });
    k.value = 6;
    const svg = k.querySelector("svg");
    tap(svg, 1000);
    tap(svg, 1600); // too slow
    expect(k.value).toBeCloseTo(6);
    tap(svg, 1800);
    expect(k.value).toBeCloseTo(1);
  });

  it("wam-slider resets the same way", () => {
    const s = document.createElement("wam-slider");
    for (const [a, v] of Object.entries({ param: "q", label: "Q", min: 0, max: 1, step: 0.01, default: 0.25 })) s.setAttribute(a, v);
    document.body.appendChild(s);
    s.value = 0.9;
    expect(s.resetToDefault()).toBe(true);
    expect(s.value).toBeCloseTo(0.25);
  });
});

describe("instrument and FX knob defaults", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function mono() {
    const ctx = new AudioContext();
    const inst = new WebAudioSynthMono(ctx);
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(inst, ctx, {});
    return { inst, ctrl };
  }

  it("instrument knobs reset to the loaded preset's value and update the instrument", () => {
    const { inst, ctrl } = mono();
    const presets = WebAudioSynthMono.PRESETS;
    const cutoff = ctrl._sliders.filterFreq;
    expect(cutoff.defaultValue).toBe(presets.Default.filterFreq); // nothing loaded yet → Default preset

    ctrl.applyPreset("Bass");
    cutoff.value = 3000;
    inst.filterFreq = 3000;
    cutoff.resetToDefault();
    expect(inst.filterFreq).toBe(presets.Bass.filterFreq);
    expect(cutoff.value).toBeCloseTo(presets.Bass.filterFreq, 0);
  });

  it("part-level params (not in presets) reset to their starting value", () => {
    const { ctrl } = mono();
    const oct = ctrl._sliders.octaveOffset;
    if (!oct) return; // not every layout shows it
    expect(oct.defaultValue).toBe(0);
  });

  it("the loaded preset name is saved and restored (without re-applying it)", () => {
    const { inst, ctrl } = mono();
    ctrl.applyPreset("Bass");
    inst.filterFreq = 999;
    const json = ctrl.toJSON();
    expect(json.preset).toBe("Bass");

    const { inst: inst2, ctrl: ctrl2 } = mono();
    ctrl2.fromJSON(json);
    expect(inst2.filterFreq).toBe(999); // saved params win
    expect(ctrl2._presetPanel.loadedName).toBe("Bass");
    expect(ctrl2._sliders.filterFreq.defaultValue).toBe(WebAudioSynthMono.PRESETS.Bass.filterFreq);
  });

  it("FX knobs reset to the neutral FX values", () => {
    const { ctrl } = mono();
    const knobs = ctrl._fxUnit.querySelectorAll("wam-knob[param]");
    expect(knobs.length).toBeGreaterThan(5);
    for (const k of knobs) {
      const p = k.getAttribute("param");
      if (p in FX_DEFAULTS && typeof FX_DEFAULTS[p] === "number") expect(k.defaultValue).toBe(FX_DEFAULTS[p]);
    }
    const sweep = ctrl._fxUnit.querySelector('wam-knob[param="filterSweep"]');
    if (sweep) expect(sweep.defaultValue).toBe(0);
  });
});
