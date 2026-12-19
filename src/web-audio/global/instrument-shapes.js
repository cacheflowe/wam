/**
 * Instrument shapes — what an instrument's envelope and filter look like,
 * derived from its param values, for visualization (ui/instrument-scope.js)
 * and anything else that wants to draw them headless (visualizer apps).
 *
 * Defaults come from param roles (global/param-schema.js ROLES), so most
 * instruments need nothing. An instrument whose sound isn't a plain ADSR /
 * role-driven filter overrides `describeEnvelope()` / `describeFilter()`
 * (see synth-acid.js), mirroring what its trigger() actually schedules.
 *
 *   inst.describeEnvelope({ duration }) → { amp: Points, filter: { points, amount, unit } | null, length }
 *   inst.describeFilter()               → { type, freq, q, peakFreq } | null
 *
 * Points are [[seconds, level 0..1], …] from the note-on. `duration` is the
 * note event's duration (global/note-event.js); each instrument decides how
 * long that holds before the release (the default: all of it).
 */

/** The param tagged with `role` on the instrument's class, and its current value; null if none. */
export function paramForRole(inst, role) {
  const params = inst?.constructor?.PARAMS;
  if (!Array.isArray(params)) return null;
  const def = params.find((p) => p.role === role);
  if (!def) return null;
  return { def, value: inst[def.param] };
}

const num = (inst, role, fallback) => {
  const v = Number(paramForRole(inst, role)?.value);
  return Number.isFinite(v) ? v : fallback;
};

/** Linear interpolation of a polyline at time t (clamped to its ends). */
export function levelAt(points, t) {
  if (!points?.length) return 0;
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t1, v1] = points[i];
    if (t <= t1) {
      const [t0, v0] = points[i - 1];
      return t1 > t0 ? v0 + ((v1 - v0) * (t - t0)) / (t1 - t0) : v1;
    }
  }
  return points[points.length - 1][1];
}

const EXP_SAMPLES = 12;
const EXP_FLOOR = 0.001;

/**
 * Attack → decay → sustain, cut at `hold`, then release to 0.
 * `decayCurve: "exp"` samples an exponential fall (exponentialRampToValueAtTime
 * shape) instead of a straight line.
 */
export function envelopePolyline({ attack = 0.002, decay = 0, sustain = 1, release = 0.05, hold = 0.25, decayCurve = "lin" } = {}) {
  const a = Math.max(0, attack);
  const d = Math.max(0, decay);
  const s = Math.max(0, Math.min(1, sustain));
  const r = Math.max(0, release);
  const h = Math.max(0, hold);

  const pre = [[0, 0], [a, 1]];
  if (d > 0) {
    if (decayCurve === "exp") {
      const end = Math.max(EXP_FLOOR, s);
      for (let i = 1; i <= EXP_SAMPLES; i++) {
        const u = i / EXP_SAMPLES;
        pre.push([a + d * u, Math.pow(end, u)]); // 1 → end along an exponential
      }
      if (s < EXP_FLOOR) pre[pre.length - 1][1] = 0;
    } else {
      pre.push([a + d, s]);
    }
  } else if (s < 1) {
    pre.push([a, s]);
  }

  const points = pre.filter(([t]) => t < h);
  const atHold = levelAt(pre, h);
  points.push([h, atHold]);
  // release 0 = no release stage: the line ends at its hold level (e.g. Pad's filter env stays at sustain).
  if (r > 0 && atHold > 0) points.push([h + r, 0]);
  return points;
}

/** Default envelope from the attack / decay / sustain / release (+ filter*) roles. */
export function defaultEnvelope(inst, { hold = 0.25 } = {}) {
  const hasSustain = paramForRole(inst, "sustain") != null;
  const amp = envelopePolyline({
    attack: num(inst, "attack", 0.002),
    decay: num(inst, "decay", 0),
    sustain: hasSustain ? num(inst, "sustain", 1) : 1,
    release: num(inst, "release", 0.05),
    hold,
  });
  let filter = null;
  if (paramForRole(inst, "filterAttack") && paramForRole(inst, "filterDecay")) {
    filter = {
      points: envelopePolyline({
        attack: num(inst, "filterAttack", 0.002),
        decay: num(inst, "filterDecay", 0),
        sustain: paramForRole(inst, "filterSustain") ? num(inst, "filterSustain", 0) : 0,
        release: num(inst, "filterRelease", 0.05),
        hold,
      }),
      amount: num(inst, "envAmt", 0),
      unit: "oct",
    };
  }
  return withLength({ amp, filter });
}

/** Adds `length` = the end time of the longest line. */
export function withLength(env) {
  const end = (pts) => (pts?.length ? pts[pts.length - 1][0] : 0);
  return { ...env, length: Math.max(end(env.amp), end(env.filter?.points)) };
}

/** Default filter from the filterType / cutoff / resonance / envAmt roles; null without a cutoff. */
export function defaultFilter(inst) {
  const cutoff = paramForRole(inst, "cutoff");
  const freq = Number(cutoff?.value);
  if (!cutoff || !Number.isFinite(freq)) return null;
  const type = String(paramForRole(inst, "filterType")?.value ?? "lowpass");
  const q = num(inst, "resonance", 0);
  const envAmt = paramForRole(inst, "envAmt") ? num(inst, "envAmt", 0) : 0;
  const peakFreq = envAmt ? Math.max(20, Math.min(20000, freq * Math.pow(2, envAmt))) : null;
  return { type, freq, q, peakFreq };
}
