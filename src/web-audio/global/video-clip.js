/**
 * Video clips for the Video Slicer: decode a short clip once into
 *   - an `AudioBuffer` (the clip's audio, for the slicer's playback), and
 *   - a `VideoFrameStore` (every frame as a small ImageBitmap, by time),
 * so jumping anywhere in the picture is an array lookup — no seeking, any
 * normal clip works, and reversed playback is just reading frames backwards.
 *
 * Decoding is WebCodecs through Mediabunny, imported dynamically so nobody
 * downloads it until a Video Slicer loads a clip.
 * Plan: docs/exec-plans/active/video-slicer.md
 */

/**
 * Size / length limits. Over `soft*` loads with a warning; over `hard*` refuses.
 * Decoded frames cost ~6.6 MB per second at 320 px / 30 fps (spike, 2026-12-19),
 * so 20 s ≈ 130 MB and 30 s ≈ 200 MB.
 */
export const VIDEO_LIMITS = Object.freeze({
  softSeconds: 20,
  hardSeconds: 30,
  softBytes: 8 * 1024 * 1024,
  hardBytes: 48 * 1024 * 1024,
  frameWidth: 320, // decoded frame width in px (height follows the aspect)
});

/** Every decoded frame of a clip, by presentation time. */
export class VideoFrameStore {
  constructor() {
    this.times = [];
    this.images = [];
    this.width = 0;
    this.height = 0;
  }

  add(time, image) {
    // Frames arrive in presentation order; keep the arrays sorted if one doesn't.
    if (this.times.length && time < this.times[this.times.length - 1]) {
      const i = this._indexAt(time) + 1;
      this.times.splice(i, 0, time);
      this.images.splice(i, 0, image);
      return;
    }
    this.times.push(time);
    this.images.push(image);
  }

  get count() {
    return this.times.length;
  }

  /** Approximate memory held, in bytes (RGBA). */
  get bytes() {
    return this.count * this.width * this.height * 4;
  }

  /** Index of the frame showing at time t: the last frame starting at or before t (0 before the first). */
  _indexAt(t) {
    const ts = this.times;
    if (!ts.length) return -1;
    let lo = 0;
    let hi = ts.length - 1;
    if (t <= ts[0]) return 0;
    if (t >= ts[hi]) return hi;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ts[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The image showing at source time t (seconds), or null when empty. */
  frameAt(t) {
    const i = this._indexAt(t);
    return i < 0 ? null : this.images[i];
  }

  close() {
    for (const img of this.images) img?.close?.();
    this.times = [];
    this.images = [];
  }
}

/** Problems with a clip's size / length against VIDEO_LIMITS: { level: "ok" | "warn" | "refuse", message }. */
export function checkClipLimits({ bytes = 0, seconds = 0 } = {}, limits = VIDEO_LIMITS) {
  const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;
  if (seconds > limits.hardSeconds || bytes > limits.hardBytes) {
    return { level: "refuse", message: `Clip too big (${seconds.toFixed(1)} s, ${mb(bytes)}). Limit: ${limits.hardSeconds} s and ${mb(limits.hardBytes)}.` };
  }
  if (seconds > limits.softSeconds || bytes > limits.softBytes) {
    return { level: "warn", message: `Large clip (${seconds.toFixed(1)} s, ${mb(bytes)}): songs get big and decoding takes memory. Under ${limits.softSeconds} s / ${mb(limits.softBytes)} is best.` };
  }
  return { level: "ok", message: "" };
}

/** Copy decoded audio chunks into one AudioBuffer, each placed at its own timestamp. */
export function assembleAudio(chunks, createBuffer) {
  if (!chunks.length) return null;
  const sr = chunks[0].buffer.sampleRate;
  const channels = Math.max(...chunks.map((c) => c.buffer.numberOfChannels));
  const t0 = Math.min(0, ...chunks.map((c) => c.timestamp));
  const end = Math.max(...chunks.map((c) => Math.round((c.timestamp - t0) * sr) + c.buffer.length));
  const out = createBuffer(channels, Math.max(1, end), sr);
  for (const { buffer, timestamp } of chunks) {
    const at = Math.max(0, Math.round((timestamp - t0) * sr));
    for (let ch = 0; ch < channels; ch++) {
      const src = buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1));
      const dst = out.getChannelData(ch);
      dst.set(src.subarray(0, Math.max(0, Math.min(src.length, dst.length - at))), at);
    }
  }
  return out;
}

/**
 * Decode a clip (Blob / File / ArrayBuffer) into audio + frames.
 * @param {Blob|ArrayBuffer} data
 * @param {{ createBuffer: (ch:number, len:number, sr:number) => AudioBuffer }} audio  e.g. an AudioContext
 * @param {{ frameWidth?: number, onProgress?: (p:{ stage, done, total }) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ duration, fps, width, height, frames: VideoFrameStore, audioBuffer: AudioBuffer|null, timings }>}
 */
export async function loadVideoClip(data, audio, { frameWidth = VIDEO_LIMITS.frameWidth, onProgress, signal } = {}) {
  const t0 = performance.now();
  const mb = await import("mediabunny");
  const tImport = performance.now();
  const source = data instanceof Blob ? new mb.BlobSource(data) : new mb.BufferSource(data);
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source });
  const duration = await input.computeDuration();
  const videoTrack = await input.getPrimaryVideoTrack();
  if (!videoTrack) throw new Error("No video track in this file.");
  if (!(await videoTrack.canDecode())) throw new Error(`This browser can't decode this video (${videoTrack.codec ?? "unknown codec"}).`);

  const srcW = await videoTrack.getDisplayWidth();
  const srcH = await videoTrack.getDisplayHeight();
  const width = Math.max(2, Math.min(srcW, Math.round(frameWidth)));
  const height = Math.max(2, Math.round((width * srcH) / srcW));
  const frames = new VideoFrameStore();
  frames.width = width;
  frames.height = height;

  const sink = new mb.CanvasSink(videoTrack, { width, height, fit: "fill", poolSize: 0 });
  for await (const f of sink.canvases()) {
    if (signal?.aborted) {
      frames.close();
      throw new DOMException("Aborted", "AbortError");
    }
    frames.add(f.timestamp, await createImageBitmap(f.canvas));
    onProgress?.({ stage: "video", done: f.timestamp, total: duration });
  }
  const tVideo = performance.now();

  let audioBuffer = null;
  const audioTrack = await input.getPrimaryAudioTrack();
  if (audioTrack && (await audioTrack.canDecode())) {
    const chunks = [];
    for await (const wrapped of new mb.AudioBufferSink(audioTrack).buffers()) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      chunks.push(wrapped);
      onProgress?.({ stage: "audio", done: wrapped.timestamp, total: duration });
    }
    audioBuffer = assembleAudio(chunks, (c, l, s) => audio.createBuffer(c, l, s));
  }
  const tAudio = performance.now();

  const fps = frames.count > 1 ? (frames.count - 1) / (frames.times[frames.count - 1] - frames.times[0]) : 0;
  return {
    duration,
    fps,
    width,
    height,
    srcWidth: srcW,
    srcHeight: srcH,
    videoCodec: videoTrack.codec ?? null,
    audioCodec: audioTrack?.codec ?? null,
    frames,
    audioBuffer,
    timings: { importMs: tImport - t0, videoMs: tVideo - tImport, audioMs: tAudio - tVideo },
  };
}
