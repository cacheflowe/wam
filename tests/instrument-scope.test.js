// <wam-instrument-scope> and the pieces it draws from: filter response math,
// instrument envelope / filter shapes, period lock, note ages, the element.
// Plan: docs/exec-plans/active/instrument-scope.md
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import "../src/web-audio/ui/step-seq.js";
import "../src/web-audio/ui/waveform.js";
import "../src/web-audio/ui/level-meter.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import { biquadResponseDb } from "../src/web-audio/fx/fx-eq.js";
import { envelopePolyline, levelAt, defaultFilter } from "../src/web-audio/global/instrument-shapes.js";
import { findPeriod, noteAges, logFreqGrid, binDbAt, RollingPeaks } from "../src/web-audio/ui/scope-views/scope-math.js";
import WebAudioSynthAcid, { WebAudioSynthAcidControls } from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import WebAudioSynthPad from "../src/web-audio/instruments/synth-pad.js";
import WebAudioPercKick, { WebAudioPercKickControls } from "../src/web-audio/instruments/perc-kick.js";
import { SCOPE_STORAGE_KEY } from "../src/web-audio/ui/instrument-scope.js";
import { frameClientCount } from "../src/web-audio/ui/frame-loop.js";
import { Events } from "../src/web-audio/global/events.js";

const SR = 48000;
const near = (a, b, tol) => Math.abs(a - b) <= tol;

describe("biquadResponseDb (BiquadFilterNode-equivalent curves)", () => {
  it("lowpass / highpass: flat in the passband, and Q is in dB (gain at the cutoff = Q dB)", () => {
    const [lowLp, atCut] = biquadResponseDb("lowpass", 1000, 12, [50, 1000], SR);
    expect(near(lowLp, 0, 0.2)).toBe(true);
    expect(near(atCut, 12, 0.3)).toBe(true);
    const [, hpAtCut, highHp] = biquadResponseDb("highpass", 1000, 0, [50, 1000, 15000], SR);
    expect(near(hpAtCut, 0, 0.3)).toBe(true); // Q 0 dB → 0 dB at the cutoff
    expect(near(highHp, 0, 0.3)).toBe(true);
  });

  it("lowpass attenuates well above the cutoff; bandpass peaks at 0 dB; notch digs a hole", () => {
    expect(biquadResponseDb("lowpass", 500, 0, [8000], SR)[0]).toBeLessThan(-40);
    const [bpCenter, bpFar] = biquadResponseDb("bandpass", 2000, 4, [2000, 200], SR);
    expect(near(bpCenter, 0, 0.2)).toBe(true);
    expect(bpFar).toBeLessThan(-20);
    expect(biquadResponseDb("notch", 2000, 4, [2000], SR)[0]).toBeLessThan(-60);
  });
});

