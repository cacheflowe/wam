/**
 * Shared waveshaper curve generators for synth/effect distortion.
 */

const SOFT_CLIP_CACHE = new Map();
const MAX_SOFT_CLIP_CACHE = 64;

/**
 * Build (or fetch cached) soft-clip (arctan-like) waveshaper curve.
 *
 * curve(x) = ((π + k)·x) / (π + k·|x|),  k = amount·200
 * At amount 0 the curve is the identity (no shaping). Higher amounts push
 * toward harder clipping. Cached by quantized amount so trigger-time locks
 * on `drive` allocate zero Float32Arrays during playback.
 *
 * @param {number} amount  Drive amount (0 = clean).
 * @param {number} [n=512] Curve resolution (samples).
 * @returns {Float32Array}
 */
export function makeSoftClipCurve(amount, n = 512) {
  const qAmt = Math.round((Number(amount) || 0) * 1000) / 1000;
  const key = `${qAmt}:${n}`;
  const cached = SOFT_CLIP_CACHE.get(key);
  if (cached) return cached;

  const curve = new Float32Array(n);
  const k = qAmt * 200;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = k > 0 ? ((Math.PI + k) * x) / (Math.PI + k * Math.abs(x)) : x;
  }
  if (SOFT_CLIP_CACHE.size >= MAX_SOFT_CLIP_CACHE) {
    SOFT_CLIP_CACHE.delete(SOFT_CLIP_CACHE.keys().next().value);
  }
  SOFT_CLIP_CACHE.set(key, curve);
  return curve;
}
