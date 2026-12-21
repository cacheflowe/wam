import { describe, it, expect, vi, afterEach } from "vitest";
import WebAudioVideoSlicer, { WebAudioVideoSlicerControls, isVideoFile } from "../src/web-audio/instruments/video-slicer.js";
import { SLICER_BASE_MIDI } from "../src/web-audio/instruments/sample-slicer.js";
import { VideoFrameStore } from "../src/web-audio/global/video-clip.js";
import { instrumentDef, controlsOptions, INSTRUMENTS } from "../src/web-audio/instruments/registry.js";
import { filterFolders } from "../src/web-audio/global/sample-folders.js";
import "../src/web-audio/ui/video-surface.js";

const CLIP_URI = "data:video/mp4;base64,AAAAAA==";
const FPS = 30;

/** A fake decode result: `seconds` of audio + frames whose images are tagged with their index. */
function fakeClip(ctx, seconds = 2, { audio = true } = {}) {
  const frames = new VideoFrameStore();
  frames.width = 32;
  frames.height = 18;
  const n = Math.round(seconds * FPS);
  for (let i = 0; i < n; i++) frames.add(i / FPS, { i, width: 32, height: 18, close: vi.fn() });
  return {
    duration: seconds,
    fps: FPS,
    width: 32,
    height: 18,
    frames,
    audioBuffer: audio ? ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate) : null,
    videoCodec: "avc",
    audioCodec: audio ? "aac" : null,
  };
}

async function makeSlicer(seconds = 2, opts) {
  const ctx = new AudioContext();
  const slicer = new WebAudioVideoSlicer(ctx);
  slicer.decodeClip = vi.fn(async () => fakeClip(ctx, seconds, opts));
  await slicer.registerExternalSample("clip.mp4", "Clip", CLIP_URI);
  return { ctx, slicer };
}

