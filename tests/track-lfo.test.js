import { describe, it, expect, vi, afterEach } from "vitest";
import {
  waveAt,
  noise,
  lfoWave,
  modulatedValue,
  normalizeLfo,
  TrackLfos,
  SUBSTEPS,
  biasWave,
  biasRange,
} from "../src/web-audio/global/track-lfo.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import "../src/web-audio/ui/step-seq.js";
import "../src/web-audio/ui/waveform.js";
import "../src/web-audio/ui/level-meter.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import "../src/web-audio/fx/fx-unit.js";

describe("track LFOs (headless)", () => {
  it("shapes", () => {
    expect(waveAt("sine", 0.25)).toBeCloseTo(1);
    expect(waveAt("sine", 1.75)).toBeCloseTo(-1);
    expect(waveAt("triangle", 0)).toBe(-1);
    expect(waveAt("triangle", 0.5)).toBe(1);
    expect(waveAt("sawUp", 0.75)).toBe(0.5);
    expect(waveAt("sawDown", 0.75)).toBe(-0.5);
    expect(waveAt("square", 0.2)).toBe(1);
    expect(waveAt("square", 0.7)).toBe(-1);
    // Random shapes are repeatable: same seed and cycle → same value; S&H holds within a cycle.
    expect(waveAt("sh", 3.1, 7)).toBe(waveAt("sh", 3.9, 7));
    expect(waveAt("sh", 3.1, 7)).toBe(noise(7, 3));
    expect(waveAt("smooth", 3, 7)).toBeCloseTo(noise(7, 3));
    expect(waveAt("smooth", 3.999, 7)).toBeCloseTo(noise(7, 4), 3);
    for (let n = 0; n < 50; n++) expect(Math.abs(noise(1, n))).toBeLessThanOrEqual(1);
  });

  it("rates follow song position: synced in beats, free in Hz", () => {
    const quarter = normalizeLfo({ shape: "sine", rate: "1/4", phase: 0 });
    expect(lfoWave(quarter, 0.25)).toBeCloseTo(1); // a quarter of the way through a 1-beat cycle
    const bar = normalizeLfo({ shape: "sawUp", rate: "1 bar" });
    expect(lfoWave(bar, 2)).toBeCloseTo(0); // half a bar
    const hz = normalizeLfo({ shape: "sine", rate: "hz", hz: 1 });
    expect(lfoWave(hz, 0.5, 120)).toBeCloseTo(1); // 0.5 beat at 120 = 0.25 s = a quarter cycle
    const shifted = normalizeLfo({ shape: "sine", rate: "1/4", phase: 0.25 });
    expect(lfoWave(shifted, 0)).toBeCloseTo(1);
  });

  it("depth is a share of the target's range; LFOs add up and clamp", () => {
    const t = { min: 0, max: 1 };
    expect(modulatedValue(0.5, [{ wave: 1, depth: 0.5 }], t)).toBeCloseTo(0.75);
    expect(modulatedValue(0.5, [{ wave: -1, depth: 0.5 }, { wave: -1, depth: 0.5 }], t)).toBe(0);
    expect(modulatedValue(0.9, [{ wave: 1, depth: 1 }], t)).toBe(1);
    expect(modulatedValue(0, [{ wave: 1, depth: -0.5 }], { min: -1, max: 1 })).toBeCloseTo(-0.5);
  });

  it("cleans saved data", () => {
    const l = normalizeLfo({ shape: "nope", rate: "1/5", depth: 4, phase: 1.25, hz: -1 });
    expect(l).toMatchObject({ shape: "sine", rate: "1/4", depth: 1, phase: 0.25, hz: 0.01, on: true, target: null });
    expect(l.id).toMatch(/^lfo/);
  });

  function engine() {
    const calls = [];
    let base = 0.5;
    const target = { key: "volume", min: 0, max: 1, get: () => base, schedule: (v, t, tc) => calls.push({ v, t, tc }) };
    const lfos = new TrackLfos({ targets: () => new Map([["volume", target]]) });
    return { lfos, calls, setBase: (v) => (base = v) };
  }

  it("each 1/16 step schedules values across the step, on the song grid", () => {
    const { lfos, calls } = engine();
    lfos.add({ shape: "sine", rate: "1/4", depth: 0.5, target: "volume" });
    lfos.tick(1, 10, 0.125); // tick 1 = beat 0.25 → sine peak at the step start
    expect(calls.length).toBe(SUBSTEPS);
    expect(calls[0]).toMatchObject({ t: 10 });
    expect(calls[0].v).toBeCloseTo(0.75);
    expect(calls[1].t).toBeCloseTo(10 + 0.125 / SUBSTEPS);
    expect(lfos.valueAt("volume", 10.001)).toBeCloseTo(0.75);
    expect(lfos.rangeOf("volume")).toEqual({ lo: 0.25, hi: 0.75, base: 0.5 });
  });

  it("skips LFOs that are off, unassigned, at zero depth or on a target the track doesn't have", () => {
    const { lfos, calls } = engine();
    lfos.add({ target: "volume", on: false });
    lfos.add({ target: null });
    lfos.add({ target: "volume", depth: 0 });
    lfos.add({ target: "fx:nope" });
    lfos.tick(0, 0, 0.125);
    expect(calls.length).toBe(0);
  });

  it("release puts the target back on its knob after the last scheduled point", () => {
    const { lfos, calls, setBase } = engine();
    const lfo = lfos.add({ target: "volume" });
    lfos.tick(0, 5, 0.125);
    setBase(0.3);
    calls.length = 0;
    lfos.release();
    expect(calls).toEqual([{ v: 0.3, t: 5.125, tc: 0.02 }]);
    // A new target / off / removed also releases.
    lfos.tick(0, 6, 0.125);
    calls.length = 0;
    lfos.update(lfo.id, { on: false });
    expect(calls.length).toBe(1);
    lfos.update(lfo.id, { on: true });
    lfos.tick(1, 7, 0.125);
    calls.length = 0;
    lfos.remove(lfo.id);
    expect(calls.length).toBe(1);
    expect(lfos.list.length).toBe(0);
  });

  it("round-trips", () => {
    const { lfos } = engine();
    lfos.add({ shape: "square", rate: "2 bars", depth: -0.3, phase: 0.5, target: "volume", seed: 42 });
    const json = lfos.toJSON();
    const { lfos: other } = engine();
    other.fromJSON(json);
    expect(other.toJSON()).toEqual(json);
  });
});

