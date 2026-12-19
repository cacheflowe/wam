/**
 * Jam timing — an app-wide preference for when a jam hit sounds while the
 * clock runs:
 *   "beat" (default) — on the next free 16th step, locked to the groove. Lands
 *                      100–225 ms after the press at 120 BPM (the scheduler
 *                      works ~100 ms ahead of the audio, plus up to one step).
 *   "now"            — right away, like a pad; you supply the timing.
 * While the clock is stopped a jam always plays right away.
 *
 * Persisted to localStorage (per device, not per song) and broadcast as
 * Events.JAM_MODE_CHANGE on document. Read by JamControls._queueJam.
 */
import { Events } from "./events.js";

export const JAM_MODES = ["beat", "now"];
export const JAM_MODE_STORAGE_KEY = "wam_jam_mode";

let _override = null;

/** Current jam timing: "beat" or "now". */
export function getJamMode() {
  if (_override) return _override;
  try {
    const saved = globalThis.localStorage?.getItem?.(JAM_MODE_STORAGE_KEY);
    if (JAM_MODES.includes(saved)) return saved;
  } catch {}
  return "beat";
}

/** Set jam timing, persist it, and broadcast Events.JAM_MODE_CHANGE. Returns the mode set. */
export function setJamMode(mode, { persist = true } = {}) {
  const next = JAM_MODES.includes(mode) ? mode : "beat";
  _override = next;
  if (persist) {
    try {
      globalThis.localStorage?.setItem?.(JAM_MODE_STORAGE_KEY, next);
    } catch {}
  }
  if (typeof document !== "undefined") {
    document.dispatchEvent(new CustomEvent(Events.JAM_MODE_CHANGE, { detail: { mode: next } }));
  }
  return next;
}

/** Test helper: forget the in-memory value (falls back to localStorage / default). */
export function _resetJamModeForTests() {
  _override = null;
}
