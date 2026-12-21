/**
 * `<wam-media-editor>`: edit the audio sample loaded on a sample track (Sampler,
 * Break Slicer, Loop Player). Trim, fit to N beats, fades, gain / normalize, reverse,
 * with its own preview; APPLY renders a WAV, loads it on the track as a dropped file
 * ("<name>-edit.wav", embedded in the song like any dropped sample) and records an undo.
 *
 * The editor is movable: it binds to any Controls installed with `installSampleEdit`
 * (`editor.bind(ctrl)`), so the playground opens it in a drawer for a track and the
 * Preset Lab keeps one beside the instrument. Edits are a draft until APPLY; the
 * original sample is untouched (undo puts it back).
 *
 * Recorded takes (ui/mic-recorder.js) open here as a draft with `editTake()`: the
 * take isn't on the track until APPLY (DISCARD drops it). A beat grid at the song's
 * BPM (from the take's first sample for bar takes, else from the trim start) and
 * SNAP help trim to the beat; WITH SONG starts the preview on the next bar while
 * the song plays, so a loop can be checked against it.
 *
 * The DSP is headless in global/media-edit.js.
 */
import {
  defaultEdits,
  isNoop,
  renderEdits,
  wavDataUri,
  editedName,
  outputSeconds,
  beatsIn,
  peakOf,
  gainToDb,
} from "../global/media-edit.js";
import { sampleBasename } from "../global/sample-folders.js";
import { recordAction } from "../global/undo-recorder.js";
import { Events } from "../global/events.js";
import { extractHighResPeaks, drawHighResWaveform, wireWaveformHandles } from "./waveform-trim.js";
import { injectControlsCSS } from "./controls-css.js";
import { setIcon } from "./icons.js";
import { nextBarTime } from "../global/mic-recorder.js";

export const EDIT_MEDIA_EVENT = "wam-edit-media";
export const RECORD_MEDIA_EVENT = "wam-record-media";
const FIT_BEATS = [1, 2, 4, 8, 16, 32, 64];

// ---- Controls mixin: EDIT button + the hooks the editor uses ----

const editMethods = {
  /**
   * The sample the editor works on: `{ key, name, buffer }` or null.
   * Default: the sample catalog's active sample (Sampler, Break Slicer); the Loop Player overrides.
   */
  async getEditableSample() {
    const inst = this._instrument;
    const key = inst?.activeSampleKey;
    if (!key) return null;
    await inst.ensureSampleLoaded?.(key);
    const buffer = inst._samples?.get(key)?.buffer ?? null;
    return buffer ? { key, name: sampleBasename(key), buffer } : null;
  },

  /**
   * Load an edited WAV on this track (as a dropped, embedded file) with an undo entry
   * that puts the previous `{ folder, file, fileData }` back.
   */
  async applyEditedSample(fileName, dataUri) {
    const before = this._picker?.toJSON?.() ?? null;
    const ok = await this.loadEmbeddedSample(fileName, dataUri);
    if (!ok || !before) return ok;
    recordAction({
      label: `${this._label || "Sample"} edit`,
      display: fileName,
      undo: () => {
        this._picker.restore(before);
        this._emitChange();
      },
      redo: () => this.loadEmbeddedSample(fileName, dataUri),
    });
    return true;
  },

  /** Add the REC button to `row`; it fires a bubbling `wam-record-media` `{ ctrl }` (hosts open the recorder). */
  _buildRecordButton(row) {
    if (!row || this._recBtn) return null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wam-wave-btn";
    btn.setAttribute("data-record-media", "");
    setIcon(btn, "mic", "REC");
    btn.setAttribute("data-tooltip", "Record from the microphone into this track (free, or N bars in time with the song), then trim the take");
    btn.addEventListener("click", () =>
      this.dispatchEvent(new CustomEvent(RECORD_MEDIA_EVENT, { bubbles: true, composed: true, detail: { ctrl: this } })),
    );
    this._recBtn = btn;
    row.append(btn);
    return btn;
  },

  /** Add the EDIT button to `row`; it fires a bubbling `wam-edit-media` `{ ctrl }`. */
  _buildEditButton(row) {
    if (!row || this._editBtn) return null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wam-wave-btn";
    btn.setAttribute("data-edit-media", "");
    setIcon(btn, "pencil", "EDIT");
    btn.setAttribute("data-tooltip", "Edit this sample: trim, fit to beats, fades, gain, reverse");
    btn.addEventListener("click", () =>
      this.dispatchEvent(new CustomEvent(EDIT_MEDIA_EVENT, { bubbles: true, composed: true, detail: { ctrl: this } })),
    );
    this._editBtn = btn;
    row.append(btn);
    return btn;
  },
};

