import { afterEach, describe, expect, it } from "vitest";
import "../src/web-audio/instruments/registry.js";
import {
  countActive, fitHits, generateExtrasForSteps, generatePattern, generateRhythmForSteps, HITS_RANGES, NOTE_LABELS, NOTE_SCHEMES,
  notePool, randomChoices, RECIPES, RHYTHM_LABELS, RHYTHMS, seededRng, SLICE_LABELS,
} from "../src/web-audio/global/pattern-gen.js";
import { VARIATIONS } from "../src/web-audio/global/evolver.js";
import WebAudioPercKick from "../src/web-audio/instruments/perc-kick.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";

const active = (steps) => countActive(steps.map((s) => s.active));
const seeds = Array.from({ length: 40 }, (_, i) => i + 1);

describe("randomize choices", () => {
  it("every rhythm and note scheme has a menu label, and every label a generator", () => {
    expect(Object.keys(RHYTHM_LABELS).sort()).toEqual(Object.keys(RHYTHMS).sort());
    expect([...Object.keys(NOTE_LABELS), "slicer"].sort()).toEqual(Object.keys(NOTE_SCHEMES).sort());
    for (const id of Object.keys(SLICE_LABELS)) expect(id.startsWith("slicer:")).toBe(true);
  });

  it("offers each role all rhythms once, its own first; drums get no notes or lengths", () => {
    for (const role of Object.keys(RECIPES)) {
      const { suited, others } = randomChoices(role);
      expect(suited.length, role).toBeGreaterThan(0);
      expect([...suited, ...others].map(([id]) => id).sort(), role).toEqual(Object.keys(RHYTHMS).sort());
    }
    expect(randomChoices("kick")).toMatchObject({ notes: [], lengths: [] });
    expect(randomChoices("bass").notes.map(([id]) => id)).toContain("octaves");
    expect(randomChoices("slicer").notes.map(([id]) => id)).toEqual(Object.keys(SLICE_LABELS));
  });

  it("hits stay in the asked range for every role and rhythm, and keep the first hit where the role does", () => {
    for (const role of Object.keys(RECIPES))
      for (const rhythm of Object.keys(RHYTHMS))
        for (const [hits, [min, max]] of Object.entries(HITS_RANGES)) {
          const { steps } = generatePattern(role, { rhythm, hits, rng: seededRng(7) });
          expect(active(steps), `${role} ${rhythm} ${hits}`).toBeGreaterThanOrEqual(min);
          expect(active(steps), `${role} ${rhythm} ${hits}`).toBeLessThanOrEqual(max);
          if (RECIPES[role].keepFirst) expect(steps[0].active).toBe(true);
        }
    const fits = [true, ...new Array(15).fill(false)];
    expect(fitHits(fits, [1, 4], seededRng(1))).toEqual(fits); // already in range: untouched
  });

  it("extras: none leaves plain steps (also on long patterns), lots adds more than auto", () => {
    const decorated = (steps) => steps.filter((s) => s.active && (s.probability < 1 || s.conditions !== "off")).length;
    const sum = (role, extras) => seeds.reduce((n, seed) => n + decorated(generatePattern(role, { extras, steps: 32, rng: seededRng(seed) }).steps), 0);
    for (const role of Object.keys(RECIPES)) {
      expect(sum(role, "none"), role).toBe(0);
      expect(sum(role, "lots"), role).toBeGreaterThan(sum(role, undefined));
    }
  });

  it("never adds a ratchet: any role, any setting, long patterns, or Evolve's ops", () => {
    const plain = (steps) => steps.every((s) => s.ratchet === 1);
    for (const role of Object.keys(RECIPES))
      for (const extras of [undefined, "none", "some", "lots"])
        for (const seed of seeds) {
          const { steps } = generatePattern(role, { extras, steps: 64, rng: seededRng(seed) });
          expect(plain(steps), `${role} ${extras}`).toBe(true);
          expect(plain(generateRhythmForSteps(role, steps, { extras, rng: seededRng(seed) }).steps)).toBe(true);
          expect(plain(generateExtrasForSteps(role, steps, { extras, rng: seededRng(seed) }).steps)).toBe(true);
        }
    for (const role of Object.keys(RECIPES)) {
      const ctx = { rng: seededRng(4), decorators: RECIPES[role].decorators, notes: () => notePool(36, "Minor", [24, 60]) };
      const { steps } = generatePattern(role, { rng: seededRng(4) });
      for (const v of VARIATIONS) for (let n = 0; n < 20; n++) expect(plain(v.apply(steps, ctx)), `${role} ${v.name}`).toBe(true);
    }
  });

  it("a ratchet set by hand survives an extras re-roll", () => {
    const steps = generatePattern("bass", { rng: seededRng(1) }).steps;
    steps[0].ratchet = 3;
    expect(generateExtrasForSteps("bass", steps, { extras: "lots", rng: seededRng(2) }).steps[0].ratchet).toBe(3);
  });

  it("pins the note scheme and lengths; a scheme that doesn't fit the role is ignored", () => {
    const bass = generatePattern("bass", { scheme: "octaves", lengths: "legato", rng: seededRng(3) });
    expect(bass.meta).toMatchObject({ scheme: "octaves", lengths: "legato" });
    expect(new Set(bass.steps.map((s) => s.note % 12)).size).toBe(1);
    expect(generatePattern("bass", { scheme: "slicer:jumps", rng: seededRng(3) }).meta.scheme).not.toBe("slicer");
    expect(generatePattern("slicer", { scheme: "slicer:chunks", rng: seededRng(3) }).meta.n_style).toBe("chunks");
    expect(generatePattern("slicer", { scheme: "walk", rng: seededRng(3) }).meta.scheme).toBe("slicer");
  });
});

