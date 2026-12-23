/**
 * PerfMonitor — app health stats for "Chrome is getting tired" debugging.
 *
 * Samples once a second (cheap) and keeps a short history plus an incident log
 * of the events most likely behind dropouts, glitches, and dead audio:
 *
 *   Audio      context state, base/output latency, audio-clock rate vs wall
 *              clock, live source voices (started − ended), master peak/RMS,
 *              NaN/Infinity on the master bus, silent-while-playing,
 *              AudioContext.playbackStats underruns where the browser has them,
 *              audio-thread load vs its ceiling (global/render-load.js)
 *   Scheduler  late steps (scheduled in the past = audible glitch), minimum
 *              lead time, longest timer gap (main-thread stall), time spent in
 *              step callbacks (WebAudioSequencer.stats)
 *   Main thread long tasks / long animation frames (with the worst script),
 *              timer drift, frame rate, JS heap, DOM node count
 *   Tracks     how much each track costs (global/track-cost.js), on request
 *   MIDI       messages in/out per second, sysex count, worst 50 ms output
 *              burst, send errors, port connect/disconnect
 *   Page       tab visibility, device changes, uncaught errors
 *
 * Headless (no DOM rendering); the panel is ui/perf-monitor.js. One instance
 * per page: `perfMonitor`.
 *
 *   perfMonitor.attach({ ctx, sequencer, getMasterAnalyser, isOutputExpected, getInstrumentCount });
 *   perfMonitor.attachMidiAccess(access);
 *   perfMonitor.start();
 *   const off = perfMonitor.onSample((snap) => …);
 *   perfMonitor.report(); // JSON-friendly object for "Copy report"
 */

import { RenderLoad } from "./render-load.js";

const HISTORY = 120; // samples (≈ 2 minutes at 1 Hz)
const MAX_INCIDENTS = 100;
const SILENT_RMS = 1e-5;
const MIDI_BURST_BUCKET_MS = 50;
/** Audio-thread load (1 = the ceiling, crackling) where the health panel warns / alarms. */
export const LOAD_WARN = 0.7;
export const LOAD_BAD = 0.9;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export const HEALTH = Object.freeze({ OK: "ok", WARN: "warn", BAD: "bad" });

// ---- Page-wide audio tracking (all apps, all tabs) ---------------------------
//
// "Chrome needs a restart" problems usually live outside one page: every tab's
// AudioContext renders into the same audio output, so a forgotten tab (or an
// agent-opened one) still playing eats the shared budget. installPageAudioTracker()
// (called once from src/site/app.js, before any app mounts) wraps the
// AudioContext constructor to count this page's contexts, and announces them
// over a BroadcastChannel so every wam tab can see the others.

const PEER_CHANNEL = "wam-perf-peers";
const PEER_TTL_MS = 6000;
const _pageContexts = new Set(); // WeakRef<AudioContext>
const _peers = new Map(); // tab id → { ...announcement, seen }
const _tabId = Math.random().toString(36).slice(2, 10);
let _peerChannel = null;

/** This page's live (not closed) AudioContexts. */
export function pageAudioContexts() {
  const out = [];
  for (const ref of _pageContexts) {
    const c = ref.deref?.() ?? ref;
    if (!c || c.state === "closed") _pageContexts.delete(ref);
    else out.push(c);
  }
  return out;
}

/** Other wam tabs heard from in the last few seconds. */
export function peerTabs() {
  const t = Date.now();
  for (const [id, p] of _peers) if (t - p.seen > PEER_TTL_MS) _peers.delete(id);
  return [..._peers.values()];
}

let sharedPlaying = null; // set by PerfMonitor.attach (is this tab playing?)

function announce() {
  const ctxs = pageAudioContexts();
  try {
    _peerChannel?.postMessage({
      id: _tabId,
      route: typeof location !== "undefined" ? location.hash || "/" : "",
      visible: typeof document !== "undefined" ? !document.hidden : true,
      contexts: ctxs.length,
      running: ctxs.filter((c) => c.state === "running").length,
      playing: !!sharedPlaying?.(),
    });
  } catch {}
}

