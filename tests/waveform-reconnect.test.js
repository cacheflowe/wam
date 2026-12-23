import { describe, expect, it, afterEach, vi } from "vitest";
import WebAudioWaveform from "../src/web-audio/ui/waveform.js";

describe("<wam-waveform> pooled rAF & idle gating", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("reuses its canvas and resumes drawing after disconnect / reconnect", () => {
    const a = document.createElement("div");
    const b = document.createElement("div");
    document.body.append(a, b);
    const wf = document.createElement("wam-waveform");
    a.appendChild(wf);
    const analyser = { fftSize: 0, frequencyBinCount: 16, getByteTimeDomainData() {}, getByteFrequencyData() {} };
    wf._draw = () => {}; // drawing itself isn't under test
    wf.init(analyser, "#0f0");
    expect(wf._raf).toBeTruthy();
    b.appendChild(wf); // move: disconnect → connect
    expect(wf.querySelectorAll("canvas")).toHaveLength(1);
    expect(wf._raf).toBeTruthy();
  });

  it("pools all <wam-waveform> instances into a single shared rAF loop and cancels when empty", () => {
    let rafSeq = 100;
    let nextTick = null;
    const rafSpy = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      nextTick = cb;
      return ++rafSeq;
    });
    const cancelSpy = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {
      nextTick = null;
    });

    const wfs = Array.from({ length: 4 }, () => {
      const wf = document.createElement("wam-waveform");
      document.body.appendChild(wf);
      wf._draw = vi.fn();
      wf.init({ fftSize: 0, frequencyBinCount: 16, getByteTimeDomainData() {}, getByteFrequencyData() {} }, "#0f0");
      return wf;
    });

    expect(WebAudioWaveform.activeCount).toBe(4);
    expect(rafSpy).toHaveBeenCalledTimes(1); // single shared loop across all 4 elements!
    expect(new Set(wfs.map((w) => w._raf)).size).toBe(1);

    // Clear initial init() draws, then fire one shared rAF tick
    wfs.forEach((w) => w._draw.mockClear());
    nextTick();
    expect(rafSpy).toHaveBeenCalledTimes(2);
    wfs.forEach((w) => expect(w._draw).toHaveBeenCalledTimes(1));

    // Remove 3 elements -> loop remains active for the 4th; remove last -> cancelAnimationFrame
    wfs.slice(0, 3).forEach((w) => w.remove());
    expect(WebAudioWaveform.activeCount).toBe(1);
    expect(cancelSpy).not.toHaveBeenCalled();

    wfs[3].remove();
    expect(WebAudioWaveform.activeCount).toBe(0);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it("skips redundant redraws when silent and immediately wakes when audio arrives", () => {
    let sampleVal = 128; // exact DC silence
    const analyser = {
      fftSize: 0,
      frequencyBinCount: 16,
      getByteTimeDomainData(buf) { buf.fill(sampleVal); },
      getByteFrequencyData() {},
    };

    const wf = document.createElement("wam-waveform");
    document.body.appendChild(wf);
    const strokeSpy = vi.fn();
    wf._ctx2d = { clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: strokeSpy };
    wf.init(analyser, "#0f0", { mode: "waveform", fixed: true, fixedWidth: 64, fixedHeight: 20 });

    // Initial flat centerline drawn once
    expect(strokeSpy).toHaveBeenCalledTimes(1);
    expect(wf._idleDrawn).toBe(true);

    // Subsequent silent frames skip redundant canvas strokes
    wf._draw();
    wf._draw();
    wf._draw();
    expect(strokeSpy).toHaveBeenCalledTimes(1);

    // Audio activity resumes drawing immediately
    sampleVal = 200;
    wf._draw();
    expect(strokeSpy).toHaveBeenCalledTimes(2);
    expect(wf._idleDrawn).toBe(false);
  });

  it("scrolls by default; EQ bars are locked to 32 or 64 bins based on canvas width", () => {
    expect(WebAudioWaveform.MODES[0]).toBe("history");
    expect(WebAudioWaveform.barCountForWidth(64)).toBe(32);
    expect(WebAudioWaveform.barCountForWidth(128)).toBe(32);
    expect(WebAudioWaveform.barCountForWidth(260)).toBe(64);
    expect(WebAudioWaveform.barCountForWidth(400)).toBe(64);

    let level = 0;
    const analyser = {
      fftSize: 0,
      frequencyBinCount: 256,
      getByteTimeDomainData() {},
      getByteFrequencyData(buf) { buf.fill(level); },
    };

    const wf = document.createElement("wam-waveform");
    document.body.appendChild(wf);
    const fillRect = vi.fn();
    const clearRect = vi.fn();
    wf._ctx2d = { clearRect, fillRect, fillStyle: "" };
    wf.init(analyser, "#0f0", { mode: "bars", fixed: true, fixedWidth: 64, fixedHeight: 20 });

    expect(wf.mode).toBe("bars");
    expect(wf._idleDrawn).toBe(true);
    expect(fillRect).not.toHaveBeenCalled();

    level = 180;
    wf._draw();
    expect(fillRect).toHaveBeenCalledTimes(32);

    // Wide canvas switches cleanly to 64 bins
    fillRect.mockClear();
    wf._canvas.width = 320;
    wf._draw();
    expect(fillRect).toHaveBeenCalledTimes(64);

    // Non-divisible widths render contiguous flush bars with zero gaps
    for (const [w, expectedBins] of [[110, 32], [275, 64]]) {
      fillRect.mockClear();
      wf._canvas.width = w;
      wf._draw();
      expect(fillRect).toHaveBeenCalledTimes(expectedBins);
      let prevEnd = 0;
      for (const [x, , bw] of fillRect.mock.calls) {
        expect(x).toBe(prevEnd);
        prevEnd = x + bw;
      }
      expect(prevEnd).toBe(w);
    }
  });
});
