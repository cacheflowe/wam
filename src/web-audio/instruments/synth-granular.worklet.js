/**
 * SynthGranularProcessor — Polyphonic stereo granular cloud AudioWorklet.
 *
 * Reads micro-grains (Hann / Triangle / Tukey / Exponential windows) from the
 * active stereo PCM buffer, with position spray, scan drift, freeze, octave
 * shimmer, reverse probability, stereo scatter, and gated vs drone modes.
 *
 * Grains spawn freely (Density per second) or locked to a note length from the
 * start of the note (`grainSync`, sample-accurate). Pitch scatter is free detune
 * or picks notes (`scatterMode`: scale / fifths).
 *
 * Live source: with a track connected (`live` message), the input is recorded into
 * a ring buffer and grains read from that instead of the sample. Position is then
 * how far back they start (0 = now, 1 = `liveBeats` ago). `hold` stops recording.
 *
 * Modulation: each param in MOD_RANGES has a `<param>Mod` AudioParam, an offset
 * in knob travel (-1…1) added to the knob value when a grain is spawned.
 */

const TAU = Math.PI * 2;
const MAX_GRAINS = 48;
const MAX_VOICES = 6;

/** Params an LFO can move: [min, max, log?]. Must match PARAMS in synth-granular.js (tested). */
const MOD_RANGES = {
  position: [0, 1],
  spray: [0, 1],
  grainSize: [0.01, 0.4, true],
  density: [1, 40, true],
  scanSpeed: [-1, 1],
  pitchSpread: [0, 1],
  shimmer: [0, 1],
  reverseChance: [0, 1],
  stereoSpread: [0, 1],
};

/** grainSync → beats between grains ("free" is absent). */
const SYNC_BEATS = { "1/4": 1, "1/8": 0.5, "1/8T": 1 / 3, "1/16": 0.25, "1/16T": 1 / 6, "1/32": 0.125 };

/** Seconds the ring fades when Hold starts / ends, so the join never clicks. */
const HOLD_FADE = 0.005;
/** Samples a live grain keeps from the newest audio. */
const LIVE_MARGIN = 4;
/** Points in a "peaks" reply (the Cloud view). */
const PEAK_BINS = 96;

/** scatterMode "fifths": octaves and fifths around the note, in semitones. */
const FIFTHS = [-12, -5, 7, 12];

function wrap01(x) {
  const f = x - Math.floor(x);
  return f < 0 ? f + 1 : f;
}

function softLimit(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
}

function evalWindow(shape, t) {
  if (t <= 0 || t >= 1) return 0;
  switch (shape) {
    case "triangle":
      return t < 0.5 ? t * 2 : (1 - t) * 2;
    case "tukey": {
      const edge = 0.25;
      if (t < edge) return 0.5 * (1 - Math.cos((Math.PI * t) / edge));
      if (t > 1 - edge) return 0.5 * (1 - Math.cos((Math.PI * (1 - t)) / edge));
      return 1;
    }
    case "exp": {
      const atk = 0.05;
      if (t < atk) return t / atk;
      return Math.exp(-5.5 * ((t - atk) / (1 - atk)));
    }
    case "hann":
    default:
      return 0.5 * (1 - Math.cos(TAU * t));
  }
}

function evalADSR(elapsedSamples, holdSamples, sr, atkSec, decSec, susLevel, relSec) {
  const atkS = Math.max(1, atkSec * sr);
  const decS = Math.max(1, decSec * sr);
  const relS = Math.max(1, relSec * sr);
  if (elapsedSamples < 0) return 0;
  if (elapsedSamples < holdSamples) {
    if (elapsedSamples < atkS) return elapsedSamples / atkS;
    const afterAtk = elapsedSamples - atkS;
    if (afterAtk < decS) return 1 + (susLevel - 1) * (afterAtk / decS);
    return susLevel;
  }
  let relStart;
  if (holdSamples < atkS) relStart = holdSamples / atkS;
  else if (holdSamples < atkS + decS) relStart = 1 + (susLevel - 1) * ((holdSamples - atkS) / decS);
  else relStart = susLevel;
  const relElapsed = elapsedSamples - holdSamples;
  if (relElapsed >= relS) return 0;
  return relStart * (1 - relElapsed / relS);
}

const BaseProcessor = typeof AudioWorkletProcessor !== "undefined" ? AudioWorkletProcessor : class {};

