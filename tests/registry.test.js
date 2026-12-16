import { describe, it, expect } from "vitest";
import { INSTRUMENTS, instrumentDef, createInstrument, controlsOptions } from "../src/web-audio/instruments/registry.js";

describe("instrument registry", () => {
  it("ids are unique and every entry is complete", () => {
    expect(new Set(INSTRUMENTS.map((d) => d.id)).size).toBe(INSTRUMENTS.length);
    for (const d of INSTRUMENTS) {
      expect(d.label, d.id).toBeTruthy();
      expect(d.color, d.id).toBeTruthy();
      expect(typeof d.Instrument, d.id).toBe("function");
      expect(customElements.get(d.controlsTag), `${d.id} → <${d.controlsTag}> registered`).toBeTruthy();
    }
  });

  it("creates every instrument type", () => {
    const ctx = new AudioContext();
    for (const d of INSTRUMENTS) expect(createInstrument(d.id, ctx), d.id).toBeInstanceOf(d.Instrument);
    expect(() => createInstrument("nope", ctx)).toThrow(/Unknown instrument/);
  });

  it("controls options: color, dry FX defaults + bpm, sample files for sample-based types", () => {
    for (const d of INSTRUMENTS) {
      expect(d.fx, `${d.id} default fx`).toBeUndefined();
    }
    expect(controlsOptions(instrumentDef("acid"), { bpm: 120 })).toEqual({
      color: "#8f0",
      fx: { bpm: 120 },
    });
    const folders = [
      { id: "01-kick", label: "Kick", files: [] },
      { id: "09-breaks", label: "Breaks", files: [] },
    ];
    // Legacy sampler-kicks: every folder, starting in its own folder
    expect(controlsOptions(instrumentDef("sampler-kicks"), { bpm: 90, folders })).toEqual({
      color: "#f8a", fx: { bpm: 90 }, folders, initialFolder: "01-kick",
    });
    // Loop types only offer loop folders
    expect(controlsOptions(instrumentDef("loop"), { bpm: 90, folders }).folders.map((f) => f.id)).toEqual(["09-breaks"]);
    expect(controlsOptions(instrumentDef("loop-perc"), { folders }).initialFolder).toBe("10-perc-loops");
    expect(controlsOptions(instrumentDef("vocoder"), { bpm: 90 })).toEqual({ color: "#4fd" });
  });

  it("sequenced types expose Controls.step()", () => {
    for (const d of INSTRUMENTS.filter((x) => x.sequenced)) {
      expect(typeof customElements.get(d.controlsTag).prototype.step, d.id).toBe("function");
    }
  });

  it("every visible instrument provides a complete plain-English guide", () => {
    for (const d of INSTRUMENTS.filter((x) => !x.hidden)) {
      expect(d.guide, `${d.id} guide`).toBeTruthy();
      expect(d.guide.summary.length, `${d.id} summary`).toBeGreaterThan(20);
      expect(d.guide.signalFlow.length, `${d.id} signalFlow`).toBeGreaterThan(10);
      expect(d.guide.howItWorks.length, `${d.id} howItWorks`).toBeGreaterThan(40);
      expect(Array.isArray(d.guide.tryFirst), `${d.id} tryFirst`).toBe(true);
      expect(d.guide.tryFirst.length, `${d.id} tryFirst count`).toBeGreaterThanOrEqual(3);
    }
  });
});
