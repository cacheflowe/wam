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

/** Instrument types the headless player can't run yet (need files / live input via their UI). */
const UNSUPPORTED = (def) => !def.sequenced || !!def.samples || def.id === "vocoder";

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
  }

  /**
   * Load a song (the playground's `{ transport, instruments: [{ id, state }] }`).
   * Replaces anything loaded before.
   * @param {object} song
   * @param {{ sources?: Array<object|null> }} [o]  per instrument entry: a live instrument of the
   *   same type whose loaded audio is shared (`adoptSamples`), for types that load files
   * @returns {{ tracks: object[], skipped: Array<{ id: string, reason: string }> }}
   */
  async load(song, { sources = [] } = {}) {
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
        const track = this._buildTrack(def, inst.state ?? {}, t, inst.trackName);
        this.tracks.push(track);
        if (source) await track.instrument.adoptSamples(source);
      } catch (err) {
        skipped.push({ id: inst.id, reason: String(err?.message ?? err) });
      }
    }

    // Solo: any soloed track silences the others.
    const anySolo = this.tracks.some((tr) => tr.soloed);
    for (const tr of this.tracks) tr.channel.soloSuppressed = anySolo && !tr.soloed;

    return { tracks: this.tracks, skipped };
  }

  _buildTrack(def, state, transport, entryTrackName = "") {
    const ctx = this.ctx;
    const instrument = createInstrument(def, ctx);
    state = instrument.constructor.migrateState?.(state) ?? state; // older saves
    const trackName = String(entryTrackName || state.trackName || "").trim();

    // Sound params (instrument properties); `volume` is the channel fader.
    // Apply `legacyDefault` for params missing in older song JSON so existing songs sound identical.
    const savedParams = state.params ?? {};
    for (const def of instrument.constructor.PARAMS ?? []) {
      if ("legacyDefault" in def && !(def.param in savedParams) && def.param in instrument) {
        instrument[def.param] = def.legacyDefault;
      }
    }
    for (const [key, value] of Object.entries(savedParams)) {
      if (key === "volume" || value == null) continue;
      if (key in instrument) instrument[key] = value;
    }
    instrument._rebake?.();
    instrument.setScale(transport.root ?? null, transport.scale ?? null);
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
    return {
      id: def.id,
      trackName,
      title: trackName || def.label,
      def,
      instrument,
      channel,
      fx,
      track,
      mods,
      soloed: !!state.soloed,
    };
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
    for (const tr of this.tracks) {
      tr.mods.release();
      tr.fx?.clearStepLocks?.();
      tr.track.reset();
    }
  }

  /** Advance every track to this clock position and trigger what fires. */
  _advance({ tick, step, time, dur }) {
    for (const tr of this.tracks) {
      perfMonitor.withOwner(tr.title, () => {
        tr.instrument.onTick(step);
        if (!tr.channel.resting) tr.mods.tick(tick, time, dur);
        if (!tr.def.sequenced) return tr.instrument.trigger(tick, this.bpm, time); // loops follow the clock
        const r = tr.track.tick(tick, time, dur);
        for (const slot of r.slots) {
          if (!tr.channel.resting) tr.fx?.applyStepLocks?.(slot.fires ? slot.step : null, slot.time, slot.dur);
          if (!slot.fires || tr.channel.skipsNotes(tr.instrument)) continue;
          tr.instrument.triggerSequenceStep(slot.index, slot.step, slot.time, slot.dur);
          tr.mods.noteOn(slot.time); // restarts LFOs set to retrigger
        }
      });
    }
  }

  /** Stop and disconnect everything. */
  dispose() {
    this.stop();
    for (const tr of this.tracks) {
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
