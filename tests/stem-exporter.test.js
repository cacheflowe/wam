import { describe, it, expect, vi, afterEach } from "vitest";
import {
  encodeWavBuffer,
  estimateWavBytes,
  formatBytes,
  probeSupportedSampleRates,
} from "../src/web-audio/global/wav-encode.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";
import {
  collectTrackDependencies,
  computeStemPlan,
  estimateAutoTailSec,
  exportStems,
  pickExportDirectory,
  validateExportDirectory,
} from "../src/web-audio/global/stem-exporter.js";
import "../src/web-audio/ui/stem-exporter-modal.js";
import "../src/app/playground.js";

function readWavHeader(buf) {
  const v = new DataView(buf);
  const str = (off, len) => String.fromCharCode(...new Uint8Array(buf, off, len));
  return {
    riff: str(0, 4),
    fileSize: v.getUint32(4, true),
    wave: str(8, 4),
    fmt: str(12, 4),
    fmtSize: v.getUint32(16, true),
    audioFormat: v.getUint16(20, true),
    numChannels: v.getUint16(22, true),
    sampleRate: v.getUint32(24, true),
    byteRate: v.getUint32(28, true),
    blockAlign: v.getUint16(32, true),
    bitsPerSample: v.getUint16(34, true),
    dataTag: str(36, 4),
    dataSize: v.getUint32(40, true),
  };
}

function readInt24LE(view, off) {
  const u = view.getUint8(off) | (view.getUint8(off + 1) << 8) | (view.getUint8(off + 2) << 16);
  return u >= 0x800000 ? u - 0x1000000 : u;
}

function makeMockDirHandle(name = "Exports", permission = "granted") {
  const files = new Map();
  const subdirs = new Map();
  const handle = {
    name,
    files,
    subdirs,
    async queryPermission() { return permission; },
    async requestPermission() { return permission; },
    async getDirectoryHandle(subName) {
      if (!subdirs.has(subName)) subdirs.set(subName, makeMockDirHandle(subName, permission));
      return subdirs.get(subName);
    },
    async getFileHandle(filename) {
      return {
        async createWritable() {
          const chunks = [];
          return {
            async write(data) { chunks.push(data); },
            async close() {
              const total = chunks.reduce((n, c) => n + c.byteLength, 0);
              const out = new Uint8Array(total);
              let off = 0;
              for (const c of chunks) {
                out.set(new Uint8Array(c), off);
                off += c.byteLength;
              }
              files.set(filename, out.buffer);
            },
          };
        },
      };
    },
  };
  return handle;
}

function makeFakeOfflineFactory({ sampleValue = 0.25 } = {}) {
  const contexts = [];
  const factory = (channels, length, sampleRate) => {
    const ctx = new AudioContext();
    ctx.sampleRate = sampleRate;
    const origDest = ctx.destination;
    origDest.connectedFrom = [];
    ctx.destination = origDest;
    const origCreateGain = ctx.createGain.bind(ctx);
    ctx.createGain = () => {
      const g = origCreateGain();
      g.links = [];
      g.connect = (to) => {
        g.links.push(to);
        if (to === origDest) origDest.connectedFrom.push(g);
        return to;
      };
      g.disconnect = (to) => {
        if (!to) {
          g.links = [];
          return;
        }
        g.links = g.links.filter((x) => x !== to);
      };
      return g;
    };
    ctx.startRendering = async () => ({
      numberOfChannels: channels,
      length,
      sampleRate,
      getChannelData: () => Float32Array.from({ length: Math.min(length, 64) }, () => sampleValue),
    });
    contexts.push(ctx);
    return ctx;
  };
  return { factory, contexts };
}

