/**
 * <wam-source-bench> — feeds the Preset Lab's instruments that work on other tracks.
 *
 * Granular (Listen to) and the Vocoder need something else playing. In a song
 * that's another track; here each input is a slot: pick what plays (a loop, a
 * synth, the mic…), set its level, and hear the source, the result or both.
 *
 * Slots look like playground tracks to the instrument: the bench announces them
 * with the same `instrument-bus-update` event, so the instrument's own source
 * pickers and links are the ones being used.
 *
 *   bench.bind({ ctx, def, ctrl, resultIn, resultOut, monitor });
 *   bench.tick(pos, bpm);   // every clock tick, before the instrument
 *   bench.stop();
 *
 * Events: `bench-play` (Play pressed, or a key while stopped).
 */
import { createInstrument } from "../web-audio/instruments/registry.js";
import { Channel } from "../web-audio/global/channel.js";
import { Events } from "../web-audio/global/events.js";
import { openMic } from "../web-audio/global/mic-recorder.js";
import { setIcon } from "../web-audio/ui/icons.js";
import "../web-audio/ui/level-meter.js";
import "../web-audio/ui/slider.js";

const STORAGE_KEY = "wam_preset_lab_bench";

/** Computer keys → MIDI notes: two rows, C3 to E4. */
export const KEY_NOTES = Object.freeze({
  a: 48, w: 49, s: 50, e: 51, d: 52, f: 53, t: 54, g: 55, y: 56, h: 57, u: 58, j: 59, k: 60, o: 61, l: 62, p: 63, ";": 64,
});
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

/** One chord per bar, in the minor key of the root: i, VI, III, VII. */
const CHORDS = [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]];
const LINE = [0, null, 3, 7, null, 12, null, 10, 7, null, 3, null, 5, 7, null, null];

const chords = ({ tick, step }) => (step === 0 ? [{ semis: CHORDS[(tick >> 4) % 4], steps: 15 }] : []);
const line = ({ step }) => (LINE[step] == null ? [] : [{ semis: [LINE[step]], steps: 1.5 }]);

/** A synth playing a part, or your keys. */
class SynthFeed {
  constructor(ctx, { id, preset, part }) {
    this.inst = createInstrument(id, ctx);
    if (preset) this.inst.applyPreset(preset);
    this._part = part;
    this.playable = true;
    this.notes = true;
  }
  connect(node) { this.inst.connect(node); }
  play(notes, duration, velocity, time) {
    const args = { notes: notes.length === 1 ? notes[0] : notes, duration, velocity, time };
    this.inst.trigger(...this.inst.constructor.TRIGGER_ARGS.trigger.map((k) => args[k]));
  }
  tick(pos, { root, keys, emit }) {
    this.inst.onTick?.(pos.step);
    if (keys) return; // you're playing it
    for (const { semis, steps } of this._part(pos)) {
      const notes = semis.map((s) => root + s);
      this.play(notes, steps * pos.dur, 0.85, pos.time);
      emit({ notes, duration: steps * pos.dur, velocity: 0.85, time: pos.time });
    }
  }
  noteOn(midi, time) { this.inst.noteOn(midi, 0.85, time); }
  noteOff(midi, time) { this.inst.noteOff(midi, time); }
  stop() { this.inst.noteOff(null); }
  destroy() { this.inst.destroy?.(); }
}

/** The drum synths playing a simple beat. */
class BeatFeed {
  static HITS = { kick: [0, 6, 8], snare: [4, 12], hihat: [0, 2, 4, 6, 8, 10, 12, 14] };
  constructor(ctx) {
    this._drums = Object.entries(BeatFeed.HITS).map(([id, hits]) => ({ inst: createInstrument(id, ctx), hits }));
    this.notes = true;
  }
  connect(node) { for (const d of this._drums) d.inst.connect(node); }
  tick({ step, time, dur }, { emit }) {
    let hit = false;
    for (const { inst, hits } of this._drums) {
      if (!hits.includes(step)) continue;
      hit = true;
      inst.triggerSequenceStep(step, { active: true, note: 36, velocity: 0.85, ratchet: 1 }, time, dur);
    }
    if (hit) emit({ notes: [], duration: dur * 2, velocity: 0.85, time });
  }
  stop() {}
  destroy() { for (const d of this._drums) d.inst.destroy?.(); }
}

