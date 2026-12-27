/**
 * SongPlayer — plays a playground song JSON with no UI (architecture-refactor
 * Phase 1). For client projects, generative apps and tests.
 *
 *   const player = new SongPlayer(ctx);
 *   const { tracks, skipped } = await player.load(songJson);
 *   player.play();   // … player.stop();
 *
 * Built from the same pieces the playground uses, so it sounds the same:
 *   registry instrument → Channel (FxChain → volume/mute/solo → pan) → master gain → master FxChain (with safety limiter) → destination
 *   (master volume is applied BEFORE the master FX — same order as <wam-transport>)
 *   PatternTrack per instrument, all driven by one Clock (global/clock.js).
 *
 * v1 scope: step-sequenced synths and drum synths. Types that load audio files
 * or need live input through their UI (loop players, samplers, vocoder) are
 * reported in `skipped`, unless `sources` hands over an instrument that already
 * has its audio loaded (track-cost.js does). Sidechain ducking (compSourceId)
 * isn't routed yet.
 */
import { Clock } from "./clock.js";
import { PatternTrack } from "./pattern-track.js";
import { Channel, gainFaderState } from "./channel.js";
import { FxChain } from "../fx/fx-chain.js";
import { instrumentDef, createInstrument } from "../instruments/registry.js";
import { perfMonitor } from "./perf-monitor.js";
import { TrackLfos } from "./track-lfo.js";
import { lfoTargets } from "./lfo-targets.js";
import { SceneBank } from "./scene-bank.js";

/** Instrument types the headless player can't run yet (need audio files loaded via their UI). */
const UNSUPPORTED = (def) => (!def.sequenced && def.id !== "vocoder") || !!def.samples;

/** Deterministic Mulberry32 PRNG in [0, 1) for repeatable stem renders. */
export function createSeededRng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function foldFollowNote(midi) {
  let m = Number(midi);
  if (!Number.isFinite(m)) return 29;
  while (m > 47) m -= 12;
  while (m < 24) m += 12;
  return m;
}

export class SongPlayer {
  /**
   * @param {AudioContext} ctx
   * @param {{ destination?: AudioNode }} [o]
   */
  constructor(ctx, { destination = ctx.destination } = {}) {
    this.ctx = ctx;
    this.destination = destination;
    this.clock = new Clock(ctx, { bpm: 120 });
    this.clock.onTick((pos) => this._advance(pos));
    this.master = null;
    this.tracks = [];
    this._scenes = null;
  }

