/**
 * wav-encode.js — Pure-JS, zero-dependency WAV encoder supporting
 * 16-bit PCM (with optional TPDF dither), 24-bit PCM, and 32-bit IEEE Float.
 *
 * Works identically in browsers, workers, and Node/jsdom tests.
 */

export const WAV_BIT_DEPTHS = Object.freeze([16, 24, 32]);
export const WAV_SAMPLE_RATES = Object.freeze([44100, 48000, 88200, 96000]);

/** Normalize a requested bit depth to one of 16, 24, or 32 (default 24). */
export function normalizeBitDepth(bitDepth) {
  const n = Number(bitDepth);
  if (n === 16) return 16;
  if (n === 32) return 32;
  return 24;
}

/**
 * Probe which sample rates the current environment's OfflineAudioContext accepts.
 * Returns all candidate rates if OfflineAudioContext is unavailable (e.g. non-browser tools).
 * @param {readonly number[]} [rates=WAV_SAMPLE_RATES]
 * @returns {number[]}
 */
export function probeSupportedSampleRates(rates = WAV_SAMPLE_RATES) {
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (typeof Offline !== "function") return [...rates];
  const supported = [];
  for (const rate of rates) {
    try {
      const ctx = new Offline(1, 1, rate);
      if (ctx) supported.push(rate);
    } catch {
      // Unsupported sample rate in this browser/platform
    }
  }
  return supported.length ? supported : [48000];
}

/**
 * Extract channel Float32Array views from an AudioBuffer-like object.
 * @param {AudioBuffer} audioBuffer
 * @returns {Float32Array[]}
 */
export function channelsFromAudioBuffer(audioBuffer) {
  const count = Math.max(1, audioBuffer?.numberOfChannels || 1);
  const channels = [];
  for (let ch = 0; ch < count; ch++) {
    channels.push(audioBuffer.getChannelData(ch));
  }
  return channels;
}

/**
 * Encode planar channel Float32Arrays into a standard 44-byte RIFF/WAVE ArrayBuffer.
 *
 * - 16-bit: integer PCM (audioFormat = 1), optional TPDF dither, clamped [-1, 1]
 * - 24-bit: signed 24-bit integer PCM (audioFormat = 1), clamped [-1, 1]
 * - 32-bit: IEEE 754 float (audioFormat = 3), preserves headroom above 0 dBFS
 *
 * @param {Float32Array[]} channels
 * @param {{ sampleRate?: number, bitDepth?: 16|24|32, dither?: boolean, rng?: () => number }} [opts]
 * @returns {ArrayBuffer}
 */
export function encodeWavBuffer(
  channels,
  { sampleRate = 48000, bitDepth = 24, dither = normalizeBitDepth(bitDepth) === 16, rng = Math.random } = {},
) {
  const chList = Array.isArray(channels) && channels.length ? channels : [new Float32Array(0)];
  const numChannels = chList.length;
  const length = chList[0]?.length ?? 0;
  const rate = Math.max(8000, Math.round(Number(sampleRate) || 48000));
  const bits = normalizeBitDepth(bitDepth);
  const bytesPerSample = bits / 8;
  const audioFormat = bits === 32 ? 3 : 1;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = rate * blockAlign;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bits, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let off = 44;
  if (bits === 16) {
    for (let i = 0; i < length; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        let s = chList[ch][i] ?? 0;
        if (!Number.isFinite(s)) s = 0;
        if (dither) s += (rng() - rng()) / 32768;
        s = Math.max(-1, Math.min(1, s));
        const v = Math.max(-32768, Math.min(32767, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff)));
        view.setInt16(off, v, true);
        off += 2;
      }
    }
  } else if (bits === 24) {
    for (let i = 0; i < length; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        let s = chList[ch][i] ?? 0;
        if (!Number.isFinite(s)) s = 0;
        s = Math.max(-1, Math.min(1, s));
        const signed = Math.max(-8388608, Math.min(8388607, s < 0 ? Math.round(s * 0x800000) : Math.round(s * 0x7fffff)));
        const u = signed < 0 ? signed + 0x1000000 : signed;
        view.setUint8(off, u & 0xff);
        view.setUint8(off + 1, (u >> 8) & 0xff);
        view.setUint8(off + 2, (u >> 16) & 0xff);
        off += 3;
      }
    }
  } else {
    for (let i = 0; i < length; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const s = chList[ch][i] ?? 0;
        view.setFloat32(off, Number.isFinite(s) ? s : 0, true);
        off += 4;
      }
    }
  }

  return buffer;
}

/**
 * Encode planar channel Float32Arrays into an `audio/wav` Blob.
 * @param {Float32Array[]} channels
 * @param {{ sampleRate?: number, bitDepth?: 16|24|32, dither?: boolean, rng?: () => number }} [opts]
 * @returns {Blob}
 */
export function encodeWavBlob(channels, opts = {}) {
  return new Blob([encodeWavBuffer(channels, opts)], { type: "audio/wav" });
}

/**
 * Estimate WAV file size in bytes (44-byte header + interleaved PCM/float payload).
 */
export function estimateWavBytes({ durationSec = 0, sampleRate = 48000, bitDepth = 24, channels = 2 } = {}) {
  const frames = Math.ceil(Math.max(0, Number(durationSec) || 0) * Math.max(8000, Math.round(Number(sampleRate) || 48000)));
  const bits = normalizeBitDepth(bitDepth);
  return 44 + frames * Math.max(1, Math.round(Number(channels) || 2)) * (bits / 8);
}

/** Format byte counts cleanly for UI readouts. */
export function formatBytes(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10 * 1024 ? 1 : 0)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(b < 100 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