/** A bundled audio loop, in time with the BPM. */
class LoopFeed {
  constructor(ctx, { file }, onStatus) {
    this.inst = createInstrument("loop", ctx);
    this.inst.load(file).catch(() => onStatus("Couldn't load this loop.", true));
    this.notes = false;
  }
  connect(node) { this.inst.connect(node); }
  tick({ tick, time }, { bpm }) { this.inst.trigger(tick, bpm, time); }
  stop() { this.inst.stop(); }
  destroy() { this.inst.destroy(); }
}

/** Steady noise: with a voice on it, whispers. */
class NoiseFeed {
  constructor(ctx) {
    this._ctx = ctx;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this._src = ctx.createBufferSource();
    this._src.buffer = buffer;
    this._src.loop = true;
    this._gain = ctx.createGain();
    this._gain.gain.value = 0;
    this._src.connect(this._gain);
    this._src.start();
    this.notes = false;
  }
  connect(node) { this._gain.connect(node); }
  _to(v, time) { this._gain.gain.setTargetAtTime(v, Math.max(time ?? 0, this._ctx.currentTime), 0.01); }
  tick({ time }) {
    if (this._on) return;
    this._on = true;
    this._to(0.25, time);
  }
  stop() {
    this._on = false;
    this._to(0);
  }
  destroy() {
    try { this._src.stop(); } catch {}
    this._gain.disconnect();
  }
}

/** The microphone. It never reaches the speakers itself, so it can't howl. */
class MicFeed {
  constructor(ctx, _o, onStatus) {
    this.notes = false;
    this.silentMonitor = true;
    this._pending = openMic(ctx, { mode: "voice" }).then(
      (mic) => {
        if (this._destroyed) return mic.close();
        this._mic = mic;
        if (this._dest) mic.source.connect(this._dest);
        onStatus("Mic on. Use headphones so it doesn't hear the result.");
      },
      (err) => { if (!this._destroyed) onStatus(err.message, true); },
    );
  }
  connect(node) {
    this._dest = node;
    this._mic?.source.connect(node);
  }
  tick() {}
  stop() {}
  destroy() {
    this._destroyed = true;
    this._mic?.close();
  }
}

/** What a slot can play. `gain` brings each to about the level of a track in a mix, which the Vocoder is set up for. */
export const FEEDS = Object.freeze({
  beat: { label: "Beat (drum synths)", gain: 0.35, Feed: BeatFeed },
  break: { label: "Drum loop", Feed: LoopFeed, file: "audio/samples/breaks/funky-drummer-loop-8.wav" },
  vocal: { label: "Vocal loop", Feed: LoopFeed, file: "audio/samples/vocals/eek-a-mouse-loop-8.wav" },
  poly: { label: "Saw chords", gain: 0.3, Feed: SynthFeed, id: "poly", preset: "Super_Saw", part: chords },
  pad: { label: "Pad chords", gain: 0.65, Feed: SynthFeed, id: "pad", preset: "Strings", part: chords },
  fm: { label: "FM keys", Feed: SynthFeed, id: "fm", preset: "E_Piano", part: chords },
  mono: { label: "Mono line", gain: 0.2, Feed: SynthFeed, id: "mono", part: line },
  noise: { label: "Noise", gain: 0.7, Feed: NoiseFeed },
  mic: { label: "Microphone", Feed: MicFeed },
});

/** The instruments with a bench, and their inputs. */
export const BENCHES = Object.freeze({
  granular: {
    intro: "Granular can make its grains from another track while it plays. Pick one here, as you would under Listen to in a song.",
    slots: [
      { key: "source", label: "Source track", hint: "What the grains are made of", off: "None (uses its sample)", initial: "off", feeds: ["beat", "break", "vocal", "poly", "pad", "fm", "mono", "mic"] },
    ],
    link: (ctrl, ids) => ctrl.restoreLinks({ liveSourceId: ids.source }),
    linked: (ctrl) => ({ source: ctrl.liveSourceId }),
  },
  vocoder: {
    intro: "A vocoder needs two tracks: a voice that shapes the sound, and a synth that supplies it. With either one missing, it's silent.",
    slots: [
      { key: "voice", label: "Voice (Modulator)", hint: "Its words and rhythm shape the sound", off: "None", initial: "vocal", feeds: ["vocal", "break", "beat", "mic"] },
      { key: "synth", label: "Synth (Carrier)", hint: "The notes you hear", off: "None", initial: "poly", feeds: ["poly", "pad", "fm", "mono", "noise"] },
    ],
    link: (ctrl, ids) => ctrl.restoreLinks({ modulatorId: ids.voice, carrierId: ids.synth }),
  },
});