class SynthGranularProcessor extends BaseProcessor {
  static get parameterDescriptors() {
    return Object.keys(MOD_RANGES).map((name) => ({
      name: `${name}Mod`, defaultValue: 0, minValue: -1, maxValue: 1, automationRate: "k-rate",
    }));
  }

  constructor() {
    super();
    this._mods = {};
    this._dead = false;
    this._queue = [];
    this._rngState = 0x9e3779b9;
    this._voiceSeq = 0;
    this._grainSeq = 0;

    // Fallback tiny silent-safe tone until buffer message arrives
    this._bufL = new Float32Array(1024);
    this._bufR = new Float32Array(1024);
    this._bufLen = 1024;
    this._bufRate = 44100;

    // Live source: a ring of what the input played. Positions count samples since the start.
    this._live = false;
    this._ringL = null;
    this._ringR = null;
    this._written = 0;
    this._liveStart = 0; // where this source was first heard
    this._heard = false;
    this._held = false;
    this._wasHold = false;
    this._recGain = 1;

    this._params = {
      liveBeats: 4,
      hold: false,
      playMode: "gated",
      position: 0.25,
      spray: 0.18,
      grainSize: 0.12,
      density: 14,
      windowShape: "hann",
      scanSpeed: 0.05,
      freeze: false,
      pitchSpread: 0.08,
      shimmer: 0.2,
      reverseChance: 0.15,
      stereoSpread: 0.65,
      rootMidi: 60,
      grainSync: "free",
      scatterMode: "free",
      bpm: 120,
      scale: null, // pitch classes in key (0–11), for scatterMode "scale"
      attack: 0.08,
      decay: 0.4,
      sustain: 0.85,
      release: 0.85,
    };

    this._voices = Array.from({ length: MAX_VOICES }, (_, id) => ({
      id,
      active: false,
      age: 0,
      isDrone: false,
      startSample: 0,
      holdSamples: 0,
      endSample: 0,
      notePitchRatio: 1,
      midi: 60,
      gainScale: 1,
      velocity: 0.85,
      scanPos: 0.25,
      spawnAccum: 0,
      envLevel: 0,
    }));

    this._grains = Array.from({ length: MAX_GRAINS }, () => ({
      active: false,
      age: 0,
      voiceId: 0,
      readPos: 0,
      stepInc: 1,
      live: false,
      delay: 0, // samples until it starts (synced grains)
      elapsed: 0,
      totalSamples: 1,
      panL: 0.7071,
      panR: 0.7071,
      amp: 0.5,
      shape: "hann",
    }));

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === "destroy") {
        this._dead = true;
        this._queue.length = 0;
        for (const v of this._voices) v.active = false;
        for (const g of this._grains) g.active = false;
        return;
      }
      if (msg.type === "reset") {
        this._queue.length = 0;
        for (const v of this._voices) v.active = false;
        for (const g of this._grains) g.active = false;
        return;
      }
      if (msg.type === "buffer" && msg.left) {
        this._bufL = msg.left;
        this._bufR = msg.right || msg.left;
        this._bufLen = Math.max(1, this._bufL.length);
        this._bufRate = msg.sampleRate || 44100;
        return;
      }
      if (msg.type === "params" && msg.params) {
        Object.assign(this._params, msg.params);
        if (this._params.playMode !== "drone") this._releaseDrones(false);
        return;
      }
      if (msg.type === "live") {
        this._setLive(msg);
        return;
      }
      if (msg.type === "droneOff") {
        this._queue = this._queue.filter((m) => !m.drone && (m.type !== "trigger" || this._params.playMode !== "drone"));
        this._releaseDrones(true);
        return;
      }
      if (msg.type === "peaks") {
        this.port.postMessage({ type: "peaks", peaks: this._livePeaks() });
        return;
      }
      if (msg.type === "trigger" || msg.type === "noteOff") {
        this._queue.push(msg);
        if (this._queue.length > 128) this._queue.shift();
      }
    };
  }

  /** Let droning voices go through their release. `held`: also the ones held by "always on". */
  _releaseDrones(held) {
    const now = Math.round(currentTime * sampleRate);
    for (const v of this._voices) {
      if (!v.active || !v.isDrone || (v.held && !held)) continue;
      v.isDrone = v.held = false;
      v.holdSamples = Math.max(1, now - v.startSample);
      v.endSample = v.startSample + v.holdSamples + Math.round((Math.max(0.04, this._params.release ?? 0.85) + 0.08) * sampleRate);
    }
  }

  /** Start listening (`left` / `right`: a new ring buffer), switch source, or go back to the sample. */
  _setLive({ on, left, right }) {
    if (on && left) {
      this._ringL = left;
      this._ringR = right;
      for (const g of this._grains) if (g.live) g.active = false; // they'd read the old ring
    }
    this._live = !!on && !!this._ringL;
    this._liveStart = this._written;
    this._heard = this._held = false;
    this._wasHold = !!this._params.hold;
    this._recGain = 1;
  }

  /** How many samples back Position 1 reaches. */
  _liveWindow() {
    const p = this._params;
    const beats = (p.liveBeats || 4) * 60 * sampleRate / Math.max(20, p.bpm || 120);
    return Math.min(beats, this._ringL.length * (2 / 3)); // the rest is room for long and reversed grains
  }

  /** Record this block. Hold keeps the moment it was switched on, or (already on) the first full window. */
  _record(input, blockSize) {
    const ring = this._ringL.length;
    const inL = input?.[0];
    const inR = input?.[1] ?? inL;
    if (!this._heard && inL) {
      for (let i = 0; i < blockSize; i++) {
        if (inL[i] > 1e-4 || inL[i] < -1e-4 || inR[i] > 1e-4 || inR[i] < -1e-4) {
          this._heard = true;
          this._liveStart = this._written;
          break;
        }
      }
    }
    const hold = !!this._params.hold;
    if (!hold) this._held = false;
    else if (this._heard && (!this._wasHold || this._written - this._liveStart >= this._liveWindow())) this._held = true;
    this._wasHold = hold;

    const fade = 1 / (HOLD_FADE * sampleRate);
    let g = this._recGain;
    for (let i = 0; i < blockSize; i++) {
      if (this._held) {
        if (g <= 0) break; // the ring stays as it is
        g = Math.max(0, g - fade);
      } else if (g < 1) g = Math.min(1, g + fade);
      const at = this._written++ % ring;
      this._ringL[at] = inL ? inL[i] * g : 0;
      this._ringR[at] = inR ? inR[i] * g : 0;
    }
    this._recGain = g;
  }

  /** Loudness across the window, newest first, for the Cloud view. */
  _livePeaks() {
    const peaks = new Float32Array(PEAK_BINS);
    if (!this._live) return peaks;
    const ring = this._ringL.length;
    const step = this._liveWindow() / PEAK_BINS;
    const stride = Math.max(1, step / 48);
    for (let b = 0; b < PEAK_BINS; b++) {
      let max = 0;
      for (let d = b * step; d < (b + 1) * step; d += stride) {
        const at = this._written - 1 - Math.floor(d);
        if (at < this._liveStart) break;
        const a = Math.abs(this._ringL[at % ring]);
        if (a > max) max = a;
      }
      peaks[b] = max;
    }
    return peaks;
  }

  _rand() {
    let x = this._rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this._rngState = x >>> 0;
    return this._rngState / 4294967296;
  }

  _allocVoice(isDrone) {
    if (isDrone) {
      for (let i = 1; i < MAX_VOICES; i++) this._voices[i].active = false;
      return this._voices[0];
    }
    let oldest = this._voices[0];
    for (let i = 0; i < MAX_VOICES; i++) {
      const v = this._voices[i];
      if (!v.active) return v;
      if (v.age < oldest.age) oldest = v;
    }
    return oldest;
  }

  _allocGrain() {
    let oldest = this._grains[0];
    for (let i = 0; i < MAX_GRAINS; i++) {
      const g = this._grains[i];
      if (!g.active) return g;
      if (g.age < oldest.age) oldest = g;
    }
    return oldest;
  }

  /** A param's value now: the knob plus its modulation, clamped to the knob's range. */
  _val(name) {
    const base = this._params[name];
    const mod = this._mods[name];
    if (!mod) return base;
    const [min, max, log] = MOD_RANGES[name];
    const v = log ? base * Math.pow(max / min, mod) : base + mod * (max - min);
    return v < min ? min : v > max ? max : v;
  }

  /** Samples between synced grains, or 0 when grains run free. */
  _syncInterval() {
    const beats = SYNC_BEATS[this._params.grainSync];
    return beats ? (beats * 60 * sampleRate) / Math.max(20, this._params.bpm || 120) : 0;
  }

  /** Synced: how many grains land on each hit (Density has no rate to set). */
  _syncLayers() {
    return Math.max(1, Math.round((this._val("density") ?? 14) / 10));
  }

  /**
   * Semitone offset for one grain. "free" detunes every grain by up to ±6 st;
   * the other modes move a `spread` share of the grains to another note within
   * an octave (in key, or octaves and fifths) and leave the rest on pitch.
   */
  _scatter(v, spread) {
    const mode = this._params.scatterMode;
    if (mode !== "scale" && mode !== "fifths") return (this._rand() * 2 - 1) * spread * 6;
    if (this._rand() >= spread) return 0;
    const pcs = this._params.scale;
    if (mode === "scale" && pcs?.length) {
      const midi = Math.round(v.midi);
      let n = 0;
      for (let d = -12; d <= 12; d++) if (d && pcs.includes((midi + d + 120) % 12)) n++;
      let k = Math.floor(this._rand() * n);
      for (let d = -12; d <= 12; d++) if (d && pcs.includes((midi + d + 120) % 12) && k-- === 0) return d;
    }
    return FIFTHS[Math.floor(this._rand() * FIFTHS.length)];
  }

  /** Spawn one hit of synced grains, `delay` samples into this block. */
  _spawnSynced(v, interval, delay) {
    const layers = this._syncLayers();
    for (let i = 0; i < layers; i++) this._spawnGrain(v, (layers * sampleRate) / interval, delay, layers);
  }

  /** Spawn the grains due in this block for one voice. */
  _advance(v, blockSize, effDensity, syncInterval) {
    v.spawnAccum += blockSize;
    if (syncInterval) {
      while (v.spawnAccum >= syncInterval) {
        v.spawnAccum -= syncInterval;
        this._spawnSynced(v, syncInterval, Math.round(blockSize - v.spawnAccum));
      }
      return;
    }
    const spawnInterval = sampleRate / effDensity;
    while (v.spawnAccum >= spawnInterval) {
      v.spawnAccum -= spawnInterval;
      this._spawnGrain(v, effDensity);
    }
  }

  _spawnGrain(v, effDensity, delay = 0, layers = 1) {
    const live = this._live;
    if (live ? !this._heard : this._bufLen <= 1) return;
    const p = this._params;
    const sr = sampleRate;
    const g = this._allocGrain();

    const grainSamples = Math.max(64, Math.min(Math.round(sr * 0.5), Math.round((this._val("grainSize") ?? 0.12) * sr)));
    const jitter = (this._rand() - 0.5) * (this._val("spray") ?? 0.15);
    // Position modulation moves notes already sounding, on top of the scan.
    const posMod = this._mods.position ? this._val("position") - p.position : 0;
    const posNorm = v.scanPos + jitter + posMod;
    const reverse = this._rand() < (this._val("reverseChance") ?? 0);
    const pitchSemis =
      this._scatter(v, this._val("pitchSpread") ?? 0) +
      (this._rand() < (this._val("shimmer") ?? 0) ? 12 : 0);
    const rate = v.notePitchRatio * (live ? 1 : this._bufRate / sr) * Math.pow(2, pitchSemis / 12);

    const pan = (this._rand() * 2 - 1) * (this._val("stereoSpread") ?? 0.6);
    const angle = (pan + 1) * 0.25 * Math.PI;

    const densityNorm = 1 / Math.sqrt(Math.max(layers, effDensity * (grainSamples / sr)));

    g.active = true;
    g.age = ++this._grainSeq;
    g.voiceId = v.id;
    g.live = live;
    g.readPos = live ? this._liveReadPos(posNorm, rate, reverse, grainSamples, delay) : wrap01(posNorm) * this._bufLen;
    g.stepInc = reverse ? -rate : rate;
    g.delay = delay;
    g.elapsed = 0;
    g.totalSamples = grainSamples;
    g.panL = Math.cos(angle);
    g.panR = Math.sin(angle);
    g.amp = densityNorm * v.gainScale * (0.35 + 0.65 * v.velocity) * 2.0;
    g.shape = p.windowShape || "hann";
  }

  /**
   * Where a live grain starts: Position back from now, and far enough from the
   * newest audio that a grain pitched up can't catch up with it, or a reversed one
   * fall off the end of the ring. Around "now" the scatter folds back instead of
   * jumping to the oldest audio.
   */
  _liveReadPos(posNorm, rate, reverse, grainSamples, delay) {
    let x = Math.abs(posNorm);
    if (x > 1) x = Math.max(0, 2 - x);
    const back = x * Math.min(this._liveWindow(), this._written - this._liveStart);
    const moving = this._held ? 0 : 1; // the newest audio moves on while the grain plays
    const min = LIVE_MARGIN + (reverse ? 0 : Math.max(0, rate - moving) * grainSamples);
    const max = this._ringL.length - (reverse ? (1 + rate) * grainSamples : grainSamples) - 256;
    // This block is already recorded: count back from where the grain starts in it.
    const now = this._written - (moving ? this._blockSize - delay : 0);
    return now - Math.min(max, Math.max(min, back));
  }

  _spawnVoice(msg, startSample, blockStart = startSample) {
    if (msg.params) Object.assign(this._params, msg.params);
    const p = this._params;
    const isDrone = !!msg.drone || p.playMode === "drone";
    const isSustain = isDrone || !!msg.sustain || msg.holdSec == null || !Number.isFinite(msg.holdSec);
    const v = this._allocVoice(isDrone);
    const holdSec = isSustain ? 0.35 : Math.max(0.02, msg.holdSec);
    const relSec = Math.max(0.04, p.release ?? 0.85);
    const rootMidi = p.rootMidi ?? 60;
    const midi = msg.midi ?? rootMidi;

    v.active = true;
    v.age = ++this._voiceSeq;
    v.noteKey = msg.noteKey ?? msg.midi ?? rootMidi;
    v.isDrone = isDrone;
    v.held = !!msg.drone;
    v.startSample = startSample;
    v.holdSamples = isSustain ? Infinity : Math.max(1, Math.round(holdSec * sampleRate));
    v.endSample = isSustain ? Infinity : startSample + v.holdSamples + Math.round((relSec + 0.08) * sampleRate);
    v.midi = midi;
    v.notePitchRatio = Math.pow(2, (midi - rootMidi) / 12);
    v.gainScale = msg.gainScale ?? 1;
    v.velocity = Math.max(0.05, Math.min(1, msg.velocity ?? 0.85));
    v.scanPos = p.position ?? 0.25;
    v.spawnAccum = 0;
    v.envLevel = isDrone ? Math.max(v.envLevel, 0.2) : 0;

    // Trigger an immediate grain so attack is sample-accurate
    const syncInterval = this._syncInterval();
    if (syncInterval) {
      // The grid starts at the note itself, not at the block it falls in.
      const offset = startSample - blockStart;
      v.spawnAccum = -offset;
      this._spawnSynced(v, syncInterval, offset);
    } else {
      this._spawnGrain(v, Math.max(1, this._val("density") ?? 14));
    }
  }

  process(inputs, outputs, parameters) {
    if (this._dead) return false;
    for (const name in MOD_RANGES) this._mods[name] = parameters?.[`${name}Mod`]?.[0] ?? 0;
    const output = outputs[0];
    if (!output || !output[0]) return true;
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const blockSize = outL.length;
    outL.fill(0);
    if (outR) outR.fill(0);
    this._blockSize = blockSize;

    const sr = sampleRate;
    const blockStartSample = Math.round(currentTime * sr);
    const blockEndSample = blockStartSample + blockSize;

    if (this._live) this._record(inputs?.[0], blockSize);
    else if (this._ringL && !this._grains.some((g) => g.active && g.live)) this._ringL = this._ringR = null;

    const remaining = [];
    const dueOffs = [];
    for (let i = 0; i < this._queue.length; i++) {
      const msg = this._queue[i];
      const trigSample = Math.round((msg.time ?? currentTime) * sr);
      if (trigSample < blockEndSample) {
        const atSample = Math.max(blockStartSample, trigSample);
        if (msg.type === "noteOff") dueOffs.push({ msg, sample: atSample });
        else this._spawnVoice(msg, atSample, blockStartSample);
      } else {
        remaining.push(msg);
      }
    }
    this._queue = remaining;
    for (const { msg, sample } of dueOffs) {
      const relSec = Math.max(0.04, this._params.release ?? 0.85);
      for (const v of this._voices) {
        if (!v.active || v.isDrone) continue;
        if (msg.noteKey == null || v.noteKey === msg.noteKey) {
          const relSample = Math.max(v.startSample + 1, sample);
          const nextHold = Math.min(v.holdSamples, relSample - v.startSample);
          v.holdSamples = nextHold;
          v.endSample = v.startSample + nextHold + Math.round((relSec + 0.08) * sr);
        }
      }
    }

    const p = this._params;
    let activeVoices = 0;
    for (let vi = 0; vi < MAX_VOICES; vi++) {
      if (this._voices[vi].active) activeVoices++;
    }

    if (activeVoices > 0) {
      const baseDensity = Math.max(1, this._val("density") ?? 14);
      const effDensity = baseDensity / Math.sqrt(activeVoices);
      const syncInterval = this._syncInterval();
      const scanStep = p.freeze ? 0 : (this._val("scanSpeed") ?? 0) / sr;
      const atk = Math.max(0.005, p.attack ?? 0.08);
      const dec = Math.max(0.02, p.decay ?? 0.4);
      const sus = Math.max(0, Math.min(1, p.sustain ?? 0.85));
      const rel = Math.max(0.05, p.release ?? 0.85);

      for (let vi = 0; vi < MAX_VOICES; vi++) {
        const v = this._voices[vi];
        if (!v.active) continue;

        if (v.isDrone) {
          v.envLevel = Math.min(1, v.envLevel + blockSize / Math.max(1, atk * sr));
          if (p.freeze) {
            v.scanPos = p.position ?? 0.25;
          } else {
            v.scanPos = wrap01(v.scanPos + scanStep * blockSize);
          }
          this._advance(v, blockSize, effDensity, syncInterval);
          continue;
        }

        const midSample = blockStartSample + (blockSize >> 1);
        const elapsed = midSample - v.startSample;
        if (elapsed >= 0) {
          if (midSample >= v.endSample) {
            v.active = false;
            continue;
          }
          v.envLevel = evalADSR(elapsed, v.holdSamples, sr, atk, dec, sus, rel);
          if (elapsed > v.holdSamples && v.envLevel <= 0.0005) {
            v.active = false;
            continue;
          }
          if (p.freeze) {
            v.scanPos = p.position ?? 0.25;
          } else {
            v.scanPos = wrap01(v.scanPos + scanStep * blockSize);
          }
          this._advance(v, blockSize, effDensity, syncInterval);
        } else if (syncInterval) {
          v.spawnAccum += blockSize; // the note starts late in this block: keep its grid
        }
      }
    }

    // Render all active grains
    const ringL = this._ringL;
    const ringR = this._ringR;
    const ringLen = ringL?.length ?? 0;
    const bufL = this._bufL;
    const bufR = this._bufR;
    const len = this._bufLen;

    for (let gi = 0; gi < MAX_GRAINS; gi++) {
      const g = this._grains[gi];
      if (!g.active) continue;
      const v = this._voices[g.voiceId];
      const vEnv = v && v.active ? v.envLevel : 0;
      if (vEnv <= 0.0001 && !v?.active) {
        // Still allow grain window to finish gently if voice released mid-grain
      }
      let from = 0;
      if (g.delay > 0) {
        from = Math.min(blockSize, g.delay);
        g.delay -= from;
      }
      const envScale = v && v.active ? Math.max(0.05, vEnv) : 0.15;

      for (let i = from; i < blockSize; i++) {
        if (g.elapsed >= g.totalSamples) {
          g.active = false;
          break;
        }
        const t = g.elapsed / g.totalSamples;
        const w = evalWindow(g.shape, t);

        let sL = 0;
        let sR = 0;
        if (g.live) {
          const at = Math.floor(g.readPos);
          // Outside what's recorded (Hold cut in mid-grain, or an extreme pitch): silence.
          if (at >= 0 && at + 1 < this._written && at >= this._written - ringLen) {
            const i0 = at % ringLen;
            const i1 = i0 + 1 >= ringLen ? 0 : i0 + 1;
            const frac = g.readPos - at;
            sL = ringL[i0] * (1 - frac) + ringL[i1] * frac;
            sR = ringR[i0] * (1 - frac) + ringR[i1] * frac;
          }
        } else {
          // Wrapped linear interpolation read
          let r = g.readPos % len;
          if (r < 0) r += len;
          const i0 = Math.floor(r);
          const i1 = i0 + 1 >= len ? 0 : i0 + 1;
          const frac = r - i0;
          sL = bufL[i0] * (1 - frac) + bufL[i1] * frac;
          sR = bufR[i0] * (1 - frac) + bufR[i1] * frac;
        }

        const gain = w * g.amp * envScale;
        outL[i] += sL * gain * g.panL;
        if (outR) outR[i] += sR * gain * g.panR;

        g.readPos += g.stepInc;
        g.elapsed++;
      }
    }

    for (let i = 0; i < blockSize; i++) {
      outL[i] = softLimit(outL[i]);
      if (outR) outR[i] = softLimit(outR[i]);
    }
    return true;
  }
}

if (typeof registerProcessor === "function") {
  registerProcessor("wam-synth-granular", SynthGranularProcessor);
}