/** Give a sample Controls class `getEditableSample`, `applyEditedSample`, `_buildEditButton` and `_buildRecordButton`. */
export function installSampleEdit(proto) {
  for (const [name, desc] of Object.entries(Object.getOwnPropertyDescriptors(editMethods))) {
    if (!Object.prototype.hasOwnProperty.call(proto, name)) Object.defineProperty(proto, name, desc);
  }
}

// ---- The editor element ----

let _cssInjected = false;
function injectMediaEditorCSS() {
  injectControlsCSS();
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const s = document.createElement("style");
  s.dataset.wamMediaEditor = "";
  s.textContent = `
    wam-media-editor { display: block; font-family: var(--wam-font-mono, monospace); font-size: .8rem; }
    wam-media-editor .wam-me-head { display: flex; align-items: baseline; gap: .5rem; margin-bottom: .35rem; }
    wam-media-editor .wam-me-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    wam-media-editor .wam-me-info { opacity: .65; margin-left: auto; white-space: nowrap; }
    wam-media-editor .wam-me-wave { position: relative; height: 96px; border-radius: 4px; background: rgba(0,0,0,.25); touch-action: none; }
    wam-media-editor .wam-me-wave canvas { display: block; width: 100%; height: 100%; }
    wam-media-editor .wam-me-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr)); gap: .35rem .5rem; margin-top: .5rem; }
    wam-media-editor label { display: flex; flex-direction: column; gap: .1rem; margin: 0; font-size: .7rem; opacity: .9; }
    wam-media-editor input[type=number], wam-media-editor select { margin: 0; height: 1.9rem; padding: 0 .35rem; font-size: .8rem; }
    wam-media-editor .wam-me-row { display: flex; flex-wrap: wrap; gap: .25rem; margin-top: .5rem; align-items: center; }
    wam-media-editor .wam-me-row .wam-me-spacer { flex: 1; }
    wam-media-editor .wam-me-empty { opacity: .7; padding: .75rem 0; }
    wam-media-editor .wam-me-status { opacity: .75; font-size: .7rem; min-height: 1em; margin-top: .25rem; }
    wam-media-editor .wam-me-take { color: #fbbf24; font-size: .7rem; margin-left: .25rem; }
  `;
  document.head.appendChild(s);
}

const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const GRID_DIV = 4; // SNAP: 1/16 notes (beats / 4)

/**
 * A recorded take's name on APPLY: strips its `-loop-N` tag and adds one for the
 * output length when that's a whole number of beats (within 1 %), so the Loop
 * Player / Break Slicer read the right length.
 */
export function takeOutputName(name, outSec, bpm) {
  const stem = String(name || "take.wav").replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[-_.]loop[-_]\d+$/i, "");
  const beats = (outSec * (Number(bpm) || 120)) / 60;
  const whole = Math.round(beats);
  const tag = whole >= 1 && Math.abs(beats - whole) <= whole * 0.01 ? `-loop-${whole}` : "";
  return `${stem}${tag}.wav`;
}

