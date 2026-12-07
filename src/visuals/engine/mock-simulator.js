/**
 * MockPerformanceSimulator — Offline 16th-note groove & trigger generator for
 * developing and previewing 3D visuals without Playground or an Oversite server.
 */
import { StoreKeys } from "../../web-audio/global/store-keys.js";

export const DEFAULT_SIM_SLOTS = Object.freeze([
  { slot: 1, id: 101, instrument: "kick", name: "Kick", color: "#ff4444" },
  { slot: 2, id: 102, instrument: "snare", name: "Snare", color: "#ff8800" },
  { slot: 3, id: 103, instrument: "hihat", name: "Hi-Hat", color: "#ffdd33" },
  { slot: 4, id: 104, instrument: "acid", name: "Acid", color: "#88ff00" },
  { slot: 5, id: 105, instrument: "pad", name: "Pad", color: "#aa88ff" },
  { slot: 6, id: 106, instrument: "sampler", name: "Sampler", color: "#ff88aa" },
]);

const ACID_NOTES = [36, null, 36, 48, null, 39, 36, null, 43, 36, null, 41, 36, 48, null, 46];
const ACID_ACCENTS = new Set([0, 3, 6, 13]);
const PAD_CHORDS = [
  [48, 55, 60, 63],
  [46, 53, 58, 62],
];

