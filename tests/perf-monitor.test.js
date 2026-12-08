import { describe, it, expect } from "vitest";
import { PerfMonitor, HEALTH } from "../src/web-audio/global/perf-monitor.js";
import WebAudioSequencer from "../src/web-audio/global/sequencer.js";

/** Minimal context whose sources fire "ended" on demand. */
function fakeCtx() {
  const ctx = {
    state: "running",
    currentTime: 0,
    sampleRate: 48000,
    addEventListener() {},
    removeEventListener() {},
    createOscillator() {
      const listeners = [];
      return {
        start() {},
        stop() {},
        addEventListener: (type, cb) => type === "ended" && listeners.push(cb),
        end: () => listeners.splice(0).forEach((cb) => cb()),
      };
    },
  };
  return ctx;
}

function analyserReturning(values) {
  return { fftSize: values.length, getFloatTimeDomainData: (buf) => buf.set(values) };
}

describe("PerfMonitor", () => {
  it("counts live source voices from start() to ended", () => {
    const ctx = fakeCtx();
    const m = new PerfMonitor().attach({ ctx });
    const a = ctx.createOscillator();
    const b = ctx.createOscillator();
    ctx.createOscillator(); // never started → not live
    a.start();
    a.start(); // double start counts once
    b.start();
    expect(m.liveSources).toBe(2);
    expect(m.totals.sourcesCreated).toBe(3);
    a.end();
    expect(m.liveSources).toBe(1);
    expect(m.peakLiveSources).toBe(2);
  });

  it("wraps the context only once when attached again", () => {
    const ctx = fakeCtx();
    const m = new PerfMonitor().attach({ ctx });
    const wrapped = ctx.createOscillator;
    m.attach({ ctx });
    expect(ctx.createOscillator).toBe(wrapped);
  });

  it("flags late scheduler steps as BAD and logs an incident", () => {
    const m = new PerfMonitor();
    const sequencer = {
      running: true,
      stats: { ticks: 40, steps: 8, late: 2, minLeadMs: -12, maxGapMs: 30, maxWorkMs: 1, workMs: 4 },
      resetStats() {
        this.stats = { ticks: 0, steps: 0, late: 0, minLeadMs: Infinity, maxGapMs: 0, maxWorkMs: 0, workMs: 0 };
      },
    };
    m.attach({ ctx: fakeCtx(), sequencer });
    const s = m.sample();
    expect(s.health).toBe(HEALTH.BAD);
    expect(s.scheduler.late).toBe(2);
    expect(m.totals.late).toBe(2);
    expect(m.incidents.some((i) => /scheduled late/.test(i.message))).toBe(true);
    expect(sequencer.stats.late).toBe(0); // windowed: reset after each sample
  });

  it("detects NaN on the master bus", () => {
    const m = new PerfMonitor().attach({ ctx: fakeCtx(), getMasterAnalyser: () => analyserReturning([0.1, NaN, -0.2, 0]) });
    const s = m.sample();
    expect(s.audio.nonFinite).toBe(true);
    expect(s.health).toBe(HEALTH.BAD);
  });

  it("reports silent output only after 3 samples of silence while playing with live voices", () => {
    const ctx = fakeCtx();
    const m = new PerfMonitor().attach({
      ctx,
      getMasterAnalyser: () => analyserReturning([0, 0, 0, 0]),
      isOutputExpected: () => true,
    });
    ctx.createOscillator().start();
    expect(m.sample().issues.some((i) => /silent/.test(i.text))).toBe(false);
    m.sample();
    const s3 = m.sample();
    expect(s3.issues.some((i) => /silent/.test(i.text))).toBe(true);
  });

  it("is healthy when nothing is wrong, and reports a suspended context", () => {
    const ctx = fakeCtx();
    const m = new PerfMonitor().attach({ ctx, getMasterAnalyser: () => analyserReturning([0.2, -0.2]) });
    expect(m.sample().health).toBe(HEALTH.OK);
    ctx.state = "suspended";
    expect(m.sample().health).toBe(HEALTH.BAD);
  });

  it("collapses repeated incidents and caps history", () => {
    const m = new PerfMonitor();
    m.incident(HEALTH.WARN, "same");
    m.incident(HEALTH.WARN, "same");
    expect(m.incidents).toHaveLength(1);
    expect(m.incidents[0].count).toBe(2);
    for (let i = 0; i < 150; i++) m.sample();
    expect(m.history.length).toBe(120);
  });

  it("report() is JSON-serializable", () => {
    const m = new PerfMonitor().attach({ ctx: fakeCtx() });
    m.sample();
    const r = JSON.parse(JSON.stringify(m.report()));
    expect(r.totals).toBeTruthy();
    expect(r.trends.windowSec).toBe(1);
  });
});