export class WamMediaEditor extends HTMLElement {
  constructor() {
    super();
    this._ctrl = null;
    this._sample = null; // { key, name, buffer }
    this._edits = defaultEdits(0);
    this._waveData = null;
    this._source = null; // preview AudioBufferSourceNode
    this._loop = true;
    this._withSong = true;
    this._snap = false;
    this._onCtrlChange = () => this._maybeReload();
    this._loadToken = 0;
  }

  connectedCallback() {
    injectMediaEditorCSS();
    if (!this._built) this._build();
  }

  disconnectedCallback() {
    this.stopPreview();
  }

  /** The bound Controls (null when unbound). */
  get ctrl() {
    return this._ctrl;
  }

  get edits() {
    return { ...this._edits };
  }

  get sample() {
    return this._sample;
  }

  get bpm() {
    return this._ctrl?.clock?.bpm ?? this._bpm ?? 120;
  }

  /** BPM to use when the bound Controls has no clock (Preset Lab standalone). */
  set bpm(v) {
    this._bpm = v;
    this._render();
  }

  /** Bind to a sample Controls (or null) and load its current sample. */
  async bind(ctrl) {
    if (this._ctrl === ctrl) return this.reload();
    this.stopPreview();
    this._ctrl?.removeEventListener(Events.CONTROLS_CHANGE, this._onCtrlChange);
    this._ctrl = ctrl || null;
    this._ctrl?.addEventListener(Events.CONTROLS_CHANGE, this._onCtrlChange);
    return this.reload();
  }

  /** Whether the editor holds a recorded take that isn't on the track yet. */
  get hasTake() {
    return !!this._sample?.take;
  }

  /**
   * Edit a recorded take (not on the track yet): `{ name, buffer, aligned?, beats? }`.
   * `aligned`: the take's first sample is a bar line (Bars recording), so the grid starts there.
   */
  editTake({ name, buffer, aligned = false, beats = null } = {}) {
    if (!buffer) return null;
    if (!this._built) this._build();
    ++this._loadToken;
    this.stopPreview();
    this._sample = { key: null, name: name || "take.wav", buffer, take: true, aligned: !!aligned, beats };
    this._edits = defaultEdits(buffer.duration ?? 0);
    this._waveData = extractHighResPeaks(buffer, 1024);
    this._sourcePeakDb = gainToDb(peakOf(buffer));
    this._snap = !!aligned;
    this._setStatus("New take: trim it, then APPLY to load it on the track (DISCARD drops it).");
    this._render();
    return this._sample;
  }

  /** Drop the take and go back to the track's sample. */
  discardTake() {
    if (!this.hasTake) return;
    this.reload();
    this._setStatus("Take discarded.");
  }

  /** Re-read the track's sample and reset the draft edits. */
  async reload() {
    if (!this._built) this._build();
    const token = ++this._loadToken;
    this.stopPreview();
    let sample = null;
    try {
      sample = this._ctrl?.getEditableSample ? await this._ctrl.getEditableSample() : null;
    } catch (err) {
      console.warn("[media-editor] couldn't read the sample:", err);
    }
    if (token !== this._loadToken) return this._sample;
    this._sample = sample;
    this._edits = defaultEdits(sample?.buffer?.duration ?? 0);
    this._waveData = sample ? extractHighResPeaks(sample.buffer, 1024) : null;
    this._sourcePeakDb = sample ? gainToDb(peakOf(sample.buffer)) : null;
    this._setStatus("");
    this._render();
    return sample;
  }

  /** Change edits (partial), clamped to the sample. */
  setEdits(patch) {
    const dur = this._sample?.buffer?.duration ?? 0;
    const e = { ...this._edits, ...patch };
    e.start = Math.max(0, Math.min(dur, Number(e.start) || 0));
    e.end = Math.max(e.start, Math.min(dur, Number.isFinite(+e.end) ? +e.end : dur));
    if (e.end - e.start < 0.001 && dur > 0) e.end = Math.min(dur, e.start + 0.001);
    const len = e.end - e.start;
    e.fadeIn = Math.max(0, Math.min(len, Number(e.fadeIn) || 0));
    e.fadeOut = Math.max(0, Math.min(len, Number(e.fadeOut) || 0));
    e.gainDb = Math.max(-48, Math.min(24, Number(e.gainDb) || 0));
    e.fitBeats = e.fitBeats ? Math.max(1, Math.round(+e.fitBeats)) : null;
    this._edits = e;
    this._render();
    if (this._source) this.preview(); // keep the preview in step with the edits
  }

