import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import { busiestPattern, compareLoads, costFingerprint, TrackCosts } from "../src/web-audio/global/track-cost.js";
import { PerfMonitor } from "../src/web-audio/global/perf-monitor.js";
import WebAudioWaveform from "../src/web-audio/ui/waveform.js";
import "../src/web-audio/ui/perf-monitor.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";

const steps = (...on) => Array.from({ length: 16 }, (_, i) => ({ active: on.includes(i) }));
/** Fake measurer: `loads[id]` with FX, a quarter less without. */
const fakeCosts = (loads, calls = []) =>
  new TrackCosts({
    measure: async (e, o) => {
      calls.push([e.id, o.fx !== false, o.seconds]);
      return loads[e.id] == null ? null : o.fx === false ? loads[e.id] * 0.75 : loads[e.id];
    },
    measureMaster: async () => 0.02,
  });
const entry = (id, extra = {}) => ({ key: { id }, id, title: id.toUpperCase(), state: { params: { x: 1 } }, ...extra });

describe("track cost", () => {
  it("measures the busiest pattern in the chain", () => {
    expect(busiestPattern({ chain: [0, 1, 2], patterns: { A: { steps: steps(0) }, B: { steps: steps(0, 4, 8) }, C: { steps: steps() } } })).toBe(1);
    expect(busiestPattern({})).toBe(0);
  });

  it("the fingerprint ignores what doesn't change the cost (mute, pan, open panels) but not sound or FX", () => {
    const base = { params: { cutoff: 1 }, fx: { reverbWet: 0 } };
    const print = (state) => costFingerprint({ id: "acid", state });
    expect(print({ ...base, muted: true, pan: 1, sections: { fx: true }, trackName: "X" })).toBe(print(base));
    expect(print({ ...base, fx: { reverbWet: 0.3 } })).not.toBe(print(base));
  });

  it("splits instrument and FX, compares tracks, and only re-measures what changed", async () => {
    const calls = [];
    const costs = fakeCosts({ kick: 0.02, poly: 0.12, acid: 0.04 }, calls);
    const entries = ["kick", "poly", "acid", "vocoder"].map((id) => entry(id));
    await costs.measure(entries);
    expect(calls[0]).toEqual(["kick", true, 1]); // warm-up, thrown away
    const { rows, master, busy } = compareLoads(entries, costs);
    expect(busy).toBe(false);
    expect(rows[1]).toMatchObject({ title: "POLY", rel: 1, heavy: true });
    expect(rows[1].share).toBeCloseTo(0.6);
    expect(rows[1].fx).toBeCloseTo(0.03);
    expect(rows[0].heavy).toBe(false);
    expect(rows[3]).toMatchObject({ skipped: true });
    expect(rows.reduce((n, r) => n + (r.share ?? 0), master.share)).toBeCloseTo(1);

    calls.length = 0;
    await costs.measure(entries);
    expect(calls).toEqual([]);
    entries[2] = { ...entries[2], state: { params: { x: 2 } } };
    await costs.measure(entries);
    expect([...new Set(calls.map((c) => c[0]))]).toEqual(["acid"]);
  });

  it("a sampler without its sample waits, and is measured once it's loaded", async () => {
    const costs = fakeCosts({ sampler: 0.05 });
    const source = { audioReady: false };
    const e = entry("sampler", { source });
    await costs.measure([e]);
    expect(compareLoads([e], costs).rows[0]).toMatchObject({ waiting: true });
    source.audioReady = true;
    await costs.measure([e]);
    expect(costs.get(e.key).load).toBe(0.05);
  });

  it("a newer run replaces one in progress; one failing track doesn't stop the rest", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const costs = new TrackCosts({
      measure: async (e) => {
        if (e.id === "bad") throw new Error("no");
        return 0.03;
      },
      measureMaster: async () => null,
    });
    const entries = [entry("bad"), entry("kick")];
    await Promise.all([costs.measure(entries), costs.measure(entries)]);
    expect(costs.busy).toBe(false);
    expect(costs.get(entries[0].key).skipped).toBe(true);
    expect(costs.get(entries[1].key).load).toBe(0.03);
    warn.mockRestore();
  });

  it("samplers share decoded audio instead of loading it again", async () => {
    const [a, b] = [0, 1].map(() => new WebAudioSamplePlayer(new AudioContext()));
    expect(a.audioReady).toBe(false);
    a._samples.set("k.wav", { buffer: { duration: 1 }, label: "K" });
    a._activeSampleKey = "k.wav";
    expect(a.audioReady).toBe(true);
    await b.adoptSamples(a);
    expect(b.audioReady).toBe(true);
    expect(b._samples.get("k.wav")).toBe(a._samples.get("k.wav"));
  });
});

