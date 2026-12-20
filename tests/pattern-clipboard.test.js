import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import WebAudioPercKick from "../src/web-audio/instruments/perc-kick.js";
import { adaptSteps, foldIntoRange, noteKind, clearClip, getClip } from "../src/web-audio/global/pattern-clipboard.js";

describe("pattern clipboard: adaptSteps", () => {
  const pitchedOpts = Array.from({ length: 13 }, (_, i) => [`n${i}`, 48 + i]); // C3..C4
  const sliceOpts = Array.from({ length: 4 }, (_, i) => [`S${i + 1}`, 36 + i]);

  it("classifies note kinds", () => {
    expect(noteKind([])).toBe("none");
    expect(noteKind(pitchedOpts)).toBe("pitched");
    expect(noteKind(sliceOpts)).toBe("slices");
  });

  it("folds notes by octaves into the target range", () => {
    expect(foldIntoRange(26, [48, 60])).toBe(50);
    expect(foldIntoRange(75, [48, 60])).toBe(51);
    const clip = { kind: "pitched", steps: [{ active: true, note: 30, accent: true }, { active: false, note: 72 }] };
    const out = adaptSteps(clip, { noteOptions: pitchedOpts, length: 2, caps: {} });
    expect(out.map((s) => s.note)).toEqual([54, 60]);
    expect(out[0].accent).toBeUndefined();
  });

  it("drums get rhythm only; pitched targets get the root; slices chop in order; length resizes", () => {
    const clip = { kind: "pitched", steps: [{ active: true, note: 40, ratchet: 2, slide: true }, { active: true, note: 43 }] };
    const drum = adaptSteps(clip, { noteOptions: [], length: 4 });
    expect(drum).toHaveLength(4);
    expect(drum[0]).toEqual({ active: true, ratchet: 2 });
    const fromDrum = adaptSteps({ kind: "none", steps: [{ active: true }] }, { noteOptions: pitchedOpts, root: 36, length: 1 });
    expect(fromDrum[0].note).toBe(48);
    const sliced = adaptSteps(clip, { noteOptions: sliceOpts, length: 2 });
    expect(sliced.map((s) => s.note)).toEqual([36, 37]);
  });
});

describe("pattern clipboard: copy on one track, paste on another", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    clearClip();
  });

  const mk = (tag, Cls) => {
    const ctx = new AudioContext();
    const ctrl = document.createElement(tag);
    document.body.appendChild(ctrl);
    ctrl.bind(new Cls(ctx), ctx, { title: tag });
    return ctrl;
  };

  it("mono → kick pastes the rhythm into an empty pattern, undoable via the panel's buttons", () => {
    const mono = mk("wam-synth-mono-controls", WebAudioSynthMono);
    const kick = mk("wam-perc-kick-controls", WebAudioPercKick);
    const paste = kick.querySelector("[data-pattern-clip-paste]");
    expect(paste.disabled).toBe(true);

    const mp = mono._seqPanel;
    mp.setPatternSteps(mp.editedPatternName(), mp.seq.steps.map((s, i) => ({ ...s, active: i % 4 === 1 })));
    mono.querySelector("[data-pattern-clip-copy]").click();
    expect(getClip()).toBeTruthy();
    expect(paste.disabled).toBe(false);

    const kp = kick._seqPanel;
    kp.setPatternSteps(kp.editedPatternName(), kp.seq.steps.map((s) => ({ ...s, active: false })));
    paste.click();
    const name = kp.editedPatternName();
    const active = kp.patterns[name].steps.flatMap((s, i) => (s.active ? [i] : []));
    expect(active.slice(0, 4)).toEqual([1, 5, 9, 13]);
    expect(kp.patterns[name].steps.every((s) => s.note === undefined)).toBe(true);
  });

  it("pasting onto a pattern with steps goes to a free / new pattern instead", () => {
    const a = mk("wam-synth-mono-controls", WebAudioSynthMono);
    const b = mk("wam-synth-mono-controls", WebAudioSynthMono);
    a._seqPanel.copyToClipboard();
    const bp = b._seqPanel;
    const edited = bp.editedPatternName();
    bp.setPatternSteps(edited, bp.seq.steps.map((s, i) => ({ ...s, active: i === 0 })));
    const before = JSON.stringify(bp.patterns[edited].steps);
    const target = bp.pasteFromClipboard();
    expect(target).not.toBe(edited);
    expect(JSON.stringify(bp.patterns[edited].steps)).toBe(before);
  });
});
