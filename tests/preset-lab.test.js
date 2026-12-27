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

  it("discovers all 14 synthesized preset-capable instruments (including granular) and lists all 4 media instruments", () => {
    const ids = getCuratableInstruments().map((d) => d.id);
    expect(ids).toEqual(["kick", "hihat", "snare", "acid", "bass808", "fm", "mono", "pad", "poly", "modal", "westcoast", "neuro", "blipfx", "granular"]);
    expect(app.querySelectorAll(".plab-inst-tab:not([data-media-tab]):not([data-two-track-tab])")).toHaveLength(14);
    expect([...app.querySelectorAll("[data-media-tab]")].map((b) => b.dataset.instId)).toEqual(["sampler", "slicer", "video-slicer", "loop"]);
  });

  it("mounts the curator open by default alongside per-section randomize buttons on the active instrument", () => {
    const curatorEl = app.querySelector(".plab-workbench .wam-curate-panel");
    expect(curatorEl).toBeTruthy();
    expect(curatorEl.hidden).toBe(false);

    // Active Acid synth has Ctrl + FX expanded and per-section ⚄ randomize buttons enabled (no legacy locks)
    const hostCtrl = app._ctrl;
    expect(hostCtrl.tagName.toLowerCase()).toBe("wam-synth-acid-controls");
    expect(hostCtrl.collapsed).toBe(false);
    expect(hostCtrl.querySelectorAll(".wam-lock-btn")).toHaveLength(0);
    expect(hostCtrl.querySelectorAll(".wam-section-rand-btn").length).toBeGreaterThan(0);
    expect([...app.querySelectorAll(".plab-btn")].some((b) => b.textContent.includes("Unlock All"))).toBe(false);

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

  it("displays an interactive How It Works guide that updates per instrument and persists collapse state", () => {
    const card = app.querySelector(".plab-guide-card");
    expect(card).toBeTruthy();
    expect(card.hidden).toBe(false);
    expect(card.querySelector(".plab-guide-name").textContent).toContain("Acid — How It Works");
    expect(card.querySelectorAll(".plab-guide-tip")).toHaveLength(3);

    app.selectInstrument("neuro");
    expect(card.querySelector(".plab-guide-name").textContent).toContain("Neuro Bass — How It Works");
    expect(card.querySelector(".plab-guide-flow").textContent).toContain("Z-Filter");
    expect(card.querySelector(".plab-guide-desc").textContent).toContain("Morph");

    app.selectInstrument("westcoast");
    expect(card.querySelector(".plab-guide-name").textContent).toContain("Wavefolder — How It Works");
    expect(card.querySelector(".plab-guide-desc").textContent).toContain("Wavefolder");

    app.selectInstrument("modal");
    expect(card.querySelector(".plab-guide-name").textContent).toContain("Resonator — How It Works");
    expect(card.querySelector(".plab-guide-desc").textContent).toContain("Tone Lock");

    const toggle = card.querySelector(".plab-guide-head button");
    const body = card.querySelector(".plab-guide-body");
    expect(body.hidden).toBe(false);
    toggle.click();
    expect(body.hidden).toBe(true);
    expect(localStorage.getItem("wam_preset_lab_guide_open")).toBe("false");
    toggle.click();
    expect(body.hidden).toBe(false);
    expect(localStorage.getItem("wam_preset_lab_guide_open")).toBe("true");
  });

  it("sustains notes while holding Space or Hit and supports Long Hold phrase in loop mode", async () => {
    app.selectInstrument("acid");
    const noteOnSpy = vi.spyOn(app._instrument, "noteOn");
    const noteOffSpy = vi.spyOn(app._instrument, "noteOff");

    // Hold Space down (ignores repeat events), release on keyup
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    await Promise.resolve();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", repeat: true, bubbles: true }));
    expect(noteOnSpy).toHaveBeenCalledTimes(1);
    expect(noteOffSpy).not.toHaveBeenCalled();

    document.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
    expect(noteOffSpy).toHaveBeenCalledWith(36, expect.any(Number));

    // Switch phrase to "hold" (Long Hold): only triggers once per bar with 12-step duration
    const trigSpy = vi.spyOn(app._instrument, "trigger");
    app._phraseSelect.value = "hold";
    app._phraseSelect.dispatchEvent(new Event("change"));
    for (let s = 0; s < 16; s++) app._clock.advance(s * 0.125);
    expect(trigSpy).toHaveBeenCalledTimes(1);
    expect(trigSpy.mock.calls[0][1]).toBeCloseTo(12 * (60 / app._bpm / 4), 4); // 12-step hold @ 122 BPM
  });
  it("has a collapsed Samples & video note on how to load files into sample instruments", () => {
    const note = app.querySelector("details[data-media-note]");
    expect(note).toBeTruthy();
    expect(note.open).toBe(false);
    expect(note.querySelector("summary").textContent).toContain("Samples & video");
    expect(note.textContent).toContain("Video Slicer");
    expect(note.textContent).toContain("Paste");
  });

  it("Media tabs put a sample instrument beside the media editor, bound to it", () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ available: false })));
    app.querySelector('[data-media-tab][data-inst-id="loop"]').click();
    expect(app.mediaMode).toBe(true);
    expect(app._ctrl.tagName.toLowerCase()).toBe("wam-sample-looper-controls");
    const card = app.querySelector("[data-media-card]");
    expect(card.hidden).toBe(false);
    expect(app.querySelector(".plab-workbench").hidden).toBe(true);
    expect(card.querySelector("wam-media-editor").ctrl).toBe(app._ctrl);
    expect(app._ctrl.querySelector("[data-edit-media]")).toBeTruthy();

    app.querySelector('.plab-inst-tab[data-inst-id="acid"]').click();
    expect(app.mediaMode).toBe(false);
    expect(card.hidden).toBe(true);
    expect(card.querySelector("wam-media-editor").ctrl).toBeNull();
    expect(app.querySelector(".plab-workbench").hidden).toBe(false);
  });

  it("opens Granular in synth curation mode with its presets, guide, pad audition, and sample folders", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      available: true,
      folders: [{ id: "11-vocals", label: "Vocals", files: [{ label: "Vox", file: "audio/samples/vocals/vox.wav" }] }],
    })));
    app.querySelector('.plab-inst-tab[data-inst-id="granular"]').click();
    await Promise.resolve();
    await Promise.resolve();

    expect(app.mediaMode).toBe(false);
    expect(app._ctrl.tagName.toLowerCase()).toBe("wam-synth-granular-controls");
    expect(app.querySelector(".plab-workbench").hidden).toBe(false);
    expect(app.querySelector("[data-media-card]").hidden).toBe(true);
    expect(app.querySelector(".plab-workbench .wam-curate-panel")).toBeTruthy();
    expect(app.querySelectorAll(".plab-preset-chip")).toHaveLength(18);
    expect(app.querySelector(".plab-guide-name").textContent).toContain("Granular — How It Works");

    // Pad role Auto Groove triggers held chords on steps 0 and 8
    const triggerSpy = vi.spyOn(app._instrument, "triggerSequenceStep");
    for (let s = 0; s < 16; s++) app._clock.advance(s * 0.125);
    expect(triggerSpy).toHaveBeenCalledTimes(2);
    expect(triggerSpy.mock.calls.map((c) => c[0])).toEqual([0, 8]);
  });

  it("opens Video Slicer in Media mode without the audio-only editor, showing its guide and video surface", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ available: false })));
    app.querySelector('[data-media-tab][data-inst-id="video-slicer"]').click();

    expect(app.mediaMode).toBe(true);
    expect(app._ctrl.tagName.toLowerCase()).toBe("wam-video-slicer-controls");
    expect(app._ctrl.querySelector("wam-video-surface")).toBeTruthy();
    expect(app.querySelector(".plab-workbench").hidden).toBe(true);
    expect(app.querySelector("[data-media-card]").hidden).toBe(true);
    expect(app.querySelector("wam-media-editor").ctrl).toBeNull();
    expect(app.querySelector(".plab-guide-card").hidden).toBe(false);
    expect(app.querySelector(".plab-guide-name").textContent).toContain("Video Slicer — How It Works");

    const auditionSpy = vi.spyOn(app, "_auditionSingle").mockResolvedValue();
    await app.startHold();
    expect(auditionSpy).toHaveBeenCalledTimes(1);
  });

  it("drives Loop Player with (tick, bpm, time) on clock ticks in Media mode", () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ available: false })));
    app.querySelector('[data-media-tab][data-inst-id="loop"]').click();
    const stepSpy = vi.spyOn(app._ctrl, "step");

    app._clock.rewind();
    app._clock.advance(0.5);
    expect(stepSpy).toHaveBeenCalledTimes(1);
    expect(stepSpy).toHaveBeenCalledWith(0, app._bpm, 0.5);
  });

  it("falls back to committed sample folders when /__wam/samples is unavailable", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ available: false })));
    app.querySelector('[data-media-tab][data-inst-id="sampler"]').click();
    await Promise.resolve();
    await Promise.resolve();
    await app._sampleFoldersPromise;

    const folderSel = app._ctrl.querySelector("select[data-sample-folder]");
    expect(folderSel.options.length).toBeGreaterThanOrEqual(6);
    expect([...folderSel.options].map((o) => o.value)).toContain("01-kick");
  });
});
