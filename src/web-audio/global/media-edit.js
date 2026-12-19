/**
 * Headless audio edits for the media editor (`<wam-media-editor>`, ui/media-editor.js):
 * trim, fit to N beats, fades, gain / normalize, reverse, and WAV encoding.
 *
 * An edit list is a plain object (`defaultEdits`), so it can be saved, compared and
 * undone. `renderEdits` applies it to an AudioBuffer-like source and returns a new
 * one; nothing here touches the original. Order: trim → fit to beats → fades →
 * gain / normalize → reverse.
 *
 * Works on anything with `numberOfChannels`, `sampleRate`, `length` and
 * `getChannelData(c)`; pass `createBuffer(channels, length, rate)` (an
 * AudioContext's) to get a real AudioBuffer back.
 */

/** @typedef {{ start: number, end: number, fadeIn: number, fadeOut: number, gainDb: number,
 *   normalize: boolean, reverse: boolean, fitBeats: number | null }} MediaEdits */

export const NORMALIZE_PEAK_DB = -1;

/** No-op edits for a sample `duration` seconds long. */
export function defaultEdits(duration = 0) {
  return { start: 0, end: Math.max(0, duration), fadeIn: 0, fadeOut: 0, gainDb: 0, normalize: false, reverse: false, fitBeats: null };
}

/** True when `edits` change nothing for a sample `duration` seconds long. */
export function isNoop(edits, duration) {
  const d = defaultEdits(duration);
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  return (
    near(edits.start, d.start) && near(edits.end, d.end) && !edits.fadeIn && !edits.fadeOut &&
    !edits.gainDb && !edits.normalize && !edits.reverse && !edits.fitBeats
  );
}

/** Seconds per beat at `bpm`. */
export const beatSeconds = (bpm) => 60 / Math.max(1, bpm || 120);

/** How many beats `seconds` is at `bpm`. */
export const beatsIn = (seconds, bpm) => seconds / beatSeconds(bpm);

/** The output length in seconds: the trimmed region, or exactly `fitBeats` beats. */
export function outputSeconds(edits, bpm = 120) {
  if (edits.fitBeats) return edits.fitBeats * beatSeconds(bpm);
  return Math.max(0, edits.end - edits.start);
}

/** Largest absolute sample value across channels. */
export function peakOf(buffer) {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => (g > 0 ? 20 * Math.log10(g) : -Infinity);

function plainBuffer(channels, length, sampleRate) {
  const data = Array.from({ length: channels }, () => new Float32Array(length));
  return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c] };
}

/**
 * Apply `edits` to `source`; returns a new buffer.
 * @param {AudioBuffer} source
 * @param {MediaEdits} edits
 * @param {{ bpm?: number, createBuffer?: (channels: number, length: number, rate: number) => AudioBuffer }} [opts]
 */
export function renderEdits(source, edits, { bpm = 120, createBuffer = plainBuffer } = {}) {
  const rate = source.sampleRate;
  const channels = source.numberOfChannels;
  const srcLen = source.length;
  const from = Math.max(0, Math.min(srcLen, Math.round(edits.start * rate)));
  const to = Math.max(from, Math.min(srcLen, Math.round(edits.end * rate)));
  const regionLen = to - from;
  // Fit to beats: crop the region, or pad it with silence, to exactly N beats.
  const outLen = edits.fitBeats ? Math.max(1, Math.round(edits.fitBeats * beatSeconds(bpm) * rate)) : Math.max(1, regionLen);
  const out = createBuffer(channels, outLen, rate);
  const copyLen = Math.min(regionLen, outLen);
  for (let c = 0; c < channels; c++) {
    out.getChannelData(c).set(source.getChannelData(c).subarray(from, from + copyLen));
  }

  // Fades over the audible part (the copied region; padding stays silent). Quarter-sine curves.
  const fadeIn = Math.min(copyLen, Math.round(Math.max(0, edits.fadeIn) * rate));
  const fadeOut = Math.min(copyLen, Math.round(Math.max(0, edits.fadeOut) * rate));
  for (let c = 0; c < channels; c++) {
    const d = out.getChannelData(c);
    for (let i = 0; i < fadeIn; i++) d[i] *= Math.sin((i / fadeIn) * (Math.PI / 2));
    for (let i = 0; i < fadeOut; i++) d[copyLen - 1 - i] *= Math.sin((i / fadeOut) * (Math.PI / 2));
  }

  // Gain: normalize to NORMALIZE_PEAK_DB, then the gain knob on top.
  let gain = dbToGain(edits.gainDb || 0);
  if (edits.normalize) {
    const peak = peakOf(out);
    if (peak > 0) gain *= dbToGain(NORMALIZE_PEAK_DB) / peak;
  }
  if (gain !== 1) {
    for (let c = 0; c < channels; c++) {
      const d = out.getChannelData(c);
      for (let i = 0; i < outLen; i++) d[i] *= gain;
    }
  }

  if (edits.reverse) {
    for (let c = 0; c < channels; c++) out.getChannelData(c).reverse();
  }
  return out;
}

/**
 * Encode a buffer as a 16-bit PCM WAV file (clipped to ±1).
 * @returns {ArrayBuffer}
 */
export function encodeWav(buffer) {
  const channels = buffer.numberOfChannels;
  const rate = buffer.sampleRate;
  const frames = buffer.length;
  const dataBytes = frames * channels * 2;
  const ab = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(ab);
  const str = (o, s) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, dataBytes, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return ab;
}

/** A buffer as a `data:audio/wav;base64,…` URI (how dropped samples are embedded in songs). */
export function wavDataUri(buffer) {
  const bytes = new Uint8Array(encodeWav(buffer));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

/**
 * File name for an edited sample, never the same as `name` (so the track reloads):
 * "kick.wav" → "kick-edit.wav" → "kick-edit-2.wav" → "kick-edit-3.wav".
 * With `fitBeats`, a "-loop-<beats>" tag tells the Loop Player the new length
 * (its `_parseBars` reads "loop-N" as N/4 bars, i.e. N beats).
 */
export function editedName(name, { fitBeats = null } = {}) {
  let stem = String(name || "sample").split(/[\\/]/).pop().replace(/\.[a-z0-9]{1,5}$/i, "") || "sample";
  let n = 0;
  const m = /-edit(?:-(\d+))?$/i.exec(stem);
  if (m) {
    n = m[1] ? parseInt(m[1], 10) : 1;
    stem = stem.slice(0, m.index);
  }
  if (fitBeats) stem = stem.replace(/([-_.])loop[-_]\d+(?=$|[-_.])/i, "") + `-loop-${fitBeats}`;
  return `${stem}-edit${n ? `-${n + 1}` : ""}.wav`;
}
