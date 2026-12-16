/**
 * Undo recorder + value-HUD feed.
 *
 * Turns user gestures into `undoHistory` entries and tells the value HUD (<wam-value-hud>) what is changing:
 *
 *   knob-input / slider-input   any <wam-knob> / <wam-slider>, whoever moved it (mouse, touch, LCXL, Launchkey…)
 *   step-change                 any <wam-step-seq> edit (grid, tracker, Launchpad, Launchkey, live record…)
 *   recordValueChange()         anything else (e.g. the Launchkey's global Master / Energy / Drift / Swing knobs)
 *
 * A "gesture" is a run of changes to one target with less than IDLE_MS between them, so dragging a knob from
 * 0.2 → 0.9 is ONE undo step that remembers where it started (the HUD shows that start value + a Reset button).
 *
 * `apply(value)` callbacks must set the real value through the normal event path; undo / redo call them with
 * `undoHistory.suspended` set so they aren't re-recorded.
 */
import { Events } from "./events.js";
import { undoHistory } from "./undo-history.js";
import { NOTE_NAMES } from "./scales.js";
import { consumeUserGesture, markUserGesture, startUserGestureTracking } from "./user-gesture.js";

export const IDLE_MS = 700;

const gestures = new Map(); // key → open gesture
const ids = new WeakMap();
let nextId = 1;

/** Stable small id for an element (used to build gesture keys). */
function idOf(el) {
  if (!ids.has(el)) ids.set(el, nextId++);
  return ids.get(el);
}

function hud(detail) {
  if (typeof document === "undefined") return;
  document.dispatchEvent(new CustomEvent(Events.VALUE_HUD, { detail }));
}

function closeGesture(key) {
  const g = gestures.get(key);
  if (!g) return;
  gestures.delete(key);
  clearTimeout(g.timer);
  if (g.same(g.before, g.after)) {
    undoHistory.notifyState();
    return;
  }
  const { before, after, apply, valid, scope = null } = g;
  undoHistory.push({
    label: g.label,
    scope,
    undo: () => apply(before),
    redo: () => apply(after),
    valid: valid ? (action) => valid(action, before, after) : null,
  });
}

function discardGestures() {
  for (const g of gestures.values()) clearTimeout(g.timer);
  gestures.clear();
}

/** Close every open gesture into the undo stack right now (runs before each undo / redo). */
export function flushGestures() {
  for (const key of [...gestures.keys()]) closeGesture(key);
}
undoHistory.onBeforeApply(flushGestures);
undoHistory.onClear(discardGestures);
undoHistory.onPending(() =>
  [...gestures.values()]
    .filter((g) => !g.same(g.before, g.after))
    .map((g) => ({ label: g.label, scope: g.scope ?? null })),
);

/**
 * Record a named, non-control action (preset change, sound rand, mutate, track evolve…). Flushing open
 * gestures first keeps the entry ordered behind any in-flight knob/slider burst. Shows the HUD with an
 * optional Reset (Ctrl+Z / Ctrl+Shift+Z also work).
 *
 * @param {object} o
 * @param {string} o.label            shown in HUD / undo notices (e.g. "Preset")
 * @param {string} o.display          current value text for the HUD (e.g. the preset name)
 * @param {?string} [o.beforeDisplay] value text before the action (optional → no Reset button)
 * @param {() => void} o.undo         revert the action
 * @param {() => void} o.redo         re-apply the action
 * @param {(action: "undo"|"redo") => boolean} [o.valid]  false → skip the entry
 * @param {?object} [o.scope]         optional local scope (e.g. SequencerPanel) for scoped undo/redo
 */
export function recordAction({ label, display, beforeDisplay = null, undo, redo, valid = null, scope = null }) {
  if (undoHistory.suspended || !undo || !redo) return;
  flushGestures();
  const entry = { label, undo, redo, valid, scope };
  undoHistory.push(entry);
  hud({
    key: `action:${nextId++}`,
    label,
    display,
    startDisplay: beforeDisplay,
    reset:
      beforeDisplay != null
        ? () => {
            if (undoHistory.isTop(entry)) undoHistory.undo();
            else if (scope && undoHistory.isTop(entry, scope)) undoHistory.undo({ scope });
          }
        : null,
  });
}

/**
 * Record that `key` changed from `before` to `after` (already applied). Repeated calls for the same `key`
 * within IDLE_MS coalesce into one undo entry that starts at the FIRST `before`.
 *
 * @param {object} o
 * @param {*} o.key           identity of the target (string or object)
 * @param {string} o.label    shown in the HUD / undo notices, e.g. "Kick · Volume"
 * @param {*} o.before        value before this gesture
 * @param {*} o.after         current value
 * @param {(v) => string} [o.format]  display text for a value (HUD)
 * @param {(v) => void} o.apply        sets the value (undo / redo / HUD Reset call this)
 * @param {(a, b) => boolean} [o.same] equality (default ===)
 * @param {(action: "undo"|"redo", before, after) => boolean} [o.valid]  false → skip the entry (target gone / changed)
 * @param {?object} [o.scope]         optional local scope (e.g. SequencerPanel) for scoped undo/redo
 */
