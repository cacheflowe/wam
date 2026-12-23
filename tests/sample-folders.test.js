import { describe, it, expect, afterEach, vi } from "vitest";
import {
  normalizeFolderId,
  resolveFolder,
  filterFolders,
  findSampleInFolders,
} from "../src/web-audio/global/sample-folders.js";
import { INSTRUMENTS, instrumentDef, migrateInstrument } from "../src/web-audio/instruments/registry.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioSampleSlicer from "../src/web-audio/instruments/sample-slicer.js";

const FOLDERS = [
  { id: "01-kick", label: "Kick", files: [{ label: "K1", file: "/__wam/samples/01-kick/K1.wav" }] },
  {
    id: "09-breaks",
    label: "Breaks",
    files: [
      { label: "Amen", file: "/__wam/samples/09-breaks/amen_loop_16.wav" },
      { label: "Think", file: "/__wam/samples/09-breaks/think_loop_4.wav" },
    ],
  },
  { id: "10-perc-loops", label: "Perc Loops", files: [{ label: "P1", file: "/__wam/samples/10-perc-loops/p1_loop_4.wav" }] },
  { id: "11-vocals", label: "Vocals", files: [{ label: "V1", file: "/__wam/samples/11-vocals/v1_loop_8.wav" }] },
];

describe("sample folders (shared model)", () => {
  it("maps legacy folder names, preferring an exact folder id", () => {
    expect(normalizeFolderId("breaks")).toBe("09-breaks");
    expect(normalizeFolderId("percloops")).toBe("10-perc-loops");
    expect(normalizeFolderId("06-bass")).toBe("06-bass");
    expect(resolveFolder(FOLDERS, "vocals").id).toBe("11-vocals");
    const literal = [{ id: "breaks", files: [] }, ...FOLDERS];
    expect(resolveFolder(literal, "breaks").id).toBe("breaks");
  });

  it("filters loop folders for loop instruments", () => {
    expect(filterFolders(FOLDERS, "loops").map((f) => f.id)).toEqual(["09-breaks", "10-perc-loops", "11-vocals"]);
    expect(filterFolders(FOLDERS, "all")).toBe(FOLDERS);
    // No loop folders → fall back to everything rather than an empty dropdown
    expect(filterFolders([FOLDERS[0]], "loops")).toEqual([FOLDERS[0]]);
  });

  it("finds a saved sample by URL, then by filename across folders", () => {
    expect(findSampleInFolders(FOLDERS, "breaks", "/__wam/samples/09-breaks/think_loop_4.wav")).toEqual({
      folderId: "09-breaks",
      file: "/__wam/samples/09-breaks/think_loop_4.wav",
    });
    // Committed-fallback path saved in a song → dev library file with the same name
    expect(findSampleInFolders(FOLDERS, null, "_assets/samples/09-breaks/amen_loop_16.wav")?.file).toBe(
      "/__wam/samples/09-breaks/amen_loop_16.wav",
    );
    expect(findSampleInFolders(FOLDERS, null, "nope.wav")).toBeNull();
  });
});

