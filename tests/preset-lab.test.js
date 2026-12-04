import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../src/app/preset-lab.js";
import { getCuratableInstruments } from "../src/app/preset-lab.js";

describe("<preset-lab> dedicated sound curation app", () => {
  let app;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    document.location.hash = "#preset-lab&inst=acid";
    app = document.createElement("preset-lab");
    document.body.appendChild(app);
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    app?.remove();
    document.location.hash = "";
  });

  it("discovers all 10 synthesized preset-capable instruments and excludes sample/loop players", () => {
    const ids = getCuratableInstruments().map((d) => d.id);
    expect(ids).toEqual(["kick", "hihat", "snare", "acid", "bass808", "fm", "mono", "pad", "poly", "blipfx"]);
    expect(app.querySelectorAll(".plab-inst-tab")).toHaveLength(10);
  });

  it("mounts the curator open by default alongside section 🔒 locks on the active instrument", () => {
    const curatorEl = app.querySelector(".plab-workbench .wam-curate-panel");
    expect(curatorEl).toBeTruthy();
    expect(curatorEl.hidden).toBe(false);

    // Active Acid synth has Ctrl + FX expanded and per-section 🔒 locks enabled
    const hostCtrl = app._ctrl;
    expect(hostCtrl.tagName.toLowerCase()).toBe("wam-synth-acid-controls");
    expect(hostCtrl.collapsed).toBe(false);
    expect(hostCtrl.querySelectorAll(".wam-lock-btn").length).toBeGreaterThan(0);

    // Duplicate inline curator is NOT rendered inside the instrument's own Presets card
    expect(hostCtrl.querySelector(".wam-curate-panel")).toBeNull();
  });

  it("switches instruments, filters presets by tag & search, and auditions loop ticks cleanly", () => {
    app.selectInstrument("poly");
    expect(app._ctrl.tagName.toLowerCase()).toBe("wam-synth-poly-controls");

    const allCount = app.querySelectorAll(".plab-preset-chip").length;
    expect(allCount).toBeGreaterThanOrEqual(10);

    // Filter by tag pill
    const tagButtons = [...app.querySelectorAll(".plab-tag-filter")];
    const specificTag = tagButtons.find((b) => b.dataset.tag !== "all");
    expect(specificTag).toBeTruthy();
    specificTag.click();
    const filteredCount = app.querySelectorAll(".plab-preset-chip").length;
    expect(filteredCount).toBeGreaterThan(0);
    expect(filteredCount).toBeLessThanOrEqual(allCount);

    // Advance audition clock across all 16 steps for both melodic and percussion roles
    for (let s = 0; s < 16; s++) app._clock.advance(s * 0.125);
    app.selectInstrument("kick");
    for (let s = 0; s < 16; s++) app._clock.advance(s * 0.125);
  });

  it("updates browser chips and counts live when generating candidates and saving/tossing presets", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => "ok" }));

    const curator = app._ctrl._presetPanel.curator;
    const cands = curator.generateCandidates("random", 8);
    expect(cands).toHaveLength(8);
    expect(app.querySelectorAll(".wam-curate-cand")).toHaveLength(8);

    curator._nameInput.value = "Lab Saved Acid";
    curator.selectedTags = new Set(["acid", "deep"]);
    await curator.quickSave({ writeRepo: true });

    const savedChip = [...app.querySelectorAll(".plab-preset-chip")].find(
      (c) => c.dataset.presetName === "Lab Saved Acid",
    );
    expect(savedChip).toBeTruthy();

    // Clean up in-memory PRESET_DATA
    await curator.tossSelectedPreset({ writeRepo: true });
    const afterToss = [...app.querySelectorAll(".plab-preset-chip")].find(
      (c) => c.dataset.presetName === "Lab Saved Acid",
    );
    expect(afterToss).toBeUndefined();
  });

  it("resolves Instrument.PATTERN_ROLE and auditions 808 Bass at fixed sub note 29 without melodic notes", async () => {
    expect(app._rootMidi).toBe(36); // acid resolves PATTERN_ROLE === "bass" -> C2 (36)

    app.selectInstrument("bass808");
    expect(app._rootMidi).toBe(29); // F1 (29) matching DEFAULT_PATTERN & songs

    const triggerSpy = vi.spyOn(app._instrument, "trigger");
    for (let s = 0; s < 16; s++) app._clock.advance(s * 0.125);
    expect(triggerSpy).toHaveBeenCalledTimes(2); // steps 0 & 8
    expect(triggerSpy.mock.calls.map((c) => c[0])).toEqual([29, 29]);

    triggerSpy.mockClear();
    await app.triggerHit();
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    expect(triggerSpy.mock.calls[0][0]).toBe(29);
  });
});