export function installPageAudioTracker() {
  if (typeof globalThis === "undefined" || globalThis.__wamAudioTracker) return;
  globalThis.__wamAudioTracker = true;
  const Orig = globalThis.AudioContext;
  if (typeof Orig === "function") {
    const track = (ctx) => _pageContexts.add(typeof WeakRef === "function" ? new WeakRef(ctx) : ctx);
    // Subclass keeps instanceof / prototype behavior intact.
    const Tracked = class AudioContext extends Orig {
      constructor(...args) {
        super(...args);
        track(this);
      }
    };
    globalThis.AudioContext = Tracked;
    if (globalThis.webkitAudioContext === Orig) globalThis.webkitAudioContext = Tracked;
  }
  if (typeof BroadcastChannel === "function") {
    _peerChannel = new BroadcastChannel(PEER_CHANNEL);
    _peerChannel.onmessage = (e) => {
      const d = e.data;
      if (d?.bye) _peers.delete(d.id);
      else if (d?.id && d.id !== _tabId) _peers.set(d.id, { ...d, seen: Date.now() });
    };
    announce();
    setInterval(announce, 2000);
    globalThis.addEventListener?.("pagehide", () => {
      try {
        _peerChannel.postMessage({ id: _tabId, bye: true });
      } catch {}
    });
  }
}

export class PerfMonitor {
  constructor() {
    this._ctx = null;
    this._sequencer = null;
    this._getMasterAnalyser = () => null;
    this._isOutputExpected = () => false;
    this._getInstrumentCount = () => 0;
    this._getOutputRoute = () => null;
    this._resetOutput = null;
    this._renderLoad = null;
    this._watchLoad = false;
    this._getTracks = null;
    this._costs = null; // TrackCosts, loaded on first use
    this._compareLoads = null;
    this._tracksDirtyAt = 0; // last edit that could change a track's cost (-1: up to date)

    this._timer = null;
    this._intervalMs = 1000;
    this._listeners = new Set();
    this._cleanups = [];
    this._startedAt = now();

    this.history = [];
    this.incidents = [];
    this.latest = null;

    // Windowed counters (reset every sample)
    this._win = this._freshWindow();
    // Running totals
    this.totals = { late: 0, longTasks: 0, errors: 0, midiIn: 0, midiOut: 0, sysex: 0, midiErrors: 0, sourcesCreated: 0 };
    this.liveSources = 0;
    // Per-owner source counts: who is creating voices (see withOwner()).
    this._owner = null;
    this._owners = new Map(); // label → { created, live, peakLive, prevCreated }
    this.peakLiveSources = 0;

    this._lastSampleWall = 0;
    this._lastAudioTime = 0;
    this._lastAudioWall = 0;
    this._silentSamples = 0;
    this._nanReported = false;
    this._midiBucket = -1;
    this._midiBucketCount = 0;
    this._baselineHeap = null;
    this._baselineDom = null;
    this._lastState = null;
    this._timeBuf = null;
    this._midiPortsSeen = new WeakSet();
  }

  _freshWindow() {
    return {
      longTaskCount: 0,
      longTaskMs: 0,
      worstTaskMs: 0,
      worstTaskSource: null,
      frames: 0,
      midiIn: 0,
      midiOut: 0,
      midiBytes: 0,
      sysex: 0,
      midiBurst: 0,
      errors: 0,
    };
  }

  // ---- wiring -------------------------------------------------------------

  /**
   * @param {object} o
   * @param {BaseAudioContext} o.ctx
   * @param {object} [o.sequencer]           WebAudioSequencer (has .stats / .resetStats())
   * @param {() => AnalyserNode|null} [o.getMasterAnalyser]
   * @param {() => boolean} [o.isOutputExpected]  playing, unmuted, volume > 0
   * @param {() => number} [o.getInstrumentCount]
   * @param {() => string|null} [o.getOutputRoute]  "direct" | "element" (global/media-session.js)
   * @param {() => Promise<string>} [o.resetOutput]  rebuild the audio output without a reload
   * @param {() => { transport: () => object, tracks: Array<{ key: object, title: string, id: string, source: object, state: () => object }> }} [o.getTracks]
   *   the song's tracks, for per-track load (key: anything stable per track, e.g. its controls)
   */
  attach({ ctx, sequencer, getMasterAnalyser, isOutputExpected, getInstrumentCount, getOutputRoute, resetOutput, getTracks } = {}) {
    if (ctx && ctx !== this._ctx) {
      this._ctx = ctx;
      this._lastState = ctx.state;
      this._lastAudioTime = ctx.currentTime;
      this._lastAudioWall = now();
      this._patchSourceCreation(ctx);
      this._renderLoad?.destroy();
      this._renderLoad = null;
      if (this.running) this._startRenderLoad();
      const onState = () => {
        const prev = this._lastState;
        this._lastState = ctx.state;
        if (prev === ctx.state) return; // Chrome can fire statechange without a change
        this.incident(ctx.state === "running" ? HEALTH.OK : HEALTH.BAD, `AudioContext ${prev} → ${ctx.state}`);
      };
      ctx.addEventListener?.("statechange", onState);
      // Newer Chrome fires "error" on the context when the output device fails.
      const onCtxError = (e) => this.incident(HEALTH.BAD, `AudioContext error: ${e?.message ?? e?.type ?? "unknown"}`);
      ctx.addEventListener?.("error", onCtxError);
      this._cleanups.push(() => {
        ctx.removeEventListener?.("statechange", onState);
        ctx.removeEventListener?.("error", onCtxError);
      });
    }
    if (sequencer) this._sequencer = sequencer;
    if (getMasterAnalyser) this._getMasterAnalyser = getMasterAnalyser;
    if (isOutputExpected) {
      this._isOutputExpected = isOutputExpected;
      sharedPlaying = isOutputExpected;
    }
    if (getInstrumentCount) this._getInstrumentCount = getInstrumentCount;
    if (getOutputRoute) this._getOutputRoute = getOutputRoute;
    if (resetOutput) this._resetOutput = resetOutput;
    if (getTracks) this._getTracks = getTracks;
    return this;
  }

