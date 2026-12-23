/**
 * Channel — one mixer channel, audio only (no DOM).
 *
 *   instrument → input → [FxChain] → preFader ─→ fader → panner → out
 *                                        └─ bus taps (post-FX, pre-volume/mute)
 *
 * The fader's gain is DERIVED: volume × (muted ? 0 : 1) × (soloSuppressed ? 0 : 1).
 * Volume, mute and solo are independent state, so nothing has to remember a
 * "pre-mute volume" — changing the volume while muted, restoring a muted song,
 * or soloing/unsoloing can't lose the level.
 *
 * Controls render a Channel (strip knobs + mute/solo buttons); the headless
 * song player uses it directly (architecture-refactor Phase 1).
 *
 * Resting: a channel silenced (mute, or another track's solo) for REST_AFTER
 * seconds stops costing audio time. Its FX chain is cut from the input, rings
 * out, and is then unplugged; the instrument stays connected straight to the
 * (silent) fader, so loops and samples keep their place. Whoever plays the notes
 * skips them while `resting` (see `skipsNotes`). Unmuting restores it all at once.
 * It doesn't rest while something listens to it (`hold()`, or a tap in use), and
 * an FX edit wakes it for another REST_AFTER.
 */

/** Seconds a channel stays silenced before it rests: quick mutes in a performance change nothing. */
export const REST_AFTER = 4;
/** Longest wait for the FX to ring out. */
const MAX_TAIL = 60;

const tapOwner = new WeakMap(); // tap node → Channel

/** Call when something starts listening to a bus tap (Channel.createTap), and when it stops. */
export function holdTap(node) {
  if (node) tapOwner.get(node)?.hold();
}
export function releaseTap(node) {
  if (node) tapOwner.get(node)?.release();
}