afterEach(() => {
  delete globalThis.showDirectoryPicker;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("wav-encode", () => {
  it("encodes 16-bit PCM WAV with correct header and samples", () => {
    const left = new Float32Array([-1, 0, 0.5, 1]);
    const right = new Float32Array([1, 0, -0.5, -1]);
    const buf = encodeWavBuffer([left, right], { sampleRate: 44100, bitDepth: 16, dither: false });
    const h = readWavHeader(buf);
    expect(h).toMatchObject({
      riff: "RIFF",
      wave: "WAVE",
      fmt: "fmt ",
      fmtSize: 16,
      audioFormat: 1,
      numChannels: 2,
      sampleRate: 44100,
      blockAlign: 4,
      byteRate: 44100 * 4,
      bitsPerSample: 16,
      dataTag: "data",
      dataSize: 4 * 4,
      fileSize: 36 + 16,
    });
    const v = new DataView(buf);
    expect(v.getInt16(44, true)).toBe(-32768);
    expect(v.getInt16(46, true)).toBe(32767);
    expect(v.getInt16(48, true)).toBe(0);
    expect(v.getInt16(52, true)).toBe(16384);
    expect(v.getInt16(54, true)).toBe(-16384);
  });

  it("encodes 24-bit signed little-endian PCM WAV cleanly across negative and positive samples", () => {
    const left = new Float32Array([-1, 0, 0.5, 1]);
    const right = new Float32Array([-0.5, 0.25, 0, 1]);
    const buf = encodeWavBuffer([left, right], { sampleRate: 96000, bitDepth: 24 });
    const h = readWavHeader(buf);
    expect(h).toMatchObject({
      audioFormat: 1,
      numChannels: 2,
      sampleRate: 96000,
      blockAlign: 6,
      byteRate: 96000 * 6,
      bitsPerSample: 24,
      dataSize: 4 * 6,
    });
    const v = new DataView(buf);
    expect(readInt24LE(v, 44)).toBe(-8388608);
    expect(readInt24LE(v, 47)).toBe(-4194304);
    expect(readInt24LE(v, 50)).toBe(0);
    expect(readInt24LE(v, 53)).toBe(2097152);
    expect(readInt24LE(v, 56)).toBe(4194304);
    expect(readInt24LE(v, 62)).toBe(8388607);
    expect(readInt24LE(v, 65)).toBe(8388607);
  });

  it("encodes 32-bit IEEE float WAV preserving headroom above 0 dBFS", () => {
    const left = new Float32Array([1.5, -2.25]);
    const right = new Float32Array([0.5, -0.5]);
    const buf = encodeWavBuffer([left, right], { sampleRate: 48000, bitDepth: 32 });
    const h = readWavHeader(buf);
    expect(h).toMatchObject({
      audioFormat: 3,
      numChannels: 2,
      sampleRate: 48000,
      blockAlign: 8,
      byteRate: 48000 * 8,
      bitsPerSample: 32,
      dataSize: 2 * 8,
    });
    const v = new DataView(buf);
    expect(v.getFloat32(44, true)).toBeCloseTo(1.5, 5);
    expect(v.getFloat32(52, true)).toBeCloseTo(-2.25, 5);
  });

  it("estimates sizes, formats bytes, and probes sample rates safely", () => {
    expect(estimateWavBytes({ durationSec: 1, sampleRate: 48000, bitDepth: 24, channels: 2 })).toBe(44 + 48000 * 6);
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(24 * 1024 * 1024)).toBe("24.0 MB");
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe("2.00 GB");
    expect(probeSupportedSampleRates([44100, 48000, 96000])).toEqual([44100, 48000, 96000]);
  });
});

describe("SongPlayer scenes, seeds & cross-track links", () => {
  it("plays Scenes in order with silent/chain/params/fx snapshots", async () => {
    const song = {
      transport: { bpm: 120 },
      scenes: {
        list: [
          {
            name: "Intro",
            bars: 1,
            cells: {
              10: { chain: [0], params: { cutoff: 500 }, fx: { reverbWet: 0.4 } },
              11: { silent: true },
            },
          },
          {
            name: "Drop",
            bars: 1,
            cells: {
              10: { chain: [1], params: { cutoff: 2400 }, fx: { reverbWet: 0 } },
              11: { chain: [0] },
            },
          },
        ],
      },
      instruments: [
        {
          id: "acid",
          instanceId: 10,
          state: {
            patterns: {
              A: { steps: Array.from({ length: 16 }, (_, i) => ({ active: i === 0, note: 36 })) },
              B: { steps: Array.from({ length: 16 }, (_, i) => ({ active: i === 0, note: 48 })) },
            },
          },
        },
        {
          id: "kick",
          instanceId: 11,
          state: {
            patterns: {
              A: { steps: Array.from({ length: 16 }, (_, i) => ({ active: i === 0, note: 36 })) },
            },
          },
        },
      ],
    };

    const p = new SongPlayer(new AudioContext());
    await p.load(song, { useScenes: true, loopScenes: false });
    const acid = p.tracks[0];
    const kick = p.tracks[1];
    const acidHits = [];
    const kickHits = [];
    acid.instrument.triggerSequenceStep = (_i, s) => acidHits.push(s.note);
    kick.instrument.triggerSequenceStep = () => kickHits.push(1);

    for (let tick = 0; tick < 32; tick++) p.tick(tick, tick * 0.125);

    expect(acidHits).toEqual([36, 48]);
    expect(kickHits).toHaveLength(1);
    expect(acid.instrument.cutoff).toBe(2400);
    expect(acid.fx.reverb.wet).toBeCloseTo(0, 5);
  });

  it("reproduces identical hits with a shared PRNG seed", async () => {
    const song = {
      transport: { bpm: 120 },
      instruments: [
        {
          id: "kick",
          state: {
            patterns: {
              A: { steps: Array.from({ length: 16 }, () => ({ active: true, probability: 0.5 })) },
            },
          },
        },
      ],
    };
    const runWithSeed = async (seed) => {
      const p = new SongPlayer(new AudioContext());
      await p.load(song, { seed });
      const hits = [];
      p.tracks[0].instrument.triggerSequenceStep = (idx) => hits.push(idx);
      for (let tick = 0; tick < 64; tick++) p.tick(tick, tick * 0.125);
      return hits;
    };
    const a = await runWithSeed(12345);
    const b = await runWithSeed(12345);
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
  });

  it("wires sidechain compSourceId, vocoder taps, and 808 followId headlessly", async () => {
    const song = {
      transport: { bpm: 120 },
      instruments: [
        {
          id: "kick",
          instanceId: 1,
          state: {
            patterns: { A: { steps: Array.from({ length: 16 }, (_, i) => ({ active: i === 0, note: 60 })) } },
          },
        },
        {
          id: "pad",
          instanceId: 2,
          state: {
            fx: { compSourceId: 1 },
            patterns: { A: { steps: Array.from({ length: 16 }, () => ({ active: false })) } },
          },
        },
        {
          id: "vocoder",
          instanceId: 3,
          state: {
            params: { _modulatorInstanceId: 1, _carrierInstanceId: 2 },
          },
        },
        {
          id: "bass808",
          instanceId: 4,
          state: {
            followId: 1,
            followSyncGlide: true,
            patterns: { A: { steps: Array.from({ length: 16 }, () => ({ active: false })) } },
          },
        },
      ],
    };

    const p = new SongPlayer(new AudioContext());
    const { tracks } = await p.load(song);
    expect(tracks.map((t) => t.id)).toEqual(["kick", "pad", "vocoder", "bass808"]);
    expect(tracks[1].fx.compressor._sidechainTap).toBe(tracks[0].tap);
    expect(tracks[2].instrument._modulatorTap).toBe(tracks[0].tap);
    expect(tracks[2].instrument._carrierTap).toBe(tracks[1].tap);

    const followNotes = [];
    tracks[3].instrument.trigger = (note) => followNotes.push(note);
    for (let tick = 0; tick < 16; tick++) p.tick(tick, tick * 0.125);
    expect(followNotes).toEqual([36]); // 60 folded down into C1-B2 range
  });
});

describe("stem-exporter", () => {
  it("computes plans, deduplicates filenames, estimates auto tail, and resolves transitive deps", () => {
    const song = {
      songName: "Midnight Dub!",
      transport: { bpm: 120 },
      scenes: { list: [{ name: "A", bars: 4 }, { name: "B", bars: 8 }] },
      instruments: [
        { id: "kick", instanceId: 10, state: { fx: { reverbWet: 0.2, reverbDecay: 4 } } },
        { id: "kick", instanceId: 11, trackName: "Kick", state: { muted: true, fx: { compSourceId: 10 } } },
        { id: "vocoder", instanceId: 12, state: { params: { _modulatorInstanceId: 11, _carrierInstanceId: 10 } } },
      ],
    };
    expect(estimateAutoTailSec(song)).toBeCloseTo(4.5, 1);
    expect([...collectTrackDependencies(song.instruments, 2)].sort()).toEqual([0, 1, 2]);

    const plan = computeStemPlan(song, { sampleRate: 96000, bitDepth: 24, mode: "auto", tailSec: "auto" });
    expect(plan.mode).toBe("arrangement");
    expect(plan.totalBars).toBe(12);
    expect(plan.subfolder).toBe("midnight-dub-stems");
    expect(plan.stems.map((s) => s.filename)).toEqual([
      "00-full-mix.wav",
      "01-kick.wav",
      "02-kick-2.wav",
      "03-vocoder.wav",
    ]);
    expect(plan.stems[2].muted).toBe(true);
    expect(plan.stems[2].defaultSelected).toBe(false);
    expect(plan.stems[3].tags).toContain("vocoder");
  });

  it("validates directory picker outcomes (granted, denied, cancelled, unsupported)", async () => {
    const unsupported = await pickExportDirectory({ picker: undefined });
    expect(unsupported.ok).toBe(false);
    expect(unsupported.error).toMatch(/not supported/i);

    const aborted = await pickExportDirectory({
      picker: async () => {
        const err = new Error("User aborted");
        err.name = "AbortError";
        throw err;
      },
    });
    expect(aborted.cancelled).toBe(true);
    expect(aborted.ok).toBe(false);

    const deniedHandle = makeMockDirHandle("Locked", "denied");
    const denied = await validateExportDirectory(deniedHandle, { request: true });
    expect(denied.ok).toBe(false);
    expect(denied.error).toMatch(/denied/i);

    const okHandle = makeMockDirHandle("Stems", "granted");
    const ok = await pickExportDirectory({ picker: async () => okHandle });
    expect(ok.ok).toBe(true);
    expect(ok.name).toBe("Stems");
  });

  it("exports selected stems to a picked folder skipping Master FX on individual stems, and supports abort", async () => {
    const song = {
      songName: "Test Song",
      transport: { bpm: 120, fx: { limiterEnabled: 1 } },
      instruments: [
        { id: "kick", instanceId: 1, state: { patterns: { A: { steps: [{ active: true, note: 36 }] } } } },
        { id: "acid", instanceId: 2, state: { fx: { compSourceId: 1 }, patterns: { A: { steps: [{ active: true, note: 48 }] } } } },
      ],
    };
    const plan = computeStemPlan(song, { mode: "loop", bars: 2, tailSec: 0, sampleRate: 48000, bitDepth: 24 });
    const dir = makeMockDirHandle("Out", "granted");
    const { factory, contexts } = makeFakeOfflineFactory();

    const res = await exportStems(song, {
      plan,
      selectedKeys: ["master", "track:1"],
      dirHandle: dir,
      subfolder: plan.subfolder,
      seed: 42,
      createOfflineContext: factory,
    });
    expect(res.cancelled).toBe(false);
    expect(res.written.map((w) => w.filename)).toEqual(["00-full-mix.wav", "02-acid.wav"]);
    const sub = dir.subdirs.get("test-song-stems");
    expect(sub.files.has("00-full-mix.wav")).toBe(true);
    expect(sub.files.has("02-acid.wav")).toBe(true);
    const h = readWavHeader(sub.files.get("02-acid.wav"));
    expect(h.bitsPerSample).toBe(24);
    expect(h.sampleRate).toBe(48000);
    // Individual stem renders with dependency sink (0-gain) + target channel directly at destination
    expect(contexts).toHaveLength(2);

    const ac = new AbortController();
    ac.abort();
    const cancelled = await exportStems(song, {
      plan,
      selectedKeys: ["master", "track:0"],
      dirHandle: dir,
      signal: ac.signal,
      createOfflineContext: factory,
    });
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.written).toHaveLength(0);
  });
});

