import { describe, it, expect, vi } from "vitest";
import { estimateRenderLoad, RenderLoad } from "../src/web-audio/global/render-load.js";
import { PerfMonitor, HEALTH, LOAD_BAD, LOAD_WARN } from "../src/web-audio/global/perf-monitor.js";
import "../src/web-audio/ui/perf-monitor.js";

const SR = 48000;

/** Block start times (1 ms clock) for a device buffer rendered at `load`, then the gaps between them. */
function simulate(load, bufferFrames, { n = 376, phase = 0 } = {}) {
  const cost = load * (128 / SR) * 1000;
  const starts = [];
  let t = 0;
  let lastBuf = null;
  let begin = 0;
  for (let i = 0; i < n; i++) {
    const buf = Math.floor((i * 128 - phase) / bufferFrames);
    if (buf !== lastBuf) {
      begin = Math.max(t, (buf * bufferFrames * 1000) / SR + 100 + ((buf * 0.618) % 1));
      t = begin;
      lastBuf = buf;
    }
    starts.push(Math.floor(t));
    t += cost;
  }
  return Float32Array.from(starts.slice(1), (v, i) => v - starts[i]);
}

describe("estimateRenderLoad", () => {
  it("recovers the load from a 1 ms clock, whatever the buffer offset", () => {
    for (const load of [0.05, 0.3, 0.6, 0.85]) {
      for (const phase of [0, 96]) {
        const r = estimateRenderLoad(simulate(load, 480, { phase }), { sampleRate: SR, startFrame: 128, bufferFrames: 480, knownFrames: 480 });
        expect(Math.abs(r.load - load)).toBeLessThan(0.06);
        expect(r.peak).toBeGreaterThanOrEqual(r.load);
      }
    }
  });

  it("still reads near 100% when there's no waiting left between buffers", () => {
    const r = estimateRenderLoad(simulate(1.05, 480), { sampleRate: SR, startFrame: 128, bufferFrames: 480, knownFrames: 480 });
    expect(r.load).toBeGreaterThan(0.95);
  });

  it("finds the buffer size itself when the reported one is wrong", () => {
    const r = estimateRenderLoad(simulate(0.4, 1024), { sampleRate: SR, startFrame: 128, bufferFrames: 128 });
    expect(Math.abs(r.load - 0.4)).toBeLessThan(0.06);
  });

  it("says nothing when it can't tell: one block per buffer, or too little data", () => {
    expect(estimateRenderLoad(simulate(0.3, 128), { sampleRate: SR, startFrame: 128, bufferFrames: 128 })).toBeNull();
    expect(estimateRenderLoad([1, 2], { sampleRate: SR })).toBeNull();
  });
});

describe("RenderLoad probe", () => {
  it("rests between samples, and runs on while continuous", async () => {
    vi.useFakeTimers();
    try {
      const load = new RenderLoad(new AudioContext());
      await load.ready;
      const sample = () => load._onGaps({ gaps: simulate(0.4, 480), startFrame: 128 });
      expect(load._connected).toBe(true);
      sample();
      expect(load.latest.load).toBeGreaterThan(0.3);
      expect(load._connected).toBe(false); // resting
      vi.advanceTimersByTime(9000);
      expect(load._connected).toBe(true);
      sample();
      load.continuous = true; // panel opened mid-rest
      expect(load._connected).toBe(true);
      sample();
      expect(load._connected).toBe(true);
      load.destroy();
      expect(load.latest).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("audio engine load in the health monitor", () => {
  const withLoad = (load) => {
    const m = new PerfMonitor();
    m._renderLoad = { latest: load == null ? null : { load, peak: load + 0.1 } };
    m.sample();
    return m;
  };

  it("warns, then alarms and logs, as the load nears the ceiling", () => {
    expect(withLoad(0.4).latest.issues).toEqual([]);
    expect(withLoad(LOAD_WARN + 0.01).latest.health).toBe(HEALTH.WARN);
    const bad = withLoad(LOAD_BAD + 0.01);
    expect(bad.latest.health).toBe(HEALTH.BAD);
    expect(bad.incidents.at(-1).message).toContain("91%");
    expect(bad.report().trends.audioLoad.last).toBeCloseTo(0.91);
  });

  it("shows the meter, and says so when it isn't measured", () => {
    const el = document.createElement("wam-perf-monitor");
    el.monitor = withLoad(0.75);
    document.body.appendChild(el);
    el.open = true;
    const meter = el.querySelector(".wpm-load");
    expect(meter.dataset.level).toBe("warn");
    expect(meter.querySelector(".wpm-load-fill").style.width).toBe("75%");
    expect(meter.textContent).toContain("75% (peak 85%)");
    el._render(withLoad(null).latest);
    expect(meter.textContent).toContain("not measured");
    el.open = false;
    el.remove();
  });
});