export class MockPerformanceSimulator {
  constructor(bus, syncAdapter = null, { setTimer = (fn, ms) => setInterval(fn, ms), clearTimer = (id) => clearInterval(id) } = {}) {
    this.bus = bus;
    this.sync = syncAdapter;
    this._setTimer = setTimer;
    this._clearTimer = clearTimer;
    this.running = false;
    this.bpm = 128;
    this._timerId = null;
    this._step = 0;
    this._bar = 0;
    this._listeners = new Set();
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify() {
    for (const fn of this._listeners) {
      try {
        fn(this);
      } catch {}
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._step = 0;
    this._bar = 0;
    const seededSlots = DEFAULT_SIM_SLOTS.map((slot) =>
      slot.instrument === "acid" ? { ...slot, params: { cutoff: 950, cutoffNorm: 0.556, resonance: 18 } } : { ...slot },
    );
    this.bus.setInstruments(seededSlots, { fromSim: true });
    this.sync?.recordEvent(StoreKeys.INSTRUMENTS_LIST, seededSlots, "sim");
    this.bus.setPlaying(true);
    this.bus.setBpm(this.bpm);
    this._tickStep();
    this._schedule();
    this._notify();
  }

  stop({ preserveClock = false } = {}) {
    if (!this.running) return;
    this.running = false;
    if (this._timerId != null) {
      this._clearTimer(this._timerId);
      this._timerId = null;
    }
    if (!preserveClock) {
      this.bus.setPlaying(false);
      this.sync?.recordEvent(StoreKeys.TRANSPORT_PLAYING, false, "sim");
    }
    this._notify();
  }

  toggle() {
    if (this.running) this.stop();
    else this.start();
    return this.running;
  }

  setBpm(nextBpm) {
    const clamped = Math.max(60, Math.min(180, Number(nextBpm) || 128));
    this.bpm = clamped;
    this.bus.setBpm(clamped);
    if (this.running) this._schedule();
    this._notify();
  }

  _schedule() {
    if (this._timerId != null) {
      this._clearTimer(this._timerId);
      this._timerId = null;
    }
    const stepMs = Math.max(25, Math.round(60000 / this.bpm / 4));
    this._timerId = this._setTimer(() => this._tickStep(), stepMs);
  }

  _emitTrigger(slotDef, extra = {}) {
    const payload = {
      id: slotDef.id,
      slot: slotDef.slot,
      instrument: slotDef.instrument,
      name: slotDef.name,
      color: slotDef.color,
      notes: [],
      note: null,
      velocity: 0.85,
      accent: false,
      duration: null,
      step: this._step,
      bar: this._bar,
      ...extra,
    };
    this.bus.pushTrigger(payload);
    this.sync?.recordEvent(StoreKeys.TRIGGER, payload, "sim");
  }

  _tickStep() {
    const s = this._step;
    const bar = this._bar;
    const beat = Math.floor(s / 4);
    const beatPayload = { step: s, beat, bar, downbeat: s === 0, bpm: this.bpm };
    this.bus.pushBeat(beatPayload);
    this.sync?.recordEvent(StoreKeys.TRANSPORT_BEAT, beatPayload, "sim");

    const [kick, snare, hat, acid, pad, sampler] = DEFAULT_SIM_SLOTS;

    // 4-on-the-floor kick + ghost kick at end of every 2nd bar
    if (s % 4 === 0 || (bar % 2 === 1 && s === 14)) {
      this._emitTrigger(kick, { velocity: s % 4 === 0 ? 0.95 : 0.65, accent: s === 0 });
    }

    // Backbeat snare + bar-4 fill
    if (s === 4 || s === 12 || (bar % 4 === 3 && s === 15)) {
      this._emitTrigger(snare, { velocity: s === 15 ? 0.72 : 0.9, accent: s === 12 });
    }

    // Crisp 16th hat groove with open hats on off-beats
    if (s % 2 === 1 || s % 4 === 2) {
      const open = s % 4 === 2;
      this._emitTrigger(hat, { velocity: open ? 0.85 : 0.52, open });
    }

    // Minimal acid sequence + filter cutoff sweep
    const acidPhase = ((bar % 4) * 16 + s) / 64;
    const cutoffNorm = Number((0.12 + 0.82 * (0.5 - 0.5 * Math.cos(acidPhase * Math.PI * 2))).toFixed(3));
    const cutoff = Math.round(50 * Math.pow(10000 / 50, cutoffNorm));
    const acidParam = {
      id: acid.id,
      slot: acid.slot,
      instrument: acid.instrument,
      param: "cutoff",
      value: cutoff,
      normalized: cutoffNorm,
      step: s,
      bar,
    };
    this.bus.pushParam(acidParam);
    this.sync?.recordEvent(StoreKeys.PARAM_CHANGE, acidParam, "sim");

    const acidNote = ACID_NOTES[s];
    if (acidNote != null) {
      this._emitTrigger(acid, {
        notes: [acidNote],
        note: acidNote,
        velocity: ACID_ACCENTS.has(s) ? 1 : 0.75,
        accent: ACID_ACCENTS.has(s),
        duration: 0.14,
        params: { cutoff, cutoffNorm, resonance: 18 },
      });
    }

    // Pad chord on bar downbeats (every 2 bars)
    if (s === 0 && bar % 2 === 0) {
      const chord = PAD_CHORDS[(bar / 2) % PAD_CHORDS.length];
      this._emitTrigger(pad, {
        notes: chord,
        note: chord[0],
        velocity: 0.7,
        duration: (60 / this.bpm) * 6,
      });
    }

    // Sparse sampler perc accent
    if (s === 7 || (bar % 2 === 1 && s === 11)) {
      this._emitTrigger(sampler, { velocity: 0.82 });
    }

    this._step = (this._step + 1) % 16;
    if (this._step === 0) this._bar += 1;
  }

  /** Fire a one-shot manual hit for interactive HUD testing. */
  triggerManual(instrumentType) {
    if (!this.bus.slots.length) {
      this.bus.setInstruments(DEFAULT_SIM_SLOTS);
    }
    const slot =
      DEFAULT_SIM_SLOTS.find((s) => s.instrument === instrumentType) || DEFAULT_SIM_SLOTS[0];
    const extras =
      slot.instrument === "acid"
        ? { notes: [36], note: 36, accent: true, velocity: 1, duration: 0.18 }
        : slot.instrument === "pad"
          ? { notes: PAD_CHORDS[0], note: PAD_CHORDS[0][0], velocity: 0.85, duration: 1.5 }
          : slot.instrument === "hihat"
            ? { velocity: 0.9, open: true }
            : { velocity: 0.95, accent: true };
    this._emitTrigger(slot, extras);
  }

  dispose() {
    this.stop();
    this._listeners.clear();
  }
}