export function recordValueChange({ key, label, before, after, format = String, apply, same = (a, b) => a === b, valid = null, target = null, scope = null }) {
  if (undoHistory.suspended || !apply) return;
  let g = gestures.get(key);
  if (!g) {
    g = { key, before, timer: null };
    gestures.set(key, g);
  }
  Object.assign(g, { label, after, apply, same, valid, scope });
  clearTimeout(g.timer);
  g.timer = setTimeout(() => closeGesture(key), IDLE_MS);
  undoHistory.notifyState();
  const startValue = g.before;
  hud({
    key: typeof key === "string" ? key : `k${idOf(key)}`,
    label,
    display: format(after),
    startDisplay: format(startValue),
    // Reset goes through the normal event path (flagged as a user edit), so it is recorded and undoable like any other change.
    reset: () => {
      if (target) markUserGesture(target);
      apply(startValue);
    },
  });
}

// ---- Knobs, sliders, selects & toggles ----

function seqScope(el) {
  if (!el) return null;
  if (el._seqPanel) return el._seqPanel;
  const panel = el.closest?.(".wam-panel");
  if (!panel?._seqPanel) return null;
  return el.closest?.(".wam-section-seq, wam-step-seq") ? panel._seqPanel : null;
}

function trackTitle(el) {
  let n = el;
  while (n && !("trackTitle" in n)) {
    if (n.tagName === "WAM-TRANSPORT") return "Master";
    if (n.tagName === "WAM-MIXER") return "Mixer";
    n = n.parentElement;
  }
  return n?.trackTitle ?? null;
}

function numeric(v) {
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** Display name for a control: knob/slider `label`, else the labeled wrapper's text, else the param. */
function controlName(el, param) {
  const own = el.getAttribute?.("label");
  if (own) return own;
  const wrapped = el.closest?.(".wam-ctrl")?.querySelector?.("label")?.textContent?.trim();
  return wrapped || el.getAttribute?.("title") || param;
}

const lastKnown = new WeakMap(); // knob / slider → last value we saw (fallback when `prevValue` is unset)

function recordNumeric(e, el) {
  const after = numeric(e.detail?.value);
  if (after == null) return;
  const before = numeric(el.prevValue) ?? lastKnown.get(el) ?? after;
  lastKnown.set(el, after);
  const param = e.detail?.param ?? el.getAttribute("param") ?? "";
  const name = controlName(el, param);
  const title = trackTitle(el);
  const type = e.type;
  recordValueChange({
    key: el,
    target: el,
    scope: seqScope(el),
    label: title ? `${title} · ${name}` : name,
    before,
    after,
    format: (v) => el.formatValue(v),
    valid: () => el.isConnected,
    apply: (v) => {
      el.value = v;
      el.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: { param, label: el.getAttribute("label"), value: v } }));
    },
  });
}

/** Choice params: a registered <select>. Shows the option's text, undoable. */
function recordSelect(e, el, gesture) {
  const after = el.value;
  const before = gesture?.snap ?? after;
  const param = e.detail?.param ?? "";
  const title = trackTitle(el);
  const name = controlName(el, param);
  const text = (v) => [...el.options].find((o) => o.value === String(v))?.textContent?.trim() ?? String(v);
  recordValueChange({
    key: el,
    target: el,
    scope: seqScope(el),
    label: title ? `${title} · ${name}` : name,
    before,
    after,
    format: text,
    valid: () => el.isConnected,
    apply: (v) => {
      el.value = String(v);
      el.dispatchEvent(new Event("change", { bubbles: true })); // the control's own change handler applies it
    },
  });
}

/** Boolean params: a registered toggle button. Shows On / Off, undoable. */
function recordToggle(e, el) {
  if (typeof e.detail?.value !== "boolean") return;
  const after = e.detail.value;
  const param = e.detail.param ?? "";
  const title = trackTitle(el);
  const name = controlName(el, param);
  recordValueChange({
    key: el,
    target: el,
    scope: seqScope(el),
    label: title ? `${title} · ${name}` : name,
    before: !after,
    after,
    format: (v) => (v ? "On" : "Off"),
    valid: () => el.isConnected,
    apply: (v) => el.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param, value: v } })),
  });
}

function onValueInput(e) {
  if (undoHistory.suspended) return;
  const el = e.target;
  if (!el?.tagName) return;
  if (el.hasAttribute("data-no-undo")) return;
  // Automation (LFO frames, presets, song load, Evolve…) is not a user edit — only real gestures get through.
  const gesture = consumeUserGesture(el);
  if (!gesture) return;
  if (typeof el.formatValue === "function") recordNumeric(e, el);
  else if (el.tagName === "SELECT") recordSelect(e, el, gesture);
  else if (el.tagName === "BUTTON") recordToggle(e, el);
}
/**
 * Record raw (unregistered) native <select> / <input type="number"> changes — Transport Key/Scale,
 * Sequencer Speed, Loop Player mode/root, Density, Rotate, Rot.Bars, etc. Registered selects (with a
 * data-wam-param attribute) are skipped: their KNOB_INPUT already records them. Runs in the capture phase
 * so stopPropagation() in the app's own change handlers cannot hide them.
 */
