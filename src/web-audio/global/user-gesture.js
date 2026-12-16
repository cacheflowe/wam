/**
 * User-gesture tracking — the "is a person actually changing this control?" gate.
 *
 * Many controls fire `knob-input` / `slider-input` without a human: the Acid synth's filter LFO moves its own
 * cutoff knob every animation frame, presets / song loads / Evolve restore dozens of params, etc. The value HUD
 * and the undo history must ignore all of that and react only to real edits. (This is the protection the old
 * `<wam-param-display>` overlay had; it now lives here so the one HUD + undo path shares it.)
 *
 * A control counts as user-driven while:
 *   - a pointer is HELD on it (knob / slider drag, touch)        → until pointerup / pointercancel
 *   - it is being wheel-scrolled, double-clicked, clicked or keyed → the next event only (150 ms window)
 *   - it is a <select> or number/range <input> the user has focused (choice params) → until it loses focus
 *   - hardware / MIDI / learned bindings drive it                  → `markUserGesture(el)` right before the
 *                                                                    value is applied (next event only)
 *
 * Everything else (LFO frames, restores, presets) is automation and is ignored.
 */
const BRIEF_MS = 150;
const CONTROL_SELECTOR = "wam-knob, wam-slider, wam-bpm, select, input[type='number'], input[type='range'], button";

/** Tracked value controls: selects and number/range inputs (snapshot + engaged tracking). */
function isValueInput(el) {
  if (!el) return false;
  if (el.tagName === "SELECT") return true;
  return el.tagName === "INPUT" && (el.type === "number" || el.type === "range");
}

const held = new Map(); // control → { snap }
const brief = new Map(); // control → { until, snap }
const engaged = new Map(); // tracked value input (select / number / range) → { snap }

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Remember a control's value before a change (selects / toggles; knobs and sliders track their own `prevValue`). */
function snapshotOf(el) {
  if (!el) return null;
  if (isValueInput(el)) return el.value;
  return null;
}

function controlOf(e) {
  return e.target?.closest?.("wam-knob, wam-slider, wam-bpm") ?? e.target?.closest?.(CONTROL_SELECTOR) ?? null;
}

/**
 * Flag `el` as about to be changed by a person (hardware, MIDI, a learned binding, an on-screen map…).
 * Call right before setting its value / dispatching its event; the flag is consumed by the first event.
 */
export function markUserGesture(el, ms = BRIEF_MS) {
  if (!el) return;
  brief.set(el, { until: now() + ms, snap: snapshotOf(el) });
}

/**
 * Is `el` currently being driven by a user? Brief marks (wheel / click / key / hardware) are consumed.
 * @returns {{ snap: * } | null}  the pre-change snapshot (selects) when user-driven, else null
 */
export function consumeUserGesture(el) {
  if (!el) return null;
  const h = held.get(el);
  if (h) return h;
  const b = brief.get(el);
  if (b) {
    brief.delete(el);
    if (b.until >= now()) return b;
  }
  return engaged.get(el) ?? null;
}

let stopFn = null;

/** Start tracking pointer / keyboard / focus gestures on `target` (idempotent). Returns a stop function. */
export function startUserGestureTracking(target = document) {
  if (stopFn) return stopFn;

  const onDown = (e) => {
    const c = controlOf(e);
    if (c) held.set(c, { snap: snapshotOf(c) });
  };
  const onUp = () => held.clear();
  const onBrief = (e) => {
    const c = controlOf(e);
    if (c) brief.set(c, { until: now() + BRIEF_MS, snap: snapshotOf(c) });
  };
  const onFocusIn = (e) => {
    if (isValueInput(e.target)) engaged.set(e.target, { snap: e.target.value });
  };
  const onFocusOut = (e) => engaged.delete(e.target);
  // A focused value input keeps `engaged` after a change, so its next change still has the right "before".
  const onChange = (e) => {
    if (engaged.has(e.target)) engaged.set(e.target, { snap: e.target.value });
  };

  const opts = true; // capture: run before the control's own handlers
  target.addEventListener("pointerdown", onDown, opts);
  target.addEventListener("pointerup", onUp, opts);
  target.addEventListener("pointercancel", onUp, opts);
  for (const ev of ["wheel", "dblclick", "click", "keydown"]) target.addEventListener(ev, onBrief, opts);
  target.addEventListener("focusin", onFocusIn, opts);
  target.addEventListener("focusout", onFocusOut, opts);
  target.addEventListener("change", onChange, false); // bubble: after the app's own change handler has run

  stopFn = () => {
    target.removeEventListener("pointerdown", onDown, opts);
    target.removeEventListener("pointerup", onUp, opts);
    target.removeEventListener("pointercancel", onUp, opts);
    for (const ev of ["wheel", "dblclick", "click", "keydown"]) target.removeEventListener(ev, onBrief, opts);
    target.removeEventListener("focusin", onFocusIn, opts);
    target.removeEventListener("focusout", onFocusOut, opts);
    target.removeEventListener("change", onChange, false);
    held.clear();
    brief.clear();
    engaged.clear();
    stopFn = null;
  };
  return stopFn;
}
