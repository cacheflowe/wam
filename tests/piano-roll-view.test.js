import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";

// jsdom has no layout: give the scroller a height so scroll positions are recorded.
function layout(roll) {
  const sc = roll.querySelector(".wam-pr-scroll");
  Object.defineProperty(sc, "clientHeight", { configurable: true, value: 290 });
  return sc;
}

function setup() {
  const ctx = new AudioContext();
  const ctrl = document.createElement("wam-synth-mono-controls");
  document.body.appendChild(ctrl);
  ctrl.bind(new WebAudioSynthMono(ctx), ctx, { title: "Mono" });
  const toggle = () => ctrl.querySelector("[data-piano-roll-toggle]").click();
  toggle();
  const roll = ctrl.querySelector("wam-piano-roll");
  return { ctrl, roll, toggle };
}

/** No active notes, so any remembered view counts as "all notes visible". */
function clearNotes(ctrl) {
  const p = ctrl._seqPanel;
  p.setPatternSteps(p.editedPatternName(), p.seq.steps.map((s) => ({ ...s, active: false })));
}

describe("piano roll remembers where you left it", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("reopening returns to the last scroll position instead of re-centering", () => {
    const { ctrl, roll, toggle } = setup();
    clearNotes(ctrl);
    let sc = layout(roll);
    sc.scrollTop = 21 * 5; // row 4 (header is row 0 in the 21px estimate)
    sc.scrollLeft = 40;
    sc.dispatchEvent(new Event("scroll"));
    const view = roll._views.get(roll._viewKey);
    expect(view.midi).toBe(roll._rows[4][1]);

    toggle(); // close
    toggle(); // reopen
    sc = roll.querySelector(".wam-pr-scroll");
    expect(sc.scrollTop).toBe(21 * 5);
    expect(sc.scrollLeft).toBe(40);
  });

  it("keeps the view by note across a rebuild that changes the rows", () => {
    const { roll } = setup();
    const sc = layout(roll);
    sc.scrollTop = 21 * 7;
    sc.dispatchEvent(new Event("scroll"));
    const midi = roll._views.get(roll._viewKey).midi;
    roll._builtKey = null; // force a rebuild (e.g. scale change, song load)
    roll.sync();
    const fresh = roll.querySelector(".wam-pr-scroll");
    expect(fresh).not.toBe(sc);
    const idx = roll._rows.findIndex(([, m]) => m === midi);
    expect(fresh.scrollTop).toBe((idx + 1) * 21);
  });

  it("remembers per pattern; a pattern you haven't viewed centers on its notes", () => {
    const { ctrl, roll } = setup();
    clearNotes(ctrl);
    const panel = ctrl._seqPanel;
    const first = panel.editedPatternName();
    const sc = layout(roll);
    sc.scrollTop = 21 * 3;
    sc.dispatchEvent(new Event("scroll"));

    panel.addPattern();
    const second = panel.editedPatternName();
    expect(second).not.toBe(first);
    expect(roll._viewKey).toBe(second);
    expect(roll._views.has(second)).toBe(false);

    panel.selectPattern(first);
    expect(roll.querySelector(".wam-pr-scroll").scrollTop).toBe(21 * 3);
  });

  it("a remembered view that would hide active notes re-centers on them instead", () => {
    const { ctrl, roll, toggle } = setup();
    const p = ctrl._seqPanel;
    const low = roll._rows[roll._rows.length - 2][1];
    p.setPatternSteps(p.editedPatternName(), p.seq.steps.map((s, i) => ({ ...s, active: i === 0, note: i === 0 ? low : s.note })));
    const sc = layout(roll);
    sc.scrollTop = 0; // top of the range, far from the note
    sc.dispatchEvent(new Event("scroll"));

    toggle(); // close
    toggle(); // reopen
    expect(roll._activeNotesInView()).toBe(true);
    expect(roll.querySelector(".wam-pr-scroll").scrollTop).toBeGreaterThan(0);
  });
});

describe("piano roll follows code-side step changes", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  /** Active cells drawn by the roll vs active steps in the grid, as "step:midi" keys. */
  const drawn = (roll) =>
    [...roll.querySelectorAll("[data-pr-step][data-active]")].map((c) => `${c.dataset.prStep}:${c.dataset.prNote}`).sort();
  const truth = (ctrl) =>
    ctrl._seqPanel.seq.steps.flatMap((s, i) => (s.active ? [`${i}:${s.note}`] : [])).sort();
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("randomize, notes-only randomize, shift and undo-style replacement all repaint the roll", async () => {
    const { ctrl, roll } = setup();
    expect(drawn(roll)).toEqual(truth(ctrl));

    for (const op of [
      () => ctrl.randomize(),
      () => ctrl.randomizeNotes(),
      () => ctrl._seqPanel.shiftActivePattern(1),
      () => ctrl._seqPanel.setPatternSteps(ctrl._seqPanel.editedPatternName(), ctrl._seqPanel.seq.steps.map((s, i) => ({ ...s, active: i % 3 === 0 }))),
    ]) {
      op();
      await settle();
      expect(drawn(roll)).toEqual(truth(ctrl));
    }
    expect(truth(ctrl).length).toBeGreaterThan(0);
  });

  it("a hidden roll skips the work and catches up when shown", async () => {
    const { ctrl, roll, toggle } = setup();
    toggle(); // hide
    ctrl.randomize();
    await settle();
    toggle(); // show
    expect(drawn(roll)).toEqual(truth(ctrl));
  });
});

describe("piano roll height fits the note range", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("a wide note range gets a taller scroller than a narrow one (clamped)", () => {
    const { ctrl, roll } = setup();
    const p = ctrl._seqPanel;
    const set = (notes) =>
      p.setPatternSteps(p.editedPatternName(), p.seq.steps.map((s, i) => ({ ...s, active: i < notes.length, note: notes[i] ?? s.note })));
    const n = roll._rows.length;

    set([roll._rows[5][1]]);
    roll.restoreView(p.editedPatternName());
    const narrow = parseInt(roll.querySelector(".wam-pr-scroll").style.maxHeight);

    set([roll._rows[0][1], roll._rows[n - 1][1]]);
    roll.restoreView(p.editedPatternName());
    const wide = parseInt(roll.querySelector(".wam-pr-scroll").style.maxHeight);

    expect(narrow).toBeGreaterThanOrEqual(160);
    expect(wide).toBeGreaterThan(narrow);
    expect(wide).toBeLessThanOrEqual(520);
  });
});
