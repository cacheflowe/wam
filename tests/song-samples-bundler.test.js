import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import wamSongSamples, {
  resolveLocalSamplePath,
  embedLocalSongSamples,
} from "../vite-plugins/wam-song-samples.js";
import { scanLocalSampleSets } from "../vite-plugins/wam-sample-library.js";
import { decodeDataUri, loadSample } from "../src/web-audio/global/sample-utils.js";
import "../src/web-audio/instruments/registry.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";

describe("wam-song-samples base64 embedding & external sample restore", () => {
  let root;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "wam-song-samples-"));
    fs.mkdirSync(path.join(root, "src", "data", "songs"), { recursive: true });
    fs.mkdirSync(path.join(root, "_assets", "samples", "09-breaks"), { recursive: true });
    fs.mkdirSync(path.join(root, "samples2", "05-fx"), { recursive: true });

    fs.writeFileSync(
      path.join(root, "_assets", "samples", "09-breaks", "0032-break-FUNKYDRUM_loop_8_.wav"),
      Buffer.from("RIFF-break-8"),
    );
    fs.writeFileSync(
      path.join(root, "samples2", "05-fx", "Futura_fleep.wav"),
      Buffer.from("RIFF-fleep"),
    );
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    fs.rmSync(root, { recursive: true, force: true });
    document.body.innerHTML = "";
  });

  it("resolves /__wam/samples, samples2/, and _assets URLs safely (with cross-dir fallback) while rejecting traversal", () => {
    const samplesDir = path.join(root, "samples2");
    expect(resolveLocalSamplePath("/__wam/samples/05-fx/Futura_fleep.wav", { rootDir: root, samplesDir })).toBe(
      path.join(samplesDir, "05-fx", "Futura_fleep.wav"),
    );
    expect(resolveLocalSamplePath("samples2/05-fx/Futura_fleep.wav", { rootDir: root, samplesDir })).toBe(
      path.join(samplesDir, "05-fx", "Futura_fleep.wav"),
    );
    // Cross-directory fallback: _assets/samples reference falls back to samples2/ if only present there
    expect(resolveLocalSamplePath("_assets/samples/05-fx/Futura_fleep.wav", { rootDir: root, samplesDir })).toBe(
      path.join(samplesDir, "05-fx", "Futura_fleep.wav"),
    );
    expect(
      resolveLocalSamplePath("_assets/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav", {
        rootDir: root,
        samplesDir,
      }),
    ).toBe(path.join(root, "_assets", "samples", "09-breaks", "0032-break-FUNKYDRUM_loop_8_.wav"));

    expect(resolveLocalSamplePath("audio/samples/kicks/B.DRUM_14.wav", { rootDir: root, samplesDir })).toBeNull();
    expect(resolveLocalSamplePath("data:audio/wav;base64,AAA", { rootDir: root, samplesDir })).toBeNull();
    expect(resolveLocalSamplePath("/__wam/samples/../secret.wav", { rootDir: root, samplesDir })).toBe("INVALID");
    expect(resolveLocalSamplePath("samples2/../../secret.wav", { rootDir: root, samplesDir })).toBe("INVALID");
    expect(resolveLocalSamplePath("_assets/samples/../../secret.wav", { rootDir: root, samplesDir })).toBe("INVALID");
  });

  it("merges samples2/ and _assets/samples/ in scanLocalSampleSets() for Loop Players & Samplers", async () => {
    const samples2 = path.join(root, "samples2");
    fs.mkdirSync(path.join(samples2, "09-breaks"), { recursive: true });
    fs.writeFileSync(path.join(samples2, "09-breaks", "Amen_2026_loop_8_.wav"), Buffer.from("RIFF-amen"));
    // Duplicate filename in samples2/ is deduplicated rather than listed twice
    fs.writeFileSync(path.join(samples2, "09-breaks", "0032-break-FUNKYDRUM_loop_8_.wav"), Buffer.from("RIFF-break-8"));

    const res = await scanLocalSampleSets(root, samples2);
    expect(res.available).toBe(true);
    expect(res.sets.breaks.map((f) => f.file)).toEqual([
      "/__wam/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav",
      "/__wam/samples/09-breaks/Amen_2026_loop_8_.wav",
    ]);
  });

  it("embeds local samples inline as base64 fileData and emits zero loose audio assets", () => {
    const songAPath = path.join(root, "src", "data", "songs", "a.json");
    const songBPath = path.join(root, "src", "data", "songs", "b.json");
    const alreadyEmbedded = `data:audio/wav;base64,${Buffer.from("RIFF-pre-embedded").toString("base64")}`;

    fs.writeFileSync(
      songAPath,
      JSON.stringify({
        songName: "A",
        instruments: [
          { id: "breaks", state: { file: "_assets/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav" } },
          { id: "sampler", state: { file: "/__wam/samples/05-fx/Futura_fleep.wav" } },
          { id: "kicks", state: { file: "audio/samples/kicks/B.DRUM_14.wav" } },
          { id: "sampler", state: { file: "/__wam/samples/05-fx/DoesNotExist.wav" } },
        ],
      }),
    );
    fs.writeFileSync(
      songBPath,
      JSON.stringify({
        songName: "B",
        instruments: [
          {
            id: "breaks",
            state: {
              file: "_assets/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav",
              fileData: alreadyEmbedded,
            },
          },
        ],
      }),
    );

    const warnings = [];
    const emitted = [];
    const plugin = wamSongSamples({
      songsDir: "src/data/songs",
      samplesDir: path.join(root, "samples2"),
    });
    plugin.configResolved({ root });

    const ctx = {
      warn: (msg) => warnings.push(msg),
      emitFile: (asset) => emitted.push(asset),
    };

    const outA = JSON.parse(plugin.load.call(ctx, songAPath.replace(/\\/g, "/")));
    const outB = JSON.parse(plugin.load.call(ctx, `${songBPath.replace(/\\/g, "/")}?import`));

    // Original readable `file` paths remain intact while `fileData` holds base64 audio
    expect(outA.instruments[0].state.file).toBe("_assets/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav");
    expect(outA.instruments[0].state.fileData).toBe(
      `data:audio/wav;base64,${Buffer.from("RIFF-break-8").toString("base64")}`,
    );
    expect(outA.instruments[1].state.file).toBe("/__wam/samples/05-fx/Futura_fleep.wav");
    expect(outA.instruments[1].state.fileData).toBe(
      `data:audio/wav;base64,${Buffer.from("RIFF-fleep").toString("base64")}`,
    );

    // Committed public file & missing file have no fileData injected (missing file warned)
    expect(outA.instruments[2].state.file).toBe("audio/samples/kicks/B.DRUM_14.wav");
    expect(outA.instruments[2].state.fileData).toBeUndefined();
    expect(outA.instruments[3].state.file).toBe("/__wam/samples/05-fx/DoesNotExist.wav");
    expect(outA.instruments[3].state.fileData).toBeUndefined();
    expect(warnings).toHaveLength(1);

    // Pre-embedded fileData is preserved untouched
    expect(outB.instruments[0].state.fileData).toBe(alreadyEmbedded);

    // Remote CI check: pre-embedded song works with zero disk lookups or warnings even without local sample dirs
    const ciWarnings = [];
    const remoteRes = embedLocalSongSamples(outB, {
      rootDir: path.join(root, "nonexistent-ci-root"),
      samplesDir: path.join(root, "nonexistent-samples2"),
      onMissing: (p) => ciWarnings.push(p),
      onInvalid: (u) => ciWarnings.push(u),
    });
    expect(remoteRes.changed).toBe(false);
    expect(remoteRes.song.instruments[0].state.fileData).toBe(alreadyEmbedded);
    expect(ciWarnings).toEqual([]);

    // No loose .wav files are emitted into dist/
    plugin.generateBundle.call(ctx);
    expect(emitted).toHaveLength(0);
  });

  it("decodes base64 data URIs directly in loadSample() without calling fetch", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("fetch should not be called for data URIs");
    });
    globalThis.fetch = fetchSpy;

    const payload = Buffer.from("RIFF-inline-wav");
    const dataUri = `data:audio/wav;base64,${payload.toString("base64")}`;
    const ab = decodeDataUri(dataUri);
    expect(Buffer.from(ab).toString()).toBe("RIFF-inline-wav");

    const ctx = new AudioContext();
    const decoded = await loadSample(ctx, dataUri);
    expect(decoded).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("restores and round-trips embedded fileData on SamplePlayer and SampleLooper controls", async () => {
    const fetchSpy = vi.fn(async () => ({
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    globalThis.fetch = fetchSpy;
    const ctx = new AudioContext();

    const oneShotData = `data:audio/wav;base64,${Buffer.from("RIFF-fleep").toString("base64")}`;
    const oneShotFile = "/__wam/samples/05-fx/Futura_fleep.wav";

    // SamplePlayer restores file + fileData, survives async category population, and drops fileData on switch
    const sp = new WebAudioSamplePlayer(ctx);
    const spCtrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(spCtrl);
    spCtrl.bind(sp, ctx, {
      categories: [{ id: "01-kick", label: "Kick", melodic: false, files: [{ label: "K1", file: "audio/samples/kicks/K1.wav" }] }],
    });
    spCtrl.fromJSON({ category: "05-fx", file: oneShotFile, fileData: oneShotData });
    await Promise.resolve();
    expect(spCtrl._fileSelect.value).toBe(oneShotFile);
    expect(sp.activeSampleKey).toBe(oneShotFile);
    expect(sp.loaded).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalledWith(oneShotFile);

    spCtrl.setSampleCategories([
      { id: "01-kick", label: "Kick", melodic: false, files: [{ label: "K1", file: "audio/samples/kicks/K1.wav" }] },
      { id: "05-fx", label: "FX", melodic: false, files: [{ label: "Futura fleep", file: oneShotFile }] },
    ]);
    await Promise.resolve();
    const spSaved = spCtrl.toJSON();
    expect(spSaved.file).toBe(oneShotFile);
    expect(spSaved.fileData).toBe(oneShotData);

    // Switching to another sample without fileData does not leak old fileData
    spCtrl._categorySelect.value = "01-kick";
    spCtrl._categorySelect.dispatchEvent(new Event("change"));
    expect(spCtrl.toJSON().fileData).toBeUndefined();

    // SampleLooper restores file + fileData, parses _loop_8_ BPM detection without fetching file URL, and survives the folder library arriving
    const fetchCallsBeforeLoop = fetchSpy.mock.calls.length;
    const loopData = `data:audio/wav;base64,${Buffer.from("RIFF-break-8").toString("base64")}`;
    const loopFile = "_assets/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav";
    const lp = new WebAudioLoopPlayer(ctx);
    const lpCtrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(lpCtrl);
    lpCtrl.bind(lp, ctx, { files: [{ label: "Funky", file: "audio/samples/breaks/funky.wav" }] });
    lpCtrl.fromJSON({ file: loopFile, fileData: loopData, speedMode: "__auto__" });
    await new Promise((r) => setTimeout(r, 10));

    expect(lpCtrl._fileSelect.value).toBe(loopFile);
    expect(lp.detectedLoopSteps).toBe(8);
    expect(lp.loaded).toBe(true);
    expect(fetchSpy.mock.calls.length).toBe(fetchCallsBeforeLoop);

    lpCtrl.setSampleFolders([
      { id: "09-breaks", label: "Breaks", files: [
        { label: "0032 break FUNKYDRUM loop 8", file: "/__wam/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav" },
      ] },
    ]);
    const lpSaved = lpCtrl.toJSON();
    expect(lpSaved.file).toBe("/__wam/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav");
    expect(lpSaved.fileData).toBe(loopData);

    // External authoring case: file omitted, only fileData provided
    const lpBare = new WebAudioLoopPlayer(ctx);
    const lpBareCtrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(lpBareCtrl);
    lpBareCtrl.bind(lpBare, ctx, { files: [{ label: "Funky", file: "audio/samples/breaks/funky.wav" }] });
    lpBareCtrl.fromJSON({ fileData: loopData, speedMode: "manual", speedMultiplier: 1 });
    await new Promise((r) => setTimeout(r, 10));
    expect(lpBare.loaded).toBe(true);
    expect(lpBareCtrl.toJSON().fileData).toBe(loopData);
  });
});
