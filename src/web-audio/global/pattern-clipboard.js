/**
 * Pattern clipboard — copy a step pattern on one track, paste it on another.
 *
 * One app-wide slot (module state, this tab only). `adaptSteps` fits the
 * copied steps to the target instrument. A sequencer's note `kind` is
 * "pitched" (synths), "slices" (slicer / video slicer: notes pick a slice) or
 * "none" (drums):
 *   - pitched → pitched: each note moves by whole octaves into the target's
 *     note range (the line keeps its shape and key, just changes register);
 *   - slices → slices: slice numbers kept (clamped to the target's slices);
 *   - anything → none: rhythm only — `note` (and slide) dropped;
 *   - other → pitched: the target's root note;
 *   - other → slices: slices in order, step by step (a straight chop);
 *   - length: trimmed, or grown by repeating bars (same as a length change);
 *   - accent is kept only when the target sequencer supports it.
 * Probability, ratchet, conditions and parameter locks travel as-is.
 */
import { resizeSteps } from "./pattern-track.js";

let _clip = null;

/** Note kind of a sequencer from its note options ([[label, midi], ...]). */
export function noteKind(noteOptions) {
  if (!noteOptions?.length) return "none";
  return noteOptions.every(([lbl]) => /^[SC]\d+$/i.test(lbl)) ? "slices" : "pitched";
}

/**
 * @param {object[]} steps
 * @param {{ kind: "pitched"|"slices"|"none", source?: string }} info  source = label for tooltips ("Acid · A")
 */
export function copyPattern(steps, { kind = "none", source = "" } = {}) {
  _clip = { steps: steps.map(cloneStep), kind, source };
  return _clip;
}

/** The current clip, or null. */
export function getClip() {
  return _clip;
}

export function clearClip() {
  _clip = null;
}

function cloneStep(s) {
  const c = { ...s };
  if (s.locks) c.locks = { ...s.locks };
  return c;
}

/** Move `note` by octaves until it sits inside [lo, hi] (nearest edge if the range is narrower than an octave). */
export function foldIntoRange(note, [lo, hi]) {
  if (!Number.isFinite(note)) return note;
  let n = note;
  while (n < lo) n += 12;
  while (n > hi) n -= 12;
  if (n < lo) n = lo; // range < 1 octave: clamp
  return n;
}

/**
 * Fit `clip` steps to a target sequencer.
 * @param {{ steps: object[], kind: string }} clip
 * @param {{ noteOptions?: Array<[string, number]>, root?: number, length: number, caps?: object }} target
 */
export function adaptSteps(clip, { noteOptions = [], root = 36, length, caps = {} }) {
  const kind = noteKind(noteOptions);
  const midis = noteOptions.map(([, m]) => m);
  const range = midis.length ? [Math.min(...midis), Math.max(...midis)] : [0, 127];
  const fit = (s, i) => {
    const out = cloneStep(s);
    if (kind === "none") {
      delete out.note;
      delete out.slide;
    } else if (kind === "pitched") {
      const src = clip.kind === "pitched" && Number.isFinite(s.note) ? s.note : root;
      out.note = foldIntoRange(src, range);
    } else if (clip.kind === "slices" && Number.isFinite(s.note)) {
      out.note = Math.max(range[0], Math.min(range[1], s.note));
    } else {
      out.note = midis[i % midis.length];
    }
    if (!caps.accent) delete out.accent;
    return out;
  };
  const adapted = clip.steps.map(fit);
  return resizeSteps(adapted, length || adapted.length);
}