describe("<wam-stem-exporter> modal & Playground integration", () => {
  it("validates picked folder before enabling Export, supports download fallback, and updates size estimates", async () => {
    const dir = makeMockDirHandle("DAW Stems", "granted");
    globalThis.showDirectoryPicker = vi.fn(async () => dir);

    const modal = document.createElement("wam-stem-exporter");
    modal.configure({
      getSongName: () => "Club Test",
      getSong: () => ({
        songName: "Club Test",
        transport: { bpm: 120 },
        instruments: [{ id: "kick", instanceId: 1, state: {} }],
      }),
      getSources: () => [],
    });
    document.body.appendChild(modal);
    modal.open();

    const runBtn = modal.querySelector("[data-stem-run]");
    const dirStatus = modal.querySelector("[data-stem-dir-status]");
    expect(runBtn.classList.contains("wam-btn")).toBe(true);
    expect(modal.querySelectorAll("select.wam-select").length).toBeGreaterThanOrEqual(4);
    expect(modal.querySelectorAll(".wam-seg .wam-btn").length).toBeGreaterThanOrEqual(5);
    expect(modal.querySelectorAll(".wam-check input[type='checkbox']").length).toBeGreaterThanOrEqual(4);
    expect(modal.querySelectorAll(".wam-list .wam-list-row").length).toBe(2);
    expect(modal.querySelector('[data-stem-mode="arrangement"]').hasAttribute("data-active")).toBe(false);
    expect(modal.querySelector('[data-stem-mode="loop"]').hasAttribute("data-active")).toBe(true);
    expect(runBtn.disabled).toBe(true);
    expect(dirStatus.getAttribute("data-state")).toBe("warn");

    const beforeSummary = modal.querySelector(".wse-summary").textContent;
    const rateSel = modal.querySelector("[data-stem-rate]");
    rateSel.value = "96000";
    rateSel.dispatchEvent(new Event("change"));
    const bitsSel = modal.querySelector("[data-stem-bits]");
    bitsSel.value = "32";
    bitsSel.dispatchEvent(new Event("change"));
    const afterSummary = modal.querySelector(".wse-summary").textContent;
    expect(afterSummary).not.toBe(beforeSummary);

    modal.querySelector("[data-stem-pick-dir]").click();
    await new Promise((r) => setTimeout(r, 10));
    expect(globalThis.showDirectoryPicker).toHaveBeenCalledTimes(1);
    expect(dirStatus.getAttribute("data-state")).toBe("ok");
    expect(dirStatus.textContent).toContain("DAW Stems");
    expect(runBtn.disabled).toBe(false);

    // Fallback download toggle works without folder
    const dlCb = modal.querySelector("[data-stem-download-fallback]");
    dlCb.checked = true;
    dlCb.dispatchEvent(new Event("change"));
    expect(runBtn.disabled).toBe(false);

    // Playground Record drawer mounts the Export Stems button
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    expect(app.querySelector("[data-open-stem-exporter]")).toBeTruthy();
  });
});
