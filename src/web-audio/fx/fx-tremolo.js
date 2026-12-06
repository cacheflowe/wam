/**
 * WebAudioFxTremolo — BPM-synced stereo tremolo / auto-pan with waveform select.
 *
 * At depth = 0 (default): gain sits at unity (1.0) and pan at center (0),
 * providing 100% transparent passthrough.
 * Increasing `spread` morphs between mono amplitude tremolo and stereo auto-pan.
 */
export default class WebAudioFxTremolo {
  static SHAPES = ["sine", "triangle", "square"];

  static DIVISIONS = [
    { label: "1/1", beats: 4 },
    { label: "1/2", beats: 2 },
    { label: "1/4", beats: 1 },
    { label: "1/8", beats: 0.5 },
    { label: "1/8T", beats: 1 / 3 },
    { label: "1/16", beats: 0.25 },
  ];

  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._out = ctx.createGain();
    this._ampGain = ctx.createGain();
    this._panner = ctx.createStereoPanner();
    this._lfo = null;
    this._ampModGain = ctx.createGain();
    this._panModGain = ctx.createGain();

    this._in.connect(this._ampGain);
    this._ampGain.connect(this._panner);
    this._panner.connect(this._out);

    this._ampModGain.connect(this._ampGain.gain);
    this._panModGain.connect(this._panner.pan);

    this._bpm = Number.isFinite(Number(options.bpm)) && Number(options.bpm) > 0 ? Number(options.bpm) : 120;
    this._depth = clamp(options.depth ?? 0, 0, 1);
    this._rate = clamp(options.rate ?? 4, 0.2, 20);
    this._sync = (options.sync ?? 0) >= 0.5 ? 1 : 0;
    this._div = Math.max(0, Math.min(WebAudioFxTremolo.DIVISIONS.length - 1, Math.round(options.div ?? 3)));
    this._spread = clamp(options.spread ?? 0, 0, 1);
    this._shape = resolveShapeIndex(options.shape);

    this._applyMod(true);
    this._applyRate(true);
    this._syncLfo();
  }

  _syncLfo() {
    if (this._depth > 0 && !this._lfo) {
      const lfo = this.ctx.createOscillator();
      lfo.type = WebAudioFxTremolo.SHAPES[this._shape];
      lfo.frequency.value = this._computeRateHz();
      lfo.connect(this._ampModGain);
      lfo.connect(this._panModGain);
      lfo.start();
      this._lfo = lfo;
    } else if (this._depth === 0 && this._lfo) {
      try { this._lfo.stop(); } catch {}
      try { this._lfo.disconnect(); } catch {}
      this._lfo = null;
    }
  }

  _smooth(param, val) {
    param.setTargetAtTime(val, this.ctx.currentTime, 0.02);
  }

  _applyMod(immediate = false) {
    const baseGain = 1 - this._depth * 0.5 * (1 - this._spread);
    const ampMod = this._depth * 0.5 * (1 - this._spread);
    const panMod = this._depth * this._spread;
    if (immediate) {
      this._ampGain.gain.value = baseGain;
      this._ampModGain.gain.value = ampMod;
      this._panModGain.gain.value = panMod;
      this._panner.pan.value = 0;
    } else {
      this._smooth(this._ampGain.gain, baseGain);
      this._smooth(this._ampModGain.gain, ampMod);
      this._smooth(this._panModGain.gain, panMod);
    }
  }

  _computeRateHz() {
    if (this._sync) {
      const div = WebAudioFxTremolo.DIVISIONS[this._div] ?? WebAudioFxTremolo.DIVISIONS[3];
      return Math.max(0.05, (this._bpm / 60) / div.beats);
    }
    return this._rate;
  }

  _applyRate(immediate = false) {
    const hz = this._computeRateHz();
    if (!this._lfo) return;
    if (immediate) this._lfo.frequency.value = hz;
    else this._smooth(this._lfo.frequency, hz);
  }

  get effectiveRate() { return this._computeRateHz(); }

  get bpm() { return this._bpm; }
  set bpm(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return;
    this._bpm = n;
    if (this._sync) this._applyRate(false);
  }

  get depth() { return this._depth; }
  set depth(v) {
    this._depth = clamp(v, 0, 1);
    this._applyMod(false);
    this._syncLfo();
  }

  get rate() { return this._rate; }
  set rate(v) {
    this._rate = clamp(v, 0.2, 20);
    if (!this._sync) this._applyRate(false);
  }

  get sync() { return this._sync; }
  set sync(v) {
    this._sync = Number(v) >= 0.5 ? 1 : 0;
    this._applyRate(false);
  }

  get div() { return this._div; }
  set div(v) {
    this._div = Math.max(0, Math.min(WebAudioFxTremolo.DIVISIONS.length - 1, Math.round(Number(v) || 0)));
    if (this._sync) this._applyRate(false);
  }

  get shape() { return this._shape; }
  set shape(v) {
    this._shape = resolveShapeIndex(v);
    if (this._lfo) this._lfo.type = WebAudioFxTremolo.SHAPES[this._shape];
  }

  get spread() { return this._spread; }
  set spread(v) {
    this._spread = clamp(v, 0, 1);
    this._applyMod(false);
  }

  /** Schedule tremolo depth lock via AudioParams without mutating `this._depth`. */
  scheduleDepth(v, time, tc = 0.008) {
    const d = clamp(v, 0, 1);
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    if (d > 0.001 && !this._lfo) {
      const lfo = this.ctx.createOscillator();
      lfo.type = WebAudioFxTremolo.SHAPES[this._shape];
      lfo.frequency.value = this._computeRateHz();
      lfo.connect(this._ampModGain);
      lfo.connect(this._panModGain);
      lfo.start();
      this._lfo = lfo;
    }
    const baseGain = 1 - d * 0.5 * (1 - this._spread);
    const ampMod = d * 0.5 * (1 - this._spread);
    const panMod = d * this._spread;
    this._ampGain.gain.setTargetAtTime(baseGain, t, tc);
    this._ampModGain.gain.setTargetAtTime(ampMod, t, tc);
    this._panModGain.gain.setTargetAtTime(panMod, t, tc);
  }

  get input() { return this._in; }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    if (this._lfo) {
      try { this._lfo.stop(); } catch {}
    }
    for (const n of [this._lfo, this._ampModGain, this._panModGain, this._in, this._ampGain, this._panner, this._out]) {
      if (!n) continue;
      try { n.disconnect(); } catch {}
    }
    this._lfo = null;
  }
}

function resolveShapeIndex(v) {
  if (typeof v === "string") {
    const idx = WebAudioFxTremolo.SHAPES.indexOf(v);
    return idx >= 0 ? idx : 0;
  }
  const n = Math.round(Number(v) || 0);
  return Math.max(0, Math.min(WebAudioFxTremolo.SHAPES.length - 1, n));
}

function clamp(v, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}
