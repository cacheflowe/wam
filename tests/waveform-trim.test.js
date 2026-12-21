import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { extractHighResPeaks, drawHighResWaveform, wireWaveformHandles } from "../src/web-audio/ui/waveform-trim.js";
import WebAudioSampleSlicer, { WebAudioSampleSlicerControls } from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioLoopPlayer, { WebAudioLoopPlayerControls } from "../src/web-audio/instruments/sample-looper.js";

const TINY_WAV_URI = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

function makeCtxWithDuration(durationSec = 2) {
  const ctx = new AudioContext();
  ctx.decodeAudioData = () => {
    const len = Math.max(1, Math.round(ctx.sampleRate * durationSec));
    const channels = [new Float32Array(len), new Float32Array(len)];
    for (let i = 0; i < len; i++) {
      channels[0][i] = Math.sin((i / len) * Math.PI * 16) * 0.8;
      channels[1][i] = Math.cos((i / len) * Math.PI * 8) * 0.4;
    }
    return Promise.resolve({
      numberOfChannels: 2,
      length: len,
      sampleRate: ctx.sampleRate,
      duration: durationSec,
      getChannelData(c) {
        return channels[c] ?? channels[0];
      },
    });
  };
  return ctx;
}

function spyBufferSources(ctx) {
  const created = [];
  const orig = ctx.createBufferSource.bind(ctx);
  vi.spyOn(ctx, "createBufferSource").mockImplementation(() => {
    const node = orig();
    const starts = [];
    const stops = [];
    const origStart = node.start.bind(node);
    const origStop = node.stop.bind(node);
    node.start = (...args) => {
      starts.push(args);
      return origStart(...args);
    };
    node.stop = (...args) => {
      stops.push(args);
      return origStop(...args);
    };
    created.push({ node, starts, stops });
    return node;
  });
  return created;
}

describe("High-res waveform extractor & pointer handle wiring", () => {
  it("extractHighResPeaks produces 512 downmixed peak and RMS bins with peaks >= rms", () => {
    const channels = [new Float32Array(4096), new Float32Array(4096)];
    for (let i = 0; i < 4096; i++) {
      channels[0][i] = Math.sin(i * 0.05);
      channels[1][i] = Math.sin(i * 0.05) * 0.5;
    }
    const buf = {
      numberOfChannels: 2,
      length: 4096,
      sampleRate: 44100,
      getChannelData: (c) => channels[c] ?? channels[0],
    };

    const { peaks, rms } = extractHighResPeaks(buf, 512);
    expect(peaks).toBeInstanceOf(Float32Array);
    expect(rms).toBeInstanceOf(Float32Array);
    expect(peaks.length).toBe(512);
    expect(rms.length).toBe(512);

    let nonZero = 0;
    for (let i = 0; i < 512; i++) {
      expect(peaks[i]).toBeGreaterThanOrEqual(rms[i] - 1e-6);
      if (peaks[i] > 0) nonZero++;
    }
    expect(nonZero).toBeGreaterThan(400);

    const empty = extractHighResPeaks(null, 512);
    expect(empty.peaks.length).toBe(512);
    expect(empty.rms.length).toBe(512);
    expect(empty.peaks[0]).toBe(0);
  });

  it("drawHighResWaveform safely skips when canvas getContext('2d') is null (jsdom)", () => {
    const canvas = document.createElement("canvas");
    expect(() =>
      drawHighResWaveform(canvas, extractHighResPeaks(null, 512), { start: 0.1, end: 0.9 }),
    ).not.toThrow();
  });

  it("wireWaveformHandles hits start/end/slice handles, drags within bounds, resets on dblclick, and disposes cleanly", () => {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 60, right: 200, bottom: 60 });
    let state = { start: 0.1, end: 0.9, slicePoints: [0.1, 0.5, 0.9] };
    const changes = [];
    const resets = [];
    const clicks = [];

    const wire = wireWaveformHandles(el, {
      getState: () => state,
      onChange: (h, norm) => changes.push({ h, norm }),
      onReset: (h) => resets.push(h),
      onClickBetween: (norm) => clicks.push(norm),
    });

    // Click near start handle (0.1 * 200 = 20px)
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 22 }));
    el.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 40 }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 40 }));
    expect(changes).toEqual([
      { h: { kind: "start" }, norm: 0.11 },
      { h: { kind: "start" }, norm: 0.2 },
    ]);

    // Click in middle between slice handles (e.g. 60px -> 0.30, well clear of 20/100/180)
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 60 }));
    expect(clicks).toEqual([0.3]);

    // Double-click near interior slice boundary (0.5 * 200 = 100px)
    el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 101 }));
    expect(resets).toEqual([{ kind: "slice", index: 1 }]);

    wire.dispose();
    const countBefore = changes.length;
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 20 }));
    expect(changes.length).toBe(countBefore);
  });

  it("extra handles: bottom-lane ones hit only low in the strip, so they can sit on a divider", () => {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 60, right: 200, bottom: 60 });
    const state = {
      start: 0,
      end: 1,
      slicePoints: [0, 0.5, 1],
      extraHandles: [
        { handle: { kind: "cueEnd", index: 0 }, norm: 0.5, lane: "bottom" },
        { handle: { kind: "mark", index: 0 }, norm: 0.25 },
      ],
    };
    const changes = [];
    const resets = [];
    wireWaveformHandles(el, { getState: () => state, onChange: (h) => changes.push(h), onReset: (h) => resets.push(h) });

    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 10 }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 100, clientY: 10 }));
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 55 }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 100, clientY: 55 }));
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 51, clientY: 10 }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 51, clientY: 10 }));
    expect(changes).toEqual([{ kind: "slice", index: 1 }, { kind: "cueEnd", index: 0 }, { kind: "mark", index: 0 }]);

    el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 100, clientY: 50 }));
    expect(resets).toEqual([{ kind: "cueEnd", index: 0 }]);
  });
});