describe("WebAudioSequencer stats", () => {
  it("records lead time, late steps, and resets", () => {
    const ctx = { currentTime: 1 };
    const seq = new WebAudioSequencer(ctx, { bpm: 120 });
    seq._nextNoteTime = 0.99; // already in the past → late
    seq._tick();
    expect(seq.stats.late).toBeGreaterThan(0);
    expect(seq.stats.minLeadMs).toBeLessThan(0);
    expect(seq.stats.steps).toBeGreaterThan(0);
    seq.resetStats();
    expect(seq.stats.late).toBe(0);
    expect(seq.stats.minLeadMs).toBe(Infinity);
  });
});

import WebAudioFxEq from "../src/web-audio/fx/fx-eq.js";
import WebAudioFxFilter from "../src/web-audio/fx/fx-filter.js";
import { installPageAudioTracker, pageAudioContexts } from "../src/web-audio/global/perf-monitor.js";
import { vi } from "vitest";

/** Mock context with a settable clock and nodes that record their connections. */
function wiredCtx() {
  const ctx = new AudioContext();
  const mk = ctx.createGain.bind(ctx);
  const track = (node) => {
    node.outs = new Set();
    node.connect = (dst) => (node.outs.add(dst), dst);
    node.disconnect = (dst) => (dst ? node.outs.delete(dst) : node.outs.clear());
    return node;
  };
  ctx.createGain = () => track(mk());
  const mkBq = ctx.createBiquadFilter.bind(ctx);
  ctx.createBiquadFilter = () => track(mkBq());
  return ctx;
}

describe("idle FX stages are bypassed", () => {
  it("EQ: neutral → filters fed nothing; a band gain engages; back to 0 releases after settling", () => {
    vi.useFakeTimers();
    const ctx = wiredCtx();
    const eq = new WebAudioFxEq(ctx);
    expect(eq.engaged).toBe(false);
    expect(eq._in.outs.has(eq._low)).toBe(false);
    eq.midGain = 3;
    expect(eq.engaged).toBe(true);
    expect(eq._in.outs.has(eq._low)).toBe(true);
    eq.midGain = 0;
    expect(eq.engaged).toBe(true); // still settling
    ctx.currentTime = 1;
    vi.advanceTimersByTime(2000);
    expect(eq.engaged).toBe(false);
    expect(eq._in.outs.has(eq._low)).toBe(false);
    vi.useRealTimers();
  });

  it("EQ: a step lock away from a neutral baseline stays engaged until it reverts", () => {
    vi.useFakeTimers();
    const ctx = wiredCtx();
    const eq = new WebAudioFxEq(ctx);
    eq.scheduleBandGain("low", 6, 0);
    ctx.currentTime = 5; // long after the lock's ramp
    vi.advanceTimersByTime(2000);
    expect(eq.engaged).toBe(true);
    eq.scheduleBandGain("low", 0, 5);
    ctx.currentTime = 6;
    vi.advanceTimersByTime(2000);
    expect(eq.engaged).toBe(false);
    vi.useRealTimers();
  });

  it("Filter: engaged when swept or resonant, bypassed at neutral", () => {
    vi.useFakeTimers();
    const ctx = wiredCtx();
    const f = new WebAudioFxFilter(ctx);
    expect(f.engaged).toBe(false);
    f.sweep = -0.5;
    expect(f.engaged).toBe(true);
    f.sweep = 0;
    ctx.currentTime = 1;
    vi.advanceTimersByTime(2000);
    expect(f.engaged).toBe(false);
    expect(new WebAudioFxFilter(ctx, { q: 6 }).engaged).toBe(true);
    vi.useRealTimers();
  });
});

describe("page audio tracker", () => {
  it("counts AudioContexts created after install", () => {
    installPageAudioTracker();
    const before = pageAudioContexts().length;
    const c = new AudioContext();
    expect(c).toBeInstanceOf(AudioContext);
    expect(pageAudioContexts().length).toBe(before + 1);
  });
});