  /**
   * Load a song (the playground's `{ transport, instruments: [{ id, state }] }`).
   * Replaces anything loaded before.
   * @param {object} song
   * @param {{
   *   sources?: Array<object|null>,
   *   useScenes?: boolean,
   *   loopScenes?: boolean,
   *   seed?: number|null,
   * }} [o]  `sources`: live instruments whose loaded audio is shared (`adoptSamples`)
   * @returns {{ tracks: object[], skipped: Array<{ id: string, reason: string }> }}
   */
  async load(song, { sources = [], useScenes = false, loopScenes = false, seed = null } = {}) {
    this.dispose();
    this.clock.rewind();
    const t = song.transport ?? {};
    const ctx = this.ctx;

    // Master bus, same order as <wam-transport>: gain (volume/mute) → master FX (ends in safety limiter) → out.
    this.masterGain = ctx.createGain();
    this.masterFx = new FxChain(ctx, { bpm: t.bpm ?? 120, limiterEnabled: 1, limiterDrive: 0 });
    this.masterFx.fromJSON(t.fx);
    if (t.fx?.limiterEnabled == null && t.limiter != null) {
      this.masterFx.set("limiterEnabled", t.limiter ? 1 : 0);
    }
    if (t.fx?.limiterDrive == null && t.limiterDrive != null) {
      this.masterFx.set("limiterDrive", t.limiterDrive);
    }
    this.limiter = this.masterFx.limiter;
    this.masterGain.connect(this.masterFx.input);
    this.masterFx.connect(this.destination);
    /** { volume, muted } for the master (derived gain, see channel.js) */
    this.master = gainFaderState(() => this.masterGain, t.masterVolume ?? 1);
    this.master.muted = !!t.muted;
    this.bpm = t.bpm ?? 120;

    const skipped = [];
    for (const [i, inst] of (song.instruments ?? []).entries()) {
      const def = instrumentDef(inst.id);
      if (!def) {
        skipped.push({ id: inst.id, reason: "unknown instrument type" });
        continue;
      }
      const source = def.samples && typeof sources[i]?.adoptSamples === "function" ? sources[i] : null;
      if (UNSUPPORTED(def) && !source) {
        skipped.push({ id: inst.id, reason: "needs its UI (audio files / live input) — not supported headless yet" });
        continue;
      }
      try {
        const track = this._buildTrack(def, inst.state ?? {}, t, inst.trackName, {
          instanceId: inst.instanceId ?? i,
          entryIndex: i,
          seed,
        });
        this.tracks.push(track);
        if (source) await track.instrument.adoptSamples(source);
      } catch (err) {
        skipped.push({ id: inst.id, reason: String(err?.message ?? err) });
      }
    }

    // Wire cross-track links: sidechain ducking, vocoder modulator/carrier, 808 follow.
    const byId = new Map(this.tracks.map((tr) => [tr.instanceId, tr]));
    const tapFor = (srcTr) => {
      if (!srcTr) return null;
      if (!srcTr.tap) srcTr.tap = srcTr.channel.createTap();
      return srcTr.tap;
    };
    for (const tr of this.tracks) {
      const compId = tr.rawState?.fx?.compSourceId;
      if (tr.fx && compId != null && compId !== "") {
        const src = byId.get(compId);
        if (src && src !== tr) tr.fx.setSidechainSource(tapFor(src));
      }
      if (tr.id === "vocoder") {
        const modId = tr.rawState?.params?._modulatorInstanceId;
        const carId = tr.rawState?.params?._carrierInstanceId;
        if (modId != null && modId !== "") {
          const mod = byId.get(modId);
          if (mod && mod !== tr) tr.instrument.setModulatorSource?.(tapFor(mod));
        }
        if (carId != null && carId !== "") {
          const car = byId.get(carId);
          if (car && car !== tr) tr.instrument.setCarrierSource?.(tapFor(car));
        }
      }
      const followId = tr.rawState?.followId;
      if (followId != null && followId !== "") {
        const src = byId.get(followId);
        if (src && src !== tr) {
          tr.followSource = src;
          tr.followSyncGlide = !!tr.rawState?.followSyncGlide;
          tr.followSyncAttack = !!tr.rawState?.followSyncAttack;
          if (!src.followers) src.followers = [];
          src.followers.push(tr);
        }
      }
    }

    // Granular listening to another track. A track can't feed itself through others.
    for (const tr of this.tracks) {
      const id = tr.rawState?.liveSourceId;
      if (id == null || id === "" || typeof tr.instrument.setLiveSource !== "function") continue;
      const src = byId.get(id);
      let loop = false;
      for (let t = src, n = 0; t && n < 64 && !loop; t = t.liveSource, n++) loop = t === tr;
      if (!src || loop) continue;
      tr.liveSource = src;
      tr.instrument.livePlay = tr.rawState.livePlay ?? "follow";
      tr.instrument.liveBeats = tr.rawState.liveBeats ?? 4;
      tr.instrument.setLiveSource(tapFor(src));
      (src.followers ??= []).push(tr);
    }

    // Optional Scenes arrangement playback
    if (useScenes && Array.isArray(song.scenes?.list) && song.scenes.list.length > 0) {
      this._scenes = new SceneBank();
      this._scenes.fromJSON(song.scenes);
      this._scenes.songLoop = !!loopScenes;
      this._scenes.armSong(null, 0, { ignoreHold: true });
    } else {
      this._scenes = null;
    }

    // Solo: any soloed track silences the others.
    const anySolo = this.tracks.some((tr) => tr.soloed);
    for (const tr of this.tracks) tr.channel.soloSuppressed = anySolo && !tr.soloed;

    return { tracks: this.tracks, skipped };
  }

