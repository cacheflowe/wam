import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import wamSongSamples, { resolveLocalSamplePath } from "../vite-plugins/wam-song-samples.js";
import { scanLocalSampleSets } from "../vite-plugins/wam-sample-library.js";
import "../src/web-audio/instruments/registry.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";

describe("wam-song-samples build plugin & external sample restore", () => {
  let root;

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

  it("rewrites song JSONs and emits only unique referenced local samples in generateBundle()", () => {
    const songAPath = path.join(root, "src", "data", "songs", "a.json");
    const songBPath = path.join(root, "src", "data", "songs", "b.json");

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
        instruments: [{ id: "breaks", state: { file: "_assets/samples/09-breaks/0032-break-FUNKYDRUM_loop_8_.wav" } }],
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

    // Local URLs rewritten to audio/song-samples/<hash8>-<name>, keeping _loop_8_ intact
    expect(outA.instruments[0].state.file).toMatch(/^audio\/song-samples\/[a-f0-9]{8}-0032-break-FUNKYDRUM_loop_8_\.wav$/);
    expect(outA.instruments[1].state.file).toMatch(/^audio\/song-samples\/[a-f0-9]{8}-Futura_fleep\.wav$/);
    // Committed public file & missing file left unchanged (missing file warned)
    expect(outA.instruments[2].state.file).toBe("audio/samples/kicks/B.DRUM_14.wav");
    expect(outA.instruments[3].state.file).toBe("/__wam/samples/05-fx/DoesNotExist.wav");
    expect(warnings).toHaveLength(1);
    // Shared reference across Song A and Song B gets identical path and deduplicated asset emission
    expect(outB.instruments[0].state.file).toBe(outA.instruments[0].state.file);

    plugin.generateBundle.call(ctx);
    expect(emitted).toHaveLength(2);
    expect(emitted.map((e) => e.fileName)).toEqual([
      outA.instruments[0].state.file,
      outA.instruments[1].state.file,
    ]);
  });

  it("restores external audio/song-samples/ URLs on SamplePlayer and SampleLooper controls", () => {
    const ctx = new AudioContext();

    // SamplePlayer restores an external bundled sample URL not in its fallback category
    const sp = new WebAudioSamplePlayer(ctx);
    const spCtrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(spCtrl);
    spCtrl.bind(sp, ctx, {
      categories: [{ id: "01-kick", label: "Kick", melodic: false, files: [{ label: "K1", file: "audio/samples/kicks/K1.wav" }] }],
    });
    const bundledOneShot = "audio/song-samples/abcd1234-Futura_fleep.wav";
    spCtrl.fromJSON({ category: "05-fx", file: bundledOneShot });
    expect(spCtrl._fileSelect.value).toBe(bundledOneShot);
    expect(sp.activeSampleKey).toBe(bundledOneShot);

    // SampleLooper restores a bundled loop URL and still parses _loop_8_ BPM detection
    const lp = new WebAudioLoopPlayer(ctx);
    const lpCtrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(lpCtrl);
    lpCtrl.bind(lp, ctx, { files: [{ label: "Funky", file: "audio/samples/breaks/funky.wav" }] });
    const bundledLoop = "audio/song-samples/deadbeef-0032-break-FUNKYDRUM_loop_8_.wav";
    lpCtrl.fromJSON({ file: bundledLoop, speedMode: "__auto__" });
    expect(lpCtrl._fileSelect.value).toBe(bundledLoop);
    expect(lp.detectedLoopSteps).toBe(8);
  });
});
