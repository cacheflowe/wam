/**
 * Track cost — how much of the audio engine's time each track needs, measured on
 * the device it runs on. No DOM.
 *
 * Browsers can't say which track is expensive, so each one is rendered by itself
 * in an OfflineAudioContext (same instrument, sound, FX and busiest pattern, via
 * SongPlayer) and timed: 4 s of audio that takes 200 ms to render is 5% of the
 * engine. Tracks cost the same muted or audible, so mute is ignored. A second
 * render without the FX chain splits the cost into instrument and effects.
 *
 * Notes are fed in small chunks while the render is paused (`suspend`), like the
 * live scheduler does; scheduling them all up front would keep every future voice
 * in the graph and read too high. Browsers without `OfflineAudioContext.suspend`
 * fall back to that.
 *
 * Offline rendering runs on its own thread, not on the live audio thread.
 *
 *   const costs = new TrackCosts();
 *   costs.onChange(() => costs.get(ctrl)); // → { load, synth, fx } | { skipped } | null
 *   await costs.measure([{ key: ctrl, id, state, source: ctrl.instrument }], { transport, sampleRate });
 */
import { SongPlayer } from "./song-player.js";
import { patternNameForIndex } from "./pattern-track.js";

/** Seconds of audio rendered per measurement. */
export const COST_SECONDS = 4;
const QUANTUM = 128;
const CHUNK_STEPS = 4;
/** Notes are scheduled this far ahead of the render position. */
const LEAD_S = 0.03;

const offlineContext = (seconds, sampleRate) => {
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  return Offline ? new Offline(2, Math.ceil(seconds * sampleRate), sampleRate) : null;
};

/** True where tracks can be measured at all. */
export const canMeasureCost = () => typeof (globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext) === "function";

/** The chain index of the pattern with the most hits, so a quiet intro doesn't hide a busy track. */
export function busiestPattern(state = {}) {
  const chain = state.chain?.length ? state.chain : [0];
  const hits = (i) => (state.patterns?.[patternNameForIndex(i)]?.steps ?? []).filter((s) => s?.active).length;
  return chain.reduce((best, i) => (hits(i) > hits(best) ? i : best), chain[0]);
}

/**
 * Render `ctx` and return the milliseconds spent rendering. `feed(from, to)` is
 * called to schedule the notes of each stretch of time; its own time isn't counted.
 */
async function timedRender(ctx, seconds, chunkS, feed) {
  if (typeof ctx.suspend !== "function") {
    feed(0, seconds);
    const t0 = performance.now();
    await ctx.startRendering();
    return performance.now() - t0;
  }
  let ms = 0;
  let t0 = 0;
  const quantum = QUANTUM / ctx.sampleRate;
  for (let at = chunkS; at < seconds - quantum; at += chunkS) {
    const from = at;
    ctx.suspend(Math.round(at / quantum) * quantum).then(() => {
      ms += performance.now() - t0;
      feed(from, Math.min(seconds, from + chunkS));
      t0 = performance.now();
      ctx.resume();
    });
  }
  feed(0, chunkS);
  t0 = performance.now();
  await ctx.startRendering();
  return ms + performance.now() - t0;
}

const _overhead = new Map(); // settings → Promise<ms>
function overhead(seconds, sampleRate, chunkS) {
  const key = `${seconds}|${sampleRate}|${chunkS.toFixed(4)}`;
  if (!_overhead.has(key)) {
    // Best of three: anything slower was the computer being busy.
    const best = async () => {
      let ms = Infinity;
      for (let i = 0; i < 3; i++) ms = Math.min(ms, await renderOverhead(seconds, sampleRate, chunkS));
      return ms;
    };
    _overhead.set(key, best());
  }
  return _overhead.get(key);
}

/** Wait for the AudioWorklets a track loads on its own (worklet synths, pitch shift, sidechain). */
async function workletsReady(track) {
  await track.instrument?._worklet?.ready;
  await track.fx?.compressor?.ready;
}

/**
 * Load one track needs, 0–1 of the audio engine.
 * @param {{ id: string, state?: object, source?: object }} entry  `source`: the live instrument, for its loaded samples
 * @param {{ transport?: object, sampleRate?: number, seconds?: number, fx?: boolean }} [o]  fx: false leaves the FX out
 * @returns {Promise<number|null>} null when the type can't be rendered offline (Vocoder)
 */
export async function measureTrackLoad(entry, { transport = {}, sampleRate = 48000, seconds = COST_SECONDS, fx = true } = {}) {
  if (entry?.id === "vocoder") return null;
  const ctx = offlineContext(seconds, sampleRate);
  if (!ctx) return null;
  const state = { ...(entry.state ?? {}), muted: false, soloed: false, chain: [busiestPattern(entry.state)] };
  const player = new SongPlayer(ctx);
  try {
    const { tracks } = await player.load({ transport: { ...transport, fx: null }, instruments: [{ id: entry.id, state }] }, { sources: [entry.source] });
    const [track] = tracks;
    if (!track) return null;
    // Only the track itself: not the master FX every track shares.
    track.channel.disconnect();
    track.channel.connect(ctx.destination);
    player.masterFx.disconnect();
    if (!fx) track.channel.setFx(null); // a neutral chain still costs something, so take it out
    else if (state.fx?.compSourceId) track.fx?.setSidechainSource(track.channel.input);
    await workletsReady(track);

    player.rewind();
    const stepS = 60 / player.bpm / 4;
    let next = 0;
    const ms = await timedRender(ctx, seconds, stepS * CHUNK_STEPS, (_from, to) => {
      for (; next * stepS + LEAD_S < to + LEAD_S && next * stepS + LEAD_S < seconds; next++) player.tick(0, next * stepS + LEAD_S);
    });
    return Math.max(0, ms - (await overhead(seconds, sampleRate, stepS * CHUNK_STEPS))) / (seconds * 1000);
  } finally {
    player.dispose();
  }
}

