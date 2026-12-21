/**
 * Param schema — the engine-level description of an instrument's parameters.
 *
 * Each instrument class declares `static PARAMS`: one entry per parameter, used
 * by the UI (sliders/selects), serialization, randomize/mutate, preset
 * validation, and hardware auto-mapping. Declaring params on the instrument
 * (not the Controls class) keeps "instruments first, UI second": everything
 * here works headless.
 *
 * Entry shape:
 *   {
 *     param: "cutoff",              // instrument property name
 *     label: "Cutoff",
 *     type: "number" | "enum" | "bool",   // default "number"
 *     min, max, step, scale: "log",       // number params
 *     options: [...],                     // enum params (values)
 *     optionLabels: [...],                // enum: display labels, parallel to options (optional; see optionLabel)
 *     group: "filter",                    // see GROUPS — UI section + lock unit
 *     role: "cutoff",                     // see ROLES — drives hardware layout
 *     priority: 1,                        // lower = more important (1–3)
 *     rand: { min, max } | { weights } | false,  // curated randomize range
 *     legacyDefault: 0,                   // optional neutral value for old song JSON missing this param
    apply: "live",                      // optional: drives a sounding AudioParam (see liveParams); default "note"
 *     tooltip: "…",
 *   }
 */

/** Param groups: UI sections and the unit for randomize locks. */
export const GROUPS = Object.freeze([
  "osc", // waveform, unison, detune, noise
  "filter", // cutoff, resonance, env amount, filter LFO
  "amp-env", // amplitude ADSR + gate
  "filter-env", // filter ADSR
  "mod", // LFOs
  "pitch", // octave, glide, pitch envelopes
  "character", // drive, distortion, bitcrush
  "body", // percussion body/tone params
  "fx",
  "seq", // sequencing behavior (gate, octave jumps)
]);

/**
 * Shared role vocabulary. A role says what a param *does musically*, so the
 * same physical knob can do the same kind of thing on every instrument.
 */
export const ROLES = Object.freeze([
  // tone
  "cutoff", "resonance", "envAmt", "drive", "wave", "tone", "noise", "filterType", "keytrack",
  // envelopes
  "attack", "decay", "sustain", "release", "gate",
  "filterAttack", "filterDecay", "filterSustain", "filterRelease",
  // movement / pitch
  "detune", "unison", "lfoRate", "lfoDepth", "lfoShape", "lfoTarget", "lfoLow", "lfoHigh", "lfoPhase", "lfoOn",
  "glide", "octave", "octaveJump", "pitch", "pitchDecay", "pitchAmt",
  // fm / misc
  "ratio", "index", "feedback", "click", "snap", "body", "level", "voices",
]);

const ROLE_SET = new Set(ROLES);
const GROUP_SET = new Set(GROUPS);

/** Standard channel-strip volume def kept at the front of SLIDER_DEFS for compat. */
export const VOLUME_DEF = Object.freeze({ param: "volume", label: "Vol", min: 0, max: 1, step: 0.01 });

export const isNumeric = (def) => (def.type ?? "number") === "number";

/** Default display labels for common enum values (waveforms, filter modes). */
export const OPTION_LABELS = Object.freeze({
  sine: "SIN", triangle: "TRI", sawtooth: "SAW", square: "SQR",
  lowpass: "LP", highpass: "HP", bandpass: "BP", notch: "Notch",
});

/**
 * Display label for the i-th option of an enum param: `optionLabels[i]`, else a
 * shared default (OPTION_LABELS), else the value with a capital first letter.
 */
export function optionLabel(def, i) {
  const value = def.options[i];
  const explicit = def.optionLabels?.[i];
  if (explicit != null) return String(explicit);
  if (OPTION_LABELS[value]) return OPTION_LABELS[value];
  const s = String(value);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Derive a Controls class's legacy SLIDER_DEFS from an instrument's PARAMS:
 * the volume def followed by every numeric param.
 */
export function sliderDefs(params) {
  return [VOLUME_DEF, ...params.filter(isNumeric)];
}

/** Look up one param def by name. */
export function findParam(params, name) {
  return params.find((d) => d.param === name);
}

/** Ratio controlling curvature when `scale: "log"` starts at `min === 0` (midpoint ≈ 12.3% of max). */
export const ZERO_LOG_RATIO = 50;

/** Map a value in [min, max] into normalized 0..1 along `scale` ("linear" | "log", supports min === 0). */
export function scaleToNormalized(value, min, max, scale) {
  if (!Number.isFinite(value) || max === min) return 0;
  const v = Math.min(max, Math.max(min, value));
  if (scale === "log") {
    if (min > 0 && max > 0) return Math.log(v / min) / Math.log(max / min);
    if (min === 0 && max > 0) {
      const k = max / ZERO_LOG_RATIO;
      return Math.log(1 + v / k) / Math.log(1 + ZERO_LOG_RATIO);
    }
  }
  return (v - min) / (max - min);
}

/** Map normalized 0..1 back into [min, max] along `scale` ("linear" | "log", supports min === 0). */
export function scaleFromNormalized(norm, min, max, scale) {
  const t = Math.min(1, Math.max(0, Number.isFinite(norm) ? norm : 0));
  if (scale === "log") {
    if (min > 0 && max > 0) return min * Math.pow(max / min, t);
    if (min === 0 && max > 0) {
      const k = max / ZERO_LOG_RATIO;
      return k * (Math.pow(1 + ZERO_LOG_RATIO, t) - 1);
    }
  }
  return min + (max - min) * t;
}

/** Map a value into 0..1 along the param's scale (log-aware). */
export function toNormalized(def, value) {
  return scaleToNormalized(value, def.min, def.max, def.scale);
}

/** Map 0..1 back to a value along the param's scale, quantized to `step`. */
export function fromNormalized(def, n) {
  return quantize(def, scaleFromNormalized(n, def.min, def.max, def.scale));
}

/** Snap a value to the param's step and clamp to its range. */
export function quantize(def, value) {
  const step = Number(def.step) || 0;
  let v = step > 0 ? Math.round(value / step) * step : value;
  // Kill float noise from step multiplication (e.g. 0.30000000000000004).
  if (step > 0) {
    const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 1);
    v = Number(v.toFixed(decimals));
  }
  return Math.min(def.max, Math.max(def.min, v));
}

