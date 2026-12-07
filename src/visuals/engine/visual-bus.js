/**
 * VisualBus — Mutable 60fps signal engine translating `performance-stream`
 * events (`trigger`, `transport.beat`, `instruments.list`) into smooth envelopes,
 * continuous beat/bar phases, and declarative musical-count rules without
 * triggering React re-renders on audio hits.
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const DECAY_RATES = {
  kick: 10.5,
  snare: 11.5,
  hihat: 15,
  acid: 7.5,
  bass808: 6.5,
  mono: 7.5,
  fm: 5.5,
  pad: 2.8,
  poly: 4.5,
  blipfx: 11,
  sampler: 10,
  "sampler-kicks": 10.5,
  "sampler-snares": 11.5,
  "sampler-hits": 12.5,
};

function makeEnvelope(color = "#ffffff") {
  return {
    energy: 0,
    accentEnergy: 0,
    velocity: 0,
    lastNote: null,
    normalizedPitch: 0.5,
    accent: false,
    open: false,
    duration: 0.25,
    color,
    hitCount: 0,
    lastHitAt: 0,
    step: 0,
    bar: 0,
    recentHits: [],
    params: {},
    paramNorm: {},
    recentParams: [],
  };
}

export const MODULATION_RULES = Object.freeze([
  { id: "none", label: "None" },
  { id: "kick", label: "Kick Hit" },
  { id: "snare", label: "Snare Hit" },
  { id: "hihat", label: "Hi-Hat Hit" },
  { id: "bass", label: "Bass / Acid" },
  { id: "pad", label: "Pad / Poly / FM" },
  { id: "sampler", label: "Sampler / BlipFX" },
  { id: "any", label: "Any Trigger" },
  { id: "beat", label: "Quarter Beat" },
  { id: "downbeat", label: "Bar Downbeat" },
  { id: "every2Bars", label: "Every 2 Bars" },
  { id: "every4Bars", label: "Every 4 Bars" },
  { id: "every8Bars", label: "Every 8 Bars" },
]);

export class VisualBus {
  constructor() {
    this.slots = [];
    this.slotEnv = new Map();
    this.typeEnv = new Map();
    this.clock = {
      playing: false,
      bpm: 128,
      step: 0,
      beat: 0,
      bar: 0,
      downbeat: false,
      totalStep: 0,
      totalBeat: 0,
      beatPhase: 0,
      barPhase: 0,
      lastBeatAt: 0,
      lastDownbeatAt: 0,
      lastStepAt: 0,
    };
    this.pulses = {
      beat: 0,
      downbeat: 0,
      every2Bars: 0,
      every4Bars: 0,
      every8Bars: 0,
      any: 0,
    };
    this.songName = null;
    this._slotsFromSim = false;
    this._structureListeners = new Set();
    this._stepCount = 0;
  }

  /** Subscribe to structural changes (`instruments.list`, `playing`, `bpm`, `songName`). */
  onStructureChange(fn) {
    this._structureListeners.add(fn);
    return () => this._structureListeners.delete(fn);
  }

  _notifyStructure() {
    for (const fn of this._structureListeners) {
      try {
        fn(this);
      } catch {}
    }
  }

  reset() {
    this.slotEnv.clear();
    this.typeEnv.clear();
    this.slots = [];
    this.songName = null;
    this._slotsFromSim = false;
    this._stepCount = 0;
    Object.assign(this.clock, {
      playing: false,
      step: 0,
      beat: 0,
      bar: 0,
      downbeat: false,
      totalStep: 0,
      totalBeat: 0,
      beatPhase: 0,
      barPhase: 0,
      lastBeatAt: 0,
      lastDownbeatAt: 0,
      lastStepAt: 0,
    });
    for (const k of Object.keys(this.pulses)) this.pulses[k] = 0;
    this._notifyStructure();
  }

  setPlaying(playing) {
    const next = !!playing;
    if (this.clock.playing === next) return;
    this.clock.playing = next;
    this._notifyStructure();
  }

  setBpm(bpm) {
    const n = Number(bpm);
    if (!Number.isFinite(n) || n <= 0) return;
    if (Math.abs(this.clock.bpm - n) < 1e-3) return;
    this.clock.bpm = n;
    this._notifyStructure();
  }

  setSongName(name) {
    const next = name ? String(name) : null;
    if (this.songName === next) return;
    this.songName = next;
    this._notifyStructure();
  }

  setInstruments(list, { fromSim = false } = {}) {
    this._slotsFromSim = !!fromSim;
    this.slots = Array.isArray(list) ? list.map((s) => ({ ...s })) : [];
    const activeKeys = new Set();
    for (const slot of this.slots) {
      const key = slot.id ?? `slot:${slot.slot}`;
      activeKeys.add(key);
      let sEnv = this.slotEnv.get(key);
      if (!sEnv) {
        sEnv = makeEnvelope(slot.color || "#ffffff");
        this.slotEnv.set(key, sEnv);
      } else if (slot.color) {
        sEnv.color = slot.color;
      }
      if (slot.params) this._mergeParams(sEnv, slot.params);
      if (slot.instrument) {
        let tEnv = this.typeEnv.get(slot.instrument);
        if (!tEnv) {
          tEnv = makeEnvelope(slot.color || "#ffffff");
          this.typeEnv.set(slot.instrument, tEnv);
        }
        if (slot.params) this._mergeParams(tEnv, slot.params);
      }
    }
    this._notifyStructure();
  }

  /**
   * Self-heal missing slots when live triggers/params arrive before `instruments.list`
   * (or clear stale MockPerformanceSimulator slots immediately when live audio starts).
   */
  ensureSlotFromPayload(payload) {
    if (!payload || typeof payload !== "object") return false;
    let changed = false;
    if (this._slotsFromSim) {
      this.slots = [];
      this.slotEnv.clear();
      this._slotsFromSim = false;
      changed = true;
    }
    const slotKey = payload.id ?? `slot:${payload.slot ?? 0}`;
    const existing = this.slots.find((s) => (s.id ?? `slot:${s.slot}`) === slotKey);
    if (!existing) {
      this.slots.push({
        slot: payload.slot ?? this.slots.length + 1,
        id: payload.id,
        instrument: payload.instrument || "unknown",
        name: payload.name || payload.instrument || "Inst",
        color: payload.color || "#ffffff",
      });
      this.slots.sort((a, b) => Number(a.slot ?? 0) - Number(b.slot ?? 0));
      let sEnv = this.slotEnv.get(slotKey);
      if (!sEnv) {
        sEnv = makeEnvelope(payload.color || "#ffffff");
        this.slotEnv.set(slotKey, sEnv);
      }
      const instType = payload.instrument || "unknown";
      if (!this.typeEnv.get(instType)) {
        this.typeEnv.set(instType, makeEnvelope(payload.color || "#ffffff"));
      }
      changed = true;
    } else if (existing.audible !== false && existing.hasPattern === false) {
      // Audible empty-pattern slot woken up by manual keyboard/MIDI trigger
      existing.hasPattern = true;
      existing.active = true;
      changed = true;
    }
    if (changed) this._notifyStructure();
    return changed;
  }

  _mergeParams(env, paramsObj) {
    if (!paramsObj || typeof paramsObj !== "object") return;
    for (const [k, rawVal] of Object.entries(paramsObj)) {
      const n = Number(rawVal);
      if (!Number.isFinite(n)) continue;
      if (k.endsWith("Norm") && k.length > 4) {
        env.paramNorm[k.slice(0, -4)] = clamp(n, 0, 1);
      } else {
        env.params[k] = n;
      }
    }
  }

  _bumpEnvelope(env, payload, nowMs) {
    const vel = clamp(Number(payload.velocity ?? 0.8), 0, 1);
    const note = typeof payload.note === "number" ? payload.note : null;
    const hitEnergy = clamp(0.32 + vel * 0.92, 0, 1.5);
    env.energy = Math.max(env.energy, hitEnergy);
    if (payload.accent) env.accentEnergy = 1;
    env.velocity = vel;
    if (note !== null) {
      env.lastNote = note;
      env.normalizedPitch = clamp((note - 24) / 72, 0, 1);
    }
    env.accent = !!payload.accent;
    env.open = !!payload.open;
    if (typeof payload.duration === "number" && payload.duration > 0) {
      env.duration = payload.duration;
    }
    if (payload.color) env.color = payload.color;
    env.hitCount += 1;
    env.lastHitAt = nowMs;
    env.step = typeof payload.step === "number" ? ((payload.step % 16) + 16) % 16 : this.clock.step;
    env.bar = typeof payload.bar === "number" ? payload.bar : this.clock.bar;
    if (payload.params) this._mergeParams(env, payload.params);

    env.recentHits.push({
      time: nowMs,
      velocity: vel,
      note,
      normalizedPitch: env.normalizedPitch,
      accent: env.accent,
      open: env.open,
      step: env.step,
      bar: env.bar,
    });
    if (env.recentHits.length > 16) env.recentHits.shift();
  }

  pushTrigger(payload, nowMs = performance.now()) {
    if (!payload || typeof payload !== "object") return;
    const slotKey = payload.id ?? `slot:${payload.slot ?? 0}`;
    let sEnv = this.slotEnv.get(slotKey);
    if (!sEnv) {
      sEnv = makeEnvelope(payload.color || "#ffffff");
      this.slotEnv.set(slotKey, sEnv);
    }
    this._bumpEnvelope(sEnv, payload, nowMs);

    const typeKey = payload.instrument || "unknown";
    let tEnv = this.typeEnv.get(typeKey);
    if (!tEnv) {
      tEnv = makeEnvelope(payload.color || "#ffffff");
      this.typeEnv.set(typeKey, tEnv);
    }
    this._bumpEnvelope(tEnv, payload, nowMs);

    const vel = clamp(Number(payload.velocity ?? 0.8), 0, 1);
    this.pulses.any = Math.max(this.pulses.any, clamp(0.25 + vel * 0.75, 0, 1));
  }

  /** Record a live parameter change into the matching slot & type envelopes. */
  pushParam(payload, nowMs = performance.now()) {
    if (!payload || typeof payload !== "object" || !payload.param) return;
    const param = String(payload.param);
    const val = Number(payload.value);
    if (!Number.isFinite(val)) return;
    const hasNorm = typeof payload.normalized === "number" && Number.isFinite(payload.normalized);
    const norm = hasNorm ? clamp(payload.normalized, 0, 1) : null;

    const apply = (env) => {
      env.params[param] = val;
      if (norm !== null) env.paramNorm[param] = norm;
      env.recentParams.push({ time: nowMs, param, value: val, normalized: norm });
      if (env.recentParams.length > 12) env.recentParams.shift();
    };

    if (payload.id != null || payload.slot != null) {
      const slotKey = payload.id ?? `slot:${payload.slot}`;
      let sEnv = this.slotEnv.get(slotKey);
      if (!sEnv) {
        sEnv = makeEnvelope(payload.color || "#ffffff");
        this.slotEnv.set(slotKey, sEnv);
      }
      apply(sEnv);
    }

    const typeKey = payload.instrument || null;
    if (typeKey) {
      let tEnv = this.typeEnv.get(typeKey);
      if (!tEnv) {
        tEnv = makeEnvelope(payload.color || "#ffffff");
        this.typeEnv.set(typeKey, tEnv);
      }
      apply(tEnv);
    }
  }

  pushBeat(payload, nowMs = performance.now()) {
    if (!payload || typeof payload !== "object") return;
    const step = Number(payload.step ?? 0);
    const beat = Number(payload.beat ?? Math.floor(step / 4));
    const bar = Number(payload.bar ?? 0);
    const bpm = Number(payload.bpm ?? this.clock.bpm);
    const downbeat = Boolean(payload.downbeat || step === 0);

    const prevBeat = this.clock.beat;
    const prevBar = this.clock.bar;
    const bpmChanged = Number.isFinite(bpm) && bpm > 0 && Math.abs(bpm - this.clock.bpm) >= 0.1;

    this.clock.playing = true;
    this.clock.step = step;
    this.clock.beat = beat;
    this.clock.bar = bar;
    this.clock.downbeat = downbeat;
    if (Number.isFinite(bpm) && bpm > 0) this.clock.bpm = bpm;
    this.clock.totalStep = bar * 16 + step;
    this.clock.totalBeat = bar * 4 + beat;
    this.clock.lastStepAt = nowMs;
    this._stepCount += 1;

    if (step % 4 === 0 || beat !== prevBeat || bar !== prevBar) {
      this.clock.lastBeatAt = nowMs;
      this.clock.beatPhase = 0;
      this.pulses.beat = 1;
    }

    if (downbeat) {
      this.clock.lastDownbeatAt = nowMs;
      this.clock.barPhase = 0;
      this.pulses.downbeat = 1;
      if (bar % 2 === 0) this.pulses.every2Bars = 1;
      if (bar % 4 === 0) this.pulses.every4Bars = 1;
      if (bar % 8 === 0) this.pulses.every8Bars = 1;
    }

    if (bpmChanged) this._notifyStructure();
  }

  /** Advance smooth envelopes & continuous phases inside `useFrame`. */
  tick(deltaSec, nowMs = performance.now()) {
    const dt = clamp(deltaSec || 0, 0, 0.1);

    for (const [key, env] of this.slotEnv) {
      const slotInfo = this.slots.find((s) => (s.id ?? `slot:${s.slot}`) === key);
      const rate = DECAY_RATES[slotInfo?.instrument] ?? 8.5;
      const k = Math.exp(-dt * rate);
      env.energy *= k;
      env.accentEnergy *= Math.exp(-dt * (rate * 0.8));
      if (env.energy < 1e-4) env.energy = 0;
      if (env.accentEnergy < 1e-4) env.accentEnergy = 0;
    }

    for (const [typeKey, env] of this.typeEnv) {
      const rate = DECAY_RATES[typeKey] ?? 8.5;
      const k = Math.exp(-dt * rate);
      env.energy *= k;
      env.accentEnergy *= Math.exp(-dt * (rate * 0.8));
      if (env.energy < 1e-4) env.energy = 0;
      if (env.accentEnergy < 1e-4) env.accentEnergy = 0;
    }

    this.pulses.any *= Math.exp(-dt * 9);
    this.pulses.beat *= Math.exp(-dt * 8.5);
    this.pulses.downbeat *= Math.exp(-dt * 4);
    this.pulses.every2Bars *= Math.exp(-dt * 2.8);
    this.pulses.every4Bars *= Math.exp(-dt * 2.2);
    this.pulses.every8Bars *= Math.exp(-dt * 1.8);

    if (this.clock.playing && this.clock.lastBeatAt > 0) {
      const beatMs = 60000 / Math.max(20, this.clock.bpm);
      const elapsedBeat = Math.max(0, nowMs - this.clock.lastBeatAt);
      this.clock.beatPhase = clamp(elapsedBeat / beatMs, 0, 0.999);
      this.clock.barPhase = clamp((this.clock.beat + this.clock.beatPhase) / 4, 0, 0.999);
    }
  }

  getSignalForSlot(slotId) {
    return this.slotEnv.get(slotId) ?? null;
  }

  getSignalForType(typeKey) {
    return this.typeEnv.get(typeKey) ?? null;
  }

  _maxTypeEnergy(types) {
    let best = 0;
    for (const t of types) {
      const e = this.typeEnv.get(t)?.energy ?? 0;
      if (e > best) best = e;
    }
    return clamp(best, 0, 1);
  }

  /** Declarative musical count / instrument rule evaluator -> `0..1`. */
  evalRule(ruleId) {
    switch (ruleId) {
      case "none":
        return 0;
      case "kick":
        return clamp(this._maxTypeEnergy(["kick", "sampler-kicks"]), 0, 1);
      case "snare":
        return clamp(this._maxTypeEnergy(["snare", "sampler-snares"]), 0, 1);
      case "hihat":
        return clamp(this._maxTypeEnergy(["hihat"]), 0, 1);
      case "bass":
        return this._maxTypeEnergy(["acid", "bass808", "mono"]);
      case "pad":
        return this._maxTypeEnergy(["pad", "poly", "fm"]);
      case "sampler":
        return this._maxTypeEnergy(["sampler", "sampler-kicks", "sampler-snares", "sampler-hits", "blipfx"]);
      case "any":
        return clamp(this.pulses.any, 0, 1);
      case "beat":
        return clamp(this.pulses.beat, 0, 1);
      case "downbeat":
        return clamp(this.pulses.downbeat, 0, 1);
      case "every2Bars":
        return clamp(this.pulses.every2Bars, 0, 1);
      case "every4Bars":
        return clamp(this.pulses.every4Bars, 0, 1);
      case "every8Bars":
        return clamp(this.pulses.every8Bars, 0, 1);
      default:
        return 0;
    }
  }

  isEverySteps(n) {
    return n > 0 && this.clock.totalStep % n === 0;
  }

  isEveryBars(n) {
    return n > 0 && this.clock.downbeat && this.clock.bar % n === 0;
  }
}