  _buildTrack(def, state, transport, entryTrackName = "", { instanceId = 0, entryIndex = 0, seed = null } = {}) {
    const ctx = this.ctx;
    const instrument = createInstrument(def, ctx);
    state = instrument.constructor.migrateState?.(state) ?? state; // older saves
    const trackName = String(entryTrackName || state.trackName || "").trim();

    // Sound params (instrument properties); `volume` is the channel fader.
    // Apply `legacyDefault` for params missing in older song JSON so existing songs sound identical.
    const savedParams = state.params ?? {};
    for (const paramDef of instrument.constructor.PARAMS ?? []) {
      if ("legacyDefault" in paramDef && !(paramDef.param in savedParams) && paramDef.param in instrument) {
        instrument[paramDef.param] = paramDef.legacyDefault;
      }
    }
    for (const [key, value] of Object.entries(savedParams)) {
      if (key === "volume" || value == null) continue;
      if (key in instrument) instrument[key] = value;
    }
    instrument._rebake?.();
    instrument.setScale?.(transport.root ?? null, transport.scale ?? null);
    if (state.chordSize != null) instrument.chordSize = state.chordSize;
    if (state.melodicMode != null && "melodicMode" in instrument) instrument.melodicMode = state.melodicMode;
    instrument.bpm = transport.bpm ?? 120;

    const fx = def.noFx ? null : new FxChain(ctx, { bpm: transport.bpm ?? 120, ...(def.fx ?? {}) });
    fx?.fromJSON(state.fx);
    const channel = new Channel(ctx, { volume: state.params?.volume ?? 1, pan: state.pan ?? 0, fx });
    channel.attach(instrument);
    channel.connect(this.masterGain);

    const targets = lfoTargets({ channel, instrument, chain: fx });
    const mods = new TrackLfos({ targets: () => targets });
    mods.fromJSON(state.mods);
    channel.onRest = (resting) => {
      if (!resting) return;
      fx?.clearStepLocks();
      mods.release();
    };
    channel.muted = !!state.muted;

    const patterns = state.patterns ?? (state.steps ? { A: { steps: state.steps } } : { A: { steps: [] } });
    if ("loopBars" in instrument) {
      const firstSteps = Object.values(patterns).find((p) => Array.isArray(p?.steps))?.steps;
      const len = firstSteps?.length || 16;
      const seqSpeed = Number(state.speedMultiplier) || 1;
      instrument.loopBars = len / (16 * seqSpeed);
    }
    const track = new PatternTrack({
      patterns,
      chain: Array.isArray(state.chain) && state.chain.length ? [...state.chain] : [0],
      params: state.patternParams ?? {},
      speed: state.speedMultiplier ?? 1,
    });
    if (seed != null) {
      track.rng = createSeededRng((Number(seed) + entryIndex * 0x9e3779b1) >>> 0);
    }
    return {
      id: def.id,
      instanceId,
      entryIndex,
      rawState: state,
      initialChain: [...track.chain],
      trackName,
      title: trackName || def.label,
      def,
      instrument,
      channel,
      fx,
      track,
      mods,
      soloed: !!state.soloed,
      sceneSilent: false,
      tap: null,
      followSource: null,
      liveSource: null,
      followSyncGlide: false,
      followSyncAttack: false,
      followers: null,
    };
  }

  /** Wait for all AudioWorklets across tracks and master FX to finish loading. */
  async workletsReady() {
    for (const tr of this.tracks) {
      await tr.instrument?._worklet?.ready;
      await tr.instrument?._pitchShiftNode?.ready;
      await tr.fx?.compressor?.ready;
    }
    await this.masterFx?.compressor?.ready;
  }