const HEAR = [
  ["source", "Source", "Only what goes in"],
  ["result", "Result", "Only what comes out"],
  ["both", "Both", "What goes in and what comes out"],
];

function loadChoices() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

const el = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
};

export default class SourceBench extends HTMLElement {
  constructor() {
    super();
    this._slots = [];
    this._hear = "result";
    this._keys = false;
    this._held = new Map(); // key or pointer → { midi, target }
    this.root = 48;
  }

  /** Is there a bench for this instrument type? */
  static has(def) {
    return !!BENCHES[def?.id];
  }

  get active() {
    return !!this._ctrl;
  }

  /**
   * @param {{ ctx: AudioContext, def: object, ctrl: HTMLElement,
   *   resultIn: AudioNode, resultOut: GainNode, monitor: AudioNode }} o
   *   `resultIn` carries the instrument, `resultOut` is its mute, `monitor` takes the sources we listen to
   */
  bind({ ctx, def, ctrl, resultIn, resultOut, monitor }) {
    this.unbind();
    const bench = BENCHES[def?.id];
    if (!bench) return;
    Object.assign(this, { _ctx: ctx, _def: def, _ctrl: ctrl, _bench: bench, _resultOut: resultOut });
    this._hear = "result";
    this._monitor = ctx.createGain();
    this._monitor.connect(monitor);
    this._resultMeter = ctx.createAnalyser();
    this._resultMeter.fftSize = 256;
    resultIn.connect(this._resultMeter);
    this._resultIn = resultIn;

    const saved = loadChoices()[def.id] ?? {};
    this._slots = bench.slots.map((spec, i) => this._makeSlot(spec, i + 1, saved[spec.key]));
    this._render();
    // The instrument's own picker set to none: show it here too.
    this._onPicked = () => {
      const ids = bench.linked?.(ctrl);
      if (!ids) return;
      for (const s of this._slots) if (s.kind !== "off" && ids[s.key] == null) this.setSource(s.key, "off");
    };
    ctrl.addEventListener("change", this._onPicked);
    this._announce();
    for (const s of this._slots) this._startFeed(s);
    this._relink();
    this._syncHear();
    this.hidden = false;
  }

  unbind() {
    this.hidden = true;
    if (!this._ctrl) return;
    this.releaseKeys();
    this._ctrl.removeEventListener("change", this._onPicked);
    this._bench.link(this._ctrl, {});
    this._resultOut.gain.value = 1;
    try { this._resultIn.disconnect(this._resultMeter); } catch {}
    for (const s of this._slots) {
      s.feed?.destroy();
      s.channel.destroy();
      s.tap.disconnect();
    }
    this._monitor.disconnect();
    this._slots = [];
    this._ctrl = null;
    document.dispatchEvent(new CustomEvent("instrument-bus-update", { detail: { bus: new Map() } }));
    this.replaceChildren();
  }

  disconnectedCallback() {
    this.unbind();
  }

  _makeSlot(spec, id, saved) {
    const kind = saved?.kind === "off" || spec.feeds.includes(saved?.kind) ? saved.kind : spec.initial;
    const slot = { ...spec, id, kind, level: Number.isFinite(saved?.level) ? saved.level : 1, feed: null };
    // The channel stays put when the source changes, so the instrument's link does too.
    slot.channel = new Channel(this._ctx);
    slot.channel.connect(this._monitor);
    slot.tap = slot.channel.createTap();
    slot.analyser = this._ctx.createAnalyser();
    slot.analyser.fftSize = 256;
    slot.channel.preFader.connect(slot.analyser);
    // What an instrument needs of a track's controls: its notes, and whether it has any.
    slot.ctrl = new EventTarget();
    Object.defineProperty(slot.ctrl, "_seqPanel", { get: () => (slot.feed?.notes ? { seq: true } : null) });
    return slot;
  }

  // ---- Sources ----

  slot(key) {
    return this._slots.find((s) => s.key === key) ?? null;
  }

