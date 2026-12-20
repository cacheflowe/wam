import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/slider.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import { isModified } from "../src/web-audio/ui/modified-state.js";

describe("modified (non-default) indicator", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("isModified ignores sub-step noise and missing defaults", () => {
    expect(isModified(0.5, 0.5)).toBe(false);
    expect(isModified(0.5004, 0.5, { step: 0.01 })).toBe(false);
    expect(isModified(0.52, 0.5, { step: 0.01 })).toBe(true);
    expect(isModified(0.9, null)).toBe(false);
  });

  it("knob and slider toggle data-modified against their default attribute", () => {
    const knob = document.createElement("wam-knob");
    knob.setAttribute("min", "0");
    knob.setAttribute("max", "1");
    knob.setAttribute("default", "0.5");
    knob.setAttribute("value", "0.5");
    const slider = document.createElement("wam-slider");
    slider.setAttribute("min", "0");
    slider.setAttribute("max", "100");
    slider.setAttribute("default", "100");
    slider.setAttribute("value", "100");
    document.body.append(knob, slider);

    expect(knob.hasAttribute("data-has-default")).toBe(true);
    expect(knob.hasAttribute("data-modified")).toBe(false);
    knob.value = 0.8;
    expect(knob.hasAttribute("data-modified")).toBe(true);
    knob.resetToDefault();
    expect(knob.hasAttribute("data-modified")).toBe(false);

    expect(slider.hasAttribute("data-modified")).toBe(false);
    slider.value = 40;
    expect(slider.hasAttribute("data-modified")).toBe(true);
  });

  it("a control with no default never shows as modified", () => {
    const knob = document.createElement("wam-knob");
    knob.setAttribute("value", "0.3");
    document.body.append(knob);
    knob.value = 0.9;
    expect(knob.hasAttribute("data-modified")).toBe(false);
    expect(knob.hasAttribute("data-has-default")).toBe(false);
  });

  it("instrument knobs compare to the loaded preset; loading a preset clears the marks", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthMono(ctx), ctx, { title: "Mono" });
    const [param, knob] = 
      ctrl.constructor.SLIDER_DEFS.map((d) => [d.param, ctrl._sliders[d.param]]).find(([p, k]) => p !== "volume" && k?.defaultValue != null);
    const min = parseFloat(knob.getAttribute("min") ?? "0");
    const max = parseFloat(knob.getAttribute("max") ?? "1");

    expect(knob.hasAttribute("data-modified"), `${param} ${knob.value} vs ${knob.defaultValue}`).toBe(false);
    knob.value = knob.value === max ? min : max;
    expect(knob.hasAttribute("data-modified"), param).toBe(true);

    ctrl.applyPreset(Object.keys(WebAudioSynthMono.PRESETS)[0]);
    expect(knob.hasAttribute("data-modified"), `${param} ${knob.value} vs ${knob.defaultValue}`).toBe(false);
  });

  it("selects and toggles mark themselves (and their label wrapper) when off-default", async () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthMono(ctx), ctx, { title: "Mono" });
    await Promise.resolve();
    const selects = Object.entries(ctrl._selects);
    const toggles = Object.entries(ctrl._toggles);
    expect(selects.length + toggles.length).toBeGreaterThan(0);
    for (const [, { el }] of [...selects, ...toggles]) expect(el.hasAttribute("data-modified")).toBe(false);

    if (selects.length) {
      const [, { el }] = selects[0];
      el.value = [...el.options].find((o) => o.value !== el.value).value;
      el.dispatchEvent(new Event("change"));
      await Promise.resolve();
      expect(el.hasAttribute("data-modified")).toBe(true);
      expect(el.closest(".wam-ctrl")?.hasAttribute("data-modified") ?? true).toBe(true);
    }
    if (toggles.length) {
      const [, { el }] = toggles[0];
      el.click();
      await Promise.resolve();
      expect(el.hasAttribute("data-modified")).toBe(true);
    }

    ctrl.applyPreset(ctrl._presetPanel.loadedName ?? Object.keys(WebAudioSynthMono.PRESETS)[0]);
    for (const [, { el }] of [...selects, ...toggles]) expect(el.hasAttribute("data-modified")).toBe(false);
  });

  it("FX unit knobs and toggles mark themselves against the neutral FX defaults", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthMono(ctx), ctx, { title: "Mono" });
    const fx = ctrl.querySelector("wam-fx-unit");
    const knob = fx.querySelector("wam-knob[param][data-has-default]");
    expect(knob).toBeTruthy();
    const def = knob.defaultValue;
    const max = parseFloat(knob.getAttribute("max"));
    const min = parseFloat(knob.getAttribute("min"));
    expect(knob.hasAttribute("data-modified")).toBe(knob.value !== def);
    knob.value = def === max ? min : max;
    expect(knob.hasAttribute("data-modified")).toBe(true);
    knob.resetToDefault();
    expect(knob.hasAttribute("data-modified")).toBe(false);

    const btn = fx.querySelector('.wam-toggle-btn[param="limiterEnabled"]');
    expect(btn.hasAttribute("data-has-default")).toBe(true);
    const was = btn.hasAttribute("data-modified");
    btn.click();
    expect(btn.hasAttribute("data-modified")).toBe(!was);
    expect(btn.closest(".wam-ctrl").hasAttribute("data-modified")).toBe(!was);
  });
});