describe("unified Loop Player + legacy song migration", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("shows one Loop Player and one Sampler in the palette; legacy ids are hidden and replaced", () => {
    const visible = INSTRUMENTS.filter((d) => !d.hidden).map((d) => d.id);
    expect(visible).toContain("loop");
    expect(visible).not.toContain("loop-breaks");
    expect(visible.filter((id) => id.startsWith("sampler"))).toEqual(["sampler"]);
    for (const id of ["loop-breaks", "loop-perc", "loop-vocals"]) {
      expect(instrumentDef(id).hidden).toBe(true);
      expect(instrumentDef(id).replacedBy).toBe("loop");
    }
  });

  it("migrates old ids and fills in the folder; keeps a saved folder / pool / category", () => {
    expect(migrateInstrument({ id: "loop-perc", instanceId: 3, state: { file: "x_loop_4.wav" } })).toEqual({
      id: "loop",
      instanceId: 3,
      state: { file: "x_loop_4.wav", folder: "10-perc-loops" },
    });
    expect(migrateInstrument({ id: "sampler-snares", state: { category: "05-fx" } })).toEqual({
      id: "sampler",
      state: { category: "05-fx" },
    });
    const current = { id: "slicer", state: { pool: "breaks" } };
    expect(migrateInstrument(current)).toBe(current);
  });

  it("Loop Player: Folder + Loop dropdowns, user folder switch loads that folder, saves { folder, file }", () => {
    const ctx = new AudioContext();
    const lp = new WebAudioLoopPlayer(ctx);
    const ctrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(lp, ctx, { folders: FOLDERS.slice(1), initialFolder: "09-breaks" });

    const folderSel = ctrl.querySelector("select[data-sample-folder]");
    const fileSel = ctrl.querySelector("select[data-sample-file]");
    expect(ctrl.querySelector("[data-sample-folder]").closest(".wam-ctrl, div").hidden).toBe(false);
    expect([...folderSel.options].map((o) => o.value)).toEqual(["09-breaks", "10-perc-loops", "11-vocals"]);
    expect(fileSel.value).toBe(""); // a new Loop Player starts on — None —

    folderSel.value = "11-vocals";
    folderSel.dispatchEvent(new Event("change"));
    expect(fileSel.value).toBe("/__wam/samples/11-vocals/v1_loop_8.wav");
    expect(ctrl.toJSON()).toMatchObject({ folder: "11-vocals", file: "/__wam/samples/11-vocals/v1_loop_8.wav" });
  });

  it("Loop Player restores an old loop-perc save (no folder) into the right folder", () => {
    const ctx = new AudioContext();
    const lp = new WebAudioLoopPlayer(ctx);
    const ctrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(lp, ctx, { folders: FOLDERS.slice(1), initialFolder: "09-breaks" });
    const saved = migrateInstrument({ id: "loop-perc", state: { file: "_assets/samples/10-perc-loops/p1_loop_4.wav" } });
    ctrl.fromJSON(saved.state);
    expect(ctrl.toJSON()).toMatchObject({ folder: "10-perc-loops", file: "/__wam/samples/10-perc-loops/p1_loop_4.wav" });
  });

  it("Break Slicer restores a legacy pool name and saves it as folder", () => {
    const ctx = new AudioContext();
    const slicer = new WebAudioSampleSlicer(ctx);
    const ctrl = document.createElement("wam-sample-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(slicer, ctx, { folders: FOLDERS.slice(1), initialFolder: "09-breaks" });
    ctrl.fromJSON({ pool: "vocals", file: "/__wam/samples/11-vocals/v1_loop_8.wav" });
    expect(slicer.activeFolder).toBe("11-vocals");
    const saved = ctrl.toJSON();
    expect(saved.folder).toBe("11-vocals");
    expect(saved.pool).toBeUndefined();
    // ◀ ▶ step within the folder (one file → stays)
    ctrl.stepPreset(1);
    expect(slicer.activeSampleKey).toBe("/__wam/samples/11-vocals/v1_loop_8.wav");
  });

  it("Loop Player ignores stale in-flight loads and cancels pending loads on clearLoadedSample()", async () => {
    const ctx = new AudioContext();
    const lp = new WebAudioLoopPlayer(ctx);
    const bufA = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const bufB = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const bufC = ctx.createBuffer(1, ctx.sampleRate * 1, ctx.sampleRate);
    const resolvers = new Map();
    const origFetch = globalThis.fetch;
    const origDecode = ctx.decodeAudioData.bind(ctx);
    globalThis.fetch = vi.fn((url) => new Promise((resolve) => {
      resolvers.set(url, () => resolve({ ok: true, arrayBuffer: async () => url }));
    }));
    ctx.decodeAudioData = vi.fn(async (tag) => (tag.includes("a.wav") ? bufA : tag.includes("b.wav") ? bufB : bufC));

    try {
      const loadA = lp.load("/loops/a.wav", 2);
      const loadB = lp.load("/loops/b.wav", 4);
      // Newer load finishes first
      resolvers.get("/loops/b.wav")();
      await loadB;
      expect(lp._buffer).toBe(bufB);
      expect(lp._bars).toBe(4);

      // Slower earlier load finishes later and must be ignored
      resolvers.get("/loops/a.wav")();
      await loadA;
      expect(lp._buffer).toBe(bufB);
      expect(lp._bars).toBe(4);

      // Clearing sample invalidates an in-flight load
      const loadC = lp.load("/loops/c.wav", 1);
      lp.clearLoadedSample();
      resolvers.get("/loops/c.wav")();
      await loadC;
      expect(lp._buffer).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
      ctx.decodeAudioData = origDecode;
    }
  });
});
