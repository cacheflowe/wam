import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  categoryLabelFromDir,
  sampleLabelFromFilename,
  scanSampleCategories,
  scanSampleLibrary,
} from "../vite-plugins/wam-sample-library.js";
import WebAudioSamplePlayer, { WebAudioSamplePlayerControls } from "../src/web-audio/instruments/sample-player.js";
import { INSTRUMENTS, instrumentDef, controlsOptions } from "../src/web-audio/instruments/registry.js";

describe("wam-sample-library manifest scanner", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "wam-samples-test-"));
  });

  afterEach(async () => {
    if (tmpDir) await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("formats numbered category folder names and sample filenames cleanly", () => {
    expect(categoryLabelFromDir("01-kick")).toBe("Kick");
    expect(categoryLabelFromDir("05-fx")).toBe("FX");
    expect(categoryLabelFromDir("06-bass")).toBe("Bass");
    expect(sampleLabelFromFilename("Big_Res_Acid_C1_01.wav")).toBe("Big Res Acid C1 01");
  });

  it("returns available: false when directory does not exist", async () => {
    const res = await scanSampleCategories(path.join(tmpDir, "missing-folder"));
    expect(res).toEqual({ available: false, categories: [] });
  });

  it("scans numbered folders, preserves special characters in URLs, and flags melodic categories", async () => {
    await fsp.mkdir(path.join(tmpDir, "01-kick"));
    await fsp.mkdir(path.join(tmpDir, "06-bass"));
    await fsp.writeFile(path.join(tmpDir, "01-kick", "B.DRUM_14.wav"), "RIFF");
    await fsp.writeFile(path.join(tmpDir, "01-kick", "BOOOOM!.wav"), "RIFF");
    await fsp.writeFile(path.join(tmpDir, "06-bass", "DF-TOC-Bass_Lead-63-D#.wav"), "RIFF");
    await fsp.writeFile(path.join(tmpDir, "06-bass", "HOST's_Bass_(E).wav"), "RIFF");

    const res = await scanSampleCategories(tmpDir);
    expect(res.available).toBe(true);
    expect(res.categories.map((c) => ({ id: c.id, label: c.label, melodic: c.melodic }))).toEqual([
      { id: "01-kick", label: "Kick", melodic: false },
      { id: "06-bass", label: "Bass", melodic: true },
    ]);
    // '#' must be percent-encoded so fetch() doesn't treat it as URL fragment
    expect(res.categories[1].files[0].file).toContain("%23");
    expect(res.categories[0].files.length).toBe(2);
  });

  it("encodes #, ?, % in local _assets/samples URLs while preserving spaces", async () => {
    const localRoot = path.join(tmpDir, "project");
    const localBass = path.join(localRoot, "_assets", "samples", "06-bass");
    await fsp.mkdir(localBass, { recursive: true });
    await fsp.writeFile(path.join(localBass, "My Bass D#.wav"), "RIFF");

    const res = await scanSampleLibrary(path.join(tmpDir, "missing-samples2"), localRoot);
    const file = res.folders.find((f) => f.id === "06-bass")?.files[0]?.file;
    expect(file).toBe("_assets/samples/06-bass/My Bass D%23.wav");
  });
});