  resetEdits() {
    this._edits = defaultEdits(this._sample?.buffer?.duration ?? 0);
    this._render();
  }

  /** Render the edits (an AudioBuffer when the context can make one). */
  renderBuffer() {
    if (!this._sample) return null;
    const ctx = this._audioCtx();
    return renderEdits(this._sample.buffer, this._edits, {
      bpm: this.bpm,
      createBuffer: ctx ? (ch, len, rate) => ctx.createBuffer(ch, len, rate) : undefined,
    });
  }

  /** Play the edited result through the track's output (loops while LOOP is on). */
  preview() {
    this.stopPreview();
    const ctx = this._audioCtx();
    const buffer = ctx && this.renderBuffer();
    if (!buffer) return false;
    ctx.resume?.();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = this._loop;
    const dest = this._ctrl?._instrument?.output ?? this._ctrl?._instrument?._out ?? ctx.destination;
    src.connect(dest);
    src.onended = () => {
      if (this._source === src) {
        this._source = null;
        this._renderPlayState();
      }
    };
    src.start(this._previewStartTime(ctx));
    this._source = src;
    this._renderPlayState();
    return true;
  }

  /** WITH SONG while the song plays: the next bar line (bar takes keep their place in the bar); else now. */
  _previewStartTime(ctx) {
    const clock = this._ctrl?.clock;
    if (!this._withSong || !clock?.running || !clock.current) return 0;
    const t = nextBarTime(clock.current, ctx.currentTime + 0.05);
    if (t == null) return 0;
    if (!this._sample?.aligned) return t;
    const barDur = (240 / this.bpm);
    return t + (this._edits.start % barDur);
  }

  stopPreview() {
    const src = this._source;
    this._source = null;
    if (src) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    this._renderPlayState();
  }

  /** Render, load the result on the track (undoable) and start a fresh draft on it. */
  async apply() {
    if (!this._sample || !this._ctrl?.applyEditedSample) return false;
    const take = this.hasTake;
    if (!take && isNoop(this._edits, this._sample.buffer.duration)) {
      this._setStatus("Nothing to apply yet.");
      return false;
    }
    this.stopPreview();
    const buffer = this.renderBuffer();
    const name = take
      ? takeOutputName(this._sample.name, buffer.duration ?? outputSeconds(this._edits, this.bpm), this.bpm)
      : editedName(this._sample.name, { fitBeats: this._edits.fitBeats });
    this._setStatus("Applying…");
    const ok = await this._ctrl.applyEditedSample(name, wavDataUri(buffer));
    if (!ok) {
      this._setStatus("Couldn't load the edited sample.");
      return false;
    }
    await this.reload();
    this._setStatus(take ? `Loaded the take: ${name} (undo puts the previous sample back)` : `Applied: ${name} (undo puts the original back)`);
    this.dispatchEvent(new CustomEvent("wam-media-editor-applied", { bubbles: true, composed: true, detail: { name, ctrl: this._ctrl } }));
    return true;
  }

  // ---- internals ----

  _audioCtx() {
    return this._ctrl?._instrument?.ctx ?? this._ctx ?? null;
  }

  async _maybeReload() {
    if (!this._ctrl?.getEditableSample || this.hasTake) return; // a take stays until APPLY / DISCARD
    const cur = this._sample?.key ?? null;
    const next = this._ctrl._loadedFile ?? this._ctrl._instrument?.activeSampleKey ?? null;
    if (next !== cur) this.reload();
  }