/**
 * What an empty render costs on this device (starting it, the pauses): not the
 * track's doing, so it's taken off every result.
 */
async function renderOverhead(seconds, sampleRate, chunkS) {
  const ctx = offlineContext(seconds, sampleRate);
  if (!ctx) return 0;
  const src = ctx.createConstantSource();
  src.offset.value = 0;
  src.connect(ctx.destination);
  src.start(0);
  return timedRender(ctx, seconds, chunkS, () => {});
}

/** Load of the master FX (limiter included), fed with noise. */
export async function measureMasterLoad({ transport = {}, sampleRate = 48000, seconds = COST_SECONDS } = {}) {
  const ctx = offlineContext(seconds, sampleRate);
  if (!ctx) return null;
  const player = new SongPlayer(ctx);
  try {
    await player.load({ transport, instruments: [] });
    const noise = ctx.createBuffer(2, sampleRate, sampleRate);
    for (const c of [0, 1]) noise.getChannelData(c).forEach((_, i, d) => (d[i] = Math.random() * 0.4 - 0.2));
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    src.connect(player.masterGain);
    src.start(0);
    const t0 = performance.now();
    await ctx.startRendering();
    return (performance.now() - t0) / (seconds * 1000);
  } finally {
    player.dispose();
  }
}

/** What to re-measure a track for: everything but the parts that don't change its cost. */
export function costFingerprint({ id, state = {} }) {
  const { muted, soloed, pan, trackName, sections, openPanels, randomize, jamBinding, midiParamBindings, preset, fileData, ...rest } = state;
  return JSON.stringify([id, rest]);
}

/** Per-track results, measured one track at a time. */
export class TrackCosts {
  constructor({ measure = measureTrackLoad, measureMaster = measureMasterLoad } = {}) {
    this._measureTrack = measure;
    this._measureMaster = measureMaster;
    this._results = new WeakMap(); // key → { load, synth, fx, print } | { skipped, print } | { waiting }
    this._listeners = new Set();
    this._run = 0;
    this.busy = false;
    this.master = null;
  }

  onChange(cb) {
    this._listeners.add(cb);
    return () => this._listeners.delete(cb);
  }

  _emit() {
    for (const cb of this._listeners) cb(this);
  }

  /** Last result for a track, or null when it hasn't been measured. */
  get(key) {
    return this._results.get(key) ?? null;
  }

  /** Stop after the render in progress. */
  cancel() {
    this._run++;
    this.busy = false;
  }

  /**
   * Measure every track that is new or changed since last time (`force`: all of them).
   * A newer call replaces one in progress.
   */
  async measure(entries, { transport = {}, sampleRate, force = false } = {}) {
    const run = ++this._run;
    const o = { transport, sampleRate };
    const todo = entries.map((e) => ({ ...e, print: costFingerprint(e) + (transport.bpm ?? "") })).filter((e) => force || this.get(e.key)?.print !== e.print);
    const masterPrint = JSON.stringify(transport.fx ?? {});
    const masterDue = force || this._masterPrint !== masterPrint;
    if (!todo.length && !masterDue) return;
    this.busy = true;
    this._emit();
    try {
      if (!this._warm && todo.length) {
        // The first render also pays for compiling the code: throw it away.
        this._warm = true;
        await this._measureTrack(todo[0], { ...o, seconds: 1 }).catch(() => null);
      }
      for (const e of todo) {
        if (e.source?.audioReady === false) {
          this._results.set(e.key, { waiting: true }); // its sample is still loading, or none is picked
          continue;
        }
        let result = { skipped: true };
        try {
          const load = await this._measureTrack(e, o);
          if (run !== this._run) return;
          if (load != null) {
            const synth = Math.min(load, (await this._measureTrack(e, { ...o, fx: false })) ?? load);
            result = { load, synth, fx: load - synth };
          }
        } catch (err) {
          console.warn(`[track-cost] couldn't measure "${e.id}":`, err);
        }
        if (run !== this._run) return;
        this._results.set(e.key, { ...result, print: e.print });
        this._emit();
      }
      if (masterDue) {
        const master = await this._measureMaster(o).catch(() => null);
        if (run !== this._run) return;
        this.master = master;
        this._masterPrint = masterPrint;
      }
    } finally {
      if (run === this._run) {
        this.busy = false;
        this._emit();
      }
    }
  }
}

/**
 * Compare measured tracks with each other: `share` of the song's total (master FX
 * included), `rel` to the heaviest track, and `heavy` when a track costs well over
 * (1.75×) the average one. Shares, not percent of the engine: live playback has costs of its own.
 */
export function compareLoads(entries, costs) {
  const results = entries.map((e) => costs.get(e.key));
  const loads = results.map((r) => r?.load ?? 0);
  const measured = results.filter((r) => r?.load != null).length;
  const average = loads.reduce((a, b) => a + b, 0) / (measured || 1);
  const total = loads.reduce((a, b) => a + b, 0) + (costs.master ?? 0);
  const max = Math.max(...loads, costs.master ?? 0);
  const compare = (load) => ({ load, share: total ? load / total : 0, rel: max ? load / max : 0 });
  return {
    rows: entries.map((e, i) => {
      const r = results[i];
      const row = { key: e.key, title: e.title, skipped: !!r?.skipped, waiting: !!r?.waiting };
      if (r?.load == null) return row;
      const c = compare(r.load);
      return { ...row, ...c, synth: r.synth, fx: r.fx, heavy: measured >= 3 && r.load >= 1.75 * average };
    }),
    master: costs.master == null ? null : compare(costs.master),
    busy: costs.busy,
  };
}
