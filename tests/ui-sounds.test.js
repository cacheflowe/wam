import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Events } from "../src/web-audio/global/events.js";
import {
  UI_SOUNDS_STORAGE_KEY,
  UI_SOUND_PRESETS,
  getUiSoundsEnabled,
  setUiSoundsEnabled,
  setUiSoundContext,
  isUiSoundsSuppressedByTransport,
  setUiSoundsTransportPlaying,
  playUiSound,
  createDragSounds,
  installButtonSounds,
  _resetUiSoundsForTests,
} from "../src/web-audio/ui/ui-sounds.js";
import { installSelectTouchScrub } from "../src/web-audio/ui/drag-control.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import "../src/web-audio/ui/mixer-panel.js";
import "../src/app/playground.js";

function pointerEvt(type, opts = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...opts });
  if ("pointerType" in opts) {
    Object.defineProperty(e, "pointerType", { value: opts.pointerType, configurable: true });
  }
  if ("pointerId" in opts) {
    Object.defineProperty(e, "pointerId", { value: opts.pointerId, configurable: true });
  }
  if ("timeStamp" in opts) {
    Object.defineProperty(e, "timeStamp", { value: opts.timeStamp, configurable: true });
  }
  return e;
}

function touchEvt(type, touches = [], changedTouches = touches) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "touches", { value: touches, configurable: true });
  Object.defineProperty(e, "changedTouches", { value: changedTouches, configurable: true });
  return e;
}