  get bpm() {
    return this.clock.bpm;
  }

  set bpm(v) {
    this.clock.bpm = v;
    for (const tr of this.tracks) {
      tr.instrument.bpm = v;
      if (tr.fx) tr.fx.bpm = v;
    }
    if (this.masterFx) this.masterFx.bpm = v;
  }

  get playing() {
    return this.clock.running;
  }

  /** Start from the top of every chain. */
  play() {
    if (this.ctx.state === "suspended") this.ctx.resume();
    for (const tr of this.tracks) {
      tr.mods.release();
      tr.track.reset();
    }
    this.clock.start(); // tick 0
  }

  stop() {
    this.clock.stop();
    for (const tr of this.tracks) {
      tr.instrument?.stopDrone?.();
      tr.mods?.release();
      tr.fx?.clearStepLocks?.();
    }
  }

  /**
   * Emit the next clock tick at `time` (offline rendering / tests). In
   * real time, play() lets the clock drive this. `step` is ignored — the
   * clock derives it from the tick count.
   */
  tick(_step, time) {
    return this.clock.advance(time);
  }

  /** Back to the top without starting (before an offline render). */
  rewind() {
    this.clock.rewind();
    if (this._scenes) {
      this._scenes.stop();
      this._scenes.armSong(null, 0, { ignoreHold: true });
    }
    for (const tr of this.tracks) {
      tr.mods.release();
      tr.fx?.clearStepLocks?.();
      tr.track.reset();
      tr.track.silent = false;
      tr.sceneSilent = false;
      if (Array.isArray(tr.initialChain)) {
        tr.track.chain.splice(0, tr.track.chain.length, ...tr.initialChain);
      }
      if (tr.channel?.input?.gain) {
        tr.channel.input.gain.cancelScheduledValues?.(0);
        tr.channel.input.gain.value = 1;
      }
    }
  }

  _applyScene(scene, tick, time) {
    if (!scene) return;
    for (const tr of this.tracks) {
      const cell = scene.cells?.[tr.instanceId];
      if (!cell || cell.hold) continue;
      if (tr.def.sequenced) {
        tr.track.applySceneCell(cell, tick);
      } else if (tr.id !== "vocoder") {
        const silent = !!cell.silent;
        tr.sceneSilent = silent;
        const g = tr.channel?.input?.gain;
        if (g) {
          const t = Math.max(this.ctx.currentTime, Number.isFinite(time) ? time : this.ctx.currentTime);
          const target = silent ? 0 : 1;
          g.cancelScheduledValues?.(t);
          g.setValueAtTime?.(silent ? 1 : 0, t);
          g.linearRampToValueAtTime?.(target, t + 0.01);
        }
      }
      if (cell.params && typeof cell.params === "object") {
        for (const [key, value] of Object.entries(cell.params)) {
          if (key === "volume" || value == null) continue;
          if (key in tr.instrument) tr.instrument[key] = value;
        }
        tr.instrument._rebake?.();
      }
      if (cell.fx && typeof cell.fx === "object" && tr.fx) {
        tr.fx.fromJSON(cell.fx, { resetDefaults: true });
      }
    }
  }

