import { describe, it, expect, vi, afterEach } from "vitest";
import {
  defaultEdits,
  isNoop,
  renderEdits,
  encodeWav,
  wavDataUri,
  editedName,
  outputSeconds,
  peakOf,
} from "../src/web-audio/global/media-edit.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";
import "../src/web-audio/ui/media-editor.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioSampleSlicer from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioVideoSlicer from "../src/web-audio/instruments/video-slicer.js";

/** A plain buffer (rate 100 Hz keeps the numbers readable) filled by `fn(i, c)`. */
function buf(length, fn = () => 0.5, channels = 2, sampleRate = 100) {
  const data = Array.from({ length: channels }, (_, c) => Float32Array.from({ length }, (_, i) => fn(i, c)));
  return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c] };
}

describe("media-edit (headless)", () => {
  it("default edits change nothing", () => {
    const src = buf(200, (i) => i / 200);
    const e = defaultEdits(src.duration);
    expect(isNoop(e, src.duration)).toBe(true);
    const out = renderEdits(src, e);
    expect(out.length).toBe(200);
    expect([...out.getChannelData(1)]).toEqual([...src.getChannelData(1)]);
  });

  it("trims to start / end", () => {
    const src = buf(200, (i) => i);
    const out = renderEdits(src, { ...defaultEdits(2), start: 0.5, end: 1.0 });
    expect(out.length).toBe(50);
    expect(out.getChannelData(0)[0]).toBe(50);
    expect(out.getChannelData(0)[49]).toBe(99);
  });

  it("fits to N beats: pads with silence or crops", () => {
    const src = buf(100, () => 0.5); // 1 s
    // 120 BPM: 4 beats = 2 s → padded
    const padded = renderEdits(src, { ...defaultEdits(1), fitBeats: 4 }, { bpm: 120 });
    expect(padded.length).toBe(200);
    expect(padded.getChannelData(0)[99]).toBe(0.5);
    expect(padded.getChannelData(0)[150]).toBe(0);
    // 1 beat = 0.5 s → cropped
    const cropped = renderEdits(src, { ...defaultEdits(1), fitBeats: 1 }, { bpm: 120 });
    expect(cropped.length).toBe(50);
    expect(outputSeconds({ ...defaultEdits(1), fitBeats: 1 }, 120)).toBe(0.5);
  });

  it("fades in and out from / to silence", () => {
    const src = buf(100, () => 1);
    const out = renderEdits(src, { ...defaultEdits(1), fadeIn: 0.2, fadeOut: 0.2 });
    const d = out.getChannelData(0);
    expect(d[0]).toBe(0);
    expect(d[10]).toBeGreaterThan(0);
    expect(d[10]).toBeLessThan(1);
    expect(d[50]).toBe(1);
    expect(d[99]).toBe(0);
  });

  it("normalizes the peak to -1 dB, then applies gain", () => {
    const src = buf(100, (i) => (i === 10 ? -0.25 : 0.1));
    const out = renderEdits(src, { ...defaultEdits(1), normalize: true });
    expect(peakOf(out)).toBeCloseTo(Math.pow(10, -1 / 20), 5);
    const louder = renderEdits(src, { ...defaultEdits(1), gainDb: 6 });
    expect(peakOf(louder)).toBeCloseTo(0.25 * Math.pow(10, 6 / 20), 5);
  });

  it("reverses", () => {
    const src = buf(4, (i) => i, 1);
    expect([...renderEdits(src, { ...defaultEdits(0.04), reverse: true }).getChannelData(0)]).toEqual([3, 2, 1, 0]);
  });

  it("encodes 16-bit PCM WAV", () => {
    const src = buf(10, (i) => (i % 2 ? 1 : -1), 2, 8000);
    const view = new DataView(encodeWav(src));
    const str = (o, n) => String.fromCharCode(...new Uint8Array(view.buffer, o, n));
    expect(str(0, 4)).toBe("RIFF");
    expect(str(8, 4)).toBe("WAVE");
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(10 * 2 * 2);
    expect(view.getInt16(44, true)).toBe(-32768);
    expect(view.getInt16(48, true)).toBe(32767);
    expect(wavDataUri(src).startsWith("data:audio/wav;base64,UklGR")).toBe(true);
  });

  it("names edits so the track always reloads, and tags fitted loops", () => {
    expect(editedName("_assets/samples/01-kick/kick.wav")).toBe("kick-edit.wav");
    expect(editedName("kick-edit.wav")).toBe("kick-edit-2.wav");
    expect(editedName("kick-edit-2.wav")).toBe("kick-edit-3.wav");
    expect(editedName("amen-loop-16.wav", { fitBeats: 8 })).toBe("amen-loop-8-edit.wav");
    expect(editedName("break.mp3", { fitBeats: 4 })).toBe("break-loop-4-edit.wav");
  });
});

