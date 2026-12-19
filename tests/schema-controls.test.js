// Schema-driven enum / bool controls (ui/controls/param-controls.js):
// mkSlider("enumParam") → <select>, mkSlider("boolParam") → On/Off toggle,
// and toJSON saves every PARAMS entry (no per-instrument _extraToJSON).
import { afterEach, describe, expect, it } from "vitest";
import "../src/web-audio/ui/step-seq.js";
import "../src/web-audio/ui/waveform.js";
import "../src/web-audio/ui/level-meter.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import "../src/web-audio/fx/fx-unit.js";
import { optionLabel, validateParams } from "../src/web-audio/global/param-schema.js";
import WebAudioSynthPoly from "../src/web-audio/instruments/synth-poly.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import WebAudioSynthPad from "../src/web-audio/instruments/synth-pad.js";
import WebAudioSynthFM from "../src/web-audio/instruments/synth-fm.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynthModal from "../src/web-audio/instruments/synth-modal.js";
import WebAudioSynthWestCoast from "../src/web-audio/instruments/synth-westcoast.js";
import WebAudioSynthNeuro from "../src/web-audio/instruments/synth-neuro.js";
import WebAudioSynthGranular from "../src/web-audio/instruments/synth-granular.js";
import WebAudioPercSnare from "../src/web-audio/instruments/perc-snare.js";
import WebAudioSynthBlipFX from "../src/web-audio/instruments/synth-blipfx.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioSampleSlicer from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioVideoSlicer from "../src/web-audio/instruments/video-slicer.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioVocoderFx from "../src/web-audio/fx/fx-vocoder.js";

const TYPES = [
  ["wam-synth-poly-controls", WebAudioSynthPoly],
  ["wam-synth-mono-controls", WebAudioSynthMono],
  ["wam-synth-pad-controls", WebAudioSynthPad],
  ["wam-synth-fm-controls", WebAudioSynthFM],
  ["wam-synth-acid-controls", WebAudioSynthAcid],
  ["wam-synth-modal-controls", WebAudioSynthModal],
  ["wam-synth-westcoast-controls", WebAudioSynthWestCoast],
  ["wam-synth-neuro-controls", WebAudioSynthNeuro],
  ["wam-synth-granular-controls", WebAudioSynthGranular],
  ["wam-perc-snare-controls", WebAudioPercSnare],
  ["wam-synth-blipfx-controls", WebAudioSynthBlipFX],
  ["wam-sample-player-controls", WebAudioSamplePlayer],
  ["wam-sample-slicer-controls", WebAudioSampleSlicer],
  ["wam-video-slicer-controls", WebAudioVideoSlicer],
  ["wam-sample-looper-controls", WebAudioLoopPlayer],
  ["wam-vocoder-fx-controls", WebAudioVocoderFx],
];

function mount(tag, Cls) {
  const ctx = new AudioContext();
  const inst = new Cls(ctx);
  const ctrl = document.createElement(tag);
  document.body.appendChild(ctrl);
  ctrl.bind(inst, ctx, {});
  return { ctrl, inst };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("optionLabel", () => {
  it("prefers optionLabels, then shared defaults, then a capitalized value", () => {
    expect(optionLabel({ options: [1, 2], optionLabels: ["1/4", "1/2"] }, 1)).toBe("1/2");
    expect(optionLabel({ options: ["sawtooth", "lowpass"] }, 0)).toBe("SAW");
    expect(optionLabel({ options: ["sawtooth", "lowpass"] }, 1)).toBe("LP");
    expect(optionLabel({ options: ["filter"] }, 0)).toBe("Filter");
  });

  it("validateParams flags optionLabels of the wrong length", () => {
    const problems = validateParams([{ param: "x", type: "enum", options: ["a", "b"], optionLabels: ["A"] }]);
    expect(problems.join()).toMatch(/optionLabels length/);
  });
});

describe.each(TYPES)("%s schema controls", (tag, Cls) => {
  const nonNumeric = Cls.PARAMS.filter((d) => d.type === "enum" || d.type === "bool");

  it("builds a registered control for every enum / bool param", () => {
    const { ctrl } = mount(tag, Cls);
    for (const def of nonNumeric) {
      if (def.type === "enum" && def.control === "slider") {
        const slider = ctrl._sliders[def.param];
        expect(slider, def.param).toBeTruthy();
        expect(slider.tagName, def.param).toBe("WAM-SLIDER");
        expect(slider.isConnected, def.param).toBe(true);
      } else {
        const reg = def.type === "enum" ? ctrl._selects[def.param] : ctrl._toggles[def.param];
        expect(reg, def.param).toBeTruthy();
        expect(reg.el.isConnected, def.param).toBe(true);
      }
    }
  });

  it("toJSON saves every PARAMS entry and fromJSON restores enum / bool values", () => {
    const { ctrl, inst } = mount(tag, Cls);
    const json = ctrl.toJSON();
    for (const def of Cls.PARAMS) expect(json.params, def.param).toHaveProperty(def.param);

    // Pick a different value for each enum / bool and round-trip it through a fresh panel.
    for (const def of nonNumeric) {
      json.params[def.param] = def.type === "bool" ? !inst[def.param] : def.options.find((o) => o !== inst[def.param]);
    }
    const { ctrl: other, inst: otherInst } = mount(tag, Cls);
    other.fromJSON(json);
    for (const def of nonNumeric) {
      expect(otherInst[def.param], def.param).toEqual(json.params[def.param]);
      if (def.type === "enum" && def.control === "slider") {
        expect(other._sliders[def.param].value, def.param).toEqual(json.params[def.param]);
      } else if (def.type === "enum") {
        expect(other._selects[def.param].el.value, def.param).toBe(String(json.params[def.param]));
      }
    }
  });
});

describe("enum select / bool toggle behavior", () => {
  it("numeric enum options parse back to the exact option (1/3 stays 1/3)", () => {
    const { ctrl, inst } = mount("wam-synth-poly-controls", WebAudioSynthPoly);
    const sel = ctrl._selects.lfo1Sync.el;
    expect([...sel.options].map((o) => o.textContent)).toContain("1/8T");
    sel.value = String(1 / 3);
    sel.dispatchEvent(new Event("change"));
    expect(inst.lfo1Sync).toBe(1 / 3);
  });

  it("a bool toggle flips the param and shows On / Off", () => {
    const { ctrl, inst } = mount("wam-perc-snare-controls", WebAudioPercSnare);
    const btn = ctrl._toggles.clapMode.el;
    const before = !!inst.clapMode;
    btn.click();
    expect(inst.clapMode).toBe(!before);
    expect(btn.textContent).toBe(!before ? "On" : "Off");
    expect(btn.hasAttribute("data-active")).toBe(!before);
  });

  it("section label overrides apply to selects (poly 'A Wave' shows as 'Wave')", () => {
    const { ctrl } = mount("wam-synth-poly-controls", WebAudioSynthPoly);
    const label = ctrl._selects.oscAType.el.closest(".wam-ctrl").querySelector("label");
    expect(label.textContent).toBe("Wave");
  });
});
