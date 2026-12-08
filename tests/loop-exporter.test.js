import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Clock } from "../src/web-audio/global/clock.js";
import { StoreKeys } from "../src/web-audio/global/store-keys.js";
import {
  acquireStageVideoStream,
  buildExportUrl,
  computeLoopPlan,
  encodeWavFromChannels,
  pickVideoMimeType,
  runLoopExport,
  sanitizeFilename,
} from "../src/web-audio/global/loop-exporter.js";
import "../src/web-audio/ui/loop-exporter-modal.js";
import "../src/app/hud-visuals.js";
import "../src/app/playground.js";

describe("4-Bar A/V Loop Exporter", () => {
  const origHref = window.location.href;
  let origMediaRecorder;

  beforeEach(() => {
    localStorage.clear();
    origMediaRecorder = globalThis.MediaRecorder;
  });

  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    history.replaceState(null, "", origHref);
    if (origMediaRecorder === undefined) delete globalThis.MediaRecorder;
    else globalThis.MediaRecorder = origMediaRecorder;
  });

  it("computes bar/frame plans, picks MP4 before WebM, builds export URLs, and writes valid stereo WAV headers", async () => {
    const plan = computeLoopPlan({ bpm: 120, bars: 4, prerollBars: 1, sampleRate: 48000 });
    expect(plan.barSec).toBeCloseTo(2, 6);
    expect(plan.loopSec).toBeCloseTo(8, 6);
    expect(plan.prerollSec).toBeCloseTo(2, 6);
    expect(plan.totalFrames).toBe(384000);

    expect(pickVideoMimeType((t) => t.startsWith("video/mp4")).ext).toBe("mp4");
    expect(pickVideoMimeType((t) => t === "video/webm;codecs=vp9,opus")).toEqual({
      mimeType: "video/webm;codecs=vp9,opus",
      ext: "webm",
    });

    expect(buildExportUrl({ source: "hud", loopBars: 4, palette: "chroma", morph: "2bar" })).toBe(
      "?embed=1&export=1&loopBars=4&palette=chroma&morph=2bar#hud-visuals-app",
    );
    expect(buildExportUrl({ source: "3d", loopBars: 8, scene: "obsidian-core" })).toBe(
      "?embed=1&export=1&loopBars=8&scene=obsidian-core#visuals-app",
    );
    expect(sanitizeFilename(" Acid Dusk // Live! ")).toBe("acid-dusk-live");

    const left = new Float32Array([0, 0.5, -0.5, 2.0]);
    const right = new Float32Array([-2.0, -0.25, 0.25, 1.0]);
    const wav = encodeWavFromChannels([left, right], 48000);
    expect(wav.type).toBe("audio/wav");
    expect(wav.size).toBe(44 + 4 * 2 * 2);
    const view = new DataView(await wav.arrayBuffer());
    const ascii = (off, len) => String.fromCharCode(...new Uint8Array(view.buffer, off, len));
    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 4)).toBe("WAVE");
    expect(ascii(12, 4)).toBe("fmt ");
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(ascii(36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(16);
  });

  it("coordinates bar-exact preroll + 4-bar loop recording across Clock, MediaRecorder, and PcmLoopTap", async () => {
    globalThis.MediaRecorder = class FakeMR {
      static isTypeSupported(t) {
        return t === "video/mp4;codecs=avc1.42E01E,mp4a.40.2";
      }
    };

    const ctx = { sampleRate: 48000, currentTime: 0 };
    const clock = new Clock(ctx, { bpm: 120 });
    const armed = [];
    const phases = [];
    const recEvents = [];
    const fakeWav = new Blob([new Uint8Array(64)], { type: "audio/wav" });

    const fakeRecorder = {
      state: "inactive",
      mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      ondataavailable: null,
      onstop: null,
      start() {
        this.state = "recording";
        recEvents.push({ op: "start", t: ctx.currentTime });
      },
      stop() {
        this.state = "inactive";
        recEvents.push({ op: "stop", t: ctx.currentTime });
        this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType }) });
        this.onstop?.();
      },
    };

    const fakeTap = {
      init: vi.fn(async () => fakeTap),
      arm: vi.fn((startFrame, endFrame) => {
        armed.push({ startFrame, endFrame });
        return Promise.resolve({ wavBlob: fakeWav, frames: endFrame - startFrame, sampleRate: 48000 });
      }),
      dispose: vi.fn(),
    };

    const { promise } = runLoopExport({
      ctx,
      clock,
      audioNode: { fake: true },
      videoStream: { getVideoTracks: () => [{ kind: "video" }] },
      bars: 4,
      prerollBars: 1,
      onProgress: (p) => phases.push(p.phase),
      createMediaRecorder: () => fakeRecorder,
      createPcmTap: () => fakeTap,
    });

    // Wait for async tap.init()
    await Promise.resolve();

    // Step through 1 preroll bar (16 steps) + 4 recorded bars (64 steps) + closing downbeat (tick 80)
    const stepDur = clock.stepDurationSec();
    for (let tick = 0; tick <= 80; tick++) {
      ctx.currentTime = tick * stepDur;
      clock.advance(ctx.currentTime);
    }

    const res = await promise;
    expect(res.cancelled).toBe(false);
    expect(res.videoExt).toBe("mp4");
    expect(res.videoBlob.size).toBe(4);
    expect(res.wavBlob).toBe(fakeWav);
    // Preroll bar 0 = [0s, 2s); recorded loop = bars 1..4 = [2s, 10s) => [96000, 480000) frames
    expect(armed).toEqual([{ startFrame: 96000, endFrame: 480000 }]);
    expect(recEvents[0]).toMatchObject({ op: "start", t: 2 });
    expect(recEvents[1]).toMatchObject({ op: "stop", t: 10 });
    expect(phases).toContain("preroll");
    expect(phases).toContain("recording");
    expect(phases.at(-1)).toBe("finalizing");
  });

  it("uses zero-prompt canvas.captureStream for 3D Stage and Chrome Region Capture cropTo for Data HUD", async () => {
    const mockCanvasTrack = { stop: vi.fn() };
    const mockCanvasStream = { getTracks: () => [mockCanvasTrack], getVideoTracks: () => [mockCanvasTrack] };
    const mockCanvas = { captureStream: vi.fn(() => mockCanvasStream) };
    const fakeIframe3d = { contentDocument: { querySelector: () => mockCanvas } };
    const getDisplayMediaSpy = vi.fn();

    const r3d = await acquireStageVideoStream({
      source: "3d",
      iframe: fakeIframe3d,
      fps: 60,
      getDisplayMedia: getDisplayMediaSpy,
    });
    expect(r3d.method).toBe("canvas");
    expect(mockCanvas.captureStream).toHaveBeenCalledWith(60);
    expect(getDisplayMediaSpy).not.toHaveBeenCalled();
    r3d.cleanup();
    expect(mockCanvasTrack.stop).toHaveBeenCalled();

    const cropSpy = vi.fn(async () => {});
    const hudTrack = { cropTo: cropSpy, stop: vi.fn() };
    const hudStream = { getTracks: () => [hudTrack], getVideoTracks: () => [hudTrack] };
    const FakeCropTarget = { fromElement: vi.fn(async (el) => ({ el })) };
    const stageEl = document.createElement("div");

    const rhud = await acquireStageVideoStream({
      source: "hud",
      stageEl,
      fps: 60,
      getDisplayMedia: vi.fn(async () => hudStream),
      CropTargetClass: FakeCropTarget,
    });
    expect(rhud.method).toBe("crop-target");
    expect(FakeCropTarget.fromElement).toHaveBeenCalledWith(stageEl);
    expect(cropSpy).toHaveBeenCalledWith({ el: stageEl });
    rhud.cleanup();
    expect(hudTrack.stop).toHaveBeenCalled();
  });

  it("launches <wam-loop-exporter> from Playground Record drawer, toggles sources & aspects, and cleans up on close", () => {
    const pg = document.createElement("playground-app");
    document.body.appendChild(pg);

    // Button exists in Record drawer and survives _initAudio()
    const exportBtn = pg.querySelector("[data-open-loop-exporter]");
    expect(exportBtn).toBeTruthy();
    exportBtn.click();
    expect(pg.querySelector("[data-open-loop-exporter]")).toBe(exportBtn);

    const modal = pg.querySelector("wam-loop-exporter");
    expect(modal).toBeTruthy();
    expect(modal.hidden).toBe(false);
    const iframe = modal.querySelector("[data-exp-iframe]");
    expect(iframe.getAttribute("src")).toContain("export=1");
    expect(iframe.getAttribute("src")).toContain("loopBars=4");
    expect(iframe.getAttribute("src")).toContain("#hud-visuals-app");

    // Aspect preset updates lock ratio and switch to 3D Stage routes to #visuals-app
    modal.querySelector('[data-exp-aspect="1:1"]').click();
    expect(modal.querySelector('[data-exp-aspect="1:1"]').dataset.active).toBe("true");
    modal.querySelector('[data-exp-source="3d"]').click();
    expect(iframe.getAttribute("src")).toContain("#visuals-app");

    modal.close();
    expect(modal.hidden).toBe(true);
    expect(iframe.getAttribute("src")).toBe("about:blank");
    pg.remove();
  });

  it("hides HUD floating pill under export=1 and locks grid/subdivision waves periodically across loopBars", () => {
    history.replaceState(null, "", "?embed=1&export=1&loopBars=4#hud-visuals-app");
    const hud = document.createElement("hud-visuals-app");
    hud.autoSim = false;
    document.body.appendChild(hud);

    expect(hud._visualHud.hidden).toBe(true);

    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", active: true, audible: true, hasPattern: true },
      { slot: 2, id: 2, instrument: "acid", name: "Acid", active: true, audible: true, hasPattern: true },
    ]);

    hud.bus.clock.bar = 0;
    hud.bus.clock.beat = 0;
    hud.bus.clock.barPhase = 0.25;
    hud.tickFrame(0.016, 1000);
    const innerA0 = hud._tiles.get(1).el.style.getPropertyValue("--hud-inner-a");
    const cols0 = hud._grid.style.gridTemplateColumns;

    // Bar 4 wraps seamlessly back to the exact same phase & layout as Bar 0
    hud.bus.clock.bar = 4;
    hud.bus.clock.beat = 0;
    hud.bus.clock.barPhase = 0.25;
    hud.tickFrame(0.016, 9000);
    const innerA4 = hud._tiles.get(1).el.style.getPropertyValue("--hud-inner-a");
    const cols4 = hud._grid.style.gridTemplateColumns;

    expect(innerA4).toBe(innerA0);
    expect(cols4).toBe(cols0);
    hud.remove();
  });
});
