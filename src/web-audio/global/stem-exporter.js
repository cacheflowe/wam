/**
 * stem-exporter.js — Headless offline stem renderer & File System Access folder writer.
 *
 * Renders each track (Post-FX, Post-Fader/Pan, skipping Master FX) plus an optional
 * Full Mix (through Master FX & Limiter) to 16-bit PCM, 24-bit PCM, or 32-bit IEEE
 * Float WAV files at 44.1 / 48 / 88.2 / 96 kHz across a full Scenes arrangement or loop.
 *
 * Stems render sequentially with one shared PRNG seed so probability/jitter rolls match
 * identically across every stem and the Full Mix while keeping peak memory bounded.
 */
import { SongPlayer } from "./song-player.js";
import { STEPS } from "./pattern-track.js";
import { sanitizeFilename } from "./loop-exporter.js";
import {
  channelsFromAudioBuffer,
  encodeWavBuffer,
  estimateWavBytes,
  normalizeBitDepth,
} from "./wav-encode.js";
import { instrumentDef } from "../instruments/registry.js";

export const STEM_BAR_OPTIONS = Object.freeze([2, 4, 8, 16, 32, 64]);
export const STEM_TAIL_OPTIONS = Object.freeze(["auto", 0, 2, 4, 8]);

const QUANTUM = 128;
const CHUNK_STEPS = 4;
const LEAD_S = 0.03;

/** True when the browser supports picking a writable output directory directly. */
export function canPickExportDirectory() {
  return typeof globalThis?.showDirectoryPicker === "function";
}

/**
 * Validate write access to a FileSystemDirectoryHandle.
 * @param {FileSystemDirectoryHandle|null} handle
 * @param {{ request?: boolean }} [opts]
 * @returns {Promise<{ ok: boolean, name: string, error: string|null }>}
 */
export async function validateExportDirectory(handle, { request = false } = {}) {
  if (!handle) {
    return { ok: false, name: "", error: "No output folder selected." };
  }
  const name = handle.name || "Selected folder";
  try {
    if (typeof handle.queryPermission === "function") {
      let state = await handle.queryPermission({ mode: "readwrite" });
      if (state !== "granted" && request && typeof handle.requestPermission === "function") {
        state = await handle.requestPermission({ mode: "readwrite" });
      }
      if (state !== "granted") {
        return { ok: false, name, error: "Write permission was denied for this folder." };
      }
    }
    return { ok: true, name, error: null };
  } catch (err) {
    return { ok: false, name, error: String(err?.message ?? err ?? "Could not verify folder permissions.") };
  }
}

/**
 * Open the browser's directory picker and validate write permission.
 * @param {{ picker?: Function }} [opts]
 * @returns {Promise<{ ok: boolean, handle: FileSystemDirectoryHandle|null, name: string, cancelled: boolean, error: string|null }>}
 */
export async function pickExportDirectory({ picker = globalThis?.showDirectoryPicker } = {}) {
  if (typeof picker !== "function") {
    return {
      ok: false,
      handle: null,
      name: "",
      cancelled: false,
      error: "Folder picker is not supported in this browser.",
    };
  }
  let handle = null;
  try {
    handle = await picker({ mode: "readwrite" });
  } catch (err) {
    if (err?.name === "AbortError") {
      return { ok: false, handle: null, name: "", cancelled: true, error: null };
    }
    return { ok: false, handle: null, name: "", cancelled: false, error: String(err?.message ?? err) };
  }
  const status = await validateExportDirectory(handle, { request: true });
  return { ...status, handle: status.ok ? handle : null, cancelled: false };
}

/** Write an ArrayBuffer WAV file directly into `dirHandle` (optionally inside `subfolder`). */
export async function writeStemToDirectory(dirHandle, filename, arrayBuffer, { subfolder = null } = {}) {
  const targetDir = subfolder
    ? await dirHandle.getDirectoryHandle(subfolder, { create: true })
    : dirHandle;
  const fileHandle = await targetDir.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(arrayBuffer);
  } finally {
    await writable.close();
  }
}

/** Fallback download helper for browsers without File System Access. */
export function downloadStemBlob(blob, filename) {
  if (typeof document === "undefined" || typeof URL?.createObjectURL !== "function") return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch {}
  }, 4000);
}

/**
 * Compute the transitive set of instrument array indices needed to render `targetIndex`
 * accurately (following sidechain, vocoder mod/carrier, 808 follow, and Granular source links).
 * @param {object[]} instruments
 * @param {number} targetIndex
 * @returns {Set<number>}
 */