describe("re-rolling one layer", () => {
  const src = (seed) => generatePattern("bass", { accent: true, lengths: "legato", extras: "lots", steps: 32, rng: seededRng(seed) }).steps;

  it("rhythm only: same notes in the same order, on different steps, without overlaps", () => {
    let moved = 0;
    for (const seed of seeds) {
      const before = src(seed);
      const copy = JSON.stringify(before);
      const { steps, meta } = generateRhythmForSteps("bass", before, { rng: seededRng(seed + 100) });
      expect(JSON.stringify(before)).toBe(copy);
      expect(steps).toHaveLength(32);
      const seq = (s) => s.filter((x) => x.active).map((x) => x.note);
      const from = seq(before);
      seq(steps).forEach((n, i) => expect(n).toBe(from[i % from.length]));
      if (steps.some((s, i) => s.active !== before[i].active)) moved++;
      const on = steps.map((s, i) => (s.active ? i : -1)).filter((i) => i >= 0);
      on.forEach((i, k) => expect(steps[i].length ?? 1).toBeLessThanOrEqual(k + 1 < on.length ? on[k + 1] - i : on[0] + 32 - i));
      expect(meta.scheme).toBeUndefined();
    }
    expect(moved).toBeGreaterThan(35);
  });

  it("rhythm only on an empty pattern makes a whole new one", () => {
    const empty = Array.from({ length: 16 }, () => ({ active: false }));
    expect(active(generateRhythmForSteps("bass", empty, { rng: seededRng(1) }).steps)).toBeGreaterThan(0);
  });

  it("extras only: hits, notes, accents and lengths stay", () => {
    const keep = (s) => s.map(({ active: a, note, accent, length }) => ({ a, note, accent, length }));
    let changed = 0;
    for (const seed of seeds) {
      const before = src(seed);
      const { steps } = generateExtrasForSteps("bass", before, { extras: "lots", rng: seededRng(seed + 9) });
      expect(keep(steps)).toEqual(keep(before));
      if (JSON.stringify(steps) !== JSON.stringify(before)) changed++;
    }
    expect(changed).toBeGreaterThan(35);
  });
});

