/**
 * `<wam-mic-recorder>`: record the microphone into a sample track.
 *
 *   recorder.bind(ctrl);                 // a sample Controls (Sampler, Break Slicer, Loop Player)
 *   recorder.startTransport = () => …;   // how the host starts the song (Bars mode, when stopped)
 *   recorder.addEventListener("wam-take-recorded", (e) => editor.editTake(e.detail));
 *
 * Strip: input device, Voice / Raw (browser cleanup on / off), level meter, length
 * (Free, or 1 / 2 / 4 / 8 bars), count-in, click, latency nudge, REC.
 *  - Free: REC starts now, STOP ends it.
 *  - Bars: starts on the next bar line of the song clock (after a count-in bar if on),
 *    stops by itself; the take is latency-compensated so its first sample is the bar
 *    line. If the song is stopped it's started (`startTransport`); with no clock at all
 *    the recorder times the bars itself with the click.
 * The take goes out as a bubbling `wam-take-recorded` { ctrl, name, buffer, aligned, beats };
 * hosts open it in `<wam-media-editor>` (editTake) to trim, then APPLY.
 *
 * The mic opens on `arm()` (or the first REC) and closes on `disarm()` / unbind.
 * Headless parts: global/mic-recorder.js.
 */
import {
  openMic,
  listMicDevices,
  MicRecorder,
  captureLatency,
  nextBarTime,
  barsSeconds,
  takeName,
  MAX_TAKE_SECONDS,
} from "../global/mic-recorder.js";
import { injectControlsCSS } from "./controls-css.js";
import { setIcon } from "./icons.js";

export const TAKE_RECORDED_EVENT = "wam-take-recorded";
const SETTINGS_KEY = "wam.micRecorder";
const LENGTHS = [
  ["free", "Free"],
  ["1", "1 bar"],
  ["2", "2 bars"],
  ["4", "4 bars"],
  ["8", "8 bars"],
];