  /** Change what a slot plays: a FEEDS key, or "off". */
  setSource(key, kind) {
    const slot = this.slot(key);
    if (!slot || kind === slot.kind) return;
    this.releaseKeys();
    slot.kind = kind;
    slot.feed?.destroy();
    slot.feed = null;
    this._startFeed(slot);
    this._announce();
    this._relink();
    this._syncHear();
    this._save();
  }

  setLevel(key, level) {
    const slot = this.slot(key);
    if (!slot) return;
    slot.level = level;
    this._applyLevel(slot);
    this._save();
  }

  /** Set before the tap: it changes what goes in, not only what you hear. */
  _applyLevel(slot) {
    slot.channel.input.gain.setTargetAtTime(slot.level * (FEEDS[slot.kind]?.gain ?? 1), this._ctx.currentTime, 0.01);
  }

  _startFeed(slot) {
    this._applyLevel(slot);
    const { Feed, ...o } = FEEDS[slot.kind] ?? {};
    this._status(slot, slot.kind === "mic" ? "Asking for the microphone…" : slot.hint);
    if (Feed) {
      slot.feed = new Feed(this._ctx, o, (text, failed) => this._status(slot, text, failed));
      slot.feed.connect(slot.channel.input);
    }
    slot.channel.muted = !!slot.feed?.silentMonitor; // the tap comes before the mute
    if (slot.select) slot.select.value = slot.kind;
  }

  _status(slot, text, failed = false) {
    if (!slot.hintEl) return;
    slot.hintEl.textContent = text;
    slot.hintEl.toggleAttribute("data-error", failed);
  }

  /** Tell the instrument's source pickers what's here, as the playground does for tracks. */
  _announce() {
    const bus = new Map();
    for (const s of this._slots) {
      if (s.kind !== "off") bus.set(s.id, { label: FEEDS[s.kind].label, tapNode: s.tap, ctrl: s.ctrl });
    }
    document.dispatchEvent(new CustomEvent("instrument-bus-update", { detail: { bus } }));
  }

  _relink() {
    this._bench.link(this._ctrl, Object.fromEntries(this._slots.map((s) => [s.key, s.kind === "off" ? null : s.id])));
  }

  _save() {
    const all = loadChoices();
    // Not the mic: opening the page shouldn't ask for it.
    all[this._def.id] = Object.fromEntries(this._slots.map((s) => [s.key, { kind: s.kind === "mic" ? s.initial : s.kind, level: s.level }]));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {
      // storage full or blocked: the choice just isn't remembered
    }
  }

  // ---- Playing ----

  tick(pos, bpm) {
    for (const s of this._slots) {
      s.feed?.tick(pos, {
        bpm,
        root: 48 + (this.root % 12),
        keys: this._keys,
        emit: (note) => s.ctrl.dispatchEvent(new CustomEvent(Events.NOTE_OUT, { detail: note })),
      });
    }
  }

  stop() {
    for (const s of this._slots) s.feed?.stop();
  }

  /** The lab's transport state, for the Play button. */
  set playing(on) {
    this._playing = !!on;
    if (!this._playBtn) return;
    this._playBtn.toggleAttribute("data-active", this._playing);
    setIcon(this._playBtn, on ? "square" : "play", on ? "Stop" : "Play");
  }

  /** "source" | "result" | "both" */
  set hear(v) {
    this._hear = v;
    this._syncHear();
  }
  get hear() {
    return this._hear;
  }

  _syncHear() {
    const any = this._slots.some((s) => s.kind !== "off");
    const hear = any ? this._hear : "result";
    const now = this._ctx.currentTime;
    this._monitor.gain.setTargetAtTime(hear === "result" ? 0 : 1, now, 0.01);
    this._resultOut.gain.setTargetAtTime(hear === "source" ? 0 : 1, now, 0.01);
    for (const b of this._hearBtns ?? []) {
      b.toggleAttribute("data-active", b.dataset.hear === hear);
      b.setAttribute("aria-pressed", String(b.dataset.hear === hear));
      b.disabled = !any;
    }
  }

  // ---- Keys ----

  /** With Keys on, the computer keyboard plays notes instead of the lab's shortcuts. */
  get keys() {
    return this._keys;
  }
  set keys(on) {
    this._keys = !!on;
    this.releaseKeys();
    if (this._keys) for (const s of this._slots) if (s.feed?.playable) s.feed.stop();
    this._keysBtn?.toggleAttribute("data-active", this._keys);
    this._keysBtn?.setAttribute("aria-pressed", String(this._keys));
    if (this._piano) this._piano.hidden = !this._keys;
  }