function onNativeChange(e) {
  if (undoHistory.suspended) return;
  const el = e.target;
  if (!el?.tagName) return;
  if (el.hasAttribute("data-no-undo")) return;
  if (el.hasAttribute("data-wam-param")) return; // registered select — knob-input already records it
  if (el.closest(".wam-trk-bar, .wam-curator")) return;
  const cls = el.classList;
  if (cls && ["wass-note", "wass-ratchet", "wass-cond", "wass-conditions", "wass-prob"].some((c) => cls.contains(c))) return; // step-seq internal inputs — step-change already records them
  if (el.tagName !== "SELECT" && !(el.tagName === "INPUT" && el.type === "number")) return;
  const gesture = consumeUserGesture(el);
  if (!gesture) return;
  const before = gesture.snap;
  const after = el.value;
  const param = el.getAttribute("title") ?? "";
  const title = trackTitle(el);
  const name = controlName(el, param);
  const text = (v) => {
    if (el.tagName === "SELECT") return [...el.options].find((o) => o.value === String(v))?.textContent?.trim() ?? String(v);
    return String(v);
  };
  recordValueChange({
    key: el,
    target: el,
    scope: seqScope(el),
    label: title ? `${title} · ${name}` : name,
    before,
    after,
    format: text,
    valid: () => el.isConnected,
    apply: (v) => {
      el.value = String(v);
      el.dispatchEvent(new Event("change", { bubbles: true })); // the control's own change handler applies it
    },
  });
}

// ---- Step sequencer ----

const canonVal = (v) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.keys(v).sort().map((k) => [k, v[k]])
    : v;
const canon = (s) => (s ? JSON.stringify(Object.keys(s).sort().map((k) => [k, canonVal(s[k])])) : "");
const sameStep = (a, b) => canon(a) === canon(b);
const matchesStep = (actual, expected) =>
  Boolean(
    actual &&
      expected &&
      Object.keys(expected).every(
        (k) => actual[k] === expected[k] || JSON.stringify(canonVal(actual[k])) === JSON.stringify(canonVal(expected[k])),
      ),
  );

function noteName(m) {
  return `${NOTE_NAMES[m % 12] ?? "C"}${Math.floor(m / 12) - 1}`;
}

function formatStep(seq, s) {
  if (!s) return "";
  if (!s.active) return "off";
  return seq.noteOptions?.length && Number.isFinite(s.note) ? `● ${noteName(s.note)}` : "●";
}

function onStepChange(e) {
  const d = e.detail;
  const seq = e.target;
  if (undoHistory.suspended || !d || d.rotated || d.index == null || !d.before || !seq?.updateStep) return;
  const idx = d.index;
  const title = trackTitle(seq);
  const host = seq._seqPanel ?? null;
  const patName = host?.patterns ? host.editedPatternName() : null;
  const epoch = host?._restoreEpoch ?? 0;
  recordValueChange({
    key: patName ? `step:${idOf(seq)}:${patName}:${idx}` : `step:${idOf(seq)}:${idx}`,
    scope: host,
    label: `${title ? `${title} · ` : ""}${patName ? `Pat ${patName} · ` : ""}Step ${idx + 1}`,
    before: d.before,
    after: d.step,
    format: (s) => formatStep(seq, s),
    same: sameStep,
    // Validate against the target pattern's step so edits remain undoable across pattern tab switches.
    valid: (action, before, after) => {
      if (!seq.isConnected) return false;
      const expected = action === "undo" ? after : before;
      if (patName && host?.patterns?.[patName]) {
        return host._restoreEpoch === epoch && matchesStep(host.patterns[patName].steps[idx], expected);
      }
      return matchesStep(seq.steps[idx], expected);
    },
    apply: (s) => {
      if (patName && host?.patterns?.[patName] && host.editedPatternName() !== patName) {
        host.selectPattern(patName);
      }
      seq.updateStep(idx, s);
    },
  });
}

let stopFn = null;

/**
 * Start recording knob / slider / select / toggle / step gestures on `target` (idempotent). Also starts the
 * user-gesture tracking that keeps automation (LFOs, presets, song loads) out of the HUD and undo history.
 * Returns a stop function.
 */
export function startUndoRecording(target = document) {
  if (stopFn) return stopFn;
  const stopGestures = startUserGestureTracking(target);
  target.addEventListener(Events.KNOB_INPUT, onValueInput, true);
  target.addEventListener(Events.SLIDER_INPUT, onValueInput, true);
  target.addEventListener(Events.STEP_CHANGE, onStepChange, true);
  target.addEventListener("change", onNativeChange, true);
  stopFn = () => {
    target.removeEventListener(Events.KNOB_INPUT, onValueInput, true);
    target.removeEventListener(Events.SLIDER_INPUT, onValueInput, true);
    target.removeEventListener(Events.STEP_CHANGE, onStepChange, true);
    target.removeEventListener("change", onNativeChange, true);
    stopGestures();
    flushGestures();
    stopFn = null;
  };
  return stopFn;
}
