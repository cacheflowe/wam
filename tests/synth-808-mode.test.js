import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynth808 from "../src/web-audio/instruments/synth-808.js";

describe("WebAudioSynth808 Drum / Bass musical mode", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("chokes previous voice and follows note gate duration in Bass mode", () => {
    const ctx = new AudioContext();
    const s808 = new WebAudioSynth808(ctx);
    const oscs = [];
    const origCreateOsc = ctx.createOscillator.bind(ctx);
    ctx.createOscillator = () => {
      const o = origCreateOsc();
      oscs.push(o);
      return o;
    };

    s808.mode = "bass";
    s808.decay = 2.0;

    // Sustained 4-step note (stepDurSec = 0.5)
    s808.trigger(36, 0.5, 1.0);
    const firstOsc = oscs.at(-1);
    const firstStopCalls = [];
    const origStop = firstOsc.stop.bind(firstOsc);
    firstOsc.stop = (t) => {
      firstStopCalls.push(t);
      return origStop(t);
    };

    // Second overlapping trigger at t=1.25 chokes first voice quickly (~8ms)
    s808.trigger(43, 0.5, 1.25);
    expect(firstStopCalls.at(-1)).toBeCloseTo(1.258, 3);
    expect(s808._activeVoice?.osc).toBe(oscs.at(-1));
  });

  it("supports extended C1-C4 note range and legacyDefault='drum' on saved songs", () => {
    expect(WebAudioSynth808.NOTE_RANGE).toEqual([24, 60]);
    const ctx = new AudioContext();
    const s808 = new WebAudioSynth808(ctx);
    const ctrl = document.createElement("wam-synth-808-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(s808, ctx, {});

    ctrl.setScale(29, "Minor");
    expect(ctrl._seq.noteOptions.some(([, m]) => m >= 53)).toBe(true);

    // Switch UI Mode -> Bass and serialize
    const modeSel = ctrl._selects.mode.el;
    modeSel.value = "bass";
    modeSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(s808.mode).toBe("bass");
    expect(ctrl.toJSON().params.mode).toBe("bass");

    // Legacy state without `mode` falls back to "drum"
    ctrl.fromJSON({ params: { decay: 1.1 } });
    expect(s808.mode).toBe("drum");
    expect(modeSel.value).toBe("drum");
  });
});