export function collectTrackDependencies(instruments = [], targetIndex = 0) {
  const indexById = new Map();
  instruments.forEach((inst, idx) => {
    indexById.set(inst?.instanceId ?? idx, idx);
  });

  const visited = new Set();
  const queue = [targetIndex];
  while (queue.length) {
    const idx = queue.shift();
    if (visited.has(idx) || idx < 0 || idx >= instruments.length) continue;
    visited.add(idx);
    const inst = instruments[idx];
    const state = inst?.state ?? {};
    const refs = [
      state.fx?.compSourceId,
      state.params?._modulatorInstanceId,
      state.params?._carrierInstanceId,
      state.followId,
      state.liveSourceId,
    ];
    for (const refId of refs) {
      if (refId == null || refId === "") continue;
      const depIdx = indexById.get(refId);
      if (depIdx != null && !visited.has(depIdx)) queue.push(depIdx);
    }
  }
  return visited;
}

/** Estimate an appropriate FX ring-out tail (2..10 s) from active reverbs and delays. */
export function estimateAutoTailSec(song = {}) {
  const bpm = Math.max(20, Math.min(300, Number(song?.transport?.bpm) || 128));
  let maxTail = 2;

  const inspectFx = (fx) => {
    if (!fx || typeof fx !== "object") return;
    const revBypass = Number(fx.reverbBypass ?? 0) >= 0.5;
    if (!revBypass && Number(fx.reverbWet ?? 0) > 0.001) {
      const decay = Math.max(0.1, Number(fx.reverbDecay ?? 2.5));
      maxTail = Math.max(maxTail, decay + 0.5);
    }
    const delBypass = Number(fx.delayBypass ?? 0) >= 0.5;
    if (!delBypass && Number(fx.delayMix ?? 0) > 0.001) {
      const fb = Math.max(0, Math.min(0.95, Number(fx.delayFeedback ?? 0.35)));
      const interval = Math.max(0.125, Number(fx.delayInterval ?? 0.75));
      const delaySec = (60 / bpm) * interval;
      const repeats = fb > 0 ? Math.log(1e-3) / Math.log(fb) : 0;
      maxTail = Math.max(maxTail, Math.max(0, Math.ceil(repeats)) * delaySec + 0.5);
    }
  };

  inspectFx(song?.transport?.fx);
  for (const inst of song?.instruments ?? []) {
    inspectFx(inst?.state?.fx);
  }
  return Math.max(2, Math.min(10, Math.round(maxTail * 10) / 10));
}

function makeUniqueSlug(base, used) {
  const clean = sanitizeFilename(base || "track");
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let n = 2;
  while (used.has(`${clean}-${n}`)) n++;
  const slug = `${clean}-${n}`;
  used.add(slug);
  return slug;
}

/**
 * Build a complete stem export plan with resolved duration, filenames, and size estimates.
 */