describe("MOD on a track (Controls)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function mount() {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSamplePlayer(ctx), ctx, {});
    return { ctx, ctrl };
  }

  it("has a Mod toggle and section; + LFO starts ASSIGN; clicking Vol assigns it", () => {
    const { ctrl } = mount();
    const btn = ctrl.querySelector('.wam-toggle-btn[data-panel="mod"]');
    expect(btn).toBeTruthy();
    btn.click();
    expect(ctrl.modOpen).toBe(true);
    ctrl.querySelector("[data-mod-add]").click();
    expect(ctrl.mods.list.length).toBe(1);
    expect(ctrl.hasAttribute("data-mod-assigning")).toBe(true);
    const vol = ctrl._sliders.volume;
    expect(vol.hasAttribute("data-mod-assignable")).toBe(true);
    vol.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(ctrl.mods.list[0].target).toBe("volume");
    expect(ctrl.hasAttribute("data-mod-assigning")).toBe(false);
    expect(ctrl.querySelector("[data-mod-target]").textContent).toContain("Channel Vol");
    expect(btn.textContent).toBe("Mod 1");
  });

  it("offers Vol, Pan and the safe FX params", () => {
    const { ctrl } = mount();
    const keys = [...ctrl._modTargetMap().keys()];
    expect(keys).toContain("volume");
    expect(keys).toContain("fx:delayMix");
    expect(keys).toContain("fx:filterSweep");
    expect(keys).not.toContain("attack");
  });

  it("each step moves the target; an FX p-lock wins; transport play / stop releases", () => {
    const { ctrl } = mount();
    const chain = ctrl._fxUnit.chain;
    const spy = vi.spyOn(chain, "scheduleParam");
    ctrl.mods.add({ target: "fx:delayMix", depth: 0.5 });
    ctrl.step(0, 1, 0.125);
    expect(spy.mock.calls.filter(([p]) => p === "delayMix").length).toBe(SUBSTEPS);
    spy.mockClear();
    chain._fxLockUntil.set("delayMix", 99);
    ctrl.step(1, 1.125, 0.125);
    expect(spy.mock.calls.filter(([p]) => p === "delayMix").length).toBe(0);
    chain._fxLockUntil.delete("delayMix");

    const vol = vi.spyOn(ctrl._channel, "scheduleVolume");
    ctrl.mods.add({ target: "volume", depth: 0.2 });
    ctrl.step(2, 1.25, 0.125);
    expect(vol).toHaveBeenCalled();
    vol.mockClear();
    ctrl.resetSequencer();
    expect(vol).toHaveBeenCalledWith(ctrl._channel.volume, expect.any(Number), 0.02);
  });

  it("the cards' sliders don't touch instrument params", () => {
    const { ctrl } = mount();
    ctrl.mods.add({ target: "volume" });
    const onSlider = vi.spyOn(ctrl, "_onSliderInput");
    const depth = ctrl.querySelector('wam-slider[param="mod-depth"]');
    depth.dispatchEvent(new CustomEvent("slider-input", { bubbles: true, detail: { param: "mod-depth", value: 0.8 } }));
    expect(ctrl.mods.list[0].depth).toBe(0.8);
    expect(onSlider).not.toHaveBeenCalled();
  });

  it("saves LFOs and the Mod section with the track; a state without them clears them", () => {
    const { ctx, ctrl } = mount();
    ctrl.querySelector('.wam-toggle-btn[data-panel="mod"]').click();
    ctrl.mods.add({ target: "fx:reverbWet", shape: "triangle", rate: "1 bar", depth: 0.4, seed: 3 });
    const saved = ctrl.toJSON();
    expect(saved.mods).toEqual(ctrl.mods.toJSON());
    expect(saved.sections.mod).toBe(true);

    const ctrl2 = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl2);
    ctrl2.bind(new WebAudioSamplePlayer(ctx), ctx, {});
    ctrl2.fromJSON(saved);
    expect(ctrl2.mods.toJSON()).toEqual(saved.mods);
    expect(ctrl2.modOpen).toBe(true);
    ctrl2.fromJSON({ ...saved, mods: undefined });
    expect(ctrl2.mods.list.length).toBe(0);
  });

  it("knobs and sliders show the sweep and the live value", () => {
    const knob = document.createElement("wam-knob");
    knob.setAttribute("min", "0");
    knob.setAttribute("max", "1");
    document.body.appendChild(knob);
    knob.setModulation({ lo: 0.2, hi: 0.6, value: 0.4 });
    expect(knob.hasAttribute("data-modulated")).toBe(true);
    expect(knob.querySelector(".wam-knob-mod").getAttribute("d")).toMatch(/^M /);
    knob.setModulation(null);
    expect(knob.hasAttribute("data-modulated")).toBe(false);

    const { ctrl } = mount();
    const vol = ctrl._sliders.volume;
    vol.setModulation({ lo: 0.2, hi: 0.6, value: 0.4 });
    expect(vol.querySelector(".wam-mod-band")).toBeTruthy();
    expect(vol.querySelector(".wam-mod-tick").hidden).toBe(false);
    vol.setModulation(null);
    expect(vol.querySelector(".wam-mod-band")).toBeNull();
  });
});