  /** What keys play: a synth in a slot, else the instrument itself. */
  get keyTarget() {
    const slot = this._slots.find((s) => s.feed?.playable);
    if (slot) return slot.feed;
    const inst = this._ctrl?._instrument;
    if (typeof inst?.noteOn !== "function") return null;
    return { noteOn: (m, t) => inst.noteOn(m, 0.85, t), noteOff: (m, t) => inst.noteOff(m, t) };
  }

  noteOn(id, midi) {
    const target = this.keyTarget;
    if (!target || this._held.has(id)) return;
    this._held.set(id, { midi, target });
    if (!this._playing) this.dispatchEvent(new CustomEvent("bench-play", { detail: { on: true } })); // nothing to shape otherwise
    target.noteOn(midi, this._ctx.currentTime + 0.005);
    this._markKey(midi, true);
  }

  noteOff(id) {
    const held = this._held.get(id);
    if (!held) return;
    this._held.delete(id);
    if ([...this._held.values()].some((h) => h.midi === held.midi)) return;
    held.target.noteOff(held.midi, this._ctx.currentTime + 0.005);
    this._markKey(held.midi, false);
  }

  releaseKeys() {
    for (const id of [...this._held.keys()]) this.noteOff(id);
  }

  _markKey(midi, on) {
    this._piano?.querySelector(`[data-midi="${midi}"]`)?.toggleAttribute("data-active", on);
  }

  /** @returns {boolean} true when the key was a note */
  keyDown(e) {
    const midi = this.active && this._keys ? KEY_NOTES[e.key.toLowerCase()] : null;
    if (midi == null) return false;
    e.preventDefault();
    if (!e.repeat) this.noteOn(`key:${e.key.toLowerCase()}`, midi);
    return true;
  }
  keyUp(e) {
    this.noteOff(`key:${e.key.toLowerCase()}`);
  }

  // ---- UI ----

  _render() {
    const card = el("section", "plab-card plab-bench");
    const head = el("div", "plab-card-head");
    head.append(el("span", "plab-card-title", "Source Bench"));
    const tools = el("div", "plab-card-tools");
    const btn = (className = "plab-btn") => Object.assign(el("button", className), { type: "button" });
    this._playBtn = btn();
    this._playBtn.title = "Play the sources and the instrument together (same as Loop)";
    this._playBtn.addEventListener("click", () => this.dispatchEvent(new CustomEvent("bench-play", { detail: { on: !this._playing } })));
    this._keysBtn = btn();
    this._keysBtn.title = "Play notes yourself: A to ; and the row above, or the keys below. The synth's own part stops.";
    setIcon(this._keysBtn, "music", "Keys");
    this._keysBtn.addEventListener("click", () => {
      this.keys = !this._keys;
      this._keysBtn.blur();
    });
    tools.append(this._playBtn, this._keysBtn);
    head.append(tools);

    const path = el("div", "plab-bench-path");
    this._slots.forEach((s, i) => {
      if (i) path.append(el("span", "plab-bench-join", "+"));
      path.append(this._renderSlot(s));
    });
    path.append(el("span", "plab-bench-join", "→"), el("div", "plab-bench-node plab-bench-inst", this._def.label), el("span", "plab-bench-join", "→"));

    const out = el("div", "plab-bench-node");
    const meter = document.createElement("wam-level-meter");
    meter.setAnalyser(this._resultMeter);
    const hearWrap = el("div", "plab-bench-body");
    const hearRow = el("div", "plab-bench-hear");
    hearRow.setAttribute("role", "group");
    hearRow.setAttribute("aria-label", "Hear");
    this._hearBtns = HEAR.map(([id, label, title]) => {
      const b = btn();
      b.dataset.hear = id;
      b.textContent = label;
      b.title = title;
      b.addEventListener("click", () => { this.hear = id; });
      return b;
    });
    hearRow.append(...this._hearBtns);
    hearWrap.append(el("span", "plab-bench-label", "Hear"), hearRow);
    out.append(hearWrap, meter);
    path.append(out);

    this._piano = this._renderPiano();
    card.append(head, el("p", "plab-bench-intro", this._bench.intro), path, this._piano);
    this.replaceChildren(card);
    this.playing = this._playing;
    this.keys = this._keys;
  }