describe("WebAudioSamplePlayer lazy categories & controls", () => {
  let ctx;
  let fetchCount;
  const origFetch = globalThis.fetch;

  const CATEGORIES = [
    {
      id: "01-kick",
      label: "Kick",
      melodic: false,
      files: [
        { label: "B.DRUM 14", file: "/__wam/samples/01-kick/B.DRUM_14.wav" },
        { label: "Kick 2", file: "/__wam/samples/01-kick/Kick_2.wav" },
        { label: "Kick 3", file: "/__wam/samples/01-kick/Kick_3.wav" },
      ],
    },
    {
      id: "06-bass",
      label: "Bass",
      melodic: true,
      files: [
        { label: "Bass 1", file: "/__wam/samples/06-bass/Bass_1.wav" },
        { label: "Bass 2", file: "/__wam/samples/06-bass/Bass_2.wav" },
      ],
    },
  ];

  beforeEach(() => {
    ctx = new AudioContext();
    fetchCount = 0;
    globalThis.fetch = vi.fn(async () => {
      fetchCount++;
      return {
        arrayBuffer: async () => new ArrayBuffer(64),
      };
    });
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("lazily decodes only the active sample instead of the entire folder", async () => {
    const sampler = new WebAudioSamplePlayer(ctx);
    sampler.setCategories(CATEGORIES, "01-kick");

    // Wait a tick for lazy load of active sample
    await sampler.ensureSampleLoaded(sampler.activeSampleKey);
    expect(fetchCount).toBe(1);
    expect(sampler.sampleKeys).toHaveLength(3);
    expect(sampler.activeCategory).toBe("01-kick");

    // Stepping forward loads only the next sample
    const nextKey = sampler.stepSample(1);
    expect(nextKey).toBe("/__wam/samples/01-kick/Kick_2.wav");
    await sampler.ensureSampleLoaded(nextKey);
    expect(fetchCount).toBe(2);
  });

  it("defaults to melodic sequencer notes at natural C4 (1.0x), preserves melodic state across categories, and round-trips JSON", () => {
    const sampler = new WebAudioSamplePlayer(ctx);
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(sampler, ctx, { categories: CATEGORIES, initialCategory: "01-kick" });

    expect(ctrl._categoryWrap.hidden).toBe(false);
    // Presets section is omitted on Sampler since folder/sample selection is primary
    const sectionTitles = [...ctrl.querySelectorAll(".wam-section .wam-title")].map((el) => el.textContent);
    expect(sectionTitles.some((t) => t.startsWith("Presets"))).toBe(false);
    expect(sectionTitles[0]).toContain("Sample");
    expect(ctrl._categorySelect.value).toBe("01-kick");
    expect(sampler.melodicMode).toBe(true);
    expect(ctrl._seq.noteOptions.some(([, m]) => m === 60)).toBe(true);
    expect(ctrl._seq.steps[0].note).toBe(60);

    // Switching category keeps melodic notes active
    ctrl._categorySelect.value = "06-bass";
    ctrl._categorySelect.dispatchEvent(new Event("change"));
    expect(sampler.activeCategory).toBe("06-bass");
    expect(sampler.melodicMode).toBe(true);

    // Explicit MELODIC off toggle switches back to fixed drum mode and hides note dropdowns
    ctrl._melodicBtn.click();
    expect(sampler.melodicMode).toBe(false);
    expect(ctrl._seq.querySelector(".wass-note").style.display).toBe("none");

    // Step to second bass sample and serialize
    ctrl._melodicBtn.click();
    expect(ctrl._seq.querySelector(".wass-note").style.display).toBe("");
    sampler.stepSample(1);
    ctrl._fileSelect.value = sampler.activeSampleKey;
    const saved = ctrl.toJSON();
    expect(saved.folder).toBe("06-bass");
    expect(saved.file).toBe("/__wam/samples/06-bass/Bass_2.wav");
    expect(saved.melodicMode).toBe(true);

    ctrl.remove();
  });

  it("re-applies saved category/file (including legacy basename fallback) when categories arrive asynchronously", () => {
    const sampler = new WebAudioSamplePlayer(ctx);
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    // Initially bound with legacy fallback files before /__wam/samples resolves
    ctrl.bind(sampler, ctx, {
      files: [{ label: "B.DRUM 14", file: "audio/samples/kicks/B.DRUM_14.wav" }],
    });

    ctrl.fromJSON({
      file: "audio/samples/kicks/B.DRUM_14.wav",
      melodicMode: false,
    });

    // Live /__wam/samples categories arrive later
    ctrl.setSampleCategories(CATEGORIES, "01-kick");
    expect(sampler.activeCategory).toBe("01-kick");
    expect(sampler.activeSampleKey).toBe("/__wam/samples/01-kick/B.DRUM_14.wav");

    ctrl.remove();
  });

  it("exposes unified sampler entry in palette while keeping legacy sampler-* IDs hidden", () => {
    const samplerDef = instrumentDef("sampler");
    expect(samplerDef).toBeTruthy();
    expect(samplerDef.hidden).toBeFalsy();
    expect(instrumentDef("sampler-kicks").hidden).toBe(true);
    expect(instrumentDef("sampler-snares").hidden).toBe(true);
    expect(instrumentDef("sampler-hits").hidden).toBe(true);

    const opts = controlsOptions(samplerDef, { bpm: 120, folders: CATEGORIES });
    expect(opts.folders).toBe(CATEGORIES);
    expect(opts.initialFolder).toBe("01-kick");
  });

  it("plays default C4 step at 1.0x natural pitch (even in scales without C) and pitch-shifts other notes", async () => {
    const createdSources = [];
    const origCreateBufferSource = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => {
      const src = origCreateBufferSource();
      createdSources.push(src);
      return src;
    };

    const sampler = new WebAudioSamplePlayer(ctx);
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(sampler, ctx, { categories: CATEGORIES, initialCategory: "01-kick" });
    await sampler.ensureSampleLoaded(sampler.activeSampleKey);

    // D Major lacks C, yet C4 (60) must stay selectable and default steps stay on natural 60
    ctrl.setScale(26, "Major");
    expect(ctrl._seq.noteOptions.some(([, m]) => m === 60)).toBe(true);
    expect(ctrl._seq.steps[0].note).toBe(60);

    // Triggering step 0 with note = 60 and rootMidi = 60 plays at 1.0x natural pitch
    sampler.triggerSequenceStep(0, { active: true, note: 60 }, 0.1, 0.25);
    expect(createdSources.at(-1).playbackRate.value).toBeCloseTo(1.0, 5);

    // Changing step note to C5 (72) shifts pitch up an octave (2.0x)
    sampler.triggerSequenceStep(0, { active: true, note: 72 }, 0.15, 0.25);
    expect(createdSources.at(-1).playbackRate.value).toBeCloseTo(2.0, 5);

    // Boost knob scales sample voice gain up to 4x, while legacy saves without boost restore to 1.0x
    expect(ctrl.querySelector('wam-knob[param="boost"]')).toBeTruthy();
    sampler.boost = 3.0;
    const gains = [];
    const origCreateGain = ctx.createGain.bind(ctx);
    ctx.createGain = () => {
      const g = origCreateGain();
      gains.push(g);
      return g;
    };
    sampler.triggerDrum(0.8, 0.5, 0.2);
    expect(gains.at(-1).gain.value).toBeCloseTo(2.4, 5);
    ctrl.fromJSON({ params: { rootMidi: 60 }, melodicMode: false });
    expect(sampler.boost).toBe(1);
    expect(sampler.melodicMode).toBe(false);

    ctrl.remove();
  });

  it("reuses shared Playback.randomize() to generate in-scale melodies in melodic mode and drum grooves in drum mode", () => {
    const sampler = new WebAudioSamplePlayer(ctx);
    const ctrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(sampler, ctx, { categories: CATEGORIES, initialCategory: "01-kick" });
    ctrl.setScale(24, "Minor"); // C Minor

    // Explicit drum mode on 01-kick -> role "kick"
    ctrl._setMelodicState(false);
    expect(sampler.patternRole).toBe("kick");
    const drumMeta = ctrl.randomize();
    expect(drumMeta.role).toBe("kick");

    // Switch to 06-bass (melodic) -> role "bass", generates varied in-scale notes in [55, 72]
    ctrl._categorySelect.value = "06-bass";
    ctrl._categorySelect.dispatchEvent(new Event("change"));
    expect(sampler.melodicMode).toBe(true);
    expect(sampler.patternRole).toBe("bass");

    const bassMeta = ctrl.randomize();
    expect(bassMeta.role).toBe("bass");
    expect(bassMeta.scheme).toBeTruthy();
    const notes = sampler.steps.map((s) => s.note);
    expect(notes.every((n) => typeof n === "number" && n >= 55 && n <= 72)).toBe(true);
    // Synced to step-seq UI as well
    expect(ctrl._seq.steps.map((s) => s.note)).toEqual(notes);

    // Melodic mode on a non-bass category -> role "keys"
    sampler.selectCategory("01-kick");
    ctrl._setMelodicState(true);
    expect(sampler.patternRole).toBe("keys");
    expect(ctrl.randomize().role).toBe("keys");

    ctrl.remove();
  });

  it("handles sustain=0 with missing duration without exponential ramp from 0 and disconnects ended voice gains", async () => {
    const sources = [];
    const gains = [];
    const origCreateSource = ctx.createBufferSource.bind(ctx);
    const origCreateGain = ctx.createGain.bind(ctx);
    ctx.createBufferSource = () => {
      const s = origCreateSource();
      sources.push(s);
      return s;
    };
    ctx.createGain = () => {
      const g = origCreateGain();
      g.disconnect = vi.fn(g.disconnect?.bind(g) ?? (() => {}));
      g.gain.exponentialRampToValueAtTime = vi.fn(g.gain.exponentialRampToValueAtTime?.bind(g.gain) ?? (() => {}));
      g.gain.linearRampToValueAtTime = vi.fn(g.gain.linearRampToValueAtTime?.bind(g.gain) ?? (() => {}));
      gains.push(g);
      return g;
    };

    const sampler = new WebAudioSamplePlayer(ctx);
    sampler.setCategories(CATEGORIES, "01-kick");
    await sampler.ensureSampleLoaded(sampler.activeSampleKey);

    // Envelope mode with sustain=0 and undefined duration
    sampler.useEnvelope = true;
    sampler.sustain = 0;
    sampler.attack = 0.005;
    sampler.decay = 0.05;
    sampler.release = 0.02;

    expect(() => sampler.trigger(60, undefined, 0.8, 0.1)).not.toThrow();
    const envGain = gains.at(-1);
    const envSrc = sources.at(-1);
    expect(envGain.gain.exponentialRampToValueAtTime).not.toHaveBeenCalled();
    expect(envGain.gain.linearRampToValueAtTime).toHaveBeenCalled();
    envSrc.onended();
    expect(envGain.disconnect).toHaveBeenCalledTimes(1);

    // Non-envelope voice also disconnects on ended
    sampler.useEnvelope = false;
    sampler.trigger(60, 0.25, 0.8, 0.2);
    const rawGain = gains.at(-1);
    const rawSrc = sources.at(-1);
    rawSrc.onended();
    expect(rawGain.disconnect).toHaveBeenCalledTimes(1);
  });

  it("plays all chord notes together when choke is enabled, then chokes the previous chord on the next trigger", async () => {
    const sources = [];
    const origCreateSource = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => {
      const s = origCreateSource();
      s.stop = vi.fn(s.stop?.bind(s) ?? (() => {}));
      sources.push(s);
      return s;
    };

    const sampler = new WebAudioSamplePlayer(ctx);
    sampler.choke = true;
    sampler.useEnvelope = false;
    sampler.setCategories(CATEGORIES, "01-kick");
    await sampler.ensureSampleLoaded(sampler.activeSampleKey);

    sampler.trigger([60, 64, 67], 0.25, 0.9, 0.1);
    expect(sampler._activeVoices).toHaveLength(3);
    const firstChord = sources.slice(-3);
    for (const s of firstChord) {
      expect(s.stop).not.toHaveBeenCalled();
    }

    // Next chord trigger chokes all 3 voices from the previous chord and leaves 3 new active voices
    sampler.trigger([62, 65, 69], 0.25, 0.9, 0.5);
    expect(sampler._activeVoices).toHaveLength(3);
    for (const s of firstChord) {
      expect(s.stop).toHaveBeenCalledTimes(1);
    }
    const secondChord = sources.slice(-3);
    for (const s of secondChord) {
      expect(s.stop).not.toHaveBeenCalled();
    }
  });
});