export function computeStemPlan(
  song = {},
  {
    sources = [],
    mode = "auto",
    bars = 4,
    tailSec = "auto",
    sampleRate = 48000,
    bitDepth = 24,
    includeMaster = true,
  } = {},
) {
  const instruments = Array.isArray(song?.instruments) ? song.instruments : [];
  const scenesList = Array.isArray(song?.scenes?.list) ? song.scenes.list : [];
  const hasScenes = scenesList.length > 0;
  const resolvedMode =
    (mode === "arrangement" || (mode === "auto" && hasScenes)) && hasScenes ? "arrangement" : "loop";
  const arrangementBars = hasScenes
    ? scenesList.reduce((sum, s) => sum + Math.max(1, Math.round(Number(s?.bars) || 4)), 0)
    : 0;
  const totalBars = resolvedMode === "arrangement" ? arrangementBars : Math.max(1, Math.round(Number(bars) || 4));
  const bpm = Math.max(20, Math.min(300, Number(song?.transport?.bpm) || 128));
  const safeRate = Math.max(8000, Math.round(Number(sampleRate) || 48000));
  const safeBits = normalizeBitDepth(bitDepth);
  const barSec = (60 / bpm) * 4;
  const bodySec = totalBars * barSec;
  const resolvedTailSec = tailSec === "auto" ? estimateAutoTailSec(song) : Math.max(0, Number(tailSec) || 0);
  const totalSec = bodySec + resolvedTailSec;
  const totalFrames = Math.ceil(totalSec * safeRate);
  const totalTicks = totalBars * STEPS;
  const bytesPerStem = estimateWavBytes({ durationSec: totalSec, sampleRate: safeRate, bitDepth: safeBits, channels: 2 });
  const songSlug = sanitizeFilename(song?.songName || "wam-song");
  const subfolder = `${songSlug}-stems`;

  const stems = [
    {
      key: "master",
      kind: "master",
      index: -1,
      instanceId: null,
      label: "Full Mix (Master)",
      color: "#a5b4fc",
      filename: "00-full-mix.wav",
      supported: true,
      skipReason: null,
      muted: false,
      tags: ["master-fx"],
      defaultSelected: !!includeMaster,
    },
  ];

  const usedSlugs = new Set();
  instruments.forEach((inst, i) => {
    const def = instrumentDef(inst?.id);
    const label = String(inst?.trackName || inst?.state?.trackName || def?.label || inst?.id || `Track ${i + 1}`).trim();
    const slug = makeUniqueSlug(label, usedSlugs);
    const num = String(i + 1).padStart(2, "0");
    const muted = !!inst?.state?.muted;
    const tags = [];
    if (muted) tags.push("muted");
    if (inst?.state?.fx?.compSourceId != null && inst.state.fx.compSourceId !== "") tags.push("sidechain");
    if (inst?.id === "vocoder") tags.push("vocoder");
    if (inst?.state?.followId != null && inst.state.followId !== "") tags.push("follows");
    if (inst?.state?.liveSourceId != null && inst.state.liveSourceId !== "") tags.push("live-source");

    let supported = true;
    let skipReason = null;
    if (!def) {
      supported = false;
      skipReason = "Unknown instrument";
    } else if (def.samples && sources[i]?.audioReady === false) {
      supported = false;
      skipReason = "Sample not loaded";
    } else if (def.samples && !sources[i]) {
      supported = false;
      skipReason = "Sample source unavailable";
    }
    if (!supported) tags.push("unloaded");

    stems.push({
      key: `track:${i}`,
      kind: "track",
      index: i,
      instanceId: inst?.instanceId ?? i,
      label,
      color: def?.color || "#6366f1",
      filename: `${num}-${slug}.wav`,
      supported,
      skipReason,
      muted,
      tags,
      defaultSelected: supported && !muted,
    });
  });

  return {
    mode: resolvedMode,
    hasScenes,
    sceneCount: scenesList.length,
    arrangementBars,
    totalBars,
    bpm,
    barSec,
    bodySec,
    tailSec: resolvedTailSec,
    tailMode: tailSec,
    totalSec,
    totalFrames,
    totalTicks,
    sampleRate: safeRate,
    bitDepth: safeBits,
    bytesPerStem,
    subfolder,
    stems,
  };
}

/** Drive chunked offline rendering (pauses every 4 steps so voices aren't all kept alive at once). */
async function renderChunked(ctx, plan, feed) {
  if (typeof ctx.suspend !== "function") {
    feed(0, plan.totalSec + LEAD_S);
    return ctx.startRendering();
  }
  const stepS = 60 / plan.bpm / 4;
  const chunkS = stepS * CHUNK_STEPS;
  const quantum = QUANTUM / plan.sampleRate;
  let lastQuantized = 0;

  for (let at = chunkS; at < plan.totalSec - quantum; at += chunkS) {
    const q = Math.round(at / quantum) * quantum;
    if (q <= lastQuantized || q >= plan.totalSec - quantum) continue;
    lastQuantized = q;
    const from = at;
    ctx.suspend(q).then(() => {
      feed(from, Math.min(plan.totalSec, from + chunkS));
      ctx.resume();
    });
  }
  feed(0, chunkS);
  return ctx.startRendering();
}

/**
 * Render one stem (track or full master mix) offline to a WAV ArrayBuffer.
 */