  _startRenderLoad() {
    if (!this._ctx || this._renderLoad) return;
    this._renderLoad = new RenderLoad(this._ctx);
    this._renderLoad.continuous = this._watchLoad;
  }

  /** Measure the audio load every second (panel open) instead of now and then. */
  set watchLoad(on) {
    this._watchLoad = !!on;
    if (this._renderLoad) this._renderLoad.continuous = this._watchLoad;
  }

  /** Is there a song whose tracks can be measured? */
  get hasTracks() {
    return !!this._getTracks?.().tracks.length;
  }

  /** A track was edited: its load is out of date (refreshTrackLoads waits for a pause in edits). */
  markTracksChanged() {
    this._tracksDirtyAt = now();
  }

  /**
   * Measure the tracks that changed since last time (all of them with `force`).
   * Runs beside live playback, one track at a time; see global/track-cost.js.
   */
  async measureTracks({ force = false } = {}) {
    if (!this._getTracks) return;
    this._tracksDirtyAt = -1;
    if (!this._costs) {
      // On demand: it pulls in the song player, and song-player.js imports this file.
      const { TrackCosts, compareLoads, canMeasureCost } = await import("./track-cost.js");
      if (!canMeasureCost()) return;
      this._compareLoads = compareLoads;
      this._costs ??= new TrackCosts();
    }
    const { transport, tracks } = this._getTracks();
    const entries = tracks.map((t) => ({ key: t.key, id: t.id, source: t.source, state: t.state() }));
    this._costsCount = tracks.length;
    await this._costs.measure(entries, { transport: transport(), sampleRate: this._ctx?.sampleRate, force });
  }

  /** Called every second while the Health panel is open: re-measures once edits settle or tracks change. */
  refreshTrackLoads() {
    if (!this._getTracks || this._costs?.busy) return;
    const { tracks } = this._getTracks();
    if (!tracks.length) return;
    // A phone has little to spare while it plays: leave it to the Measure button there.
    if (this._isOutputExpected() && globalThis.matchMedia?.("(pointer: coarse)")?.matches) return;
    const loaded = tracks.some((t) => this._costs?.get(t.key)?.waiting && t.source?.audioReady);
    const changed = this._costs && this._costsCount !== tracks.length;
    const edited = this._tracksDirtyAt >= 0 && now() - this._tracksDirtyAt > 2500;
    if (loaded || changed || edited) this.measureTracks();
  }

  /** Per-track loads compared with each other (`compareLoads`), or null before anything was measured. */
  trackLoads() {
    if (!this._costs || !this._getTracks) return null;
    return this._compareLoads(this._getTracks().tracks, this._costs);
  }

  /** Rebuild the audio output (Health panel button). Logged, so a report shows when it was tried. */
  async resetOutput() {
    if (!this._resetOutput) return;
    try {
      const route = await this._resetOutput();
      this.incident(HEALTH.OK, `Audio output reset by hand (${route} route)`);
    } catch (err) {
      this.incident(HEALTH.BAD, `Audio output reset failed: ${err?.message ?? err}`);
    }
  }

  /**
   * Count source voices: wrap this context's source factories so each started
   * node bumps `liveSources` until its "ended" event. A count that only climbs
   * means notes are started without a stop() — a leak that tires the audio thread.
   */
  _patchSourceCreation(ctx) {
    const mon = this;
    for (const name of ["createOscillator", "createBufferSource", "createConstantSource"]) {
      const orig = ctx[name];
      if (typeof orig !== "function" || orig.__wamPerf) continue;
      const wrapped = function (...args) {
        const node = orig.apply(this, args);
        mon._trackSource(node);
        return node;
      };
      wrapped.__wamPerf = true;
      ctx[name] = wrapped;
    }
  }

