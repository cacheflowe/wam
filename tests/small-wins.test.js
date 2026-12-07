import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/knob.js";
import WebAudioPitchShift from "../src/web-audio/fx/pitch-shift.js";
import WebAudioTimeStretch from "../src/web-audio/fx/time-stretch.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioSynthAcid, { WebAudioSynthAcidControls } from "../src/web-audio/instruments/synth-acid.js";
import { serializeUserPresetsBundle, importUserPresetsBundle } from "../src/web-audio/global/presets.js";

describe("Small wins: knob NaN guard, worklet fallback, inline sampler loader, preset JSON export/import", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("<wam-knob> never produces NaN cx/cy attributes on invalid, empty, or log-min=0 values", () => {
    const knob = document.createElement("wam-knob");
    knob.setAttribute("label", "Test");
    knob.setAttribute("param", "cutoff");
    knob.setAttribute("min", "0");
    knob.setAttribute("max", "100");
    knob.setAttribute("scale", "log");
    knob.setAttribute("value", "0");
    document.body.appendChild(knob);

    const dot = knob.querySelector(".wam-knob-dot");
    expect(dot.getAttribute("cx")).not.toBe("NaN");
    expect(dot.getAttribute("cy")).not.toBe("NaN");

    knob.value = NaN;
    expect(dot.getAttribute("cx")).not.toBe("NaN");
    expect(dot.getAttribute("cy")).not.toBe("NaN");

    knob.setAttribute("value", "");
    expect(dot.getAttribute("cx")).not.toBe("NaN");
    expect(dot.getAttribute("cy")).not.toBe("NaN");
  });

  it("WebAudioPitchShift & WebAudioTimeStretch degrade cleanly when AudioWorklet addModule fails", async () => {
    const ctx = new AudioContext();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    Object.defineProperty(ctx, "audioWorklet", {
      configurable: true,
      value: { addModule: vi.fn().mockRejectedValue(new Error("worklet blocked")) },
    });

    const ps = new WebAudioPitchShift(ctx);
    await ps.ready;
    expect(ps.failed).toBe(true);
    expect(ps.input).toBeTruthy(); // dry bypass GainNode
    expect(() => ps.connect(ctx.destination)).not.toThrow();
    expect(() => { ps.pitchShift = -3; }).not.toThrow();

    const ts = new WebAudioTimeStretch(ctx);
    await ts.ready;
    expect(ts.failed).toBe(true);
    expect(() => ts.play()).not.toThrow();
    expect(() => ts.setBuffer(ctx.createBuffer(1, 100, 44100))).not.toThrow();
    expect(() => { ts.timeStretch = 1.25; }).not.toThrow();

    warnSpy.mockRestore();
  });

  it("Sampler controls expose an inline file picker that loads chosen audio files", async () => {
    const ctx = new AudioContext();
    const sampler = new WebAudioSamplePlayer(ctx);
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(sampler, ctx, { categories: [{ id: "k", label: "Kicks", files: [] }] });

    const btn = ctrl.querySelector("[data-sample-file-btn]");
    const input = ctrl.querySelector("[data-sample-file-input]");
    expect(btn).toBeTruthy();
    expect(input).toBeTruthy();
    expect(input.accept).toBe("audio/*");
    expect(input.hidden).toBe(true);

    const loadSpy = vi.spyOn(ctrl, "loadEmbeddedSample").mockResolvedValue(true);
    const fakeUri = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
    const origReader = globalThis.FileReader;
    globalThis.FileReader = class {
      readAsDataURL() {
        this.result = fakeUri;
        queueMicrotask(() => this.onload?.());
      }
    };
    try {
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [{ name: "my-snare.wav", type: "audio/wav" }],
      });
      input.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 15));
      expect(loadSpy).toHaveBeenCalledWith("my-snare.wav", fakeUri);
    } finally {
      globalThis.FileReader = origReader;
    }
  });

  it("PresetPanel exports & imports user presets as portable JSON bundles", () => {
    const ctx = new AudioContext();
    const acid = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(acid, ctx, {});

    const exportBtn = ctrl.querySelector("[data-preset-export]");
    const importBtn = ctrl.querySelector("[data-preset-import]");
    expect(exportBtn && importBtn).toBeTruthy();

    localStorage.setItem("wam-user-presets-WebAudioSynthAcid", JSON.stringify({ DeepSquelch: { cutoff: 420 } }));
    const bundle = serializeUserPresetsBundle();
    expect(bundle.format).toBe("wam-user-presets");
    expect(bundle.instruments.WebAudioSynthAcid.DeepSquelch).toEqual({ cutoff: 420 });

    localStorage.clear();
    const res = ctrl._presetPanel.importUserPresetsJson(JSON.stringify(bundle));
    expect(res.importedCount).toBe(1);
    expect(ctrl._presetPanel.loadUserPresets().DeepSquelch).toEqual({ cutoff: 420 });
    expect([...ctrl._presetSelect.options].some((o) => o.value === "DeepSquelch")).toBe(true);

    // Also supports single-instrument flat map fallback
    const flatRes = importUserPresetsBundle({ CustomFlat: { cutoff: 999 } }, { fallbackInstrument: "WebAudioSynthAcid" });
    expect(flatRes.importedCount).toBe(1);
    expect(JSON.parse(localStorage.getItem("wam-user-presets-WebAudioSynthAcid")).CustomFlat).toEqual({ cutoff: 999 });
  });
});