describe("Break Slicer interactive trim & custom slice points", () => {
  let ctx;
  let slicer;
  let sources;

  beforeEach(async () => {
    ctx = makeCtxWithDuration(2);
    sources = spyBufferSources(ctx);
    slicer = new WebAudioSampleSlicer(ctx);
    await slicer.loadSample(TINY_WAV_URI, "Amen", "amen_loop_16.wav");
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("extracts 512-bin peak+RMS waveData while preserving activePeaks compatibility", () => {
    expect(slicer.activePeaks).toBeInstanceOf(Float32Array);
    expect(slicer.activePeaks).toHaveLength(512);
    expect(slicer.activeWaveData.peaks).toBe(slicer.activePeaks);
    expect(slicer.activeWaveData.rms).toHaveLength(512);
  });

  it("clamps trim window, scales originalBpm, and computes forward & reverse offsets from custom slicePoints", () => {
    slicer.slices = 4;
    slicer.bars = 1; // full 2s = 1 bar @ 120 BPM
    expect(slicer.originalBpm).toBeCloseTo(120, 3);

    // Trim to [0.25, 0.75] (half of the 2s loop = 1.0s representing 1 bar -> 240 BPM)
    slicer.setSliceBoundary(0, 0.25);
    slicer.setSliceBoundary(4, 0.75);
    expect(slicer.loopStart).toBeCloseTo(0.25, 5);
    expect(slicer.loopEnd).toBeCloseTo(0.75, 5);
    expect(slicer.originalBpm).toBeCloseTo(240, 2);

    // Move boundary 1 past boundary 2 -> clamped safely below boundary 2
    const b2 = slicer.slicePoints[2];
    slicer.setSliceBoundary(1, 0.99);
    expect(slicer.slicePoints[1]).toBeLessThan(b2);
    expect(slicer.slicePoints[1]).toBeCloseTo(b2 - 0.005, 5);

    // Explicitly position boundary 1 at 0.35 (so slice 0 = [0.25, 0.35] = 0.2s of 2s buf)
    slicer.setSliceBoundary(1, 0.35);
    slicer.tempoSync = false;
    slicer.gate = 1.0;

    // Forward slice 0: starts at 0.25 * 2 = 0.5s, stops at 1.0 + 0.2 + 0.005 = 1.205s
    slicer.trigger(48, null, 0.9, 1.0, { reverse: false });
    expect(sources[0].starts[0][1]).toBeCloseTo(0.5, 5);
    expect(sources[0].stops[0][0]).toBeCloseTo(1.205, 5);

    // Reverse slice 0: in 2s reverseBuffer, endSec = 0.35 * 2 = 0.7s -> offset = 2.0 - 0.7 = 1.3s
    slicer.trigger(48, null, 0.9, 2.0, { reverse: true });
    expect(sources[1].starts[0][1]).toBeCloseTo(1.3, 5);
    expect(sources[1].stops[0][0]).toBeCloseTo(2.205, 5);

    // Reset single boundary and full resetSlicePoints
    slicer.resetSliceBoundary(1);
    expect(slicer.slicePoints[1]).toBeCloseTo(0.375, 5);
    slicer.resetSlicePoints();
    expect(slicer.loopStart).toBe(0);
    expect(slicer.loopEnd).toBe(1);
    expect(slicer.slicePoints).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it("persists loopStart, loopEnd, and slicePoints in Controls JSON and resets cleanly via ↺ Trim", () => {
    const ctrl = document.createElement("wam-sample-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(slicer, ctx, { title: "Slicer", color: "#4f8" });

    slicer.slices = 4;
    ctrl._onSlicesChanged({ normalizeSteps: false });
    slicer.setSliceBoundary(0, 0.1);
    slicer.setSliceBoundary(4, 0.9);
    slicer.setSliceBoundary(2, 0.62);

    const saved = ctrl.toJSON();
    saved.fileData = TINY_WAV_URI;
    expect(saved.loopStart).toBeCloseTo(0.1, 5);
    expect(saved.loopEnd).toBeCloseTo(0.9, 5);
    expect(saved.slicePoints).toHaveLength(5);
    expect(saved.slicePoints[2]).toBeCloseTo(0.62, 5);

    const slicer2 = new WebAudioSampleSlicer(ctx);
    const ctrl2 = document.createElement("wam-sample-slicer-controls");
    document.body.appendChild(ctrl2);
    ctrl2.bind(slicer2, ctx, {});
    ctrl2.fromJSON(saved);

    expect(slicer2.slices).toBe(4);
    expect(slicer2.loopStart).toBeCloseTo(0.1, 5);
    expect(slicer2.loopEnd).toBeCloseTo(0.9, 5);
    expect(slicer2.slicePoints[2]).toBeCloseTo(0.62, 5);

    // Click ↺ Trim resets trim + custom slices on ctrl2
    const resetBtn = ctrl2.querySelector("[data-slicer-reset-slices]");
    expect(resetBtn).toBeTruthy();
    resetBtn.click();
    expect(slicer2.loopStart).toBe(0);
    expect(slicer2.loopEnd).toBe(1);
    expect(slicer2.slicePoints).toEqual([0, 0.25, 0.5, 0.75, 1]);

    // Legacy state without trim fields defaults cleanly to 0..1 even slices
    const legacy = { ...saved };
    delete legacy.loopStart;
    delete legacy.loopEnd;
    delete legacy.slicePoints;
    ctrl2.fromJSON(legacy);
    expect(slicer2.loopStart).toBe(0);
    expect(slicer2.loopEnd).toBe(1);
    expect(slicer2.slicePoints).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});

describe("Loop Player interactive trim window & waveform UI", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("extracts 512-bin waveData, scales effectiveOriginalBpm, trims loopStart/loopEnd & jump offsets", async () => {
    const ctx = makeCtxWithDuration(4);
    const sources = spyBufferSources(ctx);
    const looper = new WebAudioLoopPlayer(ctx);
    let bufferLoadedCount = 0;
    looper.addEventListener("buffer-loaded", () => { bufferLoadedCount++; });

    await looper.load("amen_loop_16.wav", 4, { sourceUrl: TINY_WAV_URI });
    expect(bufferLoadedCount).toBe(1);
    expect(looper.activeWaveData.peaks).toHaveLength(512);
    expect(looper.activeWaveData.rms).toHaveLength(512);
    // 4 bars in 4s = 240 BPM originalBpm
    expect(looper.effectiveOriginalBpm).toBeCloseTo(240, 2);

    // Trim to [0.25, 0.75] (1s..3s window, durSec=2s, span=0.5 -> effectiveOriginalBpm=480)
    looper.loopStart = 0.25;
    looper.loopEnd = 0.75;
    expect(looper.getWindowSec()).toEqual({ startSec: 1, endSec: 3, durSec: 2 });
    expect(looper.effectiveOriginalBpm).toBeCloseTo(480, 2);

    // Clamping guard (MIN_TRIM_SPAN = 0.02)
    looper.loopStart = 0.99;
    expect(looper.loopStart).toBeCloseTo(0.73, 5);
    looper.loopStart = 0.25;

    // Trigger at step 0 starts inside [1s, 3s] and sets BufferSource loop bounds
    looper.randomChance = 0;
    looper.reverseChance = 0;
    looper.trigger(0, 120, 1.0);
    expect(sources).toHaveLength(1);
    expect(sources[0].starts[0][1]).toBeCloseTo(1.0, 5);
    expect(sources[0].node.loop).toBe(true);
    expect(sources[0].node.loopStart).toBeCloseTo(1.0, 5);
    expect(sources[0].node.loopEnd).toBeCloseTo(3.0, 5);

    // Updating loopStart/loopEnd updates live source loop points immediately
    looper.loopStart = 0.5;
    expect(sources[0].node.loopStart).toBeCloseTo(2.0, 5);
    looper.loopStart = 0.25;

    // jumpToSegment maps within trimmed window [1s, 3s] (segment 1 of 2 -> 2.0s)
    looper.jumpToSegment(1, 2, 120, 2.0);
    expect(sources[1].starts[0][1]).toBeCloseTo(2.0, 5);

    // clearLoadedSample clears waveData and fires buffer-loaded
    looper.clearLoadedSample();
    expect(looper.activeWaveData).toBeNull();
    expect(bufferLoadedCount).toBe(2);
  });

  it("renders interactive waveform UI, persists loopStart/loopEnd in JSON, and resets via ↺ Trim", async () => {
    const ctx = makeCtxWithDuration(4);
    const looper = new WebAudioLoopPlayer(ctx);
    await looper.load("amen_loop_16.wav", 4, { sourceUrl: TINY_WAV_URI });

    const ctrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(looper, ctx, { title: "Loop", color: "#0cc" });

    expect(ctrl.querySelector(".wam-looper-wave-wrap")).toBeTruthy();
    expect(ctrl.querySelector(".wam-looper-trim-readout").textContent).toBe("0% – 100%");

    looper.loopStart = 0.2;
    looper.loopEnd = 0.8;
    ctrl._refreshWaveform();
    expect(ctrl.querySelector(".wam-looper-trim-readout").textContent).toBe("20% – 80%");

    const saved = ctrl.toJSON();
    expect(saved.loopStart).toBeCloseTo(0.2, 5);
    expect(saved.loopEnd).toBeCloseTo(0.8, 5);

    const looper2 = new WebAudioLoopPlayer(ctx);
    const ctrl2 = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(ctrl2);
    ctrl2.bind(looper2, ctx, {});
    ctrl2.fromJSON(saved);

    expect(looper2.loopStart).toBeCloseTo(0.2, 5);
    expect(looper2.loopEnd).toBeCloseTo(0.8, 5);
    expect(ctrl2.querySelector(".wam-looper-trim-readout").textContent).toBe("20% – 80%");

    ctrl2.querySelector("[data-looper-reset-trim]").click();
    expect(looper2.loopStart).toBe(0);
    expect(looper2.loopEnd).toBe(1);
    expect(ctrl2.querySelector(".wam-looper-trim-readout").textContent).toBe("0% – 100%");

    // Legacy save without trim fields defaults cleanly to 0..1
    const legacy = { ...saved };
    delete legacy.loopStart;
    delete legacy.loopEnd;
    ctrl2.fromJSON(legacy);
    expect(looper2.loopStart).toBe(0);
    expect(looper2.loopEnd).toBe(1);
  });
});