function readSettings() {
  try {
    return { mode: "voice", length: "free", countIn: true, click: false, nudgeMs: 0, deviceId: "", ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return { mode: "voice", length: "free", countIn: true, click: false, nudgeMs: 0, deviceId: "" };
  }
}

let _cssInjected = false;
function injectCSS() {
  injectControlsCSS();
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const s = document.createElement("style");
  s.dataset.wamMicRecorder = "";
  s.textContent = `
    wam-mic-recorder { display: block; font-family: var(--wam-font-mono, monospace); font-size: .8rem; margin-bottom: .6rem; }
    wam-mic-recorder .wam-mr-row { display: flex; flex-wrap: wrap; gap: .3rem .4rem; align-items: center; }
    wam-mic-recorder select, wam-mic-recorder input[type=number] { margin: 0; height: 1.9rem; padding: 0 .35rem; font-size: .75rem; width: auto; }
    wam-mic-recorder select[data-mr-device] { max-width: 12rem; }
    wam-mic-recorder input[type=number] { width: 4.2rem; }
    wam-mic-recorder label { display: inline-flex; align-items: center; gap: .25rem; margin: 0; font-size: .7rem; }
    wam-mic-recorder .wam-mr-meter { position: relative; width: 5rem; height: .5rem; border-radius: 3px; background: rgba(255,255,255,.1); overflow: hidden; }
    wam-mic-recorder .wam-mr-meter > span { position: absolute; inset: 0 auto 0 0; width: 0; background: #4ade80; transition: width 60ms linear; }
    wam-mic-recorder .wam-mr-meter[data-clip] > span { background: #f87171; }
    wam-mic-recorder [data-mr-rec] { color: #f87171; }
    wam-mic-recorder [data-mr-rec][data-recording] { background: #dc2626; color: #fff; }
    wam-mic-recorder .wam-mr-status { opacity: .8; font-size: .7rem; min-height: 1em; margin-top: .3rem; }
    wam-mic-recorder .wam-mr-status[data-count] { color: #fbbf24; font-weight: 600; }
  `;
  document.head.appendChild(s);
}

export class WamMicRecorder extends HTMLElement {
  constructor() {
    super();
    this._ctrl = null;
    this._mic = null;
    this._rec = null;
    this._settings = readSettings();
    this._state = "idle"; // idle | opening | waiting | recording
    this._timer = null;
    this._clicks = [];
    /** Host hook: start the song (Bars mode when stopped). May return a promise. */
    this.startTransport = null;
  }

  connectedCallback() {
    injectCSS();
    if (!this._built) this._build();
  }

  disconnectedCallback() {
    this.disarm();
  }

  get ctrl() {
    return this._ctrl;
  }

  get state() {
    return this._state;
  }

  get settings() {
    return { ...this._settings };
  }

  /** Bind to a sample Controls (null unbinds and closes the mic). */
  bind(ctrl) {
    if (ctrl === this._ctrl) return;
    this.disarm();
    this._ctrl = ctrl || null;
    this._render();
  }

  get _ctx() {
    return this._ctrl?._instrument?.ctx ?? this._ctrl?._ctx ?? null;
  }

  /** Change settings (persisted): { mode, length, countIn, click, nudgeMs, deviceId }. */
  setSettings(patch) {
    const before = this._settings;
    this._settings = { ...before, ...patch };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this._settings));
    } catch {
      // not remembered
    }
    // A new device or cleanup mode needs the mic reopened.
    if (this._mic && this._state === "idle" && (before.mode !== this._settings.mode || before.deviceId !== this._settings.deviceId)) {
      this.disarm();
      this.arm();
    }
    this._render();
  }

  /** Open the mic (asks for permission) so the meter runs. */
  async arm() {
    if (this._mic || !this._ctx) return !!this._mic;
    this._state = "opening";
    this._setStatus("Opening the microphone…");
    this._render();
    try {
      await this._ctx.resume?.();
      const mic = await openMic(this._ctx, { deviceId: this._settings.deviceId || undefined, mode: this._settings.mode, getUserMedia: this.getUserMedia });
      const rec = new MicRecorder(this._ctx, mic, { createNode: this.createCaptureNode });
      await rec.init();
      rec.addEventListener("level", (e) => this._renderLevel(e.detail.peak));
      rec.addEventListener("progress", (e) => this._onProgress(e.detail.seconds));
      this._mic = mic;
      this._rec = rec;
      this._state = "idle";
      this._setStatus(mic.label ? `Input: ${mic.label}` : "");
      this._fillDevices(mic.deviceId);
      this._render();
      return true;
    } catch (err) {
      this._state = "idle";
      this._setStatus(err?.message || String(err));
      this._render();
      return false;
    }
  }

  /** Stop any take (dropping it) and close the mic. */
  disarm() {
    this._clearTimer();
    this._stopClicks();
    this._rec?.cancel();
    this._rec?.dispose();
    this._mic?.close();
    this._rec = null;
    this._mic = null;
    this._state = "idle";
    this._renderLevel(0);
    this._render();
  }

  /** REC / STOP. */
  async toggle() {
    if (this._state === "recording" || this._state === "waiting") return this.stop();
    return this.record();
  }

  /** Start a take with the current settings. Resolves when it's armed / started. */
  async record() {
    if (this._state !== "idle") return false;
    if (!this._mic && !(await this.arm())) return false;
    const ctx = this._ctx;
    const bars = this._settings.length === "free" ? 0 : Number(this._settings.length);
    if (!bars) {
      this._take = { aligned: false, beats: null };
      this._rec.start({ atTime: ctx.currentTime });
      this._state = "recording";
      this._startedAt = ctx.currentTime;
      this._setStatus("Recording… press STOP to end the take.");
      this._render();
      this._finishWhenDone();
      return true;
    }
    return this._recordBars(bars);
  }

  async _recordBars(bars) {
    const ctx = this._ctx;
    const clock = this._ctrl?.clock ?? null;
    this._state = "waiting";
    this._render();
    let startedSong = false;
    if (clock && !clock.running && typeof this.startTransport === "function") {
      await this.startTransport();
      startedSong = true;
    }
    if (clock?.running) await this._firstTick(clock);
    const bpm = clock?.bpm ?? this._ctrl?._bpm ?? 120;
    const countBars = this._settings.countIn ? 1 : 0;
    // Just started the song: its first bar is bar 0 (the count-in bar when on), even if
    // its first tick is already a few ms behind; otherwise the next bar line from now.
    const minTime = startedSong && clock?.current ? clock.current.time : ctx.currentTime + 0.02;
    let start = clock?.running && clock.current
      ? nextBarTime(clock.current, minTime, { extraBars: countBars })
      : null;
    const selfTimed = start == null;
    if (selfTimed) start = ctx.currentTime + 0.1 + countBars * barsSeconds(1, bpm);
    if (this._state !== "waiting") return false; // stopped while starting the song
    const length = barsSeconds(bars, bpm);
    const latency = captureLatency(ctx, this._mic, this._settings.nudgeMs);
    this._take = { aligned: true, beats: bars * 4 };
    this._rec.start({ atTime: start, latency, length });
    this._startAt = start;
    this._length = length;
    if (this._settings.click || selfTimed) this._scheduleClicks(start - countBars * barsSeconds(1, bpm), start + length, bpm);
    this._setStatus(startedSong ? "Started the song." : "");
    this._watchCountdown(bpm);
    this._finishWhenDone();
    return true;
  }

  /** End the take now (Bars: keeps what was recorded so far; before it started: cancels). */
  stop() {
    if (this._state === "waiting" && (!this._startAt || this._ctx.currentTime < this._startAt)) {
      this._rec?.cancel();
      this._clearTimer();
      this._stopClicks();
      this._state = "idle";
      this._setStatus("Cancelled.");
      this._render();
      return null;
    }
    this._stopClicks();
    return this._rec?.stop();
  }

  // ---- internals ----

  _firstTick(clock) {
    if (clock.current) return Promise.resolve();
    return new Promise((resolve) => {
      const off = clock.onTick(() => {
        off();
        resolve();
      });
      setTimeout(() => {
        off();
        resolve();
      }, 1500);
    });
  }

  async _finishWhenDone() {
    const take = await this._rec.done;
    this._clearTimer();
    this._stopClicks();
    this._startAt = null;
    this._state = "idle";
    this._render();
    if (!take) return;
    const info = this._take ?? { aligned: false, beats: null };
    const name = takeName(new Date(), { beats: info.beats });
    this._setStatus(`Take: ${take.seconds.toFixed(2)} s. Trim it below, then APPLY.`);
    this.dispatchEvent(
      new CustomEvent(TAKE_RECORDED_EVENT, {
        bubbles: true,
        composed: true,
        detail: { ctrl: this._ctrl, name, buffer: take.buffer, aligned: info.aligned, beats: info.beats },
      }),
    );
  }

  /** Bars: "Count-in 4 3 2 1", then "Recording bar 2 / 4". */
  _watchCountdown(bpm) {
    this._clearTimer();
    const spb = 60 / bpm;
    const tick = () => {
      const now = this._ctx?.currentTime ?? 0;
      if (this._state === "waiting" && now >= this._startAt) {
        this._state = "recording";
        this._render();
      }
      if (now < this._startAt) {
        const beats = Math.ceil((this._startAt - now) / spb - 1e-6);
        this._setStatus(`Starting in ${beats}…`, true);
      } else {
        const bar = Math.min(this._take.beats / 4, Math.floor((now - this._startAt) / (spb * 4)) + 1);
        this._setStatus(`Recording bar ${bar} / ${this._take.beats / 4}`, true);
      }
    };
    tick();
    this._timer = setInterval(tick, 50);
  }

  _onProgress(seconds) {
    if (this._state !== "recording" || this._take?.aligned) return;
    this._setStatus(`Recording… ${seconds.toFixed(1)} s (max ${MAX_TAKE_SECONDS} s). Press STOP.`);
  }

  _clearTimer() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  /** A short blip per beat from `from` to `to` (accent on bar lines), on the audio clock. */
  _scheduleClicks(from, to, bpm) {
    const ctx = this._ctx;
    if (!ctx?.createOscillator) return;
    const spb = 60 / bpm;
    let k = 0;
    for (let t = from; t < to - 1e-6; t += spb, k++) {
      if (t < ctx.currentTime) continue;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.value = k % 4 === 0 ? 1760 : 1320;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime?.(0.25, t + 0.002);
      g.gain.exponentialRampToValueAtTime?.(0.0001, t + 0.05);
      osc.connect(g).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.06);
      this._clicks.push(osc);
    }
  }

  _stopClicks() {
    for (const osc of this._clicks) {
      try {
        osc.stop();
      } catch {
        // already ended
      }
    }
    this._clicks = [];
  }

  async _fillDevices(activeId) {
    if (!this._deviceSelect) return;
    let devices = [];
    try {
      devices = await (this.listDevices ?? listMicDevices)();
    } catch {
      // keep the default entry
    }
    const sel = this._deviceSelect;
    sel.replaceChildren(new Option("Default mic", ""));
    for (const d of devices) sel.appendChild(new Option(d.label, d.deviceId));
    const want = this._settings.deviceId || activeId || "";
    if ([...sel.options].some((o) => o.value === want)) sel.value = want;
  }

  _setStatus(text, counting = false) {
    if (!this._status) return;
    this._status.textContent = text;
    this._status.toggleAttribute("data-count", counting);
  }

  _renderLevel(peak) {
    if (!this._meterBar) return;
    const db = 20 * Math.log10(Math.max(1e-5, peak));
    this._meterBar.style.width = `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`;
    this._meter.toggleAttribute("data-clip", peak >= 0.98);
  }

  _build() {
    this._built = true;
    this.innerHTML = "";
    const row = document.createElement("div");
    row.className = "wam-mr-row";

    const s = this._settings;
    this._deviceSelect = document.createElement("select");
    this._deviceSelect.setAttribute("data-mr-device", "");
    this._deviceSelect.setAttribute("data-tooltip", "Input device (names show once the mic is allowed)");
    this._deviceSelect.appendChild(new Option("Default mic", ""));
    this._deviceSelect.addEventListener("change", () => this.setSettings({ deviceId: this._deviceSelect.value }));

    this._modeSelect = document.createElement("select");
    this._modeSelect.setAttribute("data-mr-mode", "");
    this._modeSelect.setAttribute("data-tooltip", "Voice: the browser's echo / noise cleanup and auto level (good for vocals, e.g. into the Vocoder). Raw: all off (instruments, exact level)");
    this._modeSelect.append(new Option("Voice", "voice"), new Option("Raw", "raw"));
    this._modeSelect.value = s.mode;
    this._modeSelect.addEventListener("change", () => this.setSettings({ mode: this._modeSelect.value }));

    this._meter = document.createElement("div");
    this._meter.className = "wam-mr-meter";
    this._meter.setAttribute("data-mr-meter", "");
    this._meter.setAttribute("data-tooltip", "Input level (red: clipping, lower your input gain)");
    this._meterBar = document.createElement("span");
    this._meter.appendChild(this._meterBar);

    this._lengthSelect = document.createElement("select");
    this._lengthSelect.setAttribute("data-mr-length", "");
    this._lengthSelect.setAttribute("data-tooltip", "Free: record until STOP. Bars: record exactly that many bars from the next bar line, in time with the song");
    for (const [v, label] of LENGTHS) this._lengthSelect.appendChild(new Option(label, v));
    this._lengthSelect.value = s.length;
    this._lengthSelect.addEventListener("change", () => this.setSettings({ length: this._lengthSelect.value }));

    const check = (key, label, tip, attr) => {
      const wrap = document.createElement("label");
      wrap.setAttribute("data-tooltip", tip);
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute(attr, "");
      input.checked = !!s[key];
      input.addEventListener("change", () => this.setSettings({ [key]: input.checked }));
      wrap.append(input, label);
      return { wrap, input };
    };
    this._countIn = check("countIn", "Count-in", "Bars: wait one bar before recording", "data-mr-count-in");
    this._click = check("click", "Click", "Bars: a metronome click during the count-in and the take (on by itself when there's no song clock)", "data-mr-click");

    const nudgeWrap = document.createElement("label");
    nudgeWrap.setAttribute("data-tooltip", "Latency fix (ms): if Bars takes land late, raise it; early, lower it. Added to what the browser reports.");
    this._nudge = document.createElement("input");
    this._nudge.type = "number";
    this._nudge.step = "1";
    this._nudge.setAttribute("data-mr-nudge", "");
    this._nudge.value = String(s.nudgeMs || 0);
    this._nudge.addEventListener("change", () => this.setSettings({ nudgeMs: Math.max(-500, Math.min(500, parseFloat(this._nudge.value) || 0)) }));
    this._nudge.addEventListener("keydown", (e) => e.stopPropagation());
    nudgeWrap.append("Latency", this._nudge);

    this._recBtn = document.createElement("button");
    this._recBtn.type = "button";
    this._recBtn.className = "wam-wave-btn";
    this._recBtn.setAttribute("data-mr-rec", "");
    this._recBtn.addEventListener("click", () => this.toggle());

    row.append(this._recBtn, this._lengthSelect, this._countIn.wrap, this._click.wrap, this._meter, this._modeSelect, this._deviceSelect, nudgeWrap);
    this._status = document.createElement("div");
    this._status.className = "wam-mr-status";
    this._status.setAttribute("aria-live", "polite");
    this.append(row, this._status);
    this._render();
  }

  _render() {
    if (!this._built) return;
    const busy = this._state === "recording" || this._state === "waiting";
    this._recBtn.disabled = !this._ctrl || this._state === "opening";
    this._recBtn.toggleAttribute("data-recording", busy);
    setIcon(this._recBtn, busy ? "square" : "circle-dot", busy ? "STOP" : "REC");
    this._recBtn.setAttribute("data-tooltip", busy ? "Stop the take" : "Record a take from the microphone");
    for (const el of [this._lengthSelect, this._modeSelect, this._deviceSelect, this._countIn.input, this._click.input, this._nudge]) el.disabled = busy;
    const st = this._settings;
    this._lengthSelect.value = st.length;
    this._modeSelect.value = st.mode;
    this._countIn.input.checked = !!st.countIn;
    this._click.input.checked = !!st.click;
    if (document.activeElement !== this._nudge) this._nudge.value = String(st.nudgeMs || 0);
    const bars = st.length !== "free";
    this._countIn.wrap.hidden = !bars;
    this._click.wrap.hidden = !bars;
  }
}

if (typeof customElements !== "undefined" && !customElements.get("wam-mic-recorder")) {
  customElements.define("wam-mic-recorder", WamMicRecorder);
}