describe("<wam-media-editor> on the sample instruments", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    undoHistory.clear?.();
  });

  for (const [label, tag, Inst] of [
    ["Sampler", "wam-sample-player-controls", WebAudioSamplePlayer],
    ["Break Slicer", "wam-sample-slicer-controls", WebAudioSampleSlicer],
    ["Loop Player", "wam-sample-looper-controls", WebAudioLoopPlayer],
  ]) {
    it(`${label}: EDIT asks to open the editor, APPLY loads the edit and undo puts the original back`, async () => {
      const ctx = new AudioContext();
      const ctrl = document.createElement(tag);
      document.body.appendChild(ctrl);
      ctrl.bind(new Inst(ctx), ctx, {});

      const btn = ctrl.querySelector("[data-edit-media]");
      expect(btn).toBeTruthy();
      const onEdit = vi.fn();
      document.body.addEventListener("wam-edit-media", onEdit);
      btn.click();
      expect(onEdit.mock.calls[0][0].detail.ctrl).toBe(ctrl);

      const ORIGINAL = `data:audio/wav;base64,${btoa("RIFF-original")}`;
      await ctrl.loadEmbeddedSample("my-loop.wav", ORIGINAL);
      // Real decoding is mocked: give the editor a known buffer for the loaded key.
      const src = buf(200, () => 0.5);
      ctrl.getEditableSample = async () => ({ key: "my-loop.wav", name: "my-loop.wav", buffer: src });

      const editor = document.createElement("wam-media-editor");
      document.body.appendChild(editor);
      await editor.bind(ctrl);
      expect(editor.sample.name).toBe("my-loop.wav");
      expect(editor.querySelector("[data-me-apply]").disabled).toBe(true);
      editor.setEdits({ start: 0.5, end: 1.5, reverse: true });
      expect(editor.querySelector("[data-me-apply]").disabled).toBe(false);

      expect(await editor.apply()).toBe(true);
      const json = ctrl.toJSON();
      expect(json.file).toBe("my-loop-edit.wav");
      expect(json.fileData.startsWith("data:audio/wav;base64,")).toBe(true);

      undoHistory.undo();
      await Promise.resolve();
      const back = ctrl.toJSON();
      expect(back.file).toBe("my-loop.wav");
      expect(back.fileData).toBe(ORIGINAL);
    });
  }

  it("the Video Slicer has no EDIT (it would drop the picture)", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-video-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioVideoSlicer(ctx), ctx, {});
    expect(ctrl.querySelector("[data-edit-media]")).toBeNull();
  });

  it("shows an empty state when the track has no sample", async () => {
    const editor = document.createElement("wam-media-editor");
    document.body.appendChild(editor);
    await editor.bind({ getEditableSample: async () => null, addEventListener() {}, removeEventListener() {} });
    expect(editor.querySelector(".wam-me-empty").hidden).toBe(false);
    expect(await editor.apply()).toBe(false);
  });
});

describe("<wam-drawer> panels without a tab", () => {
  it("opens a tab-less panel from code and retitles it", async () => {
    await import("../src/web-audio/ui/drawer.js");
    const drawer = document.createElement("wam-drawer");
    drawer.setAttribute("tabs", "");
    document.body.appendChild(drawer);
    const el = document.createElement("div");
    drawer.addPanel("edit", el, "Edit Sample", { tab: false });
    expect(drawer.querySelector('[data-drawer-tab="edit"]')).toBeNull();
    drawer.open("edit");
    drawer.setTitle("edit", "Edit Sample: Kick");
    expect(drawer.openId).toBe("edit");
    expect(el.hidden).toBe(false);
    expect(drawer.querySelector(".wam-drawer-title").textContent).toBe("Edit Sample: Kick");
    drawer.remove();
  });
});