describe("instrument shapes", () => {
  const ctx = () => new AudioContext();

  it("envelopePolyline: ADSR cut at the hold, release from the level reached, release 0 ends at the hold level", () => {
    const pts = envelopePolyline({ attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.2, hold: 0.5 });
    expect(levelAt(pts, 0.1)).toBeCloseTo(1);
    expect(levelAt(pts, 0.3)).toBeCloseTo(0.5);
    expect(pts.at(-1)).toEqual([0.7, 0]);
    const short = envelopePolyline({ attack: 0.2, sustain: 1, release: 0.1, hold: 0.1 }); // released mid-attack
    expect(levelAt(short, 0.1)).toBeCloseTo(0.5);
    const noRel = envelopePolyline({ attack: 0.1, decay: 0.1, sustain: 0.4, release: 0, hold: 1 });
    expect(noRel.at(-1)).toEqual([1, 0.4]);
  });

  it("Mono: ADSR + filter envelope from its params (role defaults)", () => {
    const m = new WebAudioSynthMono(ctx());
    Object.assign(m, { attack: 0.01, decay: 0.2, sustain: 0.6, release: 0.3, filterEnvAmt: -2 });
    const env = m.describeEnvelope({ duration: 0.5 });
    expect(levelAt(env.amp, 0.4)).toBeCloseTo(0.6);
    expect(env.amp.at(-1)[0]).toBeCloseTo(0.8);
    expect(env.filter.amount).toBe(-2);
    expect(env.filter.unit).toBe("oct");
    m.filterType = "highpass";
    const f = m.describeFilter();
    expect(f.type).toBe("highpass");
    expect(f.freq).toBe(m.filterFreq);
    expect(f.peakFreq).toBeCloseTo(m.filterFreq / 4); // −2 octaves
  });

  it("Pad: the filter line holds at its sustain to the end of the amp release (no filter release)", () => {
    const p = new WebAudioSynthPad(ctx());
    Object.assign(p, { release: 1, filterAttack: 0.1, filterDecay: 0.2, filterSustain: 0.3 });
    const env = p.describeEnvelope({ duration: 0.5 });
    expect(env.filter.points.at(-1)).toEqual([1.5, 0.3]);
    expect(env.length).toBeCloseTo(1.5);
  });

  it("Acid: VCA holds 0.7 of the step then a 50 ms release; filter falls exponentially; peak = base·(1+4·envMod)", () => {
    const a = new WebAudioSynthAcid(ctx());
    Object.assign(a, { attack: 0.005, decay: 0.4, envMod: 0.5, cutoff: 800, resonance: 12, filterLfoActive: false });
    const env = a.describeEnvelope({ duration: 0.1 });
    expect(env.amp.at(-1)[0]).toBeCloseTo(0.07 + 0.05);
    expect(levelAt(env.amp, 0.05)).toBeCloseTo(1);
    expect(env.filter.points.at(-1)[1]).toBe(0);
    expect(levelAt(env.filter.points, 0.005 + 0.2)).toBeLessThan(0.1); // exponential, not linear (0.5)
    expect(a.describeFilter()).toEqual({ type: "lowpass", freq: 800, q: 12, peakFreq: 2400 });
    a.filterLfoActive = true;
    a.filterLfoLow = 200;
    a.filterLfoHigh = 200;
    expect(a.describeFilter().freq).toBeCloseTo(200); // follows the filter LFO
  });

  it("no cutoff role → no filter", () => {
    expect(defaultFilter({ constructor: { PARAMS: [{ param: "x", role: "attack" }] }, x: 1 })).toBeNull();
  });
});

describe("scope math", () => {
  const wave = (hz, n = 4096, fn = Math.sin) => Float32Array.from({ length: n }, (_, i) => fn((2 * Math.PI * hz * i) / SR));
  const saw = (x) => ((x / (2 * Math.PI)) % 1) * 2 - 1;

  it("locks to the period, including when the reported note is octaves off (Acid's shifts)", () => {
    const buf = wave(110);
    const period = SR / 110;
    expect(near(findPeriod(buf, SR, 110), period, 2)).toBe(true);
    expect(near(findPeriod(buf, SR, 55), period, 2)).toBe(true); // told an octave low
    expect(near(findPeriod(buf, SR, 440), period, 2)).toBe(true); // told two octaves high
    expect(near(findPeriod(wave(110, 4096, saw), SR, 110), period, 2)).toBe(true);
  });

  it("returns null for noise and for silence", () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    expect(findPeriod(Float32Array.from({ length: 4096 }, rnd), SR, 110)).toBeNull();
    expect(findPeriod(new Float32Array(4096), SR, 110)).toBeNull();
  });

  it("noteAges: only heard notes, chords once, newest kept", () => {
    const notes = [{ time: 1 }, { time: 1 }, { time: 1.5 }, { time: 3 }];
    expect(noteAges(notes, 2, 5).map((n) => n.age)).toEqual([1, 0.5]); // 3 not heard yet
    expect(noteAges(notes, 2, 0.6).map((n) => n.age)).toEqual([0.5]); // older than maxAge dropped
  });

  it("RollingPeaks: one min/max column per block, oldest → newest, gaps as silence", () => {
    const r = new RollingPeaks(3, 2);
    r.push(Float32Array.from([0.1, -0.5, 0.9, 0.2])); // two full columns
    r.push(Float32Array.from([-0.3])); // half a column: not written yet
    const col = (i) => [...r.column(i)].map((v) => +v.toFixed(2));
    expect(col(0)).toEqual([0, 0]); // oldest = the never-written column
    expect(col(1)).toEqual([-0.5, 0.1]);
    expect(col(2)).toEqual([0.2, 0.9]); // newest
    expect(r.peak()).toBeCloseTo(0.9);
    r.push(Float32Array.from([0.4])); // completes [-0.3, 0.4]
    expect(col(2)).toEqual([-0.3, 0.4]); // scrolled: newest on the right
    expect(col(1)).toEqual([0.2, 0.9]);
    expect(col(0)).toEqual([-0.5, 0.1]);
    r.pushGap(1000); // long gap: capped, history becomes silence
    expect(r.peak()).toBe(0);
  });

  it("log grid + bin lookup", () => {
    const g = logFreqGrid(3, 20, 20000);
    expect(g[1]).toBeCloseTo(632.46, 1);
    const data = Float32Array.from({ length: 2048 }, (_, i) => -i);
    expect(binDbAt(data, (10.5 * SR) / 4096, SR, 4096)).toBeCloseTo(-10.5);
  });
});

