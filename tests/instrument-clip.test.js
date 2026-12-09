import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { serializeInstrumentClip, parseInstrumentClip } from "../src/web-audio/global/instrument-clip.js";
import "../src/app/playground.js";

describe("instrument clip serialization (single-instrument Copy/Paste across songs)", () => {
  it("serializes and parses a valid clip object or JSON string", () => {
    const clip = serializeInstrumentClip({
      id: "acid",
      trackName: "Sub Lead",
      state: { params: { cutoff: 950, volume: 0.4 }, fx: { reverbWet: 0.2 } },
    });
    expect(clip.wamInstrument).toBe(1);
    const parsed = parseInstrumentClip(JSON.stringify(clip));
    expect(parsed).toEqual(clip);
  });

  it("rejects full-song JSON, empty input, and malformed JSON with clear errors", () => {
    expect(() => parseInstrumentClip("")).toThrow(/empty/i);
    expect(() => parseInstrumentClip("{bad")).toThrow(/Invalid JSON/i);
    expect(() => parseInstrumentClip(JSON.stringify({ songName: "X", instruments: [] }))).toThrow(/full song/i);
    expect(() => parseInstrumentClip(JSON.stringify({ state: {} }))).toThrow(/id/i);
    expect(() => parseInstrumentClip(JSON.stringify({ id: "acid" }))).toThrow(/state/i);
  });
});

describe("Playground single-instrument Copy / Paste UI", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("copies an instrument track (params, FX, trackName, pattern steps) and pastes it into another session/song", async () => {
    const origClipboard = navigator.clipboard;
    let clipboardText = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(async (txt) => {
          clipboardText = txt;
        }),
        readText: vi.fn(async () => clipboardText),
      },
    });

    try {
      const app1 = document.createElement("playground-app");
      document.body.appendChild(app1);

      const addAcid = [...app1.querySelectorAll(".wam-palette-btn")].find((b) => b.textContent.includes("Acid"));
      addAcid.click();
      const srcEntry = app1._instruments[0];
      srcEntry.ctrl.setTrackName("303 Lead");
      srcEntry.ctrl._instrument.cutoff = 1850;
      srcEntry.ctrl._fxUnit.chain.set("driveMix", 0.5);
      srcEntry.ctrl._seqPanel.seq.updateStep(2, { active: true, note: 45 });

      const copyBtn = srcEntry.ctrl.querySelector(".wam-strip-copy-btn");
      expect(copyBtn).toBeTruthy();

      // Copy button is hidden when strip is collapsed and visible when expanded
      expect(srcEntry.ctrl.hasAttribute("data-collapsed")).toBe(false);
      expect(getComputedStyle(copyBtn).display).not.toBe("none");
      srcEntry.ctrl.setAttribute("data-collapsed", "");
      expect(getComputedStyle(copyBtn.closest(".wam-strip-extra-group")).display).toBe("none");
      srcEntry.ctrl.removeAttribute("data-collapsed");

      await app1.copyInstrumentJSON(srcEntry);
      expect(clipboardText).toContain('"id": "acid"');

      // Paste into a fresh Playground instance (simulating another song)
      app1.remove();
      const app2 = document.createElement("playground-app");
      document.body.appendChild(app2);
      const pasteBtn = app2.querySelector("[data-paste-instrument]");
      expect(pasteBtn).toBeTruthy();
      expect(app2._instruments.length).toBe(0);

      const pasted = app2.pasteInstrumentJSON(clipboardText);
      expect(app2._instruments.length).toBe(1);
      expect(pasted.ctrl.trackTitle).toBe("303 Lead");
      expect(pasted.instrument.cutoff).toBeCloseTo(1850, 2);
      expect(pasted.ctrl._fxUnit.toJSON().driveMix).toBeCloseTo(0.5, 4);
      expect(pasted.ctrl._seqPanel.patterns.A.steps[2]).toMatchObject({ active: true, note: 45 });

      app2.remove();
    } finally {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: origClipboard });
    }
  });
});