describe("WebAudioVideoSlicer", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("loads a clip into an audio buffer + frames and plays slices like the Break Slicer", async () => {
    const { slicer } = await makeSlicer(2);
    expect(slicer.decodeClip).toHaveBeenCalledTimes(1);
    expect(slicer.clipDuration).toBeCloseTo(2);
    expect(slicer.frames.count).toBe(60);
    expect(slicer.clipInfo).toMatchObject({ fps: 30, hasAudio: true });
    expect(slicer.slices).toBe(16);
    expect(slicer.clipStatus.level).toBe("ok");
  });

  it("the picture follows the playing slice (forward, reversed, held)", async () => {
    const { slicer } = await makeSlicer(2);
    slicer.tempoSync = false;
    // Before anything plays: the first piece's first frame.
    expect(slicer.currentFrame(0).i).toBe(0);

    slicer.triggerSlice(4, null, 0.9, 1.0, { reverse: false }); // slice 4 of 16 = 0.5 s
    expect(slicer.currentFrame(1.0).i).toBe(15);
    expect(slicer.currentFrame(1.1).i).toBe(18); // 0.6 s
    expect(slicer.currentFrame(5).i).toBe(18); // held at the slice end (0.625 s)

    slicer.triggerSlice(0, null, 0.9, 6.0, { reverse: true }); // plays 0.125 → 0
    expect(slicer.currentFrame(6.0).i).toBe(3);
    expect(slicer.currentFrame(6.1).i).toBe(0);
  });

  it("reports decode progress, and the panel's picture shows it as text and a bar", async () => {
    const ctx = new AudioContext();
    const slicer = new WebAudioVideoSlicer(ctx);
    const ctrl = document.createElement("wam-video-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(slicer, ctx, {});
    const seen = [];
    slicer.addEventListener("clip-status", (e) => seen.push(e.detail));
    let barMidway = null;
    slicer.decodeClip = vi.fn(async (_bytes, _ctx, { onProgress }) => {
      for (const t of [0, 0.5, 0.51, 1, 2]) onProgress({ stage: "video", done: t, total: 2 });
      barMidway = ctrl.videoSurface.progress;
      onProgress({ stage: "audio", done: 2, total: 2 });
      return fakeClip(ctx, 2);
    });
    await slicer.registerExternalSample("clip.mp4", "Clip", CLIP_URI);
    const messages = seen.filter((s) => s.level === "loading").map((s) => s.message);
    expect(messages).toEqual(["Decoding clip…", "Decoding clip… 0%", "Decoding clip… 22%", "Decoding clip… 45%", "Decoding clip… 90%", "Decoding clip… 100%"]);
    expect(barMidway).toBeCloseTo(0.9, 5);
    expect(seen.at(-1).level).toBe("ok");
    expect(ctrl.videoSurface.progress).toBe(null); // bar hidden once loaded
  });

  it("refuses clips over the hard length limit and reports why", async () => {
    const ctx = new AudioContext();
    const slicer = new WebAudioVideoSlicer(ctx);
    const clip = fakeClip(ctx, 31);
    slicer.decodeClip = async () => clip;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const key = await slicer.registerExternalSample("long.mp4", "Long", CLIP_URI);
    expect(key).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(slicer.clipStatus.level).toBe("error");
    expect(slicer.clipStatus.message).toMatch(/too big/i);
    expect(clip.frames.count).toBe(0); // frames released
  });

  it("warns (but loads) a clip without audio, with a silent buffer to slice", async () => {
    const { slicer } = await makeSlicer(2, { audio: false });
    expect(slicer.clipDuration).toBeCloseTo(2);
    expect(slicer.clipStatus.level).toBe("warn");
    expect(slicer.clipStatus.message).toMatch(/no audio/i);
  });

  it("keeps only the active clip's frames", async () => {
    const { ctx, slicer } = await makeSlicer(2);
    const first = slicer.frames;
    slicer.decodeClip = async () => fakeClip(ctx, 1);
    await slicer.registerExternalSample("other.mp4", "Other", CLIP_URI);
    expect(slicer.clipDuration).toBeCloseTo(1);
    expect(first.count).toBe(0);
    expect(slicer._samples.size).toBe(1);
  });

  describe("cue mode", () => {
    it("starts from the current slices, then pieces follow the cues", async () => {
      const { slicer } = await makeSlicer(2);
      slicer.slices = 4;
      slicer.cueMode = true;
      expect(slicer.cues).toEqual([0, 0.5, 1, 1.5]);
      expect(slicer.pieceCount).toBe(4);

      slicer.cues = [0, 0.3, 1.2];
      expect(slicer.pieceCount).toBe(3);
      expect(slicer.slices).toBe(4); // the slice-mode setting is untouched
      expect(slicer.slicePoints).toEqual([0, 0.15, 0.6, 1]);
      expect(slicer.midiToSlice(SLICER_BASE_MIDI + 2)).toBe(2);
      expect(slicer.noteRange).toEqual([SLICER_BASE_MIDI, SLICER_BASE_MIDI + 2]);

      const events = [];
      slicer.addEventListener("slice-trigger", (e) => events.push(e.detail));
      slicer.triggerSlice(1, null, 0.9, 1, { reverse: false });
      expect(events[0].offset).toBeCloseTo(0.3);
    });

    it("adds, moves and removes cues; the end handle trims", async () => {
      const { slicer } = await makeSlicer(2);
      slicer.cueMode = true;
      slicer.cues = [0, 1];
      expect(slicer.addCue(0.5)).toBe(1);
      expect(slicer.cues).toEqual([0, 0.5, 1]);
      slicer.setSliceBoundary(1, 0.4); // piece 1's cue → 0.8 s
      expect(slicer.cues).toEqual([0, 0.8, 1]);
      slicer.setSliceBoundary(1, 0.9); // clamped below the next cue
      expect(slicer.cues[1]).toBeLessThan(1);
      slicer.setSliceBoundary(3, 0.75); // end handle
      expect(slicer.loopEnd).toBeCloseTo(0.75);
      slicer.resetSliceBoundary(1); // double-click a cue removes it
      expect(slicer.cues.length).toBe(2);
      slicer.resetSliceBoundary(slicer.pieceCount); // double-click the end resets the trim
      expect(slicer.loopEnd).toBe(1);
    });

    it("keeps cues hidden past the trim end and brings them back", async () => {
      const { slicer } = await makeSlicer(2);
      slicer.cueMode = true;
      slicer.cues = [0, 0.5, 1.8];
      slicer.loopEnd = 0.8;
      expect(slicer.pieceCount).toBe(2);
      slicer.removeCue(1);
      slicer.loopEnd = 1;
      expect(slicer.cues).toEqual([0, 1.8]);
    });

    it("cues belong to their clip; a cue on top of another isn't added", async () => {
      const { ctx, slicer } = await makeSlicer(2);
      slicer.cueMode = true;
      slicer.cues = [0, 1];
      expect(slicer.addCue(1.004)).toBe(1);
      expect(slicer.cues).toEqual([0, 1]);
      slicer.decodeClip = async () => fakeClip(ctx, 1);
      await slicer.registerExternalSample("other.mp4", "Other", CLIP_URI);
      expect(slicer.cues).toEqual(slicer.slicePoints.slice(0, -1).map((p) => p * 1)); // re-seeded from slices
      expect(slicer.cues.length).toBe(16);
    });

    describe("own-length cues", () => {
      async function ownLength() {
        const { slicer } = await makeSlicer(4);
        slicer.tempoSync = false; // natural speed: rate 1
        slicer.bpm = 120; // 1 beat = 0.5 s
        slicer.choke = false;
        slicer.cueMode = true;
        slicer.cues = [0, 1, 1.2];
        return slicer;
      }

      it("is off by default: pieces play to the next cue", async () => {
        const slicer = await ownLength();
        expect(slicer.cueOwnLength).toBe(false);
        expect(slicer.cueBeats).toBe(1);
        expect(slicer.getSliceBounds(1).endSec).toBeCloseTo(1.2);
      });

      it("each cue plays for its beats, leaving gaps or overlapping the next cue", async () => {
        const slicer = await ownLength();
        slicer.cueOwnLength = true;
        expect(slicer.getSliceBounds(0).endSec).toBeCloseTo(0.5); // gap before the cue at 1 s
        expect(slicer.getSliceBounds(1).endSec).toBeCloseTo(1.5); // runs past the cue at 1.2 s
        slicer.cueBeats = 4;
        expect(slicer.getSliceBounds(2).endSec).toBeCloseTo(3.2);
        slicer.cueBeats = 16; // capped at the clip end
        expect(slicer.getSliceBounds(2).endSec).toBeCloseTo(4);

        const events = [];
        slicer.addEventListener("slice-trigger", (e) => events.push(e.detail));
        slicer.cueBeats = 1;
        slicer.triggerSlice(1, null, 0.9, 1, { reverse: false });
        expect(events[0].offset).toBeCloseTo(1);
        expect(events[0].duration).toBeCloseTo(0.5);
        slicer.triggerSlice(1, null, 0.9, 2, { reverse: true }); // plays 1.5 → 1
        expect(events[1].offset).toBeCloseTo(1.5);
      });

      it("lengths are in beats: they follow the tempo and the fit-to-bars rate", async () => {
        const slicer = await ownLength();
        slicer.cueOwnLength = true;
        slicer.bpm = 60;
        expect(slicer.getSliceBounds(0).durSec).toBeCloseTo(1);
        slicer.tempoSync = true; // the cue span (0 → 4 s) is fitted to bars: rate changes the clip seconds
        const rate = slicer.playbackRate;
        expect(slicer.getSliceBounds(0).durSec).toBeCloseTo(Math.min(4, rate));
      });

      it("per-cue lengths: set from a dragged end, snapped to 1/4 beat, kept when the cue moves", async () => {
        const slicer = await ownLength();
        slicer.cueOwnLength = true;
        slicer.setCueEnd(1, 1.9 / 4); // 0.9 s = 1.8 beats → 1.75
        expect(slicer.cueLengthBeats(1)).toBe(1.75);
        expect(slicer.hasOwnCueLength(1)).toBe(true);
        expect(slicer.cueLengthBeats(0)).toBe(1); // others keep Cue Len
        expect(slicer.cueLengths).toEqual([null, 1.75, null]);

        slicer.setSliceBoundary(1, 0.2); // move the cue to 0.8 s
        expect(slicer.cues).toEqual([0, 0.8, 1.2]);
        expect(slicer.cueLengthBeats(1)).toBe(1.75);

        slicer.setCueLength(1, null); // double-click: back to Cue Len
        expect(slicer.hasOwnCueLength(1)).toBe(false);
        expect(slicer.cueLengths).toBe(null);

        slicer.setCueLength(2, 2);
        slicer.removeCue(2);
        expect(slicer.cueLengths).toBe(null); // removed with its cue
      });
    });

    it("leaves slice-mode settings alone", async () => {
      const { slicer } = await makeSlicer(2);
      slicer.slices = 8;
      slicer.cueMode = true;
      slicer.cues = [0, 1];
      slicer.cueMode = false;
      expect(slicer.slices).toBe(8);
      expect(slicer.slicePoints.length).toBe(9);
    });
  });

  describe("Controls", () => {
    async function mount() {
      const { ctx, slicer } = await makeSlicer(2);
      const ctrl = document.createElement("wam-video-slicer-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(slicer, ctx, { color: "#f6c" });
      return { ctx, slicer, ctrl };
    }

    it("puts a video surface bound to the instrument in the panel", async () => {
      const { slicer, ctrl } = await mount();
      const surface = ctrl.querySelector("wam-video-surface");
      expect(surface).toBe(ctrl.videoSurface);
      expect(surface.instrument).toBe(slicer);
      expect(ctrl.querySelector(".wam-section .wam-title").textContent).toBe("Clip");
    });

    it("round-trips cues, cue mode and the slice-mode slice count", async () => {
      const { ctx, slicer, ctrl } = await mount();
      await ctrl.loadEmbeddedSample("clip.mp4", CLIP_URI);
      slicer.slices = 8;
      ctrl.addCue(0.5); // switches to cue mode, seeded from the 8 slices
      expect(slicer.cueMode).toBe(true);
      expect(slicer.cues).toContain(0.5);
      const saved = ctrl.toJSON();
      expect(saved.params.cueMode).toBe(true);
      expect(saved.params.slices).toBe(8);
      expect(saved.cues).toEqual(slicer.cues);
      expect(saved.fileData).toBe(CLIP_URI);

      const slicer2 = new WebAudioVideoSlicer(ctx);
      slicer2.decodeClip = async () => fakeClip(ctx, 2);
      const ctrl2 = document.createElement("wam-video-slicer-controls");
      document.body.appendChild(ctrl2);
      ctrl2.bind(slicer2, ctx, {});
      ctrl2.fromJSON(saved);
      await slicer2.ensureSampleLoaded(slicer2.activeSampleKey);
      expect(slicer2.cueMode).toBe(true);
      expect(slicer2.cues).toEqual(slicer.cues);
      expect(slicer2.pieceCount).toBe(slicer.cues.length);
      expect(ctrl2.querySelectorAll(".wam-slicer-pad").length).toBe(slicer.cues.length); // rebuilt once the clip decoded
      slicer2.cueMode = false;
      expect(slicer2.slices).toBe(8);
    });

    it("own-length cues: Cue Len / Own Len knobs, end handles in the bottom lane, lengths saved", async () => {
      const { ctx, slicer, ctrl } = await mount();
      await ctrl.loadEmbeddedSample("clip.mp4", CLIP_URI);
      slicer.tempoSync = false;
      slicer.bpm = 120;
      slicer.cueMode = true;
      slicer.cues = [0, 1];
      expect(ctrl._extraWaveHandles()).toBe(null); // only with Own Len on
      ctrl._onSliderInput("cueOwnLength", true);
      expect(slicer.cueOwnLength).toBe(true);
      const handles = ctrl._extraWaveHandles();
      expect(handles.map((h) => h.handle)).toEqual([{ kind: "cueEnd", index: 0 }, { kind: "cueEnd", index: 1 }]);
      expect(handles[0]).toMatchObject({ lane: "bottom" });
      expect(handles[0].norm).toBeCloseTo(0.25); // 1 beat = 0.5 s of 2 s

      ctrl._onExtraWaveHandle({ kind: "cueEnd", index: 1 }, 1); // drag to the clip end: 1 s = 2 beats
      expect(slicer.cueLengthBeats(1)).toBe(2);

      const saved = ctrl.toJSON();
      expect(saved.params.cueOwnLength).toBe(true);
      expect(saved.cueLengths).toEqual([null, 2]);

      const slicer2 = new WebAudioVideoSlicer(ctx);
      slicer2.decodeClip = async () => fakeClip(ctx, 2);
      const ctrl2 = document.createElement("wam-video-slicer-controls");
      document.body.appendChild(ctrl2);
      ctrl2.bind(slicer2, ctx, {});
      ctrl2.fromJSON(saved);
      await slicer2.ensureSampleLoaded(slicer2.activeSampleKey);
      expect(slicer2.ownLengthActive).toBe(true);
      expect(slicer2.cueLengthBeats(1)).toBe(2);

      ctrl._onExtraWaveHandle({ kind: "cueEnd", index: 1 }, null); // double-click resets
      expect(slicer.hasOwnCueLength(1)).toBe(false);
    });

    it("pads read C1… in cue mode", async () => {
      const { ctrl } = await mount();
      ctrl.addCue(0.5);
      const pads = [...ctrl.querySelectorAll(".wam-slicer-pad")];
      expect(pads.length).toBe(ctrl.sliceCount);
      expect(pads[0].textContent).toBe("C1");
    });

    it("step note labels say C for cues", async () => {
      const { slicer, ctrl } = await mount();
      expect(ctrl.formatStepNote(SLICER_BASE_MIDI + 1)).toBe("S02");
      slicer.cueMode = true;
      expect(ctrl.formatStepNote(SLICER_BASE_MIDI + 1)).toBe("C02");
    });

    describe("loading a clip", () => {
      const videoFile = (name = "clip.mp4") => new File([new Uint8Array(16)], name, { type: "video/mp4" });
      const dropEvent = (type, files) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        e.dataTransfer = { files, types: ["Files"], items: files.map(() => ({ kind: "file" })), dropEffect: "none" };
        return e;
      };

      it("has a LOAD button whose file picker loads the chosen clip", async () => {
        const { ctrl } = await mount();
        const btn = ctrl.querySelector("[data-video-load]");
        const input = ctrl.querySelector("[data-video-file-input]");
        expect(btn).toBeTruthy();
        expect(input.accept).toContain("video/*");
        const click = vi.spyOn(input, "click").mockImplementation(() => {});
        btn.click();
        expect(click).toHaveBeenCalled();
        const load = vi.spyOn(ctrl, "loadDroppedClip").mockResolvedValue(true);
        const file = videoFile();
        Object.defineProperty(input, "files", { value: [file] });
        input.dispatchEvent(new Event("change"));
        expect(load).toHaveBeenCalledWith(file);
      });

      it("takes a video dropped anywhere on the panel, and ignores other files", async () => {
        const { ctrl } = await mount();
        const load = vi.spyOn(ctrl, "loadDroppedClip").mockResolvedValue(true);
        const header = ctrl.firstElementChild;
        const over = dropEvent("dragover", [videoFile()]);
        header.dispatchEvent(over);
        expect(over.defaultPrevented).toBe(true);
        expect(ctrl.hasAttribute("data-drop-hover")).toBe(true);

        header.dispatchEvent(dropEvent("drop", [new File(["x"], "notes.txt", { type: "text/plain" })]));
        expect(load).not.toHaveBeenCalled();
        const file = videoFile("dropped.webm");
        header.dispatchEvent(dropEvent("drop", [file]));
        expect(load).toHaveBeenCalledWith(file);
        expect(ctrl.hasAttribute("data-drop-hover")).toBe(false);
      });
    });
  });
});