  _setStatus(text) {
    if (this._status) this._status.textContent = text;
  }

  _build() {
    this._built = true;
    this.innerHTML = "";
    const head = document.createElement("div");
    head.className = "wam-me-head";
    this._nameEl = document.createElement("span");
    this._nameEl.className = "wam-me-name";
    this._infoEl = document.createElement("span");
    this._infoEl.className = "wam-me-info";
    head.append(this._nameEl, this._infoEl);

    this._empty = document.createElement("div");
    this._empty.className = "wam-me-empty";
    this._empty.textContent = "Load an audio sample on this track (pick one, or drop a file on its panel), then edit it here.";

    this._body = document.createElement("div");
    const wave = document.createElement("div");
    wave.className = "wam-me-wave";
    wave.setAttribute("data-me-wave", "");
    this._canvas = document.createElement("canvas");
    wave.appendChild(this._canvas);
    this._wave = wave;
    wireWaveformHandles(wave, {
      getState: () => {
        const d = this._sample?.buffer?.duration;
        return d ? { start: this._edits.start / d, end: this._edits.end / d } : null;
      },
      onChange: (handle, norm) => {
        const d = this._sample?.buffer?.duration ?? 0;
        if (handle.kind === "start") this.setEdits({ start: Math.min(this._snapTime(norm * d, "start"), this._edits.end) });
        else if (handle.kind === "end") this.setEdits({ end: Math.max(this._snapTime(norm * d, "end"), this._edits.start) });
      },
      onReset: () => this.setEdits({ start: 0, end: this._sample?.buffer?.duration ?? 0 }),
    });

    const grid = document.createElement("div");
    grid.className = "wam-me-grid";
    const num = (key, label, { step = 0.001, scale = 1, attr }) => {
      const wrap = document.createElement("label");
      wrap.textContent = label;
      const input = document.createElement("input");
      input.type = "number";
      input.step = String(step);
      input.setAttribute(attr, "");
      input.addEventListener("change", () => this.setEdits({ [key]: (parseFloat(input.value) || 0) / scale }));
      wrap.appendChild(input);
      grid.appendChild(wrap);
      return { input, key, scale };
    };
    this._fields = [
      num("start", "Start (s)", { attr: "data-me-start" }),
      num("end", "End (s)", { attr: "data-me-end" }),
      num("fadeIn", "Fade in (ms)", { step: 1, scale: 1000, attr: "data-me-fade-in" }),
      num("fadeOut", "Fade out (ms)", { step: 1, scale: 1000, attr: "data-me-fade-out" }),
      num("gainDb", "Gain (dB)", { step: 0.5, attr: "data-me-gain" }),
    ];

    const fitWrap = document.createElement("label");
    fitWrap.textContent = "Fit to";
    this._fitSelect = document.createElement("select");
    this._fitSelect.setAttribute("data-me-fit", "");
    this._fitSelect.appendChild(new Option("— off —", ""));
    for (const b of FIT_BEATS) this._fitSelect.appendChild(new Option(`${b} beat${b > 1 ? "s" : ""}`, String(b)));
    this._fitSelect.addEventListener("change", () => this.setEdits({ fitBeats: this._fitSelect.value ? +this._fitSelect.value : null }));
    fitWrap.appendChild(this._fitSelect);
    grid.appendChild(fitWrap);

    const btn = (icon, text, tip, attr, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-wave-btn";
      setIcon(b, icon, text);
      b.setAttribute("data-tooltip", tip);
      b.setAttribute(attr, "");
      b.addEventListener("click", onClick);
      return b;
    };
    const row = document.createElement("div");
    row.className = "wam-me-row";
    this._playBtn = btn("play", "PREVIEW", "Play the edited sample (click again to stop)", "data-me-play", () =>
      this._source ? this.stopPreview() : this.preview(),
    );
    this._loopBtn = btn("repeat", "LOOP", "Loop the preview", "data-me-loop", () => {
      this._loop = !this._loop;
      if (this._source) this._source.loop = this._loop;
      this._renderPlayState();
    });
    this._normBtn = btn("activity", "NORMALIZE", "Raise the peak to -1 dB (then Gain on top)", "data-me-normalize", () =>
      this.setEdits({ normalize: !this._edits.normalize }),
    );
    this._revBtn = btn("arrow-left", "REVERSE", "Reverse the sample", "data-me-reverse", () => this.setEdits({ reverse: !this._edits.reverse }));
    this._fitTrimBtn = btn("arrow-left-right", "TRIM TO BEATS", "Set End so the trimmed part is exactly the nearest whole number of beats at the current BPM", "data-me-snap", () => this._trimToBeats());
    this._snapBtn = btn("grid-3x3", "SNAP", "Snap the trim handles to 1/16 notes at the song's BPM (bar takes: from the first bar line; else the end snaps from the start)", "data-me-grid-snap", () => {
      this._snap = !this._snap;
      this._render();
    });
    this._songBtn = btn("music", "WITH SONG", "While the song plays, PREVIEW starts on the next bar so you hear the sample against it", "data-me-with-song", () => {
      this._withSong = !this._withSong;
      this._renderPlayState();
    });
    const spacer = document.createElement("span");
    spacer.className = "wam-me-spacer";
    this._discardBtn = btn("trash-2", "DISCARD", "Drop this take (the track keeps its sample)", "data-me-discard", () => this.discardTake());
    const resetBtn = btn("rotate-ccw", "RESET", "Clear all edits", "data-me-reset", () => this.resetEdits());
    this._applyBtn = btn("check", "APPLY", "Load the edited sample on the track (as <name>-edit.wav, saved with the song). Undo puts the original back.", "data-me-apply", () => this.apply());
    row.append(this._playBtn, this._loopBtn, this._songBtn, this._snapBtn, this._normBtn, this._revBtn, this._fitTrimBtn, spacer, this._discardBtn, resetBtn, this._applyBtn);

    this._status = document.createElement("div");
    this._status.className = "wam-me-status";
    this._status.setAttribute("aria-live", "polite");

    this._body.append(wave, grid, row);
    this.append(head, this._empty, this._body, this._status);

    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(() => this._drawWave());
      this._ro.observe(wave);
    }
    this._render();
  }

  /** Where the beat grid starts: the take's first sample for bar takes, else the trim start. */
  _gridOrigin() {
    return this._sample?.aligned ? 0 : this._edits.start;
  }

  /** SNAP: a handle time on the 1/16 grid (the start of a free take isn't snapped: it sets the grid). */
  _snapTime(t, kind) {
    if (!this._snap || !this._sample) return t;
    if (kind === "start" && !this._sample.aligned) return t;
    const step = 60 / this.bpm / GRID_DIV;
    const o = this._gridOrigin();
    return o + Math.round((t - o) / step) * step;
  }

  /** Move End so the trimmed region is a whole number of beats (at least 1). */
  _trimToBeats() {
    if (!this._sample) return;
    const spb = 60 / this.bpm;
    const len = this._edits.end - this._edits.start;
    const beats = Math.max(1, Math.round(len / spb));
    this.setEdits({ end: this._edits.start + beats * spb });
  }

  _render() {
    if (!this._built) return;
    const s = this._sample;
    this._empty.hidden = !!s;
    this._body.hidden = !s;
    this._nameEl.textContent = s ? s.name : "No sample";
    if (s?.take) {
      const badge = document.createElement("span");
      badge.className = "wam-me-take";
      badge.textContent = "NEW TAKE";
      this._nameEl.append(" ", badge);
    }
    if (!s) {
      this._infoEl.textContent = "";
      return;
    }
    const e = this._edits;
    const outSec = outputSeconds(e, this.bpm);
    this._infoEl.textContent = `${round(s.buffer.duration, 2)} s → ${round(outSec, 2)} s · ${round(beatsIn(outSec, this.bpm), 2)} beats @ ${Math.round(this.bpm)}`;
    for (const f of this._fields) {
      if (document.activeElement !== f.input) f.input.value = String(round(e[f.key] * f.scale, f.scale > 1 ? 0 : 3));
    }
    this._fitSelect.value = e.fitBeats ? String(e.fitBeats) : "";
    this._normBtn.classList.toggle("wam-wave-active", !!e.normalize);
    this._revBtn.classList.toggle("wam-wave-active", !!e.reverse);
    this._applyBtn.disabled = !s.take && isNoop(e, s.buffer.duration);
    this._discardBtn.hidden = !s.take;
    this._snapBtn.classList.toggle("wam-wave-active", this._snap);
    this._renderPlayState();
    this._drawWave();
  }

  _renderPlayState() {
    if (!this._playBtn) return;
    this._playBtn.classList.toggle("wam-wave-active", !!this._source);
    setIcon(this._playBtn, this._source ? "square" : "play", this._source ? "STOP" : "PREVIEW");
    this._loopBtn.classList.toggle("wam-wave-active", this._loop);
    this._songBtn?.classList.toggle("wam-wave-active", this._withSong);
  }

  _drawWave() {
    const s = this._sample;
    if (!s || !this._canvas) return;
    const d = s.buffer.duration || 1;
    const e = this._edits;
    const color = this._ctrl?.color ?? "#4dd4ac";
    drawHighResWaveform(this._canvas, this._waveData, { color, start: e.start / d, end: e.end / d });
    // Fade ramps and the fit-to-beats end over the waveform (CSS px; drawHighResWaveform set the DPR transform).
    const g = this._canvas.getContext?.("2d");
    if (!g) return;
    const w = Math.max(200, this._canvas.clientWidth || 320);
    const h = Math.max(44, this._canvas.clientHeight || 68);
    const x = (t) => (t / d) * w;
    // Beat grid at the song's BPM: bar lines brighter.
    const spb = 60 / this.bpm;
    if ((spb / d) * w >= 4) {
      const o = this._gridOrigin();
      const first = Math.ceil((0 - o) / spb - 1e-9);
      for (let k = first; o + k * spb <= d; k++) {
        const gx = Math.round(x(o + k * spb)) + 0.5;
        const bar = ((k % 4) + 4) % 4 === 0;
        g.fillStyle = bar ? "rgba(255,255,255,.32)" : "rgba(255,255,255,.12)";
        g.fillRect(gx, 0, 1, bar ? h : h * 0.22);
        if (!bar) g.fillRect(gx, h * 0.78, 1, h * 0.22);
      }
    }
    g.fillStyle = "rgba(0,0,0,.35)";
    if (e.fadeIn > 0) {
      g.beginPath();
      g.moveTo(x(e.start), 0);
      g.lineTo(x(e.start + e.fadeIn), 0);
      g.lineTo(x(e.start), h);
      g.closePath();
      g.fill();
    }
    if (e.fadeOut > 0) {
      g.beginPath();
      g.moveTo(x(e.end), 0);
      g.lineTo(x(e.end - e.fadeOut), 0);
      g.lineTo(x(e.end), h);
      g.closePath();
      g.fill();
    }
    if (e.fitBeats) {
      const fitEnd = e.start + outputSeconds(e, this.bpm);
      g.strokeStyle = "rgba(255,200,80,.9)";
      g.setLineDash?.([4, 3]);
      g.beginPath();
      const fx = Math.min(w - 1, x(fitEnd));
      g.moveTo(fx, 0);
      g.lineTo(fx, h);
      g.stroke();
      g.setLineDash?.([]);
    }
  }
}

if (typeof customElements !== "undefined" && !customElements.get("wam-media-editor")) {
  customElements.define("wam-media-editor", WamMediaEditor);
}