describe("Generate section menus", () => {
  afterEach(() => (document.body.innerHTML = ""));
  const mount = (Instrument, tag) => {
    const ctx = new AudioContext();
    const ctrl = document.createElement(tag);
    document.body.appendChild(ctrl);
    ctrl.bind(new Instrument(ctx), ctx, {});
    return ctrl;
  };
  const menus = (ctrl) => [...ctrl.querySelectorAll("[data-rand-option]")].map((s) => s.dataset.randOption);
  const choose = (ctrl, key, value) => {
    const s = ctrl.querySelector(`[data-rand-option="${key}"]`);
    s.value = value;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  };

  it("choices steer Rand (also from hardware), save with the track, and Auto clears them", () => {
    const acid = mount(WebAudioSynthAcid, "wam-synth-acid-controls");
    expect(menus(acid)).toEqual(["rhythm", "hits", "scheme", "lengths", "extras"]);
    expect("randomize" in acid.toJSON()).toBe(false);
    choose(acid, "rhythm", "clave");
    choose(acid, "scheme", "octaves");
    acid._seqPanel.randBtn.click();
    expect(acid._lastPatternMeta).toMatchObject({ rhythm: "clave", scheme: "octaves" });
    acid.randomizePattern();
    expect(acid._lastPatternMeta.rhythm).toBe("clave");

    const saved = JSON.parse(JSON.stringify(acid.toJSON()));
    expect(saved.randomize).toEqual({ rhythm: "clave", scheme: "octaves" });
    const other = mount(WebAudioSynthAcid, "wam-synth-acid-controls");
    other.fromJSON({ ...saved, randomize: { ...saved.randomize, hits: "bogus" } });
    expect(other._seqPanel.randomOptions).toEqual({ rhythm: "clave", scheme: "octaves" });
    expect(other.querySelector('[data-rand-option="rhythm"]').value).toBe("clave");

    choose(acid, "rhythm", "");
    choose(acid, "scheme", "");
    expect(acid._seqPanel.randomOptions).toEqual({});
  });

  it("layer buttons change only their layer and undo", () => {
    const acid = mount(WebAudioSynthAcid, "wam-synth-acid-controls");
    const panel = acid._seqPanel;
    const snap = () => JSON.stringify(panel.patterns.A.steps);
    acid.randomize({ hits: "medium", rng: seededRng(5) });
    const before = snap();
    acid.randomizeRhythm({ rhythm: "bursts", rng: seededRng(8) });
    expect(snap()).not.toBe(before);
    expect(panel.randRhythmBtn.title).toMatch(/Last: bursts/);
    panel.seqUndoBtn.click();
    expect(snap()).toBe(before);
    acid.randomizeExtras({ extras: "lots", rng: seededRng(8) });
    expect(snap()).not.toBe(before);
    panel.seqUndoBtn.click();
    expect(snap()).toBe(before);
  });

  it("drums have no note menus; the Sampler gains them when it goes melodic", () => {
    const kick = mount(WebAudioPercKick, "wam-perc-kick-controls");
    expect(menus(kick)).toEqual(["rhythm", "hits", "extras"]);
    expect(kick._seqPanel.randRhythmBtn && kick._seqPanel.randExtrasBtn).toBeTruthy();
    const sampler = mount(WebAudioSamplePlayer, "wam-sample-player-controls");
    sampler._setMelodicState(false);
    expect(menus(sampler)).toEqual(["rhythm", "hits", "extras"]);
    sampler._setMelodicState(true);
    expect(menus(sampler)).toContain("scheme");
    expect(sampler._seqPanel.randNotesBtn).toBeTruthy();
  });

  it("generated notes stay in key and range with every scheme", () => {
    const pool = notePool(29, "Phrygian", [24, 60]);
    for (const scheme of Object.keys(NOTE_LABELS))
      for (const seed of seeds.slice(0, 10))
        for (const s of generatePattern("lead", { root: 29, scale: "Phrygian", range: [24, 60], scheme, steps: 32, rng: seededRng(seed) }).steps)
          expect(pool, scheme).toContain(s.note);
  });
});
