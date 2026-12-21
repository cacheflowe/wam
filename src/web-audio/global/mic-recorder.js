/**
 * Mic recording for the sample instruments (headless).
 *
 *   const mic = await openMic(ctx, { deviceId, mode: "voice" | "raw" });
 *   const rec = new MicRecorder(ctx, mic);
 *   await rec.init();
 *   rec.start({ atTime, latency });        // Free: from now; Bars: from a bar line
 *   rec.stop();                            // Free; Bars stop on their own (`length`)
 *   const take = await rec.done;           // { buffer, frames, seconds }
 *   mic.close();
 *
 * Timing: what the player hears at song time T was scheduled at T, reaches the
 * speakers `outputLatency` later, and their sound reaches the capture node
 * `inputLatency` after that. So a take that should start at bar time T starts
 * capturing at T + output + input latency (+ a manual nudge); the take's first
 * sample is then the bar line. `nextBarTime` finds bar lines on the song Clock.
 *
 * The mic never reaches the speakers (no monitoring: no feedback with speakers).
 * Plan: docs/exec-plans/active/media-tools.md (step 8)
 */
import { STEPS_PER_BAR } from "./clock.js";

/** Voice: the browser's cleanup on (good for vocals). Raw: all off (instruments, exact level). */
export const MIC_MODES = Object.freeze({
  voice: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: true },
  raw: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false },
});

/** Longest Free take, in seconds (a take is held in memory until it's applied). */
export const MAX_TAKE_SECONDS = 120;

const loadedContexts = new WeakSet();

/** Mic constraints for a mode and device (`ideal`, so an unplugged remembered device falls back). */
export function micConstraints({ deviceId, mode = "voice" } = {}) {
  return {
    audio: {
      ...(MIC_MODES[mode] ?? MIC_MODES.voice),
      ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
      channelCount: { ideal: 1 },
    },
  };
}

/** Audio inputs: [{ deviceId, label }] (labels appear once the mic has been allowed). */
export async function listMicDevices() {
  const md = globalThis.navigator?.mediaDevices;
  if (!md?.enumerateDevices) return [];
  const devices = await md.enumerateDevices();
  return devices
    .filter((d) => d.kind === "audioinput" && d.deviceId !== "communications")
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}

/**
 * Open the mic. Resolves { stream, source, deviceId, inputLatency, close() }.
 * Throws an Error with a readable message when blocked or missing.
 */
export async function openMic(ctx, { deviceId, mode = "voice", getUserMedia } = {}) {
  const gum = getUserMedia ?? globalThis.navigator?.mediaDevices?.getUserMedia?.bind(globalThis.navigator.mediaDevices);
  if (!gum) throw new Error("This browser can't record from a microphone here (it needs HTTPS).");
  let stream;
  try {
    stream = await gum(micConstraints({ deviceId, mode }));
  } catch (err) {
    if (err?.name === "NotAllowedError") throw new Error("Microphone access was blocked. Allow it in the address bar, then try again.");
    if (err?.name === "NotFoundError") throw new Error("No microphone found.");
    throw new Error(`Microphone unavailable: ${err?.message || err}`);
  }
  const track = stream.getAudioTracks?.()[0];
  const settings = track?.getSettings?.() ?? {};
  const source = ctx.createMediaStreamSource(stream);
  return {
    stream,
    source,
    deviceId: settings.deviceId ?? deviceId ?? null,
    label: track?.label ?? "",
    /** Seconds from the mic to the capture node, when the browser reports it. */
    inputLatency: Number.isFinite(settings.latency) ? settings.latency : 0,
    close() {
      try {
        source.disconnect();
      } catch {
        // already disconnected
      }
      stream.getTracks?.().forEach((t) => t.stop());
    },
  };
}

/** Seconds from a scheduled sound to the speakers. */
export function outputLatency(ctx) {
  const out = Number(ctx?.outputLatency);
  if (Number.isFinite(out) && out > 0) return out;
  const base = Number(ctx?.baseLatency);
  return Number.isFinite(base) && base > 0 ? base : 0;
}

/** Total shift for a take recorded against the song: output + input latency + a manual nudge (ms). */
export function captureLatency(ctx, mic, nudgeMs = 0) {
  return outputLatency(ctx) + (Number(mic?.inputLatency) || 0) + (Number(nudgeMs) || 0) / 1000;
}

/**
 * The next bar line on the song clock at or after `minTime`, plus `extraBars` bars.
 * `current` is the Clock's latest tick ({ step, time, dur }); null → null.
 */
export function nextBarTime(current, minTime, { extraBars = 0, stepsPerBar = STEPS_PER_BAR } = {}) {
  if (!current || !Number.isFinite(current.time) || !(current.dur > 0)) return null;
  const barDur = current.dur * stepsPerBar;
  let t = current.time + ((stepsPerBar - (current.step % stepsPerBar)) % stepsPerBar) * current.dur;
  while (t < minTime - 1e-6) t += barDur;
  return t + extraBars * barDur;
}

/** Seconds in `bars` bars at `bpm` (4 beats per bar). */
export const barsSeconds = (bars, bpm) => (bars * 4 * 60) / (Number(bpm) > 0 ? Number(bpm) : 120);

/**
 * A take's file name: "rec-203512.wav", or with a beat count "rec-203512-loop-16.wav"
 * (the Loop Player / Break Slicer read `loop-N` as N beats).
 */
export function takeName(date = new Date(), { beats = null } = {}) {
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  return `rec-${stamp}${beats ? `-loop-${beats}` : ""}.wav`;
}

