import { describe, expect, it, vi } from "vitest";
import "../src/web-audio/ui/step-seq.js";
import "../src/web-audio/ui/piano-roll.js";
import WebAudioSynthFM, { WebAudioSynthFMControls } from "../src/web-audio/instruments/synth-fm.js";
import WebAudioSynthAcid, { WebAudioSynthAcidControls } from "../src/web-audio/instruments/synth-acid.js";
import "../src/app/playground.js";

function makeSeq(steps) {
  // createElement (not appended) skips connectedCallback's ResizeObserver;
  // init() renders the cells, which is all toggleStep needs.
  const seq = document.createElement("wam-step-seq");
  seq.init({ steps, noteOptions: [["C", 60], ["D", 62]] });
  return seq;
}

describe("wam-step-seq toggleStep", () => {
  it("flips a step's active state and dispatches step-change", () => {
    const seq = makeSeq([{ active: false, note: 60 }, { active: true, note: 62 }]);
    const handler = vi.fn();
    seq.addEventListener("step-change", handler);

    seq.toggleStep(0);
    expect(seq.steps[0].active).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].detail.index).toBe(0);

    seq.toggleStep(1);
    expect(seq.steps[1].active).toBe(false);
  });

  it("updates the on-button UI to match the toggled state", () => {
    const seq = makeSeq([{ active: false, note: 60 }]);
    seq.toggleStep(0);
    expect(seq._onBtns[0].classList.contains("on")).toBe(true);
    expect(seq._onBtns[0].querySelector("svg.wam-icon")?.getAttribute("fill")).toBe("currentColor");
    seq.toggleStep(0);
    expect(seq._onBtns[0].classList.contains("on")).toBe(false);
    expect(seq._onBtns[0].querySelector("svg.wam-icon")?.getAttribute("fill")).toBe("none");
  });

  it("ignores out-of-range indices", () => {
    const seq = makeSeq([{ active: false, note: 60 }]);
    const handler = vi.fn();
    seq.addEventListener("step-change", handler);
    seq.toggleStep(5);
    expect(handler).not.toHaveBeenCalled();
  });

  it("keeps the on-button in sync after rotate()", () => {
    const seq = makeSeq([
      { active: true, note: 60 },
      { active: false, note: 62 },
    ]);
    seq.rotate(1); // step 1 (inactive) moves to index 0
    expect(seq._onBtns[0].classList.contains("on")).toBe(false);
    expect(seq._onBtns[1].classList.contains("on")).toBe(true);
  });

  it("backfills missing/null notes with valid fallback options and renders non-blank selects", () => {
    const seq = makeSeq([
      { active: true, note: 62 },
      { active: false, note: undefined },
      { active: true, note: null },
    ]);
    expect(seq.steps[1].note).toBe(62);
    expect(seq.steps[2].note).toBe(62);
    expect(seq._noteSelects[1].selectedIndex).toBeGreaterThanOrEqual(0);
    expect(seq._noteSelects[2].selectedIndex).toBeGreaterThanOrEqual(0);

    // Clear step 1's note manually then toggle step 1 active -> backfilled automatically
    seq._steps[1].note = undefined;
    seq.toggleStep(1);
    expect(seq.steps[1].active).toBe(true);
    expect(seq.steps[1].note).toBe(62);
    expect(seq._noteSelects[1].value).toBe("62");
  });

  it("displays out-of-scale / out-of-range finite notes cleanly without mutating MIDI or showing a blank select", () => {
    const seq = makeSeq([
      { active: true, note: 60 },
      { active: true, note: 61 }, // out-of-scale C#4
    ]);
    expect(seq.steps[1].note).toBe(61);
    const sel = seq._noteSelects[1];
    expect(sel.selectedIndex).toBeGreaterThanOrEqual(0);
    expect(sel.value).toBe("61");
    expect(sel.querySelector("option[data-custom-note]")?.textContent).toBe("C#4*");

    // Switching back to an in-scale note cleans up the ephemeral custom option
    seq.updateStep(1, { note: 62 });
    expect(sel.querySelector("option[data-custom-note]")).toBeNull();
    expect(sel.value).toBe("62");
  });

  it("setNoteOptions syncs dynamic patterns and instrument.steps across tabs", () => {
    const ctx = new AudioContext();
    const acid = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(acid, ctx, {});
    ctrl._seqPanel.addPattern({ select: false });
    ctrl._seqPanel.patterns.B.steps[0].note = undefined;

    ctrl.setScale(26, "Major"); // D Major
    const validMidis = new Set(ctrl._seq.noteOptions.map(([, m]) => m));
    expect(validMidis.has(acid.steps[0].note)).toBe(true);
    expect(validMidis.has(ctrl._seqPanel.patterns.A.steps[0].note)).toBe(true);
    expect(validMidis.has(ctrl._seqPanel.patterns.B.steps[0].note)).toBe(true);
    ctrl.remove();
  });

  it("WebAudioSynthFM noteOptions cover the full [24, 60] NOTE_RANGE (including 58 / A#3)", () => {
    const ctx = new AudioContext();
    const fm = new WebAudioSynthFM(ctx);
    const ctrl = document.createElement("wam-synth-fm-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(fm, ctx, {});
    ctrl.setScale(29, "Phrygian");
    expect(ctrl._seq.noteOptions.some(([, m]) => m === 58)).toBe(true);
    ctrl.remove();
  });

  it("<wam-piano-roll> includes visible rows for active out-of-scale notes", () => {
    const seq = makeSeq([
      { active: true, note: 60 },
      { active: true, note: 61 },
    ]);
    const roll = document.createElement("wam-piano-roll");
    document.body.appendChild(roll);
    roll.bind(seq);
    const customLabel = roll.querySelector('[data-pr-row-label="61"]');
    const activeCell = roll.querySelector('.wam-pr-cell[data-pr-step="1"][data-pr-note="61"][data-active]');
    expect(customLabel?.textContent).toBe("C#4*");
    expect(activeCell).toBeTruthy();
    roll.remove();
  });

  it("Playground background song staging applies the incoming song scale before restoring instrument state", async () => {
    const pg = document.createElement("playground-app");
    document.body.appendChild(pg);
    pg._initAudio();
    pg._transportEl.setScale(29, "Minor"); // initial old song scale (F Minor)
    pg._transportEl._playing = true; // trigger staged background live-swap path
    pg._waitForNextBarDownbeat = async () => {};

    await pg._applyState(
      {
        transport: { bpm: 128, root: 26, scale: "Major" }, // new song: D Major
        instruments: [
          {
            id: "acid",
            state: {
              patterns: { A: { steps: Array.from({ length: 16 }, () => ({ active: true, note: 26 })) } },
              chain: [0],
            },
          },
        ],
      },
      { save: false, recordUndo: false },
    );

    const entry = pg._instruments[0];
    expect(entry.ctrl._scaleName).toBe("Major");
    expect(entry.ctrl._rootMidi).toBe(26);
    expect(entry.ctrl._seq.noteOptions.some(([, m]) => m === 26)).toBe(true);
    expect(entry.ctrl._seq._noteSelects[0].selectedIndex).toBeGreaterThanOrEqual(0);
    pg.remove();
  });

  it("renders <wam-slider size='xs'> for step probability & ratchet and .wam-check switch checkboxes for Acc", () => {
    const seq = document.createElement("wam-step-seq");
    document.body.appendChild(seq);
    seq.init({
      steps: Array.from({ length: 16 }, () => ({ active: true, note: 60, accent: false, probability: 1, ratchet: 1 })),
      noteOptions: [["C4", 60]],
      accent: true,
      probability: true,
      ratchet: true,
    });

    expect(seq.querySelectorAll('input[type="range"]')).toHaveLength(0);
    expect(seq.querySelectorAll("select.wass-ratchet")).toHaveLength(0);

    const accSwitches = seq.querySelectorAll('label.wam-check.wass-accent > input[type="checkbox"]');
    expect(accSwitches).toHaveLength(16);
    accSwitches[0].checked = true;
    accSwitches[0].dispatchEvent(new Event("change", { bubbles: true }));
    expect(seq.steps[0].accent).toBe(true);

    const steps = seq.querySelectorAll(".wass-step");
    for (const idx of [0, 4, 8, 12]) expect(steps[idx].hasAttribute("data-beat")).toBe(true);
    for (const idx of [1, 2, 3]) expect(steps[idx].hasAttribute("data-beat")).toBe(false);

    const probSliders = seq.querySelectorAll(".wass-probability wam-slider");
    expect(probSliders).toHaveLength(16);
    expect(probSliders[0].getAttribute("size")).toBe("xs");
    expect(probSliders[0].getAttribute("label")).toBe("prob");
    expect(probSliders[0].getAttribute("unit")).toBe("%");
    expect(probSliders[0].formatValue(100)).toBe("100%");

    probSliders[0].beginEdit();
    const input = probSliders[0].querySelector("input.wam-bpm-input");
    input.value = "45";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(seq.steps[0].probability).toBeCloseTo(0.45, 2);

    const ratchSliders = seq.querySelectorAll(".wass-ratchet wam-slider");
    expect(ratchSliders).toHaveLength(16);
    expect(ratchSliders[0].getAttribute("size")).toBe("xs");
    expect(ratchSliders[0].getAttribute("label")).toBe("ratch");
    expect(ratchSliders[0].getAttribute("min")).toBe("1");
    expect(ratchSliders[0].getAttribute("max")).toBe("3");
    expect(ratchSliders[0].getAttribute("unit")).toBe("x");
    expect(ratchSliders[0].formatValue(2)).toBe("2x");

    ratchSliders[0].beginEdit();
    const rInput = ratchSliders[0].querySelector("input.wam-bpm-input");
    rInput.value = "3";
    rInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(seq.steps[0].ratchet).toBe(3);
    seq.remove();
  });
});
