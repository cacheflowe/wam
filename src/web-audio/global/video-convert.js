/**
 * Convert / shrink a video clip before it's embedded in a song (Mediabunny
 * `Conversion`, lazy-loaded like the decoder in video-clip.js).
 *
 *   probeClip(file)          → what the clip is: length, size, picture size, codecs, playable here?
 *   conversionAdvice(probe)  → why a conversion is worth offering (empty when it isn't)
 *   convertClip(file, opts)  → a smaller MP4 (H.264 + AAC) or WebM (VP9 + Opus), resized and trimmed
 *
 * The Video Slicer asks before converting (plan: docs/exec-plans/active/media-tools.md, step 3).
 * Audio samples are never converted: they stay WAV (see that plan, "Why WAV for samples").
 */
import { VIDEO_LIMITS } from "./video-clip.js";

/** When a conversion is offered, and what it produces. */
export const CONVERT = Object.freeze({
  targetWidth: 640, // the slicer shows 320 px frames; 640 leaves room for a bigger picture later
  maxWidth: 640, // wider than this: "much bigger than needed"
  maxBytesPerSecond: 400 * 1024, // over this: "much bigger than needed"
  videoBitrate: 1_000_000, // at most; never above the source's own rate (a conversion must not grow the file)
  audioBitrate: 128_000,
  minVideoBitrate: 150_000,
  worthIt: 0.7, // "much bigger than needed" is offered only when the copy would be under 70 % of the original
});

/**
 * Bitrates for a conversion of this clip: the targets, capped by the source's own
 * average rate so a small file isn't re-encoded bigger.
 */
export function targetBitrates(probe, convert = CONVERT) {
  const srcRate = probe?.seconds > 0 ? (probe.bytes * 8) / probe.seconds : Infinity;
  const audio = probe?.hasAudio === false ? 0 : convert.audioBitrate;
  const video = Math.round(Math.max(convert.minVideoBitrate, Math.min(convert.videoBitrate, srcRate - audio)));
  return { video, audio };
}

const mediabunny = () => import("mediabunny");

function sourceFor(mb, data) {
  return data instanceof Blob ? new mb.BlobSource(data) : new mb.BufferSource(data);
}

/**
 * Look at a clip without decoding it.
 * @param {Blob | ArrayBuffer | Uint8Array} data
 * @returns {Promise<{ bytes: number, seconds: number, width: number, height: number,
 *   videoCodec: string|null, audioCodec: string|null, hasAudio: boolean, canDecode: boolean }>}
 */
export async function probeClip(data) {
  const mb = await mediabunny();
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: sourceFor(mb, data) });
  const seconds = await input.computeDuration();
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error("No video track in this file.");
  const audio = await input.getPrimaryAudioTrack();
  return {
    bytes: data instanceof Blob ? data.size : data.byteLength,
    seconds,
    width: await video.getDisplayWidth(),
    height: await video.getDisplayHeight(),
    videoCodec: video.codec ?? null,
    audioCodec: audio?.codec ?? null,
    hasAudio: !!audio,
    canDecode: await video.canDecode(),
  };
}

/**
 * Reasons to offer a conversion (empty: load as is, no question). Each reason is
 * `{ code, text }`; `canKeep` says whether "Keep original" is possible at all.
 *   cant-play: this browser can't decode the picture (e.g. HEVC from some phones)
 *   too-long:  over the soft limit (20 s or 8 MB): convert, and trim
 *   oversized: wider than 640 px or over ~400 KB per clip second; the slicer shows 320 px frames
 */
export function conversionAdvice(probe, limits = VIDEO_LIMITS, convert = CONVERT) {
  const reasons = [];
  if (!probe) return { reasons, canKeep: true, trim: false };
  const mb = (n) => `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (!probe.canDecode) {
    reasons.push({ code: "cant-play", text: `This browser can't play this video (${probe.videoCodec ?? "unknown codec"}). Converting makes a copy it can play.` });
  }
  const long = probe.seconds > limits.softSeconds;
  if (long || probe.bytes > limits.softBytes) {
    reasons.push({
      code: "too-long",
      text: `It's ${probe.seconds.toFixed(1)} s and ${mb(probe.bytes)}; clips over ${limits.softSeconds} s or ${mb(limits.softBytes)} make songs big${probe.seconds > limits.hardSeconds ? ` (over ${limits.hardSeconds} s can't load without trimming)` : ""}.`,
    });
  }
  const perSecond = probe.seconds > 0 ? probe.bytes / probe.seconds : 0;
  const shrinks = estimateConvertedBytes(probe.seconds, probe, convert) < probe.bytes * convert.worthIt;
  if ((probe.width > convert.maxWidth || perSecond > convert.maxBytesPerSecond) && shrinks) {
    const kbps = (perSecond / 1024).toFixed(0);
    reasons.push({
      code: "oversized",
      text:
        probe.width > convert.maxWidth
          ? `It's ${probe.width}×${probe.height}; the slicer shows it at 320 px, so a ${convert.targetWidth} px copy looks the same here and is much smaller.`
          : `It uses ${kbps} KB per second; the slicer shows it at 320 px, so a lighter copy looks the same here and is much smaller.`,
    });
  }
  const canKeep = probe.canDecode && probe.seconds <= limits.hardSeconds && probe.bytes <= limits.hardBytes;
  return { reasons, canKeep, trim: long };
}