/** Join captured chunks ([[ch0, ch1…], …]) into an AudioBuffer (or a plain buffer-like object). */
export function joinChunks(chunks, sampleRate, createBuffer) {
  const nCh = Math.max(1, ...chunks.map((c) => c.length));
  const frames = chunks.reduce((n, c) => n + (c[0]?.length ?? 0), 0);
  const data = Array.from({ length: nCh }, () => new Float32Array(Math.max(1, frames)));
  let off = 0;
  for (const c of chunks) {
    const len = c[0]?.length ?? 0;
    for (let ch = 0; ch < nCh; ch++) data[ch].set(c[ch] ?? c[0], off);
    off += len;
  }
  if (createBuffer) {
    const buf = createBuffer(nCh, Math.max(1, frames), sampleRate);
    data.forEach((d, ch) => (buf.copyToChannel ? buf.copyToChannel(d, ch) : buf.getChannelData(ch).set(d)));
    return buf;
  }
  return {
    numberOfChannels: nCh,
    length: Math.max(1, frames),
    sampleRate,
    duration: frames / sampleRate,
    getChannelData: (ch) => data[ch],
  };
}

/**
 * Records the mic through `mic-capture.worklet.js`. One take at a time.
 * Events (EventTarget): "level" { peak }, "progress" { seconds }.
 */
export class MicRecorder extends EventTarget {
  /**
   * @param {BaseAudioContext} ctx
   * @param {{ source: AudioNode }} mic   from openMic
   * @param {{ createNode?: (ctx) => AudioWorkletNode-like }} [opts]  tests swap the node
   */
  constructor(ctx, mic, { createNode } = {}) {
    super();
    this.ctx = ctx;
    this.mic = mic;
    this._createNode = createNode ?? null;
    this._node = null;
    this._sink = null;
    this._chunks = [];
    this._frames = 0;
    this._resolve = null;
    /** Promise of the current take ({ buffer, frames, seconds } or null when cancelled). */
    this.done = null;
    this.recording = false;
  }

  async init() {
    if (this._node) return this;
    let node;
    if (this._createNode) node = this._createNode(this.ctx);
    else {
      if (!this.ctx.audioWorklet?.addModule || typeof AudioWorkletNode !== "function") {
        throw new Error("This browser can't record here (no AudioWorklet).");
      }
      if (!loadedContexts.has(this.ctx)) {
        await this.ctx.audioWorklet.addModule(new URL("./mic-capture.worklet.js", import.meta.url).href);
        loadedContexts.add(this.ctx);
      }
      node = new AudioWorkletNode(this.ctx, "wam-mic-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    }
    node.port.onmessage = (e) => this._onMessage(e.data);
    this.mic.source.connect(node);
    // Keep the node processed: route its (silent) output to the destination through a muted gain.
    this._sink = this.ctx.createGain();
    this._sink.gain.value = 0;
    node.connect(this._sink);
    this._sink.connect(this.ctx.destination);
    this._node = node;
    return this;
  }

  /**
   * Start a take. `atTime`: context time the take starts at (default now); `latency`:
   * seconds to shift capture by (captureLatency); `length`: seconds (Bars), or open-ended.
   * Returns the `done` promise.
   */
  start({ atTime, latency = 0, length = null } = {}) {
    if (!this._node) throw new Error("MicRecorder.init() first");
    this.cancel();
    const sr = this.ctx.sampleRate;
    const t0 = Math.max(this.ctx.currentTime, Number.isFinite(atTime) ? atTime : this.ctx.currentTime) + latency;
    const startFrame = Math.round(t0 * sr);
    const maxLen = Math.min(length ?? MAX_TAKE_SECONDS, MAX_TAKE_SECONDS);
    const endFrame = startFrame + Math.round(maxLen * sr);
    this._chunks = [];
    this._frames = 0;
    this._startTime = t0;
    this.recording = true;
    this.done = new Promise((resolve) => (this._resolve = resolve));
    this._node.port.postMessage({ cmd: "start", startFrame, endFrame });
    return this.done;
  }

  /** End a Free take now (Bars takes end on their own; stopping one early keeps what was captured). */
  stop() {
    if (!this.recording) return this.done;
    this._node?.port.postMessage({ cmd: "stop" });
    return this.done;
  }

  cancel() {
    if (!this.recording) return;
    this.recording = false;
    this._node?.port.postMessage({ cmd: "cancel" });
    const resolve = this._resolve;
    this._resolve = null;
    this._chunks = [];
    resolve?.(null);
  }

  /** Disconnect (the mic itself is closed by its owner). */
  dispose() {
    this.cancel();
    try {
      this.mic?.source?.disconnect(this._node);
    } catch {
      // not connected
    }
    try {
      this._node?.disconnect();
      this._sink?.disconnect();
    } catch {
      // ignore
    }
    if (this._node) this._node.port.onmessage = null;
    this._node = null;
    this._sink = null;
  }

  _onMessage(msg) {
    if (!msg) return;
    if (msg.type === "level") {
      this.dispatchEvent(new CustomEvent("level", { detail: { peak: msg.peak } }));
      return;
    }
    if (!this.recording) return;
    if (msg.type === "chunk") {
      this._chunks.push(msg.channels);
      this._frames += msg.channels[0]?.length ?? 0;
      this.dispatchEvent(new CustomEvent("progress", { detail: { seconds: this._frames / this.ctx.sampleRate } }));
    } else if (msg.type === "done") {
      this.recording = false;
      const sr = this.ctx.sampleRate;
      const frames = this._frames;
      const buffer = frames
        ? joinChunks(this._chunks, sr, this.ctx.createBuffer ? (c, l, r) => this.ctx.createBuffer(c, l, r) : null)
        : null;
      this._chunks = [];
      const resolve = this._resolve;
      this._resolve = null;
      resolve?.(buffer ? { buffer, frames, seconds: frames / sr } : null);
    }
  }
}