  /** Advance every track to this clock position and trigger what fires. */
  _advance({ tick, step, time, dur }) {
    if (this._scenes) {
      const dueScene = this._scenes.songTick(tick);
      if (dueScene) this._applyScene(dueScene, tick, time);
    }
    for (const tr of this.tracks) {
      perfMonitor.withOwner(tr.title, () => {
        if (tr.id === "vocoder") {
          if (!tr.channel.resting) tr.mods.tick(tick, time, dur);
          return;
        }
        tr.instrument.onTick(step);
        if (!tr.channel.resting) tr.mods.tick(tick, time, dur);
        if (!tr.def.sequenced) {
          if (tr.sceneSilent) return;
          return tr.instrument.trigger(tick, this.bpm, time); // loops follow the clock
        }
        const r = tr.track.tick(tick, time, dur);
        const live = this._livePlays(tr);
        if (tr.liveSource) tr.instrument.holdLive(live === "always" && !tr.track.silent && !tr.channel.resting, time);
        for (const slot of r.slots) {
          if (!tr.channel.resting) tr.fx?.applyStepLocks?.(slot.fires ? slot.step : null, slot.time, slot.dur);
          if (!slot.fires || tr.channel.skipsNotes(tr.instrument)) continue;
          if (tr.followSource || live) continue; // a follower ignores its own pattern
          tr.instrument.triggerSequenceStep(slot.index, slot.step, slot.time, slot.dur);
          tr.mods.noteOn(slot.time); // restarts LFOs set to retrigger
          if (tr.followers?.length) {
            this._triggerFollowers(tr, slot);
          }
        }
      });
    }
  }

  /** What plays a Granular that listens to another track: null (its own pattern), "follow" or "always". */
  _livePlays(tr) {
    if (!tr.liveSource) return null;
    const src = tr.liveSource;
    return tr.instrument.livePlaysNow(!!src.def.sequenced && this._livePlays(src) !== "always");
  }

  _triggerFollowers(srcTr, slot) {
    const rawNote = slot.step?.note;
    const notes = Array.isArray(rawNote) ? rawNote : rawNote != null ? [rawNote] : [];
    const srcMidi = notes.length ? Math.min(...notes) : (srcTr.instrument?.rootMidi ?? 29);
    const noteDur = slot.dur * Math.max(1, Number(slot.step?.length) || 1);
    const baseVel = slot.step?.accent
      ? 1
      : typeof slot.step?.velocity === "number"
        ? slot.step.velocity
        : null;
    const velScale = typeof slot.step?._velScale === "number" ? slot.step._velScale : 1;
    const velocity = baseVel != null ? baseVel * velScale : null;

    for (const follower of srcTr.followers) {
      if (follower.track?.silent || follower.channel?.skipsNotes(follower.instrument)) continue;
      const inst = follower.instrument;
      if (follower.liveSource) {
        if (this._livePlays(follower) !== "follow") continue;
        inst.followNote(noteDur, velocity, slot.time);
        follower.mods.noteOn(slot.time);
        if (follower.followers?.length) this._triggerFollowers(follower, slot);
        continue;
      }
      inst._pendingVelocity = velocity;
      if (follower.followSyncGlide) {
        const g = srcTr.instrument?.glide ?? srcTr.instrument?.portamento;
        inst._pendingGlide = typeof g === "number" ? g : null;
      } else {
        inst._pendingGlide = null;
      }
      const srcAttack = follower.followSyncAttack ? srcTr.instrument?.attack : null;
      inst._pendingAttack = typeof srcAttack === "number" ? srcAttack : null;
      try {
        inst.trigger(foldFollowNote(srcMidi), noteDur, slot.time);
        follower.mods.noteOn(slot.time);
      } finally {
        inst._pendingVelocity = inst._pendingGlide = inst._pendingAttack = null;
      }
    }
  }

  /** Stop and disconnect everything. */
  dispose() {
    this.stop();
    this._scenes = null;
    for (const tr of this.tracks) {
      try { tr.tap?.disconnect?.(); } catch {}
      tr.tap = null;
      tr.followers = null;
      tr.followSource = tr.liveSource = null;
      tr.channel.destroy();
      tr.instrument?.destroy?.();
      tr.fx?.destroy();
    }
    this.masterGain?.disconnect();
    this.masterFx?.disconnect();
    this.masterFx?.destroy();
    this.tracks = [];
    this.master = this.masterGain = this.masterFx = this.limiter = null;
  }
}

export default SongPlayer;
