import { describe, it, expect, vi, afterEach } from "vitest";
import {
  micConstraints,
  openMic,
  nextBarTime,
  captureLatency,
  barsSeconds,
  takeName,
  joinChunks,
  MicRecorder,
  MAX_TAKE_SECONDS,
} from "../src/web-audio/global/mic-recorder.js";
import "../src/web-audio/ui/mic-recorder.js";
import { takeOutputName } from "../src/web-audio/ui/media-editor.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioSampleSlicer from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioVideoSlicer from "../src/web-audio/instruments/video-slicer.js";

/** A capture node stand-in: records port messages; `emit` plays the worklet's replies. */
function fakeNode() {
  const node = {
    sent: [],
    connect: vi.fn(),
    disconnect: vi.fn(),
    port: { onmessage: null, postMessage: (m) => node.sent.push(m) },
    emit: (data) => node.port.onmessage?.({ data }),
  };
  return node;
}

function fakeStream() {
  const track = { stop: vi.fn(), label: "Test Mic", getSettings: () => ({ deviceId: "mic-1", latency: 0.01 }) };
  return { getAudioTracks: () => [track], getTracks: () => [track], track };
}

/** A plain buffer (100 Hz keeps numbers readable). */
function buf(seconds, sampleRate = 100) {
  const length = Math.round(seconds * sampleRate);
  const data = [new Float32Array(length).fill(0.5)];
  return { numberOfChannels: 1, length, sampleRate, duration: seconds, getChannelData: () => data[0] };
}

describe("mic recording (headless)", () => {
  it("asks for Voice (cleanup on) or Raw (all off), with an ideal device", () => {
    const voice = micConstraints({ mode: "voice" }).audio;
    expect(voice).toMatchObject({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
    const raw = micConstraints({ mode: "raw", deviceId: "abc" }).audio;
    expect(raw).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: { ideal: "abc" } });
  });

  it("finds the next bar line on the song clock", () => {
    // Tick at step 4 (beat 2) of a bar, at 1.0 s, 0.125 s per step (120 BPM).
    const cur = { step: 4, time: 1, dur: 0.125 };
    expect(nextBarTime(cur, 0.9)).toBeCloseTo(2.5); // 12 steps later
    expect(nextBarTime(cur, 2.6)).toBeCloseTo(4.5); // that one's gone: the one after
    expect(nextBarTime(cur, 0.9, { extraBars: 1 })).toBeCloseTo(4.5); // count-in bar
    expect(nextBarTime({ step: 0, time: 3, dur: 0.125 }, 2.9)).toBeCloseTo(3); // a downbeat tick itself
    expect(nextBarTime(null, 0)).toBe(null);
    expect(barsSeconds(4, 120)).toBe(8);
  });

  it("latency = output + input + nudge", () => {
    expect(captureLatency({ outputLatency: 0.02 }, { inputLatency: 0.01 }, 5)).toBeCloseTo(0.035);
    expect(captureLatency({ baseLatency: 0.01 }, null, 0)).toBeCloseTo(0.01);
  });

  it("names takes, tagging bar takes with their beats", () => {
    const d = new Date(2026, 11, 20, 9, 5, 7);
    expect(takeName(d)).toBe("rec-090507.wav");
    expect(takeName(d, { beats: 16 })).toBe("rec-090507-loop-16.wav");
    // On APPLY: the tag follows the trimmed length when it's whole beats.
    expect(takeOutputName("rec-090507-loop-16.wav", 4, 120)).toBe("rec-090507-loop-8.wav");
    expect(takeOutputName("rec-090507-loop-16.wav", 3.3, 120)).toBe("rec-090507.wav");
    expect(takeOutputName("rec-090507.wav", 2.005, 120)).toBe("rec-090507-loop-4.wav");
  });

  it("joins captured chunks into one buffer", () => {
    const b = joinChunks([[new Float32Array([1, 2])], [new Float32Array([3])]], 100);
    expect(b.length).toBe(3);
    expect([...b.getChannelData(0)]).toEqual([1, 2, 3]);
    expect(b.numberOfChannels).toBe(1);
  });

  it("explains a blocked mic", async () => {
    const ctx = new AudioContext();
    const err = Object.assign(new Error("no"), { name: "NotAllowedError" });
    await expect(openMic(ctx, { getUserMedia: async () => Promise.reject(err) })).rejects.toThrow(/blocked/);
  });

  it("MicRecorder: captures from the shifted start frame, ends at its length, resolves the take", async () => {
    const ctx = new AudioContext();
    const node = fakeNode();
    const mic = await openMic(ctx, { getUserMedia: async () => fakeStream() });
    expect(mic.inputLatency).toBe(0.01);
    const rec = new MicRecorder(ctx, mic, { createNode: () => node });
    await rec.init();
    const levels = [];
    rec.addEventListener("level", (e) => levels.push(e.detail.peak));
    const done = rec.start({ atTime: 2, latency: 0.05, length: 1 });
    const sr = ctx.sampleRate;
    expect(node.sent[0]).toEqual({ cmd: "start", startFrame: Math.round(2.05 * sr), endFrame: Math.round(2.05 * sr) + sr });
    node.emit({ type: "level", peak: 0.4 });
    node.emit({ type: "chunk", channels: [new Float32Array(sr / 2)] });
    node.emit({ type: "chunk", channels: [new Float32Array(sr / 2)] });
    node.emit({ type: "done", frames: sr });
    const take = await done;
    expect(take.seconds).toBeCloseTo(1);
    expect(take.buffer.length).toBe(sr);
    expect(levels).toEqual([0.4]);

    // Free takes are capped.
    rec.start({});
    expect(node.sent.at(-1).endFrame - node.sent.at(-1).startFrame).toBe(MAX_TAKE_SECONDS * sr);
    rec.cancel();
    expect(node.sent.at(-1)).toEqual({ cmd: "cancel" });
    rec.dispose();
    mic.close();
    expect(mic.stream.track.stop).toHaveBeenCalled();
  });
});