  /**
   * Attribute every source node created while `fn` runs to `label` (e.g. the
   * track title). Synchronous only: grains/timers scheduled later fall under
   * "other". Nested calls restore the outer owner.
   */
  withOwner(label, fn) {
    const prev = this._owner;
    this._owner = label || null;
    try {
      return fn();
    } finally {
      this._owner = prev;
    }
  }

  _ownerStats(label) {
    let o = this._owners.get(label);
    if (!o) this._owners.set(label, (o = { created: 0, live: 0, peakLive: 0, prevCreated: 0 }));
    return o;
  }

  _trackSource(node) {
    if (!node) return;
    this.totals.sourcesCreated++;
    const own = this._ownerStats(this._owner ?? "other");
    own.created++;
    const start = node.start;
    if (typeof start !== "function") return;
    const mon = this;
    let counted = false;
    node.start = function (...args) {
      const r = start.apply(this, args);
      if (!counted) {
        counted = true;
        mon.liveSources++;
        own.live++;
        if (own.live > own.peakLive) own.peakLive = own.live;
        if (mon.liveSources > mon.peakLiveSources) mon.peakLiveSources = mon.liveSources;
        node.addEventListener?.(
          "ended",
          () => {
            mon.liveSources--;
            own.live--;
          },
          { once: true },
        );
      }
      return r;
    };
  }

  /** Share the page's single MIDIAccess: counts traffic + logs connects/disconnects. Never opens a port. */
  attachMidiAccess(access) {
    if (!access || this._midiAccess === access) return;
    this._midiAccess = access;
    const watch = () => {
      for (const input of access.inputs?.values?.() ?? []) {
        // Only listen to ports something else already opened: adding a
        // midimessage listener implicitly opens a port.
        if (input.connection !== "open" || this._midiPortsSeen.has(input)) continue;
        this._midiPortsSeen.add(input);
        input.addEventListener?.("midimessage", () => this.countMidiIn());
      }
    };
    const onState = (e) => {
      const p = e?.port;
      if (p && (e.port.state === "disconnected" || e.port.state === "connected") && p._wamLastState !== p.state) {
        p._wamLastState = p.state;
        this.incident(
          p.state === "disconnected" ? HEALTH.WARN : HEALTH.OK,
          `MIDI ${p.type ?? "port"} ${p.state}: ${p.name ?? p.id ?? "?"}`,
        );
      }
      watch();
    };
    access.addEventListener?.("statechange", onState);
    this._cleanups.push(() => access.removeEventListener?.("statechange", onState));
    watch();
    // Ports opened later by other modules (no statechange guaranteed): re-scan each sample.
    this._midiWatch = watch;
  }

  countMidiIn(n = 1) {
    this._win.midiIn += n;
    this.totals.midiIn += n;
  }

  /** Wrap MIDIOutput.prototype.send once to count every outgoing message from any module. */
  _patchMidiOut() {
    const proto = globalThis.MIDIOutput?.prototype;
    if (!proto || typeof proto.send !== "function" || proto.send.__wamPerf) return;
    const orig = proto.send;
    const mon = this;
    const wrapped = function (data, timestamp) {
      mon._countMidiOut(data);
      try {
        return orig.call(this, data, timestamp);
      } catch (err) {
        mon.totals.midiErrors++;
        mon.incident(HEALTH.BAD, `MIDI send failed (${this?.name ?? "output"}): ${err?.message ?? err}`);
        throw err;
      }
    };
    wrapped.__wamPerf = true;
    proto.send = wrapped;
  }

  _countMidiOut(data) {
    const w = this._win;
    const len = data?.length ?? 0;
    w.midiOut++;
    w.midiBytes += len;
    this.totals.midiOut++;
    if (data?.[0] === 0xf0) {
      w.sysex++;
      this.totals.sysex++;
    }
    const bucket = Math.floor(now() / MIDI_BURST_BUCKET_MS);
    if (bucket !== this._midiBucket) {
      this._midiBucket = bucket;
      this._midiBucketCount = 0;
    }
    this._midiBucketCount++;
    if (this._midiBucketCount > w.midiBurst) w.midiBurst = this._midiBucketCount;
  }