describe("track load in the UI", () => {
  const mount = () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    const inst = new WebAudioSynthAcid(ctx);
    ctrl.bind(inst, ctx, {});
    return { ctrl, inst };
  };
  beforeEach(() => localStorage.removeItem("wam_perf_monitor_open"));
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.removeItem("wam_perf_monitor_open");
  });

  it("a collapsed track has no header waveform (no canvas, no loop); opening brings it back", () => {
    const { ctrl } = mount();
    const drawing = WebAudioWaveform.activeCount;
    expect(ctrl.collapsed).toBe(true);
    expect(ctrl.querySelector("wam-waveform")).toBeNull();
    ctrl.openPanels();
    expect(ctrl.querySelectorAll(".wam-strip-viz-group wam-waveform")).toHaveLength(1);
    expect(WebAudioWaveform.activeCount).toBe(drawing + 1);
    ctrl.closePanels();
    expect(ctrl.querySelector("wam-waveform")).toBeNull();
    expect(WebAudioWaveform.activeCount).toBe(drawing);
  });

  it("Health lists tracks heaviest first and marks each header, until it closes", async () => {
    const { ctrl, inst } = mount();
    const mon = new PerfMonitor();
    const other = {};
    mon.attach({ getTracks: () => ({ transport: () => ({}), tracks: [
      { key: other, title: "Kick", id: "kick", source: null, state: () => ({}) },
      { key: ctrl, title: "Acid", id: "acid", source: inst, state: () => ctrl.toJSON() },
    ] }) });
    mon._costs = fakeCosts({ kick: 0.01, acid: 0.05 });
    mon._compareLoads = compareLoads;
    const el = document.createElement("wam-perf-monitor");
    el.monitor = mon;
    document.body.appendChild(el);
    mon.sample();
    el.open = true;
    await mon.measureTracks();
    mon.sample();
    const rows = [...el.querySelectorAll(".wpm-track")].map((r) => [r.firstChild.textContent, r.lastChild.textContent]);
    expect(rows).toEqual([["Acid", "63%"], ["Kick", "13%"], ["Master FX", "25%"]]);
    const chip = ctrl.querySelector(".wam-strip-load");
    expect(chip.textContent).toBe("63%");
    expect(chip.title).toMatch(/instrument 47%, effects 16%/);
    expect(JSON.stringify(mon.report())).toContain('"trackLoads":[');
    el.open = false;
    expect(ctrl.querySelector(".wam-strip-load")).toBeNull();
    mon.stop();
  });

  it("re-measures only after edits settle", () => {
    const mon = new PerfMonitor();
    mon.attach({ getTracks: () => ({ transport: () => ({}), tracks: [{ key: {}, state: () => ({}) }] }) });
    const run = vi.spyOn(mon, "measureTracks").mockImplementation(async () => {});
    const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
    mon.markTracksChanged();
    mon.refreshTrackLoads();
    expect(run).not.toHaveBeenCalled();
    clock.mockReturnValue(13_000);
    mon.refreshTrackLoads();
    expect(run).toHaveBeenCalledTimes(1);
    clock.mockRestore();
  });
});