describe("LFO offset, identify, and MOD with the rest of the panel", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function mountAcid() {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, {});
    return ctrl;
  }

  it("offset moves the wave above or below the knob, keeping its peak", () => {
    expect(biasWave(1, 0)).toBe(1);
    expect(biasWave(-1, 0)).toBe(-1);
    expect(biasRange(1)).toEqual([0, 1]);
    expect(biasRange(-1)).toEqual([-1, 0]);
    expect(biasRange(0.5)[1]).toBeCloseTo(1);
    const up = normalizeLfo({ shape: "sine", rate: "1/4", offset: 1 });
    expect(lfoWave(up, 0.75)).toBeCloseTo(0); // sine trough sits on the knob
    expect(lfoWave(up, 0.25)).toBeCloseTo(1);
    expect(normalizeLfo({ offset: 3 }).offset).toBe(1);
  });

  it("an offset LFO only sweeps one side of the knob, and saves its offset", () => {
    const target = { key: "v", min: 0, max: 1, get: () => 0.5, schedule: () => {} };
    const lfos = new TrackLfos({ targets: () => new Map([["v", target]]) });
    lfos.add({ target: "v", depth: 0.5, offset: 1 });
    expect(lfos.rangeOf("v")).toEqual({ lo: 0.5, hi: 0.75, base: 0.5 });
    lfos.update(lfos.list[0].id, { offset: -1 });
    expect(lfos.rangeOf("v")).toEqual({ lo: 0.25, hi: 0.5, base: 0.5 });
    expect(lfos.toJSON()[0].offset).toBe(-1);
    lfos.update(lfos.list[0].id, { offset: 0 });
    expect("offset" in lfos.toJSON()[0]).toBe(false); // older saves stay byte-identical
  });

  it("the eye button opens the knob's section and flashes it", () => {
    const ctrl = mountAcid();
    const lfo = ctrl.mods.add({ target: "cutoff" });
    for (const id of ctrl._ctrlStages.keys()) ctrl.setCtrlSectionOpen(id, false);
    ctrl.setAllPanels(false);
    ctrl.querySelector(`[data-mod-id="${lfo.id}"] [data-mod-identify-btn]`).click();
    const knob = ctrl._sliders.cutoff;
    expect(knob.hasAttribute("data-mod-identify")).toBe(true);
    expect(knob.closest(".wam-section[data-ctrl-stage]").hidden).toBe(false);
    expect(ctrl._topSection.hasAttribute("data-hide-ctrl")).toBe(false);
    expect(ctrl.collapsed).toBe(false);
  });

  it("an unassigned LFO's eye is disabled", () => {
    const ctrl = mountAcid();
    ctrl.mods.add({});
    expect(ctrl.querySelector("[data-mod-identify-btn]").disabled).toBe(true);
  });

  it("collapsing a track hides MOD; expanding reopens it only when there are LFOs", () => {
    const ctrl = mountAcid();
    ctrl.setAllPanels(true);
    expect(ctrl.modOpen).toBe(false); // nothing to show
    ctrl.mods.add({ target: "cutoff" });
    ctrl.setAllPanels(false);
    expect(ctrl.modOpen).toBe(false);
    ctrl.setAllPanels(true);
    expect(ctrl.modOpen).toBe(true);
  });

  it("a restored track showing only MOD counts as open (not collapsed with a band showing)", () => {
    const ctrl = mountAcid();
    ctrl.mods.add({ target: "cutoff" });
    const saved = ctrl.toJSON();
    saved.sections = { ctrl: false, fx: false, seq: false, scope: false, mod: true };
    ctrl.fromJSON(saved);
    expect(ctrl.modOpen).toBe(true);
    expect(ctrl.collapsed).toBe(false);
    ctrl.fromJSON({ ...saved, mods: undefined });
    expect(ctrl.mods.list.length).toBe(0);
  });

  it("places + LFO full-width below the LFO list and stacks cards in single rows on mobile", () => {
    const ctrl = mountAcid();
    const section = ctrl.querySelector(".wam-section-mod");
    const list = section.querySelector(".wam-mod-list");
    const add = section.querySelector("[data-mod-add]");
    expect(add.parentElement).toBe(section);
    expect(list.nextElementSibling).toBe(add);
    expect(list.contains(add)).toBe(false);

    // Adding an LFO keeps the + LFO button below the list and enters assign mode
    add.click();
    expect(ctrl.mods.list.length).toBe(1);
    expect(list.children.length).toBe(1);
    expect(list.nextElementSibling).toBe(add);
    expect(ctrl.hasAttribute("data-mod-assigning")).toBe(true);

    const modCss = document.querySelector("style[data-wam-mods]")?.textContent ?? "";
    expect(modCss).toContain("width: 100%");
    expect(modCss).toMatch(/@media\s*\(max-width:\s*640px\)[\s\S]*flex-direction:\s*column/);
  });
});
