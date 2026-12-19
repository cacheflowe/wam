import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanMediaName, pickLibraryName, libraryKeyFor } from "../vite-plugins/wam-media-store.js";
import { libraryFileName } from "../src/web-audio/global/media-library.js";
import { filterFolders } from "../src/web-audio/global/sample-folders.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioVideoSlicer from "../src/web-audio/instruments/video-slicer.js";
import { VideoFrameStore } from "../src/web-audio/global/video-clip.js";

describe("wam-media-store (dev library save)", () => {
  it("cleans file names to a safe video name", () => {
    expect(cleanMediaName("my clip.mp4")).toBe("my clip.mp4");
    expect(cleanMediaName("../../evil/x.MOV")).toBe("x.mov");
    expect(cleanMediaName('a<b>:"c|?*.webm')).toBe("abc.webm");
    expect(cleanMediaName("..mp4")).toBe(null);
    expect(cleanMediaName("notes.txt")).toBe(null);
    expect(cleanMediaName(null)).toBe(null);
    expect(libraryKeyFor("my clip.mp4")).toBe("_assets/video/my%20clip.mp4");
    expect(cleanMediaName("kick.WAV", "audio")).toBe("kick.wav");
    expect(cleanMediaName("kick.mp4", "audio")).toBe(null);
    expect(cleanMediaName("vox.m4a", "audio")).toBe(null); // the library doesn't list .m4a
    expect(libraryKeyFor("my kick.wav", "audio")).toBe("_assets/samples/dropped/my kick.wav"); // as the manifest lists it
  });

  it("names the saved file from the key, or the data type when the key has no usable extension", () => {
    expect(libraryFileName("kick.wav", "data:audio/wav;base64,AA", "audio")).toBe("kick.wav");
    expect(libraryFileName("embedded-sample", "data:audio/mpeg;base64,AA", "audio")).toBe("embedded-sample.mp3");
    expect(libraryFileName("vox.m4a", "data:audio/mp4;base64,AA", "audio")).toBe(null);
    expect(libraryFileName("clip", "data:video/webm;base64,AA", "video")).toBe("clip.webm");
  });

  it("offers the Dropped folder to loop instruments too", () => {
    const folders = [{ id: "01-kick", files: [] }, { id: "09-breaks", files: [] }, { id: "dropped", files: [] }];
    expect(filterFolders(folders, "loops").map((f) => f.id)).toEqual(["09-breaks", "dropped"]);
  });

  it("reuses a file with the same bytes and numbers a different one", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wam-media-"));
    try {
      const a = Buffer.from([1, 2, 3]);
      expect(await pickLibraryName(dir, "clip.mp4", a)).toEqual({ name: "clip.mp4", reused: false });
      await fs.writeFile(path.join(dir, "clip.mp4"), a);
      expect(await pickLibraryName(dir, "clip.mp4", a)).toEqual({ name: "clip.mp4", reused: true });
      const b = Buffer.from([9, 9]);
      expect(await pickLibraryName(dir, "clip.mp4", b)).toEqual({ name: "clip-2.mp4", reused: false });
      await fs.writeFile(path.join(dir, "clip-2.mp4"), b);
      expect(await pickLibraryName(dir, "clip.mp4", b)).toEqual({ name: "clip-2.mp4", reused: true });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("Video Slicer: TO LIBRARY", () => {
  const CLIP_URI = "data:video/mp4;base64,AAECAw==";
  const origFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = origFetch;
    document.body.innerHTML = "";
  });

  function fakeClip(ctx) {
    const frames = new VideoFrameStore();
    frames.width = 32;
    frames.height = 18;
    for (let i = 0; i < 30; i++) frames.add(i / 30, { i, width: 32, height: 18, close() {} });
    return { duration: 1, fps: 30, width: 32, height: 18, frames, audioBuffer: ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate) };
  }

  it("writes the embedded clip to the library and switches the track to it without decoding again", async () => {
    const ctx = new AudioContext();
    const slicer = new WebAudioVideoSlicer(ctx);
    slicer.decodeClip = vi.fn(async () => fakeClip(ctx));
    const ctrl = document.createElement("wam-video-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(slicer, ctx, {});
    await ctrl.loadEmbeddedSample("dropped.mp4", CLIP_URI);
    slicer.addCue(0.5);
    const cues = [...slicer.cues];
    const btn = ctrl.querySelector("[data-to-library]");
    expect(btn.hidden).toBe(false); // embedded clip on the dev server
    expect(ctrl.toJSON().fileData).toBe(CLIP_URI);

    let sent = null;
    globalThis.fetch = vi.fn(async (url, init) => {
      sent = { url, body: new Uint8Array(init.body) };
      return new Response(JSON.stringify({ ok: true, file: "_assets/video/dropped.mp4", folder: "video", name: "dropped.mp4", reused: false }));
    });
    const changed = vi.fn();
    document.body.addEventListener("wam-media-library-changed", changed);
    const saved = await ctrl.saveToLibrary();

    expect(sent.url).toBe("/__wam/media/video?name=dropped.mp4");
    expect([...sent.body]).toEqual([0, 1, 2, 3]);
    expect(saved).toEqual({ file: "_assets/video/dropped.mp4", folder: "video", name: "dropped.mp4", reused: false });
    expect(slicer.activeSampleKey).toBe("_assets/video/dropped.mp4");
    expect(slicer.decodeClip).toHaveBeenCalledTimes(1); // no second decode
    expect(slicer.frames?.count).toBe(30);
    expect(slicer.cues).toEqual(cues); // cues stay with the clip
    const json = ctrl.toJSON();
    expect(json.file).toBe("_assets/video/dropped.mp4");
    expect(json.fileData).toBeUndefined(); // no longer embedded
    expect(btn.hidden).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0][0].detail.name).toBe("dropped.mp4");

    // The library manifest arrives with the new file: the track stays on it, still without decoding.
    ctrl.setSampleFolders([{ id: "video", label: "Video", video: true, files: [{ label: "dropped", file: "_assets/video/dropped.mp4" }] }], "video");
    await Promise.resolve();
    expect(slicer.activeSampleKey).toBe("_assets/video/dropped.mp4");
    expect(ctrl.toJSON()).toMatchObject({ folder: "video", file: "_assets/video/dropped.mp4" });
    expect(slicer.decodeClip).toHaveBeenCalledTimes(1);
  });

  it("keeps the embedded clip and says why when the save fails", async () => {
    const ctx = new AudioContext();
    const slicer = new WebAudioVideoSlicer(ctx);
    slicer.decodeClip = vi.fn(async () => fakeClip(ctx));
    const ctrl = document.createElement("wam-video-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(slicer, ctx, {});
    await ctrl.loadEmbeddedSample("dropped.mp4", CLIP_URI);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: "disk full" }), { status: 500 }));
    expect(await ctrl.saveToLibrary()).toBe(null);
    expect(slicer.activeSampleKey).toBe("dropped.mp4");
    expect(ctrl.toJSON().fileData).toBe(CLIP_URI);
    expect(ctrl.querySelector("[data-to-library]").hidden).toBe(false);
  });
});