describe("Web Audio UI sounds (ui/ui-sounds.js)", () => {
  beforeEach(() => {
    _resetUiSoundsForTests();
    try {
      localStorage.removeItem(UI_SOUNDS_STORAGE_KEY);
    } catch {}
  });

  afterEach(() => {
    _resetUiSoundsForTests();
    document.body.innerHTML = "";
    try {
      localStorage.removeItem(UI_SOUNDS_STORAGE_KEY);
    } catch {}
    vi.restoreAllMocks();
  });

  it("persists enabled state to localStorage and dispatches Events.UI_SOUNDS_CHANGE", () => {
    const seen = [];
    const onChange = (e) => seen.push(e.detail.enabled);
    document.addEventListener(Events.UI_SOUNDS_CHANGE, onChange);

    try {
      expect(getUiSoundsEnabled()).toBe(true);
      expect(setUiSoundsEnabled(false)).toBe(false);
      expect(getUiSoundsEnabled()).toBe(false);
      expect(localStorage.getItem(UI_SOUNDS_STORAGE_KEY)).toBe("0");

      _resetUiSoundsForTests();
      expect(getUiSoundsEnabled()).toBe(false);

      expect(setUiSoundsEnabled(true)).toBe(true);
      expect(getUiSoundsEnabled()).toBe(true);
      expect(localStorage.getItem(UI_SOUNDS_STORAGE_KEY)).toBe("1");
      expect(seen).toEqual([false, true]);
    } finally {
      document.removeEventListener(Events.UI_SOUNDS_CHANGE, onChange);
    }
  });

  it("synthesizes all presets into registered (ctx, dest), resumes suspended ctx, and no-ops when disabled", () => {
    const ctx = new AudioContext();
    ctx.state = "suspended";
    const dest = ctx.createGain();
    const resumeSpy = vi.spyOn(ctx, "resume");
    const oscSpy = vi.spyOn(ctx, "createOscillator");
    const gainSpy = vi.spyOn(ctx, "createGain");

    setUiSoundContext(ctx, dest);

    expect(playUiSound("tap")).toBe(true);
    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(oscSpy).toHaveBeenCalled();
    expect(gainSpy).toHaveBeenCalled();

    // Every preset + unknown fallback synthesizes cleanly
    for (const preset of [...UI_SOUND_PRESETS, "nonexistent"]) {
      expect(playUiSound(preset, { active: true, value: 0.7, edge: -1 })).toBe(true);
    }
    expect(playUiSound("toggle", { active: false })).toBe(true);

    // Disabled -> creates zero nodes and returns false
    oscSpy.mockClear();
    gainSpy.mockClear();
    setUiSoundsEnabled(false);
    expect(playUiSound("press")).toBe(false);
    expect(oscSpy).not.toHaveBeenCalled();
    expect(gainSpy).not.toHaveBeenCalled();
  });

  it("createDragSounds emits rate-limited notches, endpoints, bipolar center, and discrete step ticks", () => {
    const ctx = new AudioContext();
    setUiSoundContext(ctx);
    const oscSpy = vi.spyOn(ctx, "createOscillator");

    const disabled = createDragSounds({ enabled: false, startNorm: 0.5 });
    expect(disabled.update(0)).toBeNull();
    expect(oscSpy).not.toHaveBeenCalled();

    let t = 100;
    const ds = createDragSounds({
      enabled: true,
      startNorm: 0.2,
      buckets: 10,
      centerNorm: 0.5,
      minIntervalMs: 35,
      now: () => t,
    });

    expect(ds.update(0.21)).toBeNull();
    t = 140;
    expect(ds.update(0.32)).toBe("notch");
    expect(oscSpy).toHaveBeenCalled();

    // Rate-limited bucket change inside minIntervalMs -> null
    t = 150;
    expect(ds.update(0.41)).toBeNull();

    // Crossing bipolar center emits "center"
    t = 155;
    expect(ds.update(0.5)).toBe("center");

    // Endpoint hit bypasses rate limit and emits "edge"
    t = 160;
    expect(ds.update(1)).toBe("edge");

    // Discrete mode ticks per stepKey change with rate limit
    let dt = 100;
    const disc = createDragSounds({
      enabled: true,
      startNorm: 0,
      discrete: true,
      startStepKey: 1,
      minIntervalMs: 35,
      now: () => dt,
    });
    expect(disc.update(0.2, 1)).toBeNull();
    dt = 140;
    expect(disc.update(0.33, 2)).toBe("step");
    dt = 150;
    expect(disc.update(0.66, 3)).toBeNull();
    dt = 200;
    expect(disc.update(0.99, 4)).toBe("step");
  });

  it("<wam-knob> triggers UI sounds for mouse + touch drags, wheel, dblclick & double-tap reset, while programmatic sets stay silent", () => {
    const ctx = new AudioContext();
    setUiSoundContext(ctx);
    const oscSpy = vi.spyOn(ctx, "createOscillator");

    const knob = document.createElement("wam-knob");
    knob.setAttribute("param", "pan");
    knob.setAttribute("label", "Pan");
    knob.setAttribute("min", "-1");
    knob.setAttribute("max", "1");
    knob.setAttribute("step", "0.01");
    knob.setAttribute("default", "0");
    knob.setAttribute("value", "-0.6");
    document.body.appendChild(knob);

    const svg = knob.querySelector(".wam-knob-svg");

    // Programmatic update -> silent
    knob.value = -0.5;
    expect(oscSpy).not.toHaveBeenCalled();

    // Mouse drag across center -> plays sound
    svg.dispatchEvent(pointerEvt("pointerdown", { pointerType: "mouse", pointerId: 1, clientX: 100, clientY: 100 }));
    window.dispatchEvent(pointerEvt("pointermove", { pointerType: "mouse", pointerId: 1, clientX: 100, clientY: 50 }));
    window.dispatchEvent(pointerEvt("pointerup", { pointerType: "mouse", pointerId: 1, clientX: 100, clientY: 50 }));
    expect(oscSpy).toHaveBeenCalled();

    // Mouse wheel -> plays notch
    oscSpy.mockClear();
    svg.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    expect(oscSpy).toHaveBeenCalled();

    // Mouse dblclick reset -> plays 2-note reset chirp
    oscSpy.mockClear();
    knob.value = 0.7;
    svg.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(knob.value).toBe(0);
    expect(oscSpy).toHaveBeenCalledTimes(2);

    // Touch drag to max -> plays center/edge sounds
    oscSpy.mockClear();
    knob.value = -0.4;
    svg.dispatchEvent(pointerEvt("pointerdown", { pointerType: "touch", pointerId: 2, clientX: 100, clientY: 200, timeStamp: 1000 }));
    window.dispatchEvent(pointerEvt("pointermove", { pointerType: "touch", pointerId: 2, clientX: 100, clientY: 160 }));
    expect(oscSpy).toHaveBeenCalled();
    window.dispatchEvent(pointerEvt("pointermove", { pointerType: "touch", pointerId: 2, clientX: 100, clientY: 40 }));
    window.dispatchEvent(pointerEvt("pointerup", { pointerType: "touch", pointerId: 2, clientX: 100, clientY: 40 }));
    expect(knob.value).toBe(1);

    // Touch double-tap reset -> plays 2-note reset chirp
    oscSpy.mockClear();
    svg.dispatchEvent(pointerEvt("pointerdown", { pointerType: "touch", pointerId: 3, clientX: 50, clientY: 50, timeStamp: 2000 }));
    window.dispatchEvent(pointerEvt("pointerup", { pointerType: "touch", pointerId: 3, clientX: 50, clientY: 50 }));
    svg.dispatchEvent(pointerEvt("pointerdown", { pointerType: "touch", pointerId: 4, clientX: 50, clientY: 50, timeStamp: 2150 }));
    window.dispatchEvent(pointerEvt("pointerup", { pointerType: "touch", pointerId: 4, clientX: 50, clientY: 50 }));
    expect(knob.value).toBe(0);
    expect(oscSpy).toHaveBeenCalledTimes(2);
  });

  it("<wam-slider> drag/reset and installSelectTouchScrub trigger UI sounds", () => {
    const ctx = new AudioContext();
    setUiSoundContext(ctx);
    const oscSpy = vi.spyOn(ctx, "createOscillator");
    const srcSpy = vi.spyOn(ctx, "createBufferSource");

    const slider = document.createElement("wam-slider");
    slider.setAttribute("param", "cutoff");
    slider.setAttribute("label", "Cutoff");
    slider.setAttribute("min", "0");
    slider.setAttribute("max", "100");
    slider.setAttribute("step", "1");
    slider.setAttribute("default", "25");
    slider.setAttribute("value", "10");
    document.body.appendChild(slider);

    slider.dispatchEvent(pointerEvt("pointerdown", { pointerType: "mouse", clientX: 20, clientY: 100 }));
    window.dispatchEvent(pointerEvt("pointermove", { pointerType: "mouse", clientX: 20, clientY: 94 }));
    window.dispatchEvent(pointerEvt("pointermove", { pointerType: "mouse", clientX: 20, clientY: 20 }));
    window.dispatchEvent(pointerEvt("pointerup", { pointerType: "mouse", clientX: 20, clientY: 20 }));
    expect(oscSpy).toHaveBeenCalled();

    oscSpy.mockClear();
    slider.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(slider.value).toBe(25);
    expect(oscSpy).toHaveBeenCalledTimes(2);

    // Select touch-scrub triggers "select"
    oscSpy.mockClear();
    srcSpy.mockClear();
    const root = document.createElement("div");
    const select = document.createElement("select");
    select.className = "wam-select";
    for (const lbl of ["Sine", "Saw", "Square"]) {
      const opt = document.createElement("option");
      opt.textContent = lbl;
      select.appendChild(opt);
    }
    root.appendChild(select);
    document.body.appendChild(root);
    installSelectTouchScrub(root);

    select.dispatchEvent(touchEvt("touchstart", [{ identifier: 1, clientX: 20, clientY: 100 }]));
    root.dispatchEvent(touchEvt("touchmove", [{ identifier: 1, clientX: 20, clientY: 70 }]));
    root.dispatchEvent(touchEvt("touchend", [], [{ identifier: 1, clientX: 20, clientY: 70 }]));
    expect(select.selectedIndex).toBe(1);
    expect(oscSpy).toHaveBeenCalledTimes(1);
    expect(srcSpy).toHaveBeenCalledTimes(1);
  });

  it("jamming on piano keys makes no UI click (keys are buttons, but play the instrument)", async () => {
    await import("../src/web-audio/ui/piano-keys.js");
    const ctx = new AudioContext();
    setUiSoundContext(ctx);
    const oscSpy = vi.spyOn(ctx, "createOscillator");
    const keys = document.createElement("wam-piano-keys");
    keys.controller = { baseMidi: 48, state: { baseMidi: 48 }, pressKey() {}, releaseKey() {} };
    document.body.appendChild(keys);
    installButtonSounds(document);
    keys.querySelector('[data-lk-key="0"]').click();
    keys.querySelector('[data-lk-key="1"]').click();
    expect(oscSpy).not.toHaveBeenCalled();
    keys.remove();
  });

  it("installButtonSounds handles mouse + touch clicks, presets, data-ui-sound overrides, and disabled buttons", () => {
    const ctx = new AudioContext();
    setUiSoundContext(ctx);
    const oscSpy = vi.spyOn(ctx, "createOscillator");

    const box = document.createElement("div");
    box.innerHTML = `
      <button class="wam-play-btn" type="button">Play</button>
      <button class="wass-step-btn" type="button">1</button>
      <button class="plain-btn" type="button">Plain</button>
      <button class="open-btn" data-ui-sound="open" type="button">Open</button>
      <button class="off-btn" data-ui-sound="off" type="button">Off</button>
      <button class="disabled-btn" type="button" disabled>Disabled</button>
    `;
    document.body.appendChild(box);
    installButtonSounds(document);

    // Mouse click works too
    box.querySelector(".plain-btn").click();
    expect(oscSpy).toHaveBeenCalledTimes(1);

    // Touch click works
    box.querySelector(".wam-play-btn").dispatchEvent(pointerEvt("click", { pointerType: "touch" }));
    expect(oscSpy).toHaveBeenCalledTimes(2);

    // Step toggle
    box.querySelector(".wass-step-btn").click();
    expect(oscSpy).toHaveBeenCalledTimes(3);

    // Two-tone "open" preset
    box.querySelector(".open-btn").click();
    expect(oscSpy).toHaveBeenCalledTimes(5);

    // Opt-out and disabled stay silent
    box.querySelector(".off-btn").click();
    box.querySelector(".disabled-btn").click();
    expect(oscSpy).toHaveBeenCalledTimes(5);
  });

  it("<playground-app> mounts [data-ui-sounds-toggle], syncs preference, and registers AudioContext with setUiSoundContext", () => {
    const pg = document.createElement("playground-app");
    document.body.appendChild(pg);

    const btn = pg.querySelector("[data-ui-sounds-toggle]");
    expect(btn).toBeTruthy();
    expect(btn.getAttribute("data-ui-sound")).toBe("off");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.hasAttribute("data-active")).toBe(true);

    btn.click();
    expect(getUiSoundsEnabled()).toBe(false);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.hasAttribute("data-active")).toBe(false);

    setUiSoundsEnabled(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.hasAttribute("data-active")).toBe(true);

    // Initializing audio registers pg._ctx without creating a duplicate AudioContext
    pg._initAudio();
    expect(pg._ctx).toBeTruthy();
    const oscSpy = vi.spyOn(pg._ctx, "createOscillator");
    expect(playUiSound("tap")).toBe(true);
    expect(oscSpy).toHaveBeenCalledTimes(1);
  });

  it("<playground-app> mounts a jam timing toggle that flips beat ↔ now and follows outside changes", async () => {
    const { getJamMode, setJamMode, _resetJamModeForTests, JAM_MODE_STORAGE_KEY } = await import(
      "../src/web-audio/global/jam-mode.js"
    );
    const pg = document.createElement("playground-app");
    document.body.appendChild(pg);
    const btn = pg.querySelector("[data-jam-mode-toggle]");
    expect(btn).toBeTruthy();
    expect(btn.textContent).toContain("Beat");
    btn.click();
    expect(getJamMode()).toBe("now");
    expect(btn.textContent).toContain("Now");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    setJamMode("beat");
    expect(btn.textContent).toContain("Beat");
    expect(btn.hasAttribute("data-active")).toBe(false);
    _resetJamModeForTests();
    localStorage.removeItem(JAM_MODE_STORAGE_KEY);
  });

  it("suppresses UI sounds while the transport is playing (via events or isPlaying callback)", () => {
    const ctx = new AudioContext();
    let playingFlag = false;
    setUiSoundContext(ctx, ctx.destination, { isPlaying: () => playingFlag });
    const oscSpy = vi.spyOn(ctx, "createOscillator");

    const box = document.createElement("div");
    box.innerHTML = `<button class="plain-btn" type="button">Plain</button>`;
    const knob = document.createElement("wam-knob");
    knob.setAttribute("param", "cutoff");
    knob.setAttribute("label", "Cutoff");
    knob.setAttribute("min", "0");
    knob.setAttribute("max", "100");
    knob.setAttribute("step", "1");
    knob.setAttribute("value", "20");
    box.appendChild(knob);
    document.body.appendChild(box);
    installButtonSounds(document);

    // Works when stopped
    expect(isUiSoundsSuppressedByTransport()).toBe(false);
    expect(playUiSound("tap")).toBe(true);
    expect(oscSpy).toHaveBeenCalledTimes(1);

    // Suppressed via isPlaying() callback
    oscSpy.mockClear();
    playingFlag = true;
    expect(isUiSoundsSuppressedByTransport()).toBe(true);
    expect(playUiSound("tap")).toBe(false);
    box.querySelector(".plain-btn").click();
    knob.querySelector(".wam-knob-svg").dispatchEvent(
      new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }),
    );
    expect(oscSpy).not.toHaveBeenCalled();

    // Resumes once callback returns false
    playingFlag = false;
    expect(isUiSoundsSuppressedByTransport()).toBe(false);
    box.querySelector(".plain-btn").click();
    expect(oscSpy).toHaveBeenCalledTimes(1);

    // Suppressed via TRANSPORT_PLAY / TRANSPORT_STOP events
    oscSpy.mockClear();
    box.dispatchEvent(new CustomEvent(Events.TRANSPORT_PLAY, { bubbles: true }));
    expect(isUiSoundsSuppressedByTransport()).toBe(true);
    expect(playUiSound("press")).toBe(false);
    box.querySelector(".plain-btn").click();
    expect(oscSpy).not.toHaveBeenCalled();

    box.dispatchEvent(new CustomEvent(Events.TRANSPORT_STOP, { bubbles: true }));
    expect(isUiSoundsSuppressedByTransport()).toBe(false);
    expect(playUiSound("tap")).toBe(true);
    expect(oscSpy).toHaveBeenCalledTimes(1);

    // Direct helper toggles cleanly too
    setUiSoundsTransportPlaying(true);
    expect(playUiSound("tap")).toBe(false);
    setUiSoundsTransportPlaying(false);
    expect(playUiSound("tap")).toBe(true);
  });
});
