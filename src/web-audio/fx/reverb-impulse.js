/**
 * Reverb impulse response synthesis: plain math, no Web Audio, so it runs in a
 * worker (reverb-impulse.worker.js) as well as on the main thread.
 *
 * - Frequency-dependent decay: highs decay faster than lows (natural rooms)
 * - Early reflections: discrete taps simulating the first wall bounces
 * - Stereo decorrelation: independent L/R noise, narrowed by `width`
 */
const EARLY_TAPS = [
  { time: 0.007, gain: 0.7 },
  { time: 0.013, gain: 0.55 },
  { time: 0.022, gain: 0.45 },
  { time: 0.034, gain: 0.35 },
  { time: 0.048, gain: 0.25 },
  { time: 0.065, gain: 0.18 },
];

/**
 * @param {{ sampleRate: number, decay: number, damping: number, width: number }} o
 *   decay in seconds, damping 0 (bright) – 1 (dark), width 0 (mono) – 1 (stereo)
 * @returns {[Float32Array, Float32Array]} left and right, peak 0.85
 */
export function synthesizeImpulse({ sampleRate, decay, damping, width }) {
  const length = Math.floor(sampleRate * decay);
  const dataL = new Float32Array(length);
  const dataR = new Float32Array(length);

  // One-pole low-pass on the noise that tightens over time, simulating air
  // absorption. Higher damping = warmer, darker tail.
  const dampCoeff = 0.2 + damping * 0.7; // 0.2 (bright) to 0.9 (dark)
  let lpStateL = 0;
  let lpStateR = 0;
  for (let i = 0; i < length; i++) {
    const t = i / length;
    // Exponential decay + linear taper for a natural tail
    const env = Math.exp(-3 * t) * (1 - t);
    // White noise, independent per channel for stereo decorrelation
    const noiseL = Math.random() * 2 - 1;
    const noiseR = Math.random() * 2 - 1;
    const pass = 1 - dampCoeff * t;
    lpStateL += (noiseL - lpStateL) * pass;
    lpStateR += (noiseR - lpStateR) * pass;
    dataL[i] = lpStateL * env;
    dataR[i] = lpStateR * env;
  }

  for (const tap of EARLY_TAPS) {
    const idx = Math.floor(tap.time * sampleRate);
    if (idx < length) {
      dataL[idx] += tap.gain * (0.7 + Math.random() * 0.3);
      dataR[idx] += tap.gain * (0.7 + Math.random() * 0.3);
    }
  }

  // width 0 → mono (L = R = mid), 1 → full stereo (independent L/R)
  if (width < 1) {
    for (let i = 0; i < length; i++) {
      const m = (dataL[i] + dataR[i]) * 0.5;
      const s = (dataL[i] - dataR[i]) * 0.5;
      dataL[i] = m + s * width;
      dataR[i] = m - s * width;
    }
  }

  // Normalize to prevent clipping
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(dataL[i]), Math.abs(dataR[i]));
  if (peak > 0) {
    const norm = 0.85 / peak;
    for (let i = 0; i < length; i++) {
      dataL[i] *= norm;
      dataR[i] *= norm;
    }
  }
  return [dataL, dataR];
}
