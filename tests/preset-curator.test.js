import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";

describe("PresetCurator workbench", () => {
  let ctx;
  let synth;
  let ctrl;
  let curator;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    ctx = new AudioContext();
    synth = new WebAudioSynthAcid(ctx);
    ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { color: "#8f0", curationMode: true });
    curator = ctrl._presetPanel.curator;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    ctrl?.remove();
  });

  it("keeps live Playground instruments slim by omitting curation workbench and section locks by default", () => {
    const liveCtrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(liveCtrl);
    liveCtrl.bind(new WebAudioSynthAcid(ctx), ctx, { color: "#8f0" });

    // Slim live controls split cleanly into Preset, Randomize, and Save / Load Ctrl sections
    const stages = [...liveCtrl.querySelectorAll(".wam-ctrl-pill")].map((b) => b.dataset.ctrlStage);
    expect(stages).toEqual(expect.arrayContaining(["preset", "randomize", "save-load"]));
    expect(liveCtrl.querySelectorAll(".wam-preset-selector-section .wam-preset-row .wam-preset-step")).toHaveLength(2);
    const randLabels = [...liveCtrl.querySelectorAll(".wam-preset-actions button")].map((b) => b.textContent);
    expect(randLabels).toEqual(["⚄ Rand", "≈ Mutate", "↶", "↷"]);
    const ioLabels = [...liveCtrl.querySelectorAll(".wam-preset-io-actions button")].map((b) => b.textContent);
    expect(ioLabels).toEqual(["💾 Save", "⬇", "⬆"]);

    // Heavy curation UI & per-section lock icons omitted in live performance mode
    expect(liveCtrl.querySelector(".wam-curate-panel")).toBeNull();
    expect(liveCtrl.querySelectorAll(".wam-lock-btn")).toHaveLength(0);
    liveCtrl.remove();
  });

  it("renders ◀ ▶ preset steppers, section locks, and toggles the curation workbench in curationMode", () => {
    const stepBtns = ctrl.querySelectorAll(".wam-preset-row .wam-preset-step");
    expect(stepBtns.length).toBe(2);
    expect(ctrl.querySelectorAll(".wam-lock-btn").length).toBeGreaterThan(0);
    expect(curator.el.hidden).toBe(true);

    ctrl._presetPanel.curateBtn.click();
    expect(curator.el.hidden).toBe(false);
    expect(ctrl._presetPanel.curateBtn.hasAttribute("data-active")).toBe(true);
  });

  it("generates 8 random and mutated candidates while respecting section locks", () => {
    // Lock cutoff so Gen 8 / Breed 8 leave it untouched
    ctrl._presetPanel.soundLocks.add("cutoff");
    const lockedCutoff = synth.cutoff;

    const cands = curator.generateCandidates("random", 8);
    expect(cands).toHaveLength(8);
    expect(curator.activeCandidate).toBe(0);
    expect(cands[0].visited).toBe(true);
    expect(synth.cutoff).toBe(lockedCutoff);

    // Step through candidates
    curator.stepCandidate(1);
    expect(curator.activeCandidate).toBe(1);
    expect(cands[1].visited).toBe(true);

    // Breed 8 around current sound
    const bred = curator.generateCandidates("mutate", 8);
    expect(bred).toHaveLength(8);
    expect(synth.cutoff).toBe(lockedCutoff);
  });

  it("saves presets with tag pills directly to repo without modal prompts, then tosses and restores", async () => {
    const requests = [];
    globalThis.fetch = vi.fn(async (url, opts) => {
      requests.push({ url, method: opts?.method, body: opts?.body ? JSON.parse(opts.body) : null });
      return { ok: true, status: 200, text: async () => "ok" };
    });

    curator.toggle(true);
    curator._nameInput.value = "Unit Test Acid";
    curator.selectedTags = new Set(["acid", "gritty"]);

    const saved = await curator.quickSave({ writeRepo: true });
    expect(saved).toBe(true);
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      body: { name: "Unit Test Acid", tags: ["acid", "gritty"] },
    });
    expect(WebAudioSynthAcid.PRESETS["Unit Test Acid"]).toBeTruthy();
    expect(ctrl._presetPanel.select.value).toBe("Unit Test Acid");

    // 1-click Toss deletes from repo, advances selection, and records in trash
    const tossed = await curator.tossSelectedPreset({ writeRepo: true });
    expect(tossed).toBe(true);
    expect(requests.at(-1).method).toBe("DELETE");
    expect(WebAudioSynthAcid.PRESETS["Unit Test Acid"]).toBeUndefined();
    expect(ctrl._presetPanel.select.value).not.toBe("Unit Test Acid");
    expect(curator.trash).toHaveLength(1);

    // 1-click Restore brings it right back with its tags & params
    const restored = await curator.restoreLastTossed({ writeRepo: true });
    expect(restored).toBe(true);
    expect(WebAudioSynthAcid.PRESETS["Unit Test Acid"]).toBeTruthy();
    expect(ctrl._presetPanel.select.value).toBe("Unit Test Acid");
    expect(curator.trash).toHaveLength(0);

    // Clean up in-memory PRESET_DATA so sibling suites see untouched built-ins
    await curator.tossSelectedPreset({ writeRepo: true });
  });
});