  _observePage() {
    if (typeof window === "undefined") return;
    // Long animation frames (Chrome 123+) carry script attribution; fall back to long tasks.
    const PO = globalThis.PerformanceObserver;
    const types = PO?.supportedEntryTypes ?? [];
    const type = types.includes("long-animation-frame") ? "long-animation-frame" : types.includes("longtask") ? "longtask" : null;
    if (type) {
      try {
        const obs = new PO((list) => {
          for (const e of list.getEntries()) {
            const w = this._win;
            const dur = type === "long-animation-frame" ? (e.blockingDuration ?? e.duration) : e.duration;
            if (type === "long-animation-frame" && !(dur > 0)) continue;
            w.longTaskCount++;
            w.longTaskMs += dur;
            this.totals.longTasks++;
            if (e.duration > w.worstTaskMs) {
              w.worstTaskMs = e.duration;
              const s = [...(e.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0];
              w.worstTaskSource = s ? `${s.invoker || s.invokerType || "script"} @ ${shortUrl(s.sourceURL)}` : null;
            }
          }
        });
        obs.observe({ type, buffered: false });
        this._longTaskType = type;
        this._cleanups.push(() => obs.disconnect());
      } catch {
        this._longTaskType = null;
      }
    }

    // Frame counter (rAF is throttled/paused in hidden tabs; reported as such).
    if (typeof requestAnimationFrame === "function") {
      let alive = true;
      const loop = () => {
        if (!alive) return;
        this._win.frames++;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      this._cleanups.push(() => (alive = false));
    }

    const onErr = (e) => {
      this._win.errors++;
      this.totals.errors++;
      const msg = e?.reason?.message ?? e?.reason ?? e?.message ?? "error";
      this.incident(HEALTH.WARN, `Uncaught: ${String(msg).slice(0, 160)}`);
    };
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onErr);

    const onVis = () => {
      if (document.hidden && this._isOutputExpected()) {
        this._hiddenWhilePlaying = true;
        this.incident(HEALTH.WARN, "Tab hidden while playing (Chrome throttles timers in background tabs)");
      } else if (!document.hidden && this._hiddenWhilePlaying) {
        this._hiddenWhilePlaying = false;
        this.incident(HEALTH.OK, "Tab visible again");
      }
    };
    document.addEventListener("visibilitychange", onVis);

    const md = navigator.mediaDevices;
    const onDev = () => this.incident(HEALTH.WARN, "Media device list changed (headphones / interface plugged or unplugged)");
    md?.addEventListener?.("devicechange", onDev);

    this._cleanups.push(() => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onErr);
      document.removeEventListener("visibilitychange", onVis);
      md?.removeEventListener?.("devicechange", onDev);
    });
  }

  // ---- lifecycle ----------------------------------------------------------

  start(intervalMs = 1000) {
    if (this._timer) return this;
    this._intervalMs = intervalMs;
    this._startedAt = now();
    this._lastSampleWall = now();
    this._patchMidiOut();
    this._observePage();
    this._startRenderLoad();
    this._timer = setInterval(() => this.sample(), intervalMs);
    return this;
  }

  stop() {
    clearInterval(this._timer);
    this._timer = null;
    this._renderLoad?.destroy();
    this._renderLoad = null;
    for (const fn of this._cleanups.splice(0)) fn();
  }

  get running() {
    return this._timer !== null;
  }

  onSample(cb) {
    this._listeners.add(cb);
    return () => this._listeners.delete(cb);
  }

  incident(level, message) {
    const t = now();
    const last = this.incidents[this.incidents.length - 1];
    // Collapse repeats so a stuck condition doesn't flood the log.
    if (last && last.message === message && t - last.t < 10_000) {
      last.count++;
      last.t = t;
      return;
    }
    this.incidents.push({ t, at: new Date().toISOString(), level, message, count: 1 });
    if (this.incidents.length > MAX_INCIDENTS) this.incidents.shift();
  }

  clear() {
    this.history = [];
    this.incidents = [];
    for (const k of Object.keys(this.totals)) this.totals[k] = 0;
    this.peakLiveSources = this.liveSources;
    for (const o of this._owners.values()) {
      o.created = o.prevCreated = 0;
      o.peakLive = o.live;
    }
    this._baselineHeap = null;
    this._baselineDom = null;
    this._nanReported = false;
    this._sequencer?.resetStats?.();
    this._win = this._freshWindow();
  }

  // ---- sampling -----------------------------------------------------------

  sample() {
    const wall = now();
    const dtSec = Math.max(0.001, (wall - this._lastSampleWall) / 1000);
    const timerDriftMs = Math.max(0, wall - this._lastSampleWall - this._intervalMs);
    this._lastSampleWall = wall;
    this._midiWatch?.();

    const ctx = this._ctx;
    const w = this._win;
    this._win = this._freshWindow();

    // Audio context
    let audioClockRate = null;
    if (ctx) {
      const t = ctx.currentTime;
      const audioDtSec = (wall - this._lastAudioWall) / 1000;
      // Skip very short windows: currentTime advances in 128-frame render quanta.
      if (ctx.state === "running" && this._lastState === "running" && audioDtSec > 0.25) {
        audioClockRate = (t - this._lastAudioTime) / audioDtSec;
      }
      this._lastAudioTime = t;
      this._lastAudioWall = wall;
    }
    const playbackStats = readPlaybackStats(ctx);

    // Scheduler
    const seqStats = this._sequencer?.stats ? { ...this._sequencer.stats } : null;
    this._sequencer?.resetStats?.();
    if (seqStats) this.totals.late += seqStats.late;

    // Master output
    const out = this._readMaster();
    const expected = !!this._isOutputExpected();

    // Memory / DOM
    const mem = globalThis.performance?.memory;
    const heapMB = mem ? mem.usedJSHeapSize / 1048576 : null;
    const heapLimitMB = mem ? mem.jsHeapSizeLimit / 1048576 : null;
    const domNodes = typeof document !== "undefined" ? document.getElementsByTagName("*").length : null;
    if (this._baselineHeap == null && heapMB != null) this._baselineHeap = heapMB;
    if (this._baselineDom == null && domNodes != null) this._baselineDom = domNodes;

    const snap = {
      t: wall,
      uptimeSec: (wall - this._startedAt) / 1000,
      hidden: typeof document !== "undefined" ? !!document.hidden : false,
      playing: expected,
      audio: {
        state: ctx?.state ?? "none",
        sampleRate: ctx?.sampleRate ?? null,
        outputRoute: this._getOutputRoute(),
        baseLatencyMs: ctx?.baseLatency != null ? ctx.baseLatency * 1000 : null,
        outputLatencyMs: ctx?.outputLatency != null ? ctx.outputLatency * 1000 : null,
        clockRate: audioClockRate,
        liveSources: this.liveSources,
        peakLiveSources: this.peakLiveSources,
        sourcesCreatedPerSec: null,
        peakDb: out.peakDb,
        rmsDb: out.rmsDb,
        nonFinite: out.nonFinite,
        playbackStats,
        load: this._renderLoad?.latest?.load ?? null,
        loadPeak: this._renderLoad?.latest?.peak ?? null,
      },
      scheduler: seqStats
        ? {
            running: !!this._sequencer.running,
            ticks: seqStats.ticks,
            steps: seqStats.steps,
            late: seqStats.late,
            minLeadMs: Number.isFinite(seqStats.minLeadMs) ? seqStats.minLeadMs : null,
            maxGapMs: seqStats.maxGapMs,
            maxWorkMs: seqStats.maxWorkMs,
            workPct: (seqStats.workMs / (dtSec * 1000)) * 100,
          }
        : null,
      main: {
        longTaskType: this._longTaskType ?? null,
        longTasks: w.longTaskCount,
        longTaskMs: w.longTaskMs,
        worstTaskMs: w.worstTaskMs,
        worstTaskSource: w.worstTaskSource,
        fps: w.frames / dtSec,
        timerDriftMs,
        heapMB,
        heapLimitMB,
        heapGrowthMB: heapMB != null && this._baselineHeap != null ? heapMB - this._baselineHeap : null,
        domNodes,
        domGrowth: domNodes != null && this._baselineDom != null ? domNodes - this._baselineDom : null,
        errors: w.errors,
      },
      midi: {
        inPerSec: w.midiIn / dtSec,
        outPerSec: w.midiOut / dtSec,
        outBytesPerSec: w.midiBytes / dtSec,
        sysex: w.sysex,
        worstBurst: w.midiBurst,
      },
      instruments: this._getInstrumentCount(),
      page: this._pageStats(),
    };
    snap.audio.sourcesCreatedPerSec = this._sourcesCreatedRate(dtSec);
    snap.audio.sourcesByOwner = this._ownerRates(dtSec);

    snap.issues = this._assess(snap, expected);
    snap.health = snap.issues.some((i) => i.level === HEALTH.BAD)
      ? HEALTH.BAD
      : snap.issues.some((i) => i.level === HEALTH.WARN)
        ? HEALTH.WARN
        : HEALTH.OK;
    for (const i of snap.issues) if (i.log) this.incident(i.level, i.text);

    this.latest = snap;
    this.history.push(snap);
    if (this.history.length > HISTORY) this.history.shift();
    for (const cb of this._listeners) cb(snap);
    return snap;
  }

  _pageStats() {
    const ctxs = pageAudioContexts();
    const peers = peerTabs();
    return {
      contexts: ctxs.length,
      runningContexts: ctxs.filter((c) => c.state === "running").length,
      otherTabs: peers.length,
      otherTabsRunningAudio: peers.filter((p) => p.running > 0).length,
      otherTabsPlaying: peers.filter((p) => p.playing).length,
      otherTabRoutes: peers.filter((p) => p.running > 0).map((p) => p.route),
    };
  }

  _sourcesCreatedRate(dtSec) {
    const total = this.totals.sourcesCreated;
    const prev = this._prevSourcesCreated ?? total;
    this._prevSourcesCreated = total;
    return (total - prev) / dtSec;
  }

  /** Per-owner breakdown, busiest first: created/s, live, peak live, total created. */
  _ownerRates(dtSec) {
    const out = [];
    for (const [owner, o] of this._owners) {
      const perSec = (o.created - o.prevCreated) / dtSec;
      o.prevCreated = o.created;
      out.push({ owner, perSec, live: o.live, peakLive: o.peakLive, created: o.created });
    }
    return out.sort((a, b) => b.perSec - a.perSec || b.live - a.live);
  }

  _readMaster() {
    const an = this._getMasterAnalyser?.();
    if (!an || typeof an.getFloatTimeDomainData !== "function") return { peakDb: null, rmsDb: null, nonFinite: false };
    if (!this._timeBuf || this._timeBuf.length !== an.fftSize) this._timeBuf = new Float32Array(an.fftSize);
    const buf = this._timeBuf;
    an.getFloatTimeDomainData(buf);
    let peak = 0;
    let sum = 0;
    let nonFinite = false;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      if (!Number.isFinite(v)) {
        nonFinite = true;
        continue;
      }
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    return { peakDb: toDb(peak), rmsDb: toDb(rms), rms, nonFinite };
  }

  /** Turn a snapshot into issues: { level, text, log? } — `log` ones also land in the incident log. */
  _assess(s, expected) {
    const issues = [];
    const add = (level, text, log = false) => issues.push({ level, text, log });
    const a = s.audio;
    const sc = s.scheduler;
    const m = s.main;

    if (this._ctx && a.state !== "running") add(HEALTH.BAD, `AudioContext is ${a.state}`);
    if (a.nonFinite) {
      add(HEALTH.BAD, "NaN/Infinity on master bus: a filter or param blew up (audio stays dead until reload)", !this._nanReported);
      this._nanReported = true;
    }
    if (a.clockRate != null && Math.abs(a.clockRate - 1) > 0.03) {
      add(HEALTH.BAD, `Audio clock running at ${(a.clockRate * 100).toFixed(1)}% of wall time (audio thread stalling or device glitch)`, true);
    }
    const ps = a.playbackStats;
    if (ps?.underrunEventsDelta > 0) add(HEALTH.BAD, `${ps.underrunEventsDelta} audio underrun(s) (output glitched)`, true);

    if (a.load != null) {
      const pct = `${Math.round(a.load * 100)}%`;
      if (a.load >= LOAD_BAD) add(HEALTH.BAD, `Audio engine at ${pct} of its limit: expect crackling. Removing a heavy track helps (muting doesn't)`, true);
      else if (a.load >= LOAD_WARN) add(HEALTH.WARN, `Audio engine at ${pct} of its limit`);
    }

    if (sc?.running) {
      if (sc.late > 0) add(HEALTH.BAD, `${sc.late} step(s) scheduled late (notes dropped or glitched)`, true);
      else if (sc.minLeadMs != null && sc.minLeadMs < 25) add(HEALTH.WARN, `Scheduler headroom low (${sc.minLeadMs.toFixed(0)} ms)`);
      if (sc.maxGapMs > 90) add(HEALTH.WARN, `Scheduler timer stalled ${sc.maxGapMs.toFixed(0)} ms${s.hidden ? " (tab hidden)" : ""}`, sc.maxGapMs > 150);
      if (sc.maxWorkMs > 15) add(HEALTH.WARN, `Slow step: ${sc.maxWorkMs.toFixed(1)} ms building notes for one step`, sc.maxWorkMs > 40);
    }

    if (expected && !a.nonFinite && a.rmsDb != null && a.rmsDb < toDb(SILENT_RMS) && a.liveSources > 0) {
      this._silentSamples++;
      if (this._silentSamples >= 3) add(HEALTH.BAD, "Master output silent while playing with voices active", this._silentSamples === 3);
    } else {
      this._silentSamples = 0;
    }

    if (a.liveSources > 600) add(HEALTH.BAD, `${a.liveSources} live voices (possible leak: sources started without stop)`, true);
    else if (a.liveSources > 250) add(HEALTH.WARN, `${a.liveSources} live voices`);

    if (m.worstTaskMs > 200) add(HEALTH.WARN, `Main thread blocked ${m.worstTaskMs.toFixed(0)} ms${m.worstTaskSource ? ` by ${m.worstTaskSource}` : ""}`, true);
    else if (m.longTaskMs > 150) add(HEALTH.WARN, `Main thread busy (${m.longTaskMs.toFixed(0)} ms long tasks/s)`);
    if (m.heapMB != null && m.heapLimitMB && m.heapMB / m.heapLimitMB > 0.7) add(HEALTH.WARN, `JS heap at ${m.heapMB.toFixed(0)} / ${m.heapLimitMB.toFixed(0)} MB`, true);
    if (m.domGrowth != null && m.domGrowth > 5000) add(HEALTH.WARN, `DOM grew by ${m.domGrowth} nodes since start`);

    if (s.midi.worstBurst > 40) add(HEALTH.WARN, `MIDI output burst: ${s.midi.worstBurst} msgs in 50 ms (can wedge Windows MIDI drivers)`, true);
    else if (s.midi.outPerSec > 400) add(HEALTH.WARN, `Heavy MIDI output (${s.midi.outPerSec.toFixed(0)} msg/s)`);
    if (s.midi.sysex > 30) add(HEALTH.WARN, `${s.midi.sysex} sysex messages in 1 s`, true);

    if (s.hidden && expected) add(HEALTH.WARN, "Tab is hidden; timers are throttled");

    const pg = s.page;
    if (pg.runningContexts > 1) add(HEALTH.WARN, `${pg.runningContexts} AudioContexts running in this page (expected 1)`, true);
    if (pg.otherTabsRunningAudio > 0) {
      add(
        HEALTH.WARN,
        `${pg.otherTabsRunningAudio} other wam tab(s) running audio (${pg.otherTabRoutes.join(", ")}); they share Chrome's audio output`,
        true,
      );
    }
    return issues;
  }

  /** JSON-friendly diagnostic bundle (for "Copy report" → paste into an issue or agent chat). */
  report() {
    const h = this.history;
    const pick = (fn) => h.map(fn).filter((v) => v != null && Number.isFinite(v));
    const stat = (arr) => (arr.length ? { min: round(Math.min(...arr)), max: round(Math.max(...arr)), last: round(arr[arr.length - 1]) } : null);
    return {
      generatedAt: new Date().toISOString(),
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      hardwareConcurrency: typeof navigator !== "undefined" ? navigator.hardwareConcurrency : null,
      uptimeSec: round((now() - this._startedAt) / 1000),
      totals: { ...this.totals, peakLiveSources: this.peakLiveSources },
      latest: this.latest,
      trackLoads: this.trackLoads()?.rows.map(({ key, ...r }) => (r.load == null ? r : { ...r, load: round(r.load), share: round(r.share), rel: round(r.rel), synth: round(r.synth), fx: round(r.fx) })) ?? null,
      trends: {
        windowSec: h.length,
        liveSources: stat(pick((s) => s.audio.liveSources)),
        audioLoad: stat(pick((s) => s.audio.load)),
        audioLoadPeak: stat(pick((s) => s.audio.loadPeak)),
        clockRate: stat(pick((s) => s.audio.clockRate)),
        minLeadMs: stat(pick((s) => s.scheduler?.minLeadMs)),
        maxGapMs: stat(pick((s) => s.scheduler?.maxGapMs)),
        heapMB: stat(pick((s) => s.main.heapMB)),
        domNodes: stat(pick((s) => s.main.domNodes)),
        longTaskMs: stat(pick((s) => s.main.longTaskMs)),
        midiOutPerSec: stat(pick((s) => s.midi.outPerSec)),
      },
      incidents: this.incidents.map(({ at, level, message, count }) => ({ at, level, message, count })),
    };
  }
}

/** Chrome's AudioContext.playbackStats (where shipped). Returns numbers it exposes plus an underrun delta. */
let _lastUnderruns = null;
function readPlaybackStats(ctx) {
  const ps = ctx?.playbackStats;
  if (!ps) return null;
  const out = {};
  for (const k of ["underrunEvents", "underrunDuration", "totalDuration", "averageLatency", "minimumLatency", "maximumLatency"]) {
    if (typeof ps[k] === "number") out[k] = ps[k];
  }
  if (typeof out.underrunEvents === "number") {
    out.underrunEventsDelta = _lastUnderruns == null ? 0 : out.underrunEvents - _lastUnderruns;
    _lastUnderruns = out.underrunEvents;
  }
  return out;
}

function toDb(v) {
  return v > 0 ? 20 * Math.log10(v) : -Infinity;
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}

function shortUrl(u) {
  if (!u) return "?";
  try {
    const p = new URL(u).pathname;
    return p.split("/").slice(-2).join("/");
  } catch {
    return String(u).slice(-40);
  }
}

export const perfMonitor = new PerfMonitor();
export default perfMonitor;