describe("<wam-instrument-scope> in a panel", () => {
  let n = 0;
  const mount = (Instrument, Controls, { open = true } = {}) => {
    const tag = `scope-test-${++n}`;
    customElements.define(tag, class extends Controls {
      _createFxUnit() {
        return null;
      }
    });
    const ctx = new AudioContext();
    const ctrl = document.createElement(tag);
    document.body.appendChild(ctrl);
    ctrl.bind(new Instrument(ctx), ctx, {});
    if (open) ctrl.setAllPanels(true); // opening a track opens its scope too
    return ctrl;
  };

  beforeEach(() => localStorage.removeItem(SCOPE_STORAGE_KEY));
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.removeItem(SCOPE_STORAGE_KEY);
  });

  it("mounts on every instrument by default, in its own section after Seq, with the views that apply", () => {
    const acid = mount(WebAudioSynthAcid, WebAudioSynthAcidControls);
    const scope = acid.querySelector("wam-instrument-scope");
    expect(scope).toBeTruthy();
    expect(scope.parentElement).toBe(acid._scopeSection);
    expect(acid._seqSection.nextElementSibling).toBe(acid._scopeSection);
    expect(acid._scopeSection.hasAttribute("data-hidden")).toBe(false);
    expect([...scope.querySelectorAll("[data-scope-view]")].map((b) => b.dataset.scopeView)).toEqual(["scope", "wave", "filter", "env"]);
    const kickScope = mount(WebAudioPercKick, WebAudioPercKickControls).querySelector("wam-instrument-scope");
    expect(kickScope).toBeTruthy();
    expect([...kickScope.querySelectorAll("[data-scope-view]")].map((b) => b.dataset.scopeView)).toEqual(
      expect.arrayContaining(["scope", "wave"]),
    );
  });

  it("header toggles follow the panel order: Ctrl, FX, Seq, then Scope (a hidden slot without a scope), then Mod", () => {
    const acid = mount(WebAudioSynthAcid, WebAudioSynthAcidControls);
    const order = (ctrl) => [...ctrl.querySelectorAll(".wam-strip-nav-group .wam-toggle-btn")].map((b) => b.dataset.panel);
    expect(order(acid)).toEqual(["ctrl", "fx", "seq", "scope", "mod"]);
    expect(acid._scopeBtn.hasAttribute("data-active")).toBe(true);
    // Opting out (static SCOPE = false) keeps the slot as a hidden placeholder so strips line up.
    class NoScopeKickControls extends WebAudioPercKickControls {
      static SCOPE = false;
    }
    const kick = mount(WebAudioPercKick, NoScopeKickControls);
    expect(order(kick)).toEqual(["ctrl", "fx", "seq", "scope", "mod"]);
    expect(kick._scopeBtn).toBeNull();
    expect(kick.querySelector("wam-instrument-scope")).toBeNull();
    expect(kick.querySelector('[data-panel="scope"]').hasAttribute("data-placeholder")).toBe(true);
  });

  it("starts closed with the rest of the panel and follows expand / collapse", () => {
    const acid = mount(WebAudioSynthAcid, WebAudioSynthAcidControls, { open: false });
    const scope = acid.querySelector("wam-instrument-scope");
    expect(scope.open).toBe(false);
    expect(scope.running).toBe(false);
    acid.setAllPanels(true);
    expect(scope.running).toBe(true);
    acid.setAllPanels(false);
    expect(scope.open).toBe(false);
    expect(acid._topSection.hasAttribute("data-hidden")).toBe(true);
  });

  it("taps the dry channel input only while open; the Scope toggle closes it and saves with the track", () => {
    const acid = mount(WebAudioSynthAcid, WebAudioSynthAcidControls);
    const scope = acid.querySelector("wam-instrument-scope");
    expect(scope.running).toBe(true);
    const before = frameClientCount();
    scope._source.timeData(); // first read makes the tap
    expect(scope._an).toBeTruthy();
    acid._scopeBtn.click();
    expect(scope.open).toBe(false);
    expect(scope.hasAttribute("data-closed")).toBe(true);
    expect(acid._scopeBtn.hasAttribute("data-active")).toBe(false);
    expect(scope.running).toBe(false);
    expect(scope._an).toBeNull();
    expect(frameClientCount()).toBe(before - 1);
    // Ctrl / FX still open, so the row stays; the choice is per track, saved with the song.
    expect(acid._topSection.hasAttribute("data-hidden")).toBe(false);
    const saved = acid.toJSON();
    expect(saved.sections.scope).toBe(false);
    const other = mount(WebAudioSynthAcid, WebAudioSynthAcidControls);
    expect(other.querySelector("wam-instrument-scope").open).toBe(true);
    other.fromJSON(saved);
    expect(other.querySelector("wam-instrument-scope").open).toBe(false);
    // Older saves without the flag: the scope follows Ctrl.
    other.fromJSON({ ...saved, sections: { ctrl: true, fx: false, seq: true } });
    expect(other.querySelector("wam-instrument-scope").open).toBe(true);
    // Only Scope open: the Ctrl / FX row folds away, the scope section stays, and the panel isn't collapsed.
    acid._ctrlBtn.click();
    acid._fxBtn?.click();
    acid._seqBtn.click();
    acid._scopeBtn.click();
    expect(acid._topSection.hasAttribute("data-hidden")).toBe(true);
    expect(acid._seqSection.hasAttribute("data-hidden")).toBe(true);
    expect(acid._scopeSection.hasAttribute("data-hidden")).toBe(false);
    expect(acid.collapsed).toBe(false);
    acid._scopeBtn.click();
    expect(acid._scopeSection.hasAttribute("data-hidden")).toBe(true);
    expect(acid.collapsed).toBe(true);
  });

  it("listens after the FX (pre-fader) by default; Pre switches to the dry input and is remembered", () => {
    const acid = mount(WebAudioSynthAcid, WebAudioSynthAcidControls);
    const scope = acid.querySelector("wam-instrument-scope");
    expect(scope.tap).toBe("post");
    scope._source.timeData();
    expect(scope._tapNode).toBe(acid._channel.preFader);
    scope.querySelector('[data-scope-tap="pre"]').click();
    expect(scope.tap).toBe("pre");
    expect(scope._an).toBeNull(); // re-tapped on the next read
    scope._source.timeData();
    expect(scope._tapNode).toBe(acid._channel.input);
    expect(JSON.parse(localStorage.getItem(SCOPE_STORAGE_KEY)).tap).toBe("pre");
    expect(mount(WebAudioSynthAcid, WebAudioSynthAcidControls).querySelector("wam-instrument-scope").tap).toBe("pre");
  });

  it("picks a view, keeps notes from the panel, and survives being moved", () => {
    const acid = mount(WebAudioSynthAcid, WebAudioSynthAcidControls);
    const scope = acid.querySelector("wam-instrument-scope");
    scope.querySelector('[data-scope-view="env"]').click();
    expect(scope.view.id).toBe("env");
    expect(scope.querySelector('[data-scope-view="env"]').hasAttribute("data-active")).toBe(true);
    acid.dispatchEvent(new CustomEvent(Events.NOTE_OUT, { detail: { notes: [36], duration: 0.1, time: 0 } }));
    expect(scope._source.lastNote.notes).toEqual([36]);
    const elsewhere = document.createElement("div");
    document.body.appendChild(elsewhere);
    elsewhere.appendChild(scope); // move: disconnect → connect
    expect(scope.running).toBe(true);
    scope.remove();
    expect(scope.running).toBe(false);
  });
});

describe("scope on every registered instrument", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("every visible instrument's panel mounts a scope with at least Scope + Wave; the vocoder opts out", async () => {
    const { INSTRUMENTS, createInstrument, controlsOptions } = await import("../src/web-audio/instruments/registry.js");
    for (const def of INSTRUMENTS.filter((d) => !d.hidden)) {
      const ctx = new AudioContext();
      const ctrl = document.createElement(def.controlsTag);
      document.body.appendChild(ctrl);
      ctrl.bind(createInstrument(def, ctx), ctx, controlsOptions(def, { bpm: 120, folders: [] }));
      const scope = ctrl.querySelector("wam-instrument-scope");
      if (def.id === "vocoder") {
        expect(scope, def.id).toBeNull();
        continue;
      }
      expect(scope, def.id).toBeTruthy();
      const views = [...scope.querySelectorAll("[data-scope-view]")].map((b) => b.dataset.scopeView);
      expect(views, def.id).toEqual(expect.arrayContaining(["scope", "wave"]));
    }
  });
});