describe("TO LIBRARY on the audio sample instruments", () => {
  const WAV_URI = `data:audio/wav;base64,${btoa("RIFF")}`;
  const origFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = origFetch;
    document.body.innerHTML = "";
  });
  const respond = (name) =>
    vi.fn(async () => new Response(JSON.stringify({ ok: true, file: `_assets/samples/dropped/${name}`, folder: "dropped", name, reused: false })));

  for (const [label, tag, Inst] of [
    ["Sampler", "wam-sample-player-controls", WebAudioSamplePlayer],
    ["Loop Player", "wam-sample-looper-controls", WebAudioLoopPlayer],
  ]) {
    it(`${label}: saves a dropped file to _assets/samples/dropped and stops embedding it`, async () => {
      const ctx = new AudioContext();
      const ctrl = document.createElement(tag);
      document.body.appendChild(ctrl);
      ctrl.bind(new Inst(ctx), ctx, {});
      const btn = ctrl.querySelector("[data-to-library]");
      expect(btn).toBeTruthy();
      expect(btn.hidden).toBe(true); // nothing dropped yet
      await ctrl.loadEmbeddedSample("my-kick.wav", WAV_URI);
      expect(btn.hidden).toBe(false);
      expect(ctrl.toJSON().fileData).toBe(WAV_URI);

      globalThis.fetch = respond("my-kick.wav");
      const saved = await ctrl.saveToLibrary();
      expect(globalThis.fetch.mock.calls[0][0]).toBe("/__wam/media/audio?name=my-kick.wav");
      expect(saved.file).toBe("_assets/samples/dropped/my-kick.wav");
      const json = ctrl.toJSON();
      expect(json.file).toBe("_assets/samples/dropped/my-kick.wav");
      expect(json.fileData).toBeUndefined();
      expect(btn.hidden).toBe(true);
    });
  }
});