/** Rough size of the converted clip (bytes): its bitrates (`targetBitrates`) times the kept length. */
export function estimateConvertedBytes(seconds, probe = null, convert = CONVERT) {
  const { video, audio } = targetBitrates(probe, convert);
  return Math.round((Math.max(0, seconds) * (video + audio)) / 8);
}

/**
 * The output this browser can encode: MP4 (H.264 + AAC) first, else WebM (VP9 or VP8 + Opus).
 * @returns {Promise<{ container: "mp4"|"webm", videoCodec: string, audioCodec: string|null, mime: string, ext: string }>}
 */
export async function pickConvertTarget({ width = CONVERT.targetWidth, height = Math.round((width * 9) / 16) } = {}) {
  const mb = await mediabunny();
  const size = { width, height };
  const [avc, aac] = await Promise.all([mb.canEncodeVideo("avc", size), mb.canEncodeAudio("aac")]);
  if (avc && aac) return { container: "mp4", videoCodec: "avc", audioCodec: "aac", mime: "video/mp4", ext: ".mp4" };
  const vp = (await mb.canEncodeVideo("vp9", size)) ? "vp9" : (await mb.canEncodeVideo("vp8", size)) ? "vp8" : null;
  const opus = await mb.canEncodeAudio("opus");
  if (vp && opus) return { container: "webm", videoCodec: vp, audioCodec: "opus", mime: "video/webm", ext: ".webm" };
  if (avc) return { container: "mp4", videoCodec: "avc", audioCodec: opus ? "opus" : null, mime: "video/mp4", ext: ".mp4" };
  throw new Error("This browser can't encode video, so the clip can't be converted here.");
}

/**
 * Convert a clip to a smaller, widely playable file.
 * @param {Blob | ArrayBuffer | Uint8Array} data
 * @param {{ width?: number, start?: number, end?: number, onProgress?: (p: number) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ bytes: Uint8Array, mime: string, ext: string, container: string }>}
 */
export async function convertClip(data, { width = CONVERT.targetWidth, start, end, onProgress, signal } = {}) {
  const mb = await mediabunny();
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: sourceFor(mb, data) });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error("No video track in this file.");
  const srcW = await video.getDisplayWidth();
  const srcH = await video.getDisplayHeight();
  const rates = targetBitrates({
    bytes: data instanceof Blob ? data.size : data.byteLength,
    seconds: await input.computeDuration(),
    hasAudio: !!(await input.getPrimaryAudioTrack()),
  });
  const w = Math.max(2, Math.min(srcW, Math.round(width)) & ~1); // even, never upscaled
  const h = Math.max(2, Math.round((w * srcH) / srcW) & ~1);
  const target = await pickConvertTarget({ width: w, height: h });
  const output = new mb.Output({
    format: target.container === "mp4" ? new mb.Mp4OutputFormat({ fastStart: "in-memory" }) : new mb.WebMOutputFormat(),
    target: new mb.BufferTarget(),
  });
  const trim = start != null || end != null ? { ...(start != null ? { start } : {}), ...(end != null ? { end } : {}) } : undefined;
  const conversion = await mb.Conversion.init({
    input,
    output,
    tracks: "primary",
    video: { width: w, height: h, fit: "fill", codec: target.videoCodec, quality: new mb.Quality({ bitrate: rates.video }), forceTranscode: true },
    audio: target.audioCodec
      ? { codec: target.audioCodec, quality: new mb.Quality({ bitrate: rates.audio }) }
      : { discard: true },
    ...(trim ? { trim } : {}),
    showWarnings: false,
  });
  if (!conversion.isValid) {
    const why = conversion.discardedTracks.map((d) => `${d.track.type}: ${d.reason}`).join(", ");
    throw new Error(`Can't convert this clip here (${why || "no usable tracks"}).`);
  }
  if (onProgress) conversion.onProgress = (p) => onProgress(Math.min(1, Math.max(0, p)));
  const onAbort = () => conversion.cancel();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await conversion.execute();
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  return { bytes: new Uint8Array(output.target.buffer), mime: target.mime, ext: target.ext, container: target.container };
}

/** Which encoders this browser has (for diagnostics and the docs' browser table). */
export async function encoderSupport({ width = CONVERT.targetWidth, height = 360 } = {}) {
  const mb = await mediabunny();
  const out = {};
  for (const c of ["avc", "hevc", "vp8", "vp9", "av1"]) out[c] = await mb.canEncodeVideo(c, { width, height });
  for (const c of ["aac", "opus", "mp3", "flac"]) out[c] = await mb.canEncodeAudio(c);
  return out;
}