describe("<wam-mic-recorder>", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.removeItem("wam.micRecorder");
    undoHistory.clear?.();
  });

  function mount({ clock = null } = {}) {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSamplePlayer(ctx), ctx, {});
    if (clock) ctrl.clock = clock;
    const node = fakeNode();
    const rec = document.createElement("wam-mic-recorder");
    rec.getUserMedia = async () => fakeStream();
    rec.createCaptureNode = () => node;
    rec.listDevices = async () => [{ deviceId: "mic-1", label: "Test Mic" }];
    document.body.appendChild(rec);
    rec.bind(ctrl);
    const takes = [];
    rec.addEventListener("wam-take-recorded", (e) => takes.push(e.detail));
    return { ctx, ctrl, rec, node, takes };
  }

  it("Free: REC opens the mic and records until STOP; the take goes out as an event", async () => {
    const { ctrl, rec, node, takes } = mount();
    rec.setSettings({ length: "free" });
    await rec.toggle();
    expect(rec.state).toBe("recording");
    expect(rec.querySelector("[data-mr-rec]").textContent).toContain("STOP");
    expect(node.sent[0].cmd).toBe("start");
    rec.toggle();
    expect(node.sent.at(-1)).toEqual({ cmd: "stop" });
    node.emit({ type: "chunk", channels: [new Float32Array(4800)] });
    node.emit({ type: "done", frames: 4800 });
    await new Promise((r) => setTimeout(r, 0));
    expect(rec.state).toBe("idle");
    expect(takes.length).toBe(1);
    expect(takes[0].ctrl).toBe(ctrl);
    expect(takes[0]).toMatchObject({ aligned: false, beats: null });
    expect(takes[0].name).toMatch(/^rec-\d{6}\.wav$/);
    expect(rec.querySelector("[data-mr-device]").options.length).toBe(2); // default + the mic
  });

  it("Bars: starts on the next bar line after a count-in, latency-shifted, for exactly N bars", async () => {
    const clock = { running: true, bpm: 120, current: { step: 4, time: 1, dur: 0.125 }, onTick: () => () => {} };
    const { ctx, rec, node, takes } = mount({ clock });
    ctx.outputLatency = 0.02;
    rec.setSettings({ length: "4", countIn: true, nudgeMs: 0 });
    await rec.record();
    const sr = ctx.sampleRate;
    const start = node.sent.find((m) => m.cmd === "start");
    // Next bar 2.5 s + one count-in bar (2 s) = 4.5 s; + 20 ms output + 10 ms input latency.
    expect(start.startFrame).toBe(Math.round(4.53 * sr));
    expect(start.endFrame - start.startFrame).toBe(8 * sr); // 4 bars at 120 BPM
    node.emit({ type: "chunk", channels: [new Float32Array(8 * sr)] });
    node.emit({ type: "done", frames: 8 * sr });
    await new Promise((r) => setTimeout(r, 0));
    expect(takes[0]).toMatchObject({ aligned: true, beats: 16 });
    expect(takes[0].name).toMatch(/-loop-16\.wav$/);
  });

  it("Bars with the song stopped: starts it, then waits for its first tick", async () => {
    let tickCb = null;
    const clock = { running: false, bpm: 120, current: null, onTick: (cb) => ((tickCb = cb), () => (tickCb = null)) };
    const { rec, node } = mount({ clock });
    rec.setSettings({ length: "1", countIn: false });
    rec.startTransport = vi.fn(() => {
      clock.running = true;
      setTimeout(() => {
        clock.current = { step: 0, time: 0.2, dur: 0.125 };
        tickCb?.(clock.current);
      }, 0);
    });
    await rec.record();
    expect(rec.startTransport).toHaveBeenCalled();
    expect(node.sent.find((m) => m.cmd === "start")).toBeTruthy();
    rec.stop(); // before the bar: cancels
    expect(rec.state).toBe("idle");
  });

  it("remembers its settings and closes the mic on unbind", async () => {
    const { rec } = mount();
    rec.setSettings({ mode: "raw", length: "2" });
    expect(JSON.parse(localStorage.getItem("wam.micRecorder"))).toMatchObject({ mode: "raw", length: "2" });
    await rec.arm();
    const mic = rec._mic;
    rec.bind(null);
    expect(mic.stream.track.stop).toHaveBeenCalled();
    expect(rec._mic).toBe(null);
  });
});

