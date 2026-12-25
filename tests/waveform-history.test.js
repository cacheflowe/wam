import { describe, it, expect, afterEach, vi } from "vitest";
import WebAudioWaveform from "../src/web-audio/ui/waveform.js";
import { RollingPeaks } from "../src/web-audio/ui/scope-views/scope-math.js";
import { advanceRoll, columnHeat, levelVerdict, recentLevelDb, rollDue } from "../src/web-audio/ui/scope-views/rolling-wave.js";

const at = (now) => ({ now, sampleRate: 1000, cols: 10, windowS: 1 }); // 100 samples per column

describe("rolling wave", () => {
  it("is due only when a new column has arrived, and adds only the new audio", () => {
    const memo = {};
    const buf = new Float32Array(400).fill(0.5);
    expect(rollDue(memo, buf.length, at(0))).toBe(true);
    const roll = advanceRoll(memo, buf, at(0));
    expect(roll.count).toBe(0);
    expect(rollDue(memo, buf.length, at(0.05))).toBe(false);
    expect(rollDue(memo, buf.length, at(0.1))).toBe(true);
    advanceRoll(memo, buf, at(0.1));
    expect(roll.count).toBe(1);
    expect(roll.column(9)).toEqual([0.5, 0.5]);
  });

  it("averages the level over sound only, and judges it", () => {
    const roll = new RollingPeaks(4, 10);
    expect(recentLevelDb(roll)).toBeNull();
    roll.push(new Float32Array(20).fill(0.1)); // -20 dB, next to 2 silent columns
    expect(recentLevelDb(roll)).toBeCloseTo(-20, 3);
    expect([-30, -14, -5].map(levelVerdict)).toEqual(["quiet", "good", "hot"]);
  });

  it("flags columns where the limiter works or the signal clips", () => {
    const roll = new RollingPeaks(4, 1);
    const add = (v, gr) => {
      roll.mark = gr;
      roll.push([v]);
    };
    add(0.5, 0);
    add(0.9, -2);
    add(0.9, -6);
    add(1.2, 0);
    expect([0, 1, 2, 3].map((k) => columnHeat(roll, k))).toEqual([0, 1, 2, 2]);
  });
});

describe("<wam-waveform> history mode", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  function mount(options) {
    const wf = document.createElement("wam-waveform");
    Object.defineProperty(wf, "clientWidth", { value: 100 });
    Object.defineProperty(wf, "clientHeight", { value: 20 });
    document.body.appendChild(wf);
    const analyser = {
      fftSize: 0,
      frequencyBinCount: 16,
      context: { currentTime: 0, sampleRate: 48000 },
      getByteTimeDomainData() {},
      getByteFrequencyData() {},
      getFloatTimeDomainData: vi.fn((b) => b.fill(0.3)),
    };
    wf.init(analyser, "#0f0", options);
    return { wf, analyser };
  }

  it("joins the click cycle and is remembered when given a storage key", () => {
    const { wf } = mount({ storageKey: "viz" });
    const seen = [wf.mode];
    for (let i = 0; i < 3; i++) {
      wf.click();
      seen.push(wf.mode);
    }
    expect(seen).toEqual(["history", "bars", "waveform", "spectrogram"]);
    wf.click();
    wf.click();
    expect(mount({ storageKey: "viz" }).wf.mode).toBe("bars");
    expect(mount({}).wf.mode).toBe("history");
  });

  it("draws a track at a fixed scale: half the level is half the height", () => {
    const heightAt = (level) => {
      const { wf, analyser } = mount({});
      analyser.getFloatTimeDomainData = (b) => b.forEach((_, i) => (b[i] = i % 2 ? level : -level));
      const heights = [];
      const g = new Proxy({}, { get: (_, k) => (k === "rect" ? (x, y, w, h) => heights.push(h) : () => {}), set: () => true });
      wf._canvas.getContext = () => g;
      wf._ctx2d = g;
      wf._canvas.width = 100;
      wf._canvas.height = 40;
      analyser.context.currentTime = 0.5;
      wf._draw();
      return Math.max(...heights);
    };
    expect(heightAt(0.5)).toBeCloseTo(40, 3); // the edges
    expect(heightAt(0.25)).toBeCloseTo(20, 3);
    expect(heightAt(0.05)).toBeCloseTo(4, 3);
  });

  it("reads the analyser only when a column is due, and records the limiter's work", () => {
    const { wf, analyser } = mount({ mode: "history", master: { reduction: () => -5 } });
    analyser.getFloatTimeDomainData.mockClear();
    wf._draw();
    expect(analyser.getFloatTimeDomainData).not.toHaveBeenCalled(); // no time has passed
    for (let i = 1; i <= 60; i++) {
      analyser.context.currentTime = i / 60;
      wf._draw();
    }
    const reads = analyser.getFloatTimeDomainData.mock.calls.length;
    expect(reads).toBeGreaterThan(10);
    expect(reads).toBeLessThan(35); // not 60
    const roll = wf._memo.roll;
    expect(roll.marks[(roll.head + roll.cols - 1) % roll.cols]).toBe(-5);
    expect(wf.title).toContain("\u221210 dB");
  });
});
