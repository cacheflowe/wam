/**
 * Shared pointer-drag primitives for knobs, sliders, faders, and hardware mirrors.
 *
 * - Relative drags (rotary knobs) accumulate per-event incremental deltas so
 *   toggling `Shift` for fine adjustment (5× slower) never causes a value jump,
 *   and dragging past an endpoint reverses immediately without a dead zone.
 * - Track drags (faders, sliders, pan bars) map pointer coordinates 1:1 when
 *   Shift is not held, and switch seamlessly to incremental relative deltas when
 *   `Shift` is held so fine adjustments never jump to the cursor position.
 */
import { Events } from "../global/events.js";
import { playUiSound } from "./ui-sounds.js";

export const FINE_DRAG_FACTOR = 5;

export function clamp01(v) {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

export function roundToStep(value, step, min = 0) {
  if (!Number.isFinite(step) || step <= 0) return value;
  const snapped = min + Math.round((value - min) / step) * step;
  const s = String(step);
  const expMatch = s.match(/e-(\d+)$/i);
  const dotIdx = s.indexOf(".");
  const decimals = expMatch ? Number(expMatch[1]) : dotIdx >= 0 ? s.length - dotIdx - 1 : 0;
  return Number(snapped.toFixed(Math.min(10, Math.max(0, decimals))));
}

/**
 * Incremental relative drag for rotary knobs (`axis: "y" | "x" | "both"`).
 * Expects normalized `startValue` in [0, 1] and reports normalized `cur` in [0, 1].
 */
export function startRelativeDrag(
  downEvent,
  { startValue = 0, pixels = 200, axis = "y", fineFactor = FINE_DRAG_FACTOR, onValue, onEnd } = {},
) {
  if (downEvent.button > 0) return null;
  const pointerId = downEvent.pointerId;
  let lastX = downEvent.clientX ?? 0;
  let lastY = downEvent.clientY ?? 0;
  let cur = clamp01(startValue);
  let done = false;

  const onMove = (ev) => {
    if (done) return;
    if (pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
    const cx = ev.clientX ?? lastX;
    const cy = ev.clientY ?? lastY;
    const dx = cx - lastX;
    const dy = lastY - cy; // up = positive
    lastX = cx;
    lastY = cy;
    const deltaPx = axis === "y" ? dy : axis === "x" ? dx : dy + dx * 0.5;
    if (deltaPx === 0) return;
    const scale = (ev.shiftKey ? pixels * fineFactor : pixels) || 1;
    cur = clamp01(cur + deltaPx / scale);
    onValue?.(cur, ev);
  };

  const finish = (ev) => {
    if (done) return;
    if (ev && pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
    done = true;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("pointercancel", finish);
    onEnd?.(ev);
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", finish);
  window.addEventListener("pointercancel", finish);
  return () => finish();
}

/**
 * Linear track drag for vertical faders (`axis: "y"`) and horizontal tracks (`axis: "x"`).
 * Tracks cursor position 1:1 normally, or switches to relative fine deltas with `Shift`.
 */
export function startTrackDrag(
  downEvent,
  { rect, axis = "y", startValue = 0, fineFactor = FINE_DRAG_FACTOR, onValue, onEnd } = {},
) {
  if (downEvent.button > 0 || !rect) return null;
  const pointerId = downEvent.pointerId;
  const len = Math.max(1, axis === "y" ? rect.height : rect.width);
  const posToNorm = (ev) =>
    axis === "y"
      ? clamp01(1 - ((ev.clientY ?? 0) - rect.top) / len)
      : clamp01(((ev.clientX ?? 0) - rect.left) / len);

  let usedFine = !!downEvent.shiftKey;
  let cur = usedFine ? clamp01(startValue) : posToNorm(downEvent);
  let lastX = downEvent.clientX ?? 0;
  let lastY = downEvent.clientY ?? 0;
  let done = false;

  if (!usedFine) onValue?.(cur, downEvent);

  const onMove = (ev) => {
    if (done) return;
    if (pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
    const cx = ev.clientX ?? lastX;
    const cy = ev.clientY ?? lastY;
    const deltaPx = axis === "y" ? lastY - cy : cx - lastX;
    lastX = cx;
    lastY = cy;
    if (ev.shiftKey) {
      usedFine = true;
      cur = clamp01(cur + deltaPx / (len * fineFactor));
    } else if (usedFine) {
      cur = clamp01(cur + deltaPx / len);
    } else {
      cur = posToNorm(ev);
    }
    onValue?.(cur, ev);
  };

  const finish = (ev) => {
    if (done) return;
    if (ev && pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
    done = true;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("pointercancel", finish);
    onEnd?.(ev);
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", finish);
  window.addEventListener("pointercancel", finish);
  return () => finish();
}

/**
 * Enhance a native `<input type="range">` with consistent Shift-drag fine precision
 * for mouse/pen pointers (touch keeps native browser interaction).
 */
export function attachRangeFineDrag(rangeInput, { fineFactor = FINE_DRAG_FACTOR } = {}) {
  if (!rangeInput) return;
  rangeInput.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || e.pointerType === "touch") return;
    const rect = rangeInput.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    e.preventDefault();
    rangeInput.focus?.({ preventScroll: true });

    const min = Number.isFinite(parseFloat(rangeInput.min)) ? parseFloat(rangeInput.min) : 0;
    const max = Number.isFinite(parseFloat(rangeInput.max)) ? parseFloat(rangeInput.max) : 100;
    const rawStep = parseFloat(rangeInput.step);
    const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 0;
    const curVal = parseFloat(rangeInput.value);
    const startNorm = max === min ? 0 : clamp01(((Number.isFinite(curVal) ? curVal : min) - min) / (max - min));
    let lastEmitted = rangeInput.value;

    startTrackDrag(e, {
      rect,
      axis: "x",
      startValue: startNorm,
      fineFactor,
      onValue: (norm) => {
        const raw = min + norm * (max - min);
        const snapped = Math.max(min, Math.min(max, step > 0 ? roundToStep(raw, step, min) : raw));
        const nextStr = String(snapped);
        if (nextStr !== lastEmitted) {
          lastEmitted = nextStr;
          rangeInput.value = nextStr;
          rangeInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
      },
      onEnd: () => {
        rangeInput.dispatchEvent(new Event("change", { bubbles: true }));
        rangeInput.blur?.();
      },
    });
  });
}

const _installedSelectScrubRoots = new WeakSet();
const SCRUB_SLOP_PX = 10;
const STEP_PX_DEFAULT = 24;
const STEP_PX_LONG = 16;
const SUPPRESS_CLICK_MS = 400;

function _resolveSelectLabel(select) {
  const ctrlLabel = select.closest?.(".wam-ctrl")?.querySelector?.("label")?.textContent?.trim();
  if (ctrlLabel) return ctrlLabel;
  const parentLabel = select.closest?.("label")?.firstChild?.textContent?.trim();
  if (parentLabel) return parentLabel;
  return select.getAttribute("aria-label") || select.getAttribute("title") || select.dataset?.param || "Select";
}

function _enabledOptionIndices(select) {
  const out = [];
  const opts = select.options ?? [];
  for (let i = 0; i < opts.length; i++) {
    if (!opts[i].disabled) out.push(i);
  }
  return out;
}

/**
 * Enable delegated vertical touch-scrubbing on `.wam-select` dropdowns.
 * Normal taps (<10px movement) never call preventDefault() so the native
 * OS select picker opens unchanged. Sliding vertically >=10px enters scrub
 * mode, steps through enabled options with <wam-value-hud> feedback, and
 * suppresses the trailing click so the native picker does not pop open.
 */
export function installSelectTouchScrub(root = typeof document !== "undefined" ? document : null) {
  if (!root || _installedSelectScrubRoots.has(root)) return;
  _installedSelectScrubRoots.add(root);

  let active = null;
  let suppressClickEl = null;
  let suppressClickUntil = 0;

  const findTouch = (list, id) => {
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      if (id == null || list[i].identifier === id) return list[i];
    }
    return null;
  };

  root.addEventListener("touchstart", (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const select = e.target?.closest?.("select.wam-select");
    if (!select || select.disabled || select.hasAttribute("data-no-scrub")) return;
    const enabled = _enabledOptionIndices(select);
    if (enabled.length <= 1) return;

    const t = e.touches[0];
    const curPos = enabled.indexOf(select.selectedIndex);
    active = {
      select,
      touchId: t.identifier,
      startX: t.clientX ?? 0,
      startY: t.clientY ?? 0,
      enabled,
      startPos: curPos >= 0 ? curPos : 0,
      startIdx: select.selectedIndex,
      stepPx: (select.options?.length ?? 0) > 16 ? STEP_PX_LONG : STEP_PX_DEFAULT,
      scrubbed: false,
      aborted: false,
      label: _resolveSelectLabel(select),
      startDisplay: select.options[select.selectedIndex]?.textContent?.trim() ?? "",
    };
  }, { passive: true });

  root.addEventListener("touchmove", (e) => {
    if (!active || active.aborted) return;
    const t = findTouch(e.touches, active.touchId);
    if (!t) return;

    const dx = (t.clientX ?? 0) - active.startX;
    const dy = (t.clientY ?? 0) - active.startY;
    if (!active.scrubbed) {
      if (Math.abs(dx) < SCRUB_SLOP_PX && Math.abs(dy) < SCRUB_SLOP_PX) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        active.aborted = true;
        return;
      }
      active.scrubbed = true;
      active.select.setAttribute("data-scrubbing", "");
    }

    if (e.cancelable) e.preventDefault();
    const delta = Math.round(-dy / active.stepPx);
    const nextPos = Math.max(0, Math.min(active.enabled.length - 1, active.startPos + delta));
    const nextIdx = active.enabled[nextPos];
    if (active.select.selectedIndex !== nextIdx) {
      const target = active.select;
      const hudKey = `select-scrub:${active.label}`;
      const label = active.label;
      const startIdx = active.startIdx;
      const startDisplay = active.startDisplay;
      target.selectedIndex = nextIdx;
      target.dispatchEvent(new Event("change", { bubbles: true }));
      playUiSound("select", {
        value: active.enabled.length > 1 ? nextPos / (active.enabled.length - 1) : 0.5,
      });
      const display = target.options[nextIdx]?.textContent?.trim() ?? "";
      const reset = () => {
        if (target.selectedIndex === startIdx) return;
        target.selectedIndex = startIdx;
        target.dispatchEvent(new Event("change", { bubbles: true }));
        document.dispatchEvent(new CustomEvent(Events.VALUE_HUD, {
          detail: { key: hudKey, label, display: startDisplay, startDisplay },
        }));
      };
      document.dispatchEvent(new CustomEvent(Events.VALUE_HUD, {
        detail: {
          key: hudKey,
          label,
          display,
          startDisplay,
          note: "↕ slide to scrub · tap for list",
          reset,
        },
      }));
    }
  }, { passive: false });

  const endTouch = (e, isCancel = false) => {
    if (!active) return;
    const matched = findTouch(e.changedTouches, active.touchId);
    if (!matched && e.touches && e.touches.length > 0) return;

    active.select.removeAttribute("data-scrubbing");
    if (!isCancel && active.scrubbed) {
      if (e.cancelable) e.preventDefault();
      try { active.select.blur(); } catch {}
      suppressClickEl = active.select;
      suppressClickUntil = Date.now() + SUPPRESS_CLICK_MS;
    }
    active = null;
  };

  root.addEventListener("touchend", (e) => endTouch(e, false), { passive: false });
  root.addEventListener("touchcancel", (e) => endTouch(e, true));

  root.addEventListener("click", (e) => {
    if (suppressClickEl && e.target === suppressClickEl && Date.now() <= suppressClickUntil) {
      e.preventDefault();
      e.stopImmediatePropagation();
      suppressClickEl = null;
    } else if (Date.now() > suppressClickUntil) {
      suppressClickEl = null;
    }
  }, true);
}