describe("REC buttons and takes in the editor", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    undoHistory.clear?.();
  });

  for (const [label, tag, Inst] of [
    ["Sampler", "wam-sample-player-controls", WebAudioSamplePlayer],
    ["Break Slicer", "wam-sample-slicer-controls", WebAudioSampleSlicer],
    ["Loop Player", "wam-sample-looper-controls", WebAudioLoopPlayer],
  ]) {
    it(`${label}: REC asks to open the recorder`, () => {
      const ctx = new AudioContext();
      const ctrl = document.createElement(tag);
      document.body.appendChild(ctrl);
      ctrl.bind(new Inst(ctx), ctx, {});
      const onRec = vi.fn();
      document.body.addEventListener("wam-record-media", onRec);
      ctrl.querySelector("[data-record-media]").click();
      expect(onRec.mock.calls[0][0].detail.ctrl).toBe(ctrl);
      document.body.removeEventListener("wam-record-media", onRec);
    });
  }

  it("the Video Slicer has no REC", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-video-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioVideoSlicer(ctx), ctx, {});
    expect(ctrl.querySelector("[data-record-media]")).toBeNull();
  });

  async function editorOnSampler() {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSamplePlayer(ctx), ctx, {});
    const ORIGINAL = `data:audio/wav;base64,${btoa("RIFF-original")}`;
    await ctrl.loadEmbeddedSample("kick.wav", ORIGINAL);
    ctrl.getEditableSample = async () => ({ key: "kick.wav", name: "kick.wav", buffer: buf(0.5) });
    const editor = document.createElement("wam-media-editor");
    document.body.appendChild(editor);
    await editor.bind(ctrl);
    return { ctx, ctrl, editor, ORIGINAL };
  }

  it("a take is a draft: APPLY loads it untouched (tagged with its beats), undo brings the old sample back", async () => {
    const { ctrl, editor, ORIGINAL } = await editorOnSampler();
    editor.editTake({ name: "rec-090507-loop-16.wav", buffer: buf(8), aligned: true, beats: 16 });
    expect(editor.hasTake).toBe(true);
    expect(editor.querySelector("[data-me-apply]").disabled).toBe(false); // no edits needed
    expect(editor.querySelector("[data-me-discard]").hidden).toBe(false);
    expect(editor.querySelector("[data-me-grid-snap]").classList.contains("wam-wave-active")).toBe(true); // bar takes snap

    // A track change doesn't throw the take away.
    ctrl._emitChange();
    await Promise.resolve();
    expect(editor.hasTake).toBe(true);

    editor.setEdits({ end: 4 }); // 2 bars at 120
    expect(await editor.apply()).toBe(true);
    expect(ctrl.toJSON().file).toBe("rec-090507-loop-8.wav");
    expect(editor.hasTake).toBe(false);
    undoHistory.undo();
    await Promise.resolve();
    expect(ctrl.toJSON().fileData).toBe(ORIGINAL);
  });

  it("DISCARD drops the take and shows the track's sample again", async () => {
    const { editor } = await editorOnSampler();
    editor.editTake({ name: "rec-1.wav", buffer: buf(2) });
    editor.discardTake();
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.hasTake).toBe(false);
    expect(editor.sample.name).toBe("kick.wav");
  });

  it("SNAP: bar takes snap both ends to 1/16 notes from the first sample; free takes snap the end from the start", async () => {
    const { editor } = await editorOnSampler();
    editor.editTake({ name: "rec.wav", buffer: buf(8), aligned: true, beats: 16 });
    // 120 BPM: 1/16 = 0.125 s
    expect(editor._snapTime(1.06, "start")).toBeCloseTo(1.0);
    expect(editor._snapTime(2.2, "end")).toBeCloseTo(2.25);
    editor.editTake({ name: "rec.wav", buffer: buf(8) });
    expect(editor._snap).toBe(false);
    editor.querySelector("[data-me-grid-snap]").click();
    editor.setEdits({ start: 0.33 });
    expect(editor._snapTime(0.4, "start")).toBe(0.4); // a free take's start sets the grid
    expect(editor._snapTime(1.0, "end")).toBeCloseTo(0.33 + 0.625);
  });

  it("WITH SONG: while the song plays, the preview starts on the next bar (bar takes keep their place)", async () => {
    const { ctrl, editor } = await editorOnSampler();
    ctrl.clock = { running: true, bpm: 120, current: { step: 8, time: 1, dur: 0.125 } };
    const ctx = ctrl._instrument.ctx;
    expect(editor._previewStartTime(ctx)).toBeCloseTo(2); // 8 steps on
    editor.editTake({ name: "rec.wav", buffer: buf(8), aligned: true, beats: 16 });
    editor.setEdits({ start: 2.5 }); // half a bar plus a beat into bar 2
    expect(editor._previewStartTime(ctx)).toBeCloseTo(2.5); // next bar + 0.5 s into it
    editor.querySelector("[data-me-with-song]").click();
    expect(editor._previewStartTime(ctx)).toBe(0);
    ctrl.clock.running = false;
  });
});
