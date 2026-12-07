/**
 * Shared aspect-adaptive 3D camera framing helper.
 *
 * Keeps standard ~16:9 viewports untouched while pulling cameras closer and
 * narrowing vertical FOV on wide/short embedded strips so 3D scenes fill the frame.
 */

export const REF_ASPECT = 16 / 9;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function computeAdaptiveFraming(aspect, baseFovDeg = 42) {
  const safeAspect = Number.isFinite(Number(aspect)) && Number(aspect) > 0 ? Number(aspect) : REF_ASPECT;
  const baseFov = Number.isFinite(Number(baseFovDeg)) && Number(baseFovDeg) > 0 ? Number(baseFovDeg) : 42;
  const ratio = safeAspect / REF_ASPECT;

  if (ratio > 1.05) {
    const fovScale = Math.pow(ratio, 0.45);
    const fovDeg = clamp(
      (Math.atan(Math.tan((baseFov * Math.PI) / 360) / fovScale) * 360) / Math.PI,
      20,
      baseFov,
    );
    const distanceScale = clamp(Math.pow(ratio, -0.27), 0.68, 1.0);
    return { fovDeg, distanceScale };
  }

  if (ratio < 0.85) {
    const fovScale = Math.pow(ratio, 0.35);
    const fovDeg = clamp(
      (Math.atan(Math.tan((baseFov * Math.PI) / 360) / fovScale) * 360) / Math.PI,
      baseFov,
      60,
    );
    return { fovDeg, distanceScale: 1.0 };
  }

  return { fovDeg: baseFov, distanceScale: 1.0 };
}