export class Channel {
  /**
   * @param {AudioContext} ctx
   * @param {{ volume?: number, pan?: number, fx?: object|null }} [o]  fx: an FxChain (or anything with input/connect)
   */
  constructor(ctx, { volume = 1, pan = 0, fx = null } = {}) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.preFader = ctx.createGain();
    this.fader = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.preFader.connect(this.fader);
    this.fader.connect(this.panner);
    this._volume = volume;
    this._muted = false;
    this._soloSuppressed = false;
    this._holds = 0;
    this._rest = "off"; // "off" | "tail" (FX ringing out) | "on" (FX unplugged)
    this._fxCut = false;
    this._restTimer = null;
    /** Offline renders never rest: timers don't follow their clock. */
    this.canRest = typeof ctx.startRendering !== "function";
    /** Called with true when the channel starts resting, false when it wakes. */
    this.onRest = null;
    this.fx = null;
    this.setFx(fx);
    this.pan = pan;
    this._apply();
  }

  /** Insert (or remove, with null) the FX chain between input and preFader. */
  setFx(fx) {
    this._wake();
    this.input.disconnect();
    if (this.fx) {
      this.fx.disconnect?.();
      this.fx.onEdit = null;
    }
    this.fx = fx;
    // Param changes need the chain running (unplugged nodes don't process ramps).
    if (fx) fx.onEdit = () => this._touch();
    if (fx) {
      this.input.connect(fx.input);
      fx.connect(this.preFader);
    } else {
      this.input.connect(this.preFader);
    }
    this._syncRest();
  }

  // ---- Resting (see the header) ----

  /** True while silenced long enough that notes are skipped and the FX are out of the path. */
  get resting() {
    return this._rest !== "off";
  }

  /** Should notes for this instrument be skipped now? Loops and samples play on, silently, to keep their place. */
  skipsNotes(instrument) {
    return this.resting && !instrument?.constructor?.PLAYS_WHILE_MUTED;
  }

  /** Someone listens to this channel (sidechain, vocoder, scope): keep it running. Pair with release(). */
  hold() {
    this._holds++;
    this._syncRest();
  }

  release() {
    this._holds = Math.max(0, this._holds - 1);
    this._syncRest();
  }

  /** A post-FX, pre-fader output for other tracks (sidechain key, vocoder). Users call holdTap / releaseTap. */
  createTap() {
    const node = this.ctx.createGain();
    this.preFader.connect(node);
    tapOwner.set(node, this);
    return node;
  }

  _syncRest() {
    if (!this.canRest || this._holds || !(this._muted || this._soloSuppressed)) return this._wake();
    if (this._rest === "off" && this._restTimer == null) this._after(REST_AFTER, () => this._startRest());
  }

  /** Something changed that needs the FX running: wake, and rest again later. */
  _touch() {
    if (this._rest === "off" && this._restTimer == null) return;
    this._wake();
    this._syncRest();
  }

  _startRest() {
    this._rest = "tail";
    this.onRest?.(true);
    if (!this.fx || this.fx.keepsTime) {
      this._rest = "on"; // only the notes are skipped
      return;
    }
    this._fxCut = true;
    this.input.disconnect(this.fx.input);
    this.input.connect(this.preFader);
    this._after(Math.min(MAX_TAIL, this.fx.tailSeconds?.() ?? 1), () => {
      this.fx.disconnect();
      this._rest = "on";
    });
  }

  _wake() {
    clearTimeout(this._restTimer);
    this._restTimer = null;
    if (this._rest === "off") return;
    if (this._fxCut) {
      this._fxCut = false;
      if (this._rest === "on") this.fx.connect(this.preFader);
      this.input.disconnect(this.preFader);
      this.input.connect(this.fx.input);
    }
    this._rest = "off";
    this.onRest?.(false);
  }

  /** Run `fn` after `seconds` of audio time (a suspended context waits). */
  _after(seconds, fn) {
    const end = this.ctx.currentTime + seconds;
    const wait = () => {
      const left = end - this.ctx.currentTime;
      if (left > 0) {
        this._restTimer = setTimeout(wait, Math.min(1000, left * 1000 + 20));
        return;
      }
      this._restTimer = null;
      fn();
    };
    wait();
  }

  /** Feed a source (instrument) into the channel. */
  attach(source) {
    source.connect(this.input);
    return this;
  }

  /** Post-fader point (pre-pan) — where level meters / analysers tap. */
  get post() {
    return this.fader;
  }

  get volume() {
    return this._volume;
  }
  set volume(v) {
    this._volume = v;
    this._apply();
  }

  get muted() {
    return this._muted;
  }
  set muted(v) {
    this._muted = !!v;
    this._apply();
    this._syncRest();
  }

  /** Set by the mixer when another channel is soloed. Independent of mute. */
  get soloSuppressed() {
    return this._soloSuppressed;
  }
  set soloSuppressed(v) {
    this._soloSuppressed = !!v;
    this._apply();
    this._syncRest();
  }

  /** Is the channel actually audible right now? */
  get audible() {
    return !this._muted && !this._soloSuppressed && this._volume > 0;
  }

  get pan() {
    return this._pan ?? this.panner.pan.value;
  }
  set pan(v) {
    this._pan = v;
    const p = this.panner.pan;
    p.cancelScheduledValues?.(0); // drop LFO points (track-lfo.js): the knob wins now
    p.value = v;
  }

  /** Set the level at an audio time (track LFOs); mute / solo still silence it. */
  scheduleVolume(v, time = this.ctx.currentTime, tc = 0.008) {
    const target = this._muted || this._soloSuppressed ? 0 : Math.max(0, v);
    this.fader.gain.setTargetAtTime(target, Math.max(time, this.ctx.currentTime), tc);
  }

  /** Set the pan at an audio time (track LFOs). */
  schedulePan(v, time = this.ctx.currentTime, tc = 0.008) {
    this.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, v)), Math.max(time, this.ctx.currentTime), tc);
  }

  _apply() {
    const g = this.fader.gain;
    g.cancelScheduledValues?.(0); // drop LFO points (track-lfo.js): mute / the knob win now
    g.value = this._muted || this._soloSuppressed ? 0 : this._volume;
  }

  connect(node) {
    this.panner.connect(node.input ?? node);
    return this;
  }

  disconnect() {
    this.panner.disconnect();
  }

  /** Permanent teardown: cut every link, including taps and analysers hanging off the channel. */
  destroy() {
    clearTimeout(this._restTimer);
    this._restTimer = null;
    this.canRest = false;
    this.onRest = null;
    if (this.fx) this.fx.onEdit = null;
    for (const n of [this.input, this.preFader, this.fader, this.panner]) {
      try { n.disconnect(); } catch {}
    }
  }

  toJSON() {
    return { volume: this._volume, pan: this.pan, muted: this._muted };
  }

  fromJSON(o) {
    if (!o) return;
    if (o.volume != null) this.volume = o.volume;
    if (o.pan != null) this.pan = o.pan;
    if (o.muted != null) this.muted = o.muted;
  }
}

/**
 * Same derived-gain model over a single existing gain node (e.g. the master
 * bus). Implements the { volume, muted, soloSuppressed } "fader state" the
 * channel strip UI drives.
 * @param {() => GainNode|null} getGain  lazily resolved (the node may not exist yet)
 * @param {number} [volume]
 */
export function gainFaderState(getGain, volume = 1) {
  let muted = false;
  let soloSuppressed = false;
  const apply = () => {
    const g = getGain();
    if (g) g.gain.value = muted || soloSuppressed ? 0 : volume;
  };
  return {
    get volume() {
      return volume;
    },
    set volume(v) {
      volume = v;
      apply();
    },
    get muted() {
      return muted;
    },
    set muted(v) {
      muted = !!v;
      apply();
    },
    get soloSuppressed() {
      return soloSuppressed;
    },
    set soloSuppressed(v) {
      soloSuppressed = !!v;
      apply();
    },
  };
}

export default Channel;