/**
 * The range randomize/mutate may use for a numeric param:
 * `rand.min/max` when curated, else the full param range; null when excluded.
 */
export function randRange(def) {
  if (def.rand === false) return null;
  return { min: def.rand?.min ?? def.min, max: def.rand?.max ?? def.max };
}

const NON_LOCKABLE_GROUPS = new Set(["fx", "seq"]);
const NON_LOCKABLE_PARAMS = new Set(["volume", "pan", "bpm", "gate", "mode", "chance"]);

/**
 * Params safe for trigger-time per-step parameter locks (voice-time synth params only;
 * excludes persistent channel/FX params, tempo/gate, and params marked `lockable: false`).
 */
export function lockableParams(params) {
  if (!Array.isArray(params)) return [];
  return params.filter(
    (d) =>
      d &&
      d.lockable !== false &&
      !NON_LOCKABLE_GROUPS.has(d.group) &&
      !NON_LOCKABLE_PARAMS.has(d.param) &&
      (isNumeric(d) || d.type === "enum" || d.type === "bool"),
  );
}

/**
 * Validate a PARAMS array. Returns a list of human-readable problems (empty if
 * valid). Used by tests; cheap enough to run in dev.
 */
/**
 * Params whose knob moves sound that is already playing (`apply: "live"`): a
 * shared filter or gain rather than a value read when a note starts. Their
 * setters ramp smoothly, and per-step p-locks schedule them at the step's time
 * (WebAudioInstrumentBase.scheduleParam) instead of set-trigger-restore.
 */
export function liveParams(params) {
  if (!Array.isArray(params)) return [];
  return params.filter((d) => d && d.apply === "live" && isNumeric(d));
}

export function validateParams(params, name = "PARAMS") {
  const problems = [];
  const seen = new Set();
  for (const def of params) {
    const where = `${name}.${def.param}`;
    if (!def.param) problems.push(`${name}: entry without a param name`);
    if (seen.has(def.param)) problems.push(`${where}: duplicate`);
    seen.add(def.param);
    if (def.group && !GROUP_SET.has(def.group)) problems.push(`${where}: unknown group "${def.group}"`);
    if (def.role && !ROLE_SET.has(def.role)) problems.push(`${where}: unknown role "${def.role}"`);
    if (def.apply != null && def.apply !== "live" && def.apply !== "note") problems.push(`${where}: apply must be "live" or "note"`);
    const type = def.type ?? "number";
    if (type === "number") {
      if (!(def.min < def.max)) problems.push(`${where}: min must be < max`);
      if (def.scale === "log" && !(def.min >= 0)) problems.push(`${where}: log scale needs min >= 0`);
      const r = def.min < def.max ? randRange(def) : null;
      if (r && (r.min < def.min || r.max > def.max || r.min > r.max)) {
        problems.push(`${where}: rand range [${r.min}, ${r.max}] outside [${def.min}, ${def.max}]`);
      }
      if ("legacyDefault" in def && (typeof def.legacyDefault !== "number" || def.legacyDefault < def.min || def.legacyDefault > def.max)) {
        problems.push(`${where}: legacyDefault ${def.legacyDefault} outside [${def.min}, ${def.max}]`);
      }
    } else if (type === "enum") {
      if (!Array.isArray(def.options) || def.options.length === 0) problems.push(`${where}: enum needs options`);
      if (def.rand?.weights && def.rand.weights.length !== def.options?.length) {
        problems.push(`${where}: rand.weights length must match options`);
      }
      if (def.optionLabels && def.optionLabels.length !== def.options?.length) {
        problems.push(`${where}: optionLabels length must match options`);
      }
      if ("legacyDefault" in def && !def.options?.includes(def.legacyDefault)) {
        problems.push(`${where}: legacyDefault "${def.legacyDefault}" not in options`);
      }
    } else if (type !== "bool") {
      problems.push(`${where}: unknown type "${type}"`);
    } else if ("legacyDefault" in def && typeof def.legacyDefault !== "boolean") {
      problems.push(`${where}: legacyDefault must be boolean`);
    }
  }
  return problems;
}