describe("<wam-video-surface>", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("keeps its binding when moved and several surfaces can show one instrument", () => {
    const frame = { width: 4, height: 3 };
    const inst = { currentFrame: vi.fn(() => frame) };
    const a = document.createElement("wam-video-surface").bind(inst);
    const b = document.createElement("wam-video-surface").bind(inst);
    const home = document.createElement("div");
    const stage = document.createElement("div");
    document.body.append(home, stage);
    home.append(a);
    stage.append(b);
    stage.append(a); // move
    expect(a.instrument).toBe(inst);
    a.draw();
    b.draw();
    expect(inst.currentFrame).toHaveBeenCalledTimes(2);
    expect(a._lastImage).toBe(frame);
    expect(b._lastImage).toBe(frame);
  });

  it("shows a message without an instrument", () => {
    const s = document.createElement("wam-video-surface");
    document.body.append(s);
    expect(s.querySelector(".wam-video-surface-msg").textContent).toBe("No video");
    s.message = "Decoding clip…";
    expect(s.querySelector(".wam-video-surface-msg").textContent).toBe("Decoding clip…");
  });
});

describe("video folders & registry", () => {
  const FOLDERS = [
    { id: "09-breaks", files: [] },
    { id: "01-kick", files: [] },
    { id: "video", video: true, files: [] },
  ];

  it("only the Video Slicer offers video folders", () => {
    expect(filterFolders(FOLDERS, "video").map((f) => f.id)).toEqual(["video"]);
    expect(filterFolders(FOLDERS, "all").map((f) => f.id)).toEqual(["09-breaks", "01-kick"]);
    expect(filterFolders(FOLDERS, "loops").map((f) => f.id)).toEqual(["09-breaks"]);
    expect(filterFolders([FOLDERS[1], FOLDERS[2]], "loops").map((f) => f.id)).toEqual(["01-kick"]);
  });

  it("is registered as a sequenced slicer with video folders", () => {
    const def = instrumentDef("video-slicer");
    expect(def.Instrument).toBe(WebAudioVideoSlicer);
    expect(def.controlsTag).toBe("wam-video-slicer-controls");
    expect(WebAudioVideoSlicer.PATTERN_ROLE).toBe("slicer");
    expect(controlsOptions(def, { folders: FOLDERS }).folders.map((f) => f.id)).toEqual(["video"]);
    expect(INSTRUMENTS.find((d) => d.id === "video-slicer").guide?.summary).toMatch(/picture/);
    expect(customElements.get("wam-video-slicer-controls")).toBe(WebAudioVideoSlicerControls);
  });

  it("recognizes video files", () => {
    expect(isVideoFile({ name: "a.MOV" })).toBe(true);
    expect(isVideoFile({ name: "x", type: "video/webm" })).toBe(true);
    expect(isVideoFile({ name: "a.wav", type: "audio/wav" })).toBe(false);
  });
});