export async function renderSingleStem(
  song,
  stem,
  plan,
  { sources = [], seed = 1, createOfflineContext = null } = {},
) {
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  const ctx = createOfflineContext
    ? createOfflineContext(2, plan.totalFrames, plan.sampleRate)
    : Offline
      ? new Offline(2, plan.totalFrames, plan.sampleRate)
      : null;
  if (!ctx) throw new Error("OfflineAudioContext is not available in this browser.");

  const instruments = Array.isArray(song?.instruments) ? song.instruments : [];
  let subsetInstruments;
  let subsetSources;
  if (stem.kind === "master") {
    subsetInstruments = instruments.map((inst, idx) => ({ ...inst, instanceId: inst?.instanceId ?? idx }));
    subsetSources = sources;
  } else {
    const depIndices = [...collectTrackDependencies(instruments, stem.index)].sort((a, b) => a - b);
    subsetInstruments = depIndices.map((idx) => ({
      ...instruments[idx],
      instanceId: instruments[idx]?.instanceId ?? idx,
    }));
    subsetSources = depIndices.map((idx) => sources[idx] ?? null);
  }

  const subsetSong = {
    ...song,
    transport: { ...(song?.transport ?? {}), muted: false },
    instruments: subsetInstruments,
  };

  const player = new SongPlayer(ctx);
  try {
    await player.load(subsetSong, {
      sources: subsetSources,
      useScenes: plan.mode === "arrangement",
      loopScenes: false,
      seed,
    });

    if (stem.kind === "track") {
      const targetTr = player.tracks.find((tr) => tr.instanceId === stem.instanceId);
      if (!targetTr) {
        throw new Error(`Could not instantiate track "${stem.label}" for offline render.`);
      }
      // Disconnect master bus so individual stems skip Master FX & Limiter.
      player.masterFx?.disconnect?.();
      const zeroSink = ctx.createGain();
      zeroSink.gain.value = 0;
      zeroSink.connect(ctx.destination);

      for (const tr of player.tracks) {
        try { tr.channel.disconnect(); } catch {}
        tr.channel.muted = false;
        tr.channel.soloSuppressed = false;
        if (tr === targetTr) {
          tr.channel.connect(ctx.destination);
        } else {
          // Keep dependency graph pulled silently for sidechain/vocoder taps.
          tr.channel.connect(zeroSink);
        }
      }
    }

    await player.workletsReady();
    player.rewind();

    // Fade out continuous loop players cleanly at the end of the body so only FX tails ring into the tail pad.
    const loopFadeAt = plan.bodySec;
    for (const tr of player.tracks) {
      if (!tr.def.sequenced && tr.id !== "vocoder" && tr.channel?.input?.gain) {
        const g = tr.channel.input.gain;
        g.setValueAtTime?.(1, loopFadeAt);
        g.linearRampToValueAtTime?.(0, loopFadeAt + 0.015);
      }
    }

    const stepS = 60 / plan.bpm / 4;
    let nextTick = 0;
    const rendered = await renderChunked(ctx, plan, (_from, to) => {
      while (nextTick < plan.totalTicks && nextTick * stepS < to + LEAD_S) {
        player.tick(0, nextTick * stepS);
        nextTick++;
      }
    });

    const arrayBuffer = encodeWavBuffer(channelsFromAudioBuffer(rendered), {
      sampleRate: plan.sampleRate,
      bitDepth: plan.bitDepth,
    });
    return {
      key: stem.key,
      filename: stem.filename,
      label: stem.label,
      arrayBuffer,
      bytes: arrayBuffer.byteLength,
      durationSec: plan.totalSec,
      sampleRate: plan.sampleRate,
      bitDepth: plan.bitDepth,
    };
  } finally {
    player.dispose();
  }
}

/**
 * Render and save all selected stems sequentially using one shared PRNG seed.
 */
export async function exportStems(
  song,
  {
    plan,
    selectedKeys,
    sources = [],
    dirHandle = null,
    subfolder = null,
    useDownloads = false,
    seed = null,
    signal = null,
    createOfflineContext = null,
    onProgress = null,
    onStemResult = null,
  } = {},
) {
  if (!plan) throw new Error("A stem export plan is required.");
  const keySet = selectedKeys instanceof Set ? selectedKeys : new Set(selectedKeys ?? []);
  const queue = plan.stems.filter((s) => keySet.has(s.key) && s.supported);
  const skipped = plan.stems.filter((s) => keySet.has(s.key) && !s.supported);

  let folderName = "";
  if (!useDownloads) {
    const check = await validateExportDirectory(dirHandle, { request: true });
    if (!check.ok) throw new Error(check.error || "Please choose a writable output folder.");
    folderName = check.name;
  }

  const runSeed = seed ?? (Math.floor(Math.random() * 0x7fffffff) || 1);
  const written = [];
  let totalBytes = 0;
  let cancelled = false;

  for (let i = 0; i < queue.length; i++) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }
    const stem = queue[i];
    onProgress?.({
      index: i,
      total: queue.length,
      stem,
      phase: "rendering",
      percent: queue.length ? Math.round((i / queue.length) * 100) : 0,
    });

    const result = await renderSingleStem(song, stem, plan, {
      sources,
      seed: runSeed,
      createOfflineContext,
    });

    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    if (useDownloads) {
      downloadStemBlob(new Blob([result.arrayBuffer], { type: "audio/wav" }), result.filename);
      await new Promise((r) => setTimeout(r, 120));
    } else {
      await writeStemToDirectory(dirHandle, result.filename, result.arrayBuffer, { subfolder });
    }

    totalBytes += result.bytes;
    written.push({ key: result.key, filename: result.filename, bytes: result.bytes });
    onStemResult?.({ key: result.key, filename: result.filename, bytes: result.bytes, ok: true });
    onProgress?.({
      index: i + 1,
      total: queue.length,
      stem,
      phase: "written",
      percent: queue.length ? Math.round(((i + 1) / queue.length) * 100) : 100,
    });
  }

  return {
    written,
    skipped: skipped.map((s) => ({ key: s.key, filename: s.filename, reason: s.skipReason })),
    cancelled,
    totalBytes,
    folderName,
    subfolder: useDownloads ? null : subfolder,
  };
}