  _renderSlot(slot) {
    const node = el("div", "plab-bench-node");
    node.dataset.slot = slot.key;
    const body = el("div", "plab-bench-body");
    const select = el("select", "plab-select");
    select.setAttribute("aria-label", slot.label);
    select.add(new Option(slot.off, "off"));
    for (const k of slot.feeds) select.add(new Option(FEEDS[k].label, k));
    select.value = slot.kind;
    select.addEventListener("change", () => {
      this.setSource(slot.key, select.value);
      select.blur(); // back to the keyboard shortcuts
    });
    const level = document.createElement("wam-slider");
    for (const [k, v] of Object.entries({ label: "Level", param: `bench-${slot.key}`, min: 0, max: 2, step: 0.01, value: slot.level, default: 1 })) level.setAttribute(k, v);
    level.addEventListener("slider-input", (e) => {
      e.stopPropagation();
      this.setLevel(slot.key, e.detail.value);
    });
    slot.select = select;
    slot.hintEl = el("span", "plab-bench-hint", slot.hint);
    slot.hintEl.setAttribute("role", "status");
    body.append(el("span", "plab-bench-label", slot.label), select, level, slot.hintEl);
    const meter = document.createElement("wam-level-meter");
    meter.setAnalyser(slot.analyser);
    node.append(body, meter);
    return node;
  }

  _renderPiano() {
    const piano = el("div", "plab-bench-piano");
    piano.hidden = true;
    for (const [key, midi] of Object.entries(KEY_NOTES)) {
      const k = el("button", "plab-bench-key", key.toUpperCase());
      k.type = "button";
      k.dataset.midi = midi;
      k.dataset.uiSound = "off";
      k.toggleAttribute("data-black", BLACK_KEYS.has(midi % 12));
      k.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const id = `ptr:${e.pointerId}`;
        this.noteOn(id, midi);
        const up = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          this.noteOff(id);
        };
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
      });
      piano.append(k);
    }
    return piano;
  }
}

export const BENCH_CSS = /* css */ `
  wam-source-bench { display: block; }
  wam-source-bench[hidden] { display: none; }
  .plab-bench-intro { margin: 0; font-size: .74rem; color: #cbd5e1; }
  .plab-bench-path { display: flex; flex-wrap: wrap; align-items: stretch; gap: .5rem; }
  .plab-bench-node {
    display: flex; align-items: center; gap: .6rem; min-width: 0;
    padding: .45rem .6rem; border: 1px solid #2a3348; border-radius: 5px; background: #0f1420;
  }
  .plab-bench-body { display: flex; flex-direction: column; gap: .3rem; min-width: 11rem; }
  .plab-bench-inst {
    font-size: .8rem; font-weight: 700; color: #f8fafc;
    border-color: var(--lab-accent, #6366f1);
    background: color-mix(in srgb, var(--lab-accent, #6366f1) 14%, #0f1420);
  }
  .plab-bench-join { align-self: center; color: #94a3b8; font-size: 1rem; }
  .plab-bench-label { font-size: .7rem; font-weight: 600; color: #cbd5e1; }
  .plab-bench-hint { font-size: .68rem; color: #94a3b8; max-width: 14rem; }
  .plab-bench-hint[data-error] { color: #fca5a5; }
  .plab-bench-hear { display: flex; gap: .3rem; }
  .plab-bench-hear .plab-btn:disabled { opacity: .45; cursor: default; }
  .plab-bench-piano { display: flex; gap: 2px; height: 76px; touch-action: none; user-select: none; }
  .plab-bench-piano[hidden] { display: none; }
  .plab-bench-key {
    flex: 1 1 0; min-width: 0; margin: 0; padding: 0 0 4px; width: auto;
    display: flex; align-items: flex-end; justify-content: center;
    font-size: .66rem; border: 1px solid #334155; border-radius: 0 0 4px 4px;
    background: #e2e8f0; color: #334155; cursor: pointer;
  }
  .plab-bench-key[data-black] { flex-grow: .7; height: 70%; background: #111827; color: #cbd5e1; }
  .plab-bench-key[data-active] { background: var(--lab-accent, #6366f1); color: #0b0d13; }
  @media (max-width: 620px) {
    .plab-bench-path { flex-direction: column; }
    .plab-bench-join { transform: rotate(90deg); }
    .plab-bench-node { justify-content: space-between; }
  }
`;

customElements.define("wam-source-bench", SourceBench);
