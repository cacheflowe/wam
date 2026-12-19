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

  it("attributes voices to the owner active when they were created (withOwner)", () => {
    const ctx = fakeCtx();
    const m = new PerfMonitor().attach({ ctx });
    const kick = m.withOwner("Kick", () => [ctx.createOscillator(), ctx.createOscillator()]);
    const pad = m.withOwner("Pad", () => m.withOwner("Inner", () => ctx.createOscillator()) && ctx.createOscillator());
    const loose = ctx.createOscillator();
    for (const n of [...kick, pad, loose]) n.start();
    kick[0].end();
    const rows = Object.fromEntries(m._ownerRates(1).map((r) => [r.owner, r]));
    expect(rows.Kick).toMatchObject({ created: 2, live: 1, peakLive: 2 });
    expect(rows.Pad).toMatchObject({ created: 1, live: 1 }); // outer owner restored after nesting
    expect(rows.Inner.created).toBe(1);
    expect(rows.other.created).toBe(1);
    expect(m._ownerRates(1)[0].owner).toBe("Kick"); // busiest first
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

import { WamPerfMonitor, CHROME_TOOLS } from "../src/web-audio/ui/perf-monitor.js";
import { VisibilityGate } from "../src/web-audio/ui/visibility-gate.js";
import WebAudioLevelMeter from "../src/web-audio/ui/level-meter.js";

describe("health panel extras", () => {
  it("lists Chrome tools: chrome:// URLs copy, https ones link", () => {
    const el = document.createElement("wam-perf-monitor");
    document.body.appendChild(el);
    const rows = el._body.querySelectorAll(".wpm-tool");
    expect(rows.length).toBe(CHROME_TOOLS.length);
    expect(CHROME_TOOLS.some((t) => t.url.startsWith("chrome://media-internals"))).toBe(true);
    const perfetto = [...rows].find((r) => r.textContent.includes("perfetto"));
    expect(perfetto.querySelector("a").href).toContain("https://ui.perfetto.dev");
    expect(rows[0].querySelector("button").textContent).toBe("Copy");
    el.remove();
    expect(el).toBeInstanceOf(WamPerfMonitor);
  });

  it("compact mode is a launcher button that opens the body in its host", () => {
    try { localStorage.removeItem("wam_perf_monitor_open"); } catch {}
    const el = document.createElement("wam-perf-monitor");
    el.setAttribute("compact", "");
    const host = document.createElement("div");
    document.body.append(el, host);
    el.bodyHost = host;
    const btn = el.querySelector(".wpm-head");
    expect(btn.classList.contains("wam-launcher")).toBe(true);
    expect(btn.textContent).toContain("Health");
    expect(host.children.length).toBe(0);
    btn.click();
    expect(el.open).toBe(true);
    expect(btn.hasAttribute("data-active")).toBe(true);
    expect(host.querySelector(".wpm-body")).not.toBeNull();
    btn.click();
    expect(btn.hasAttribute("data-active")).toBe(false);
    expect(host.children.length).toBe(0);
    el.remove();
    host.remove();
    try { localStorage.removeItem("wam_perf_monitor_open"); } catch {}
  });

  it("VisibilityGate defers while hidden and runs onShow once visible", () => {
    const calls = [];
    let cb;
    globalThis.IntersectionObserver = class {
      constructor(fn) { cb = fn; }
      observe() {}
      disconnect() {}
    };
    const gate = new VisibilityGate(document.createElement("div"), () => calls.push("show"));
    gate.connect();
    cb([{ isIntersecting: false }]);
    expect(gate.defer()).toBe(true);
    cb([{ isIntersecting: true }]);
    expect(calls).toEqual(["show"]);
    expect(gate.defer()).toBe(false);
    delete globalThis.IntersectionObserver;
  });

  it("level meters share one loop and leave it when stopped", () => {
    const an = { fftSize: 32, getFloatTimeDomainData: (b) => b.fill(0) };
    const a = document.createElement("wam-level-meter");
    const b = document.createElement("wam-level-meter");
    document.body.append(a, b);
    a.setAnalyser(an);
    b.setAnalyser(an);
    expect(WebAudioLevelMeter.activeCount).toBeGreaterThanOrEqual(2);
    a.remove();
    b.remove();
    expect(WebAudioLevelMeter._active.has(a)).toBe(false);
  });
});
