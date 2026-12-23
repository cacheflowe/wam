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
  { startValue = 0, pixels = 200, axis = "y", fineFactor = FINE_DRAG_FACTOR, captureEl = null, onValue, onEnd } = {},
) {
  if (downEvent.button > 0) return null;
  const pointerId = downEvent.pointerId;
  let lastX = downEvent.clientX ?? 0;
  let lastY = downEvent.clientY ?? 0;
  let cur = clamp01(startValue);
  let done = false;

  if (captureEl && pointerId != null) {
    try { captureEl.setPointerCapture?.(pointerId); } catch {}
  }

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
    if (captureEl && pointerId != null) {
      try {
        if (captureEl.hasPointerCapture?.(pointerId)) captureEl.releasePointerCapture?.(pointerId);
      } catch {}
    }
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
  { rect, axis = "y", startValue = 0, fineFactor = FINE_DRAG_FACTOR, captureEl = null, onValue, onEnd } = {},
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

  if (captureEl && pointerId != null) {
    try { captureEl.setPointerCapture?.(pointerId); } catch {}
  }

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
    if (captureEl && pointerId != null) {
      try {
        if (captureEl.hasPointerCapture?.(pointerId)) captureEl.releasePointerCapture?.(pointerId);
      } catch {}
    }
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
const SCRUB_SELECT_SELECTOR = "select.wam-select, select.wass-note, select.wass-ratchet, select.wass-conditions, select.plab-select";
const SCRUB_SLOP_PX = 10;
const POINTER_SCRUB_SLOP_PX = 6;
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

function _matchScrubSelect(target) {
  const select = target?.closest?.(SCRUB_SELECT_SELECTOR);
  if (!select || select.disabled || select.hasAttribute("data-no-scrub")) return null;
  const enabled = _enabledOptionIndices(select);
  return enabled.length > 1 ? { select, enabled } : null;
}

function _createScrubSession(select, enabled, startX, startY, extras = {}) {
  const curPos = enabled.indexOf(select.selectedIndex);
  return {
    select,
    enabled,
    startX,
    startY,
    startPos: curPos >= 0 ? curPos : 0,
    startIdx: select.selectedIndex,
    stepPx: (select.options?.length ?? 0) > 16 ? STEP_PX_LONG : STEP_PX_DEFAULT,
    scrubbed: false,
    aborted: false,
    label: _resolveSelectLabel(select),
    startDisplay: select.options[select.selectedIndex]?.textContent?.trim() ?? "",
    ...extras,
  };
}

function _stepScrubSession(session, dy, note) {
  const delta = Math.round(-dy / session.stepPx);
  const nextPos = Math.max(0, Math.min(session.enabled.length - 1, session.startPos + delta));
  const nextIdx = session.enabled[nextPos];
  if (session.select.selectedIndex === nextIdx) return;

  const target = session.select;
  const hudKey = `select-scrub:${session.label}`;
  const label = session.label;
  const startIdx = session.startIdx;
  const startDisplay = session.startDisplay;
  target.selectedIndex = nextIdx;
  target.dispatchEvent(new Event("change", { bubbles: true }));
  playUiSound("select", {
    value: session.enabled.length > 1 ? nextPos / (session.enabled.length - 1) : 0.5,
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
    detail: { key: hudKey, label, display, startDisplay, note, reset },
  }));
}

/**
 * Enable delegated vertical touch & pointer drag-scrubbing across app `<select>` dropdowns.
 * Normal taps/clicks (<6–10px movement) open the native select menu as expected.
 * Dragging vertically steps through enabled options with `<wam-value-hud>` feedback and
 * suppresses the trailing click so the native menu stays closed.
 */
export function installSelectTouchScrub(root = typeof document !== "undefined" ? document : null) {
  if (!root || _installedSelectScrubRoots.has(root)) return;
  _installedSelectScrubRoots.add(root);

  const activeTouches = new Map();
  const activePointers = new Map();
  const suppressClicks = new Map();

  root.addEventListener("touchstart", (e) => {
    const list = e.changedTouches ?? e.touches;
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const match = _matchScrubSelect(t.target ?? e.target);
      if (!match) continue;
      const tid = t.identifier ?? i;
      activeTouches.set(
        tid,
        _createScrubSession(match.select, match.enabled, t.clientX ?? 0, t.clientY ?? 0, {
          touchId: tid,
        }),
      );
    }
  }, { passive: true });

  root.addEventListener("touchmove", (e) => {
    if (activeTouches.size === 0) return;
    const list = e.changedTouches ?? e.touches;
    if (!list) return;
    let shouldPrevent = false;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const tid = t.identifier ?? i;
      const session = activeTouches.get(tid);
      if (!session || session.aborted) continue;

      const dx = (t.clientX ?? 0) - session.startX;
      const dy = (t.clientY ?? 0) - session.startY;
      if (!session.scrubbed) {
        if (Math.abs(dx) < SCRUB_SLOP_PX && Math.abs(dy) < SCRUB_SLOP_PX) continue;
        if (Math.abs(dx) > Math.abs(dy)) {
          session.aborted = true;
          continue;
        }
        session.scrubbed = true;
        session.select.setAttribute("data-scrubbing", "");
      }

      shouldPrevent = true;
      _stepScrubSession(session, dy, "↕ slide to scrub · tap for list");
    }
    if (shouldPrevent && e.cancelable) e.preventDefault();
  }, { passive: false });

  const endTouch = (e, isCancel = false) => {
    if (activeTouches.size === 0) return;
    const changed = e.changedTouches;
    if (!changed) {
      for (const session of activeTouches.values()) {
        session.select.removeAttribute("data-scrubbing");
      }
      activeTouches.clear();
      return;
    }
    let shouldPrevent = false;
    for (let i = 0; i < changed.length; i++) {
      const tid = changed[i].identifier ?? i;
      const session = activeTouches.get(tid);
      if (!session) continue;
      activeTouches.delete(tid);
      session.select.removeAttribute("data-scrubbing");
      if (!isCancel && session.scrubbed) {
        shouldPrevent = true;
        try { session.select.blur(); } catch {}
        suppressClicks.set(session.select, Date.now() + SUPPRESS_CLICK_MS);
      }
    }
    if (shouldPrevent && e.cancelable) e.preventDefault();
  };

  root.addEventListener("touchend", (e) => endTouch(e, false), { passive: false });
  root.addEventListener("touchcancel", (e) => endTouch(e, true));

  // Mouse / pen vertical drag-scrubbing
  root.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const match = _matchScrubSelect(e.target);
    if (match && typeof match.select.showPicker === "function") {
      e.preventDefault();
    }
  });

  root.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" || e.button > 0) return;
    const match = _matchScrubSelect(e.target);
    if (!match) return;
    const pid = e.pointerId ?? 0;
    activePointers.set(
      pid,
      _createScrubSession(match.select, match.enabled, e.clientX ?? 0, e.clientY ?? 0, {
        pointerId: pid,
      }),
    );
    try {
      if (e.pointerId != null) match.select.setPointerCapture?.(e.pointerId);
    } catch {}
  });

  const win = typeof window !== "undefined" ? window : root;
  win.addEventListener("pointermove", (e) => {
    const pid = e.pointerId ?? 0;
    const session = activePointers.get(pid);
    if (!session || session.aborted) return;
    const dx = (e.clientX ?? 0) - session.startX;
    const dy = (e.clientY ?? 0) - session.startY;
    if (!session.scrubbed) {
      if (Math.abs(dx) < POINTER_SCRUB_SLOP_PX && Math.abs(dy) < POINTER_SCRUB_SLOP_PX) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        session.aborted = true;
        return;
      }
      session.scrubbed = true;
      session.select.setAttribute("data-scrubbing", "");
    }
    _stepScrubSession(session, dy, "↕ drag to scrub · click for list");
  });

  const endPointer = (e, isCancel = false) => {
    const pid = e.pointerId ?? 0;
    const session = activePointers.get(pid);
    if (!session) return;
    activePointers.delete(pid);
    session.select.removeAttribute("data-scrubbing");
    try {
      if (e.pointerId != null && session.select.hasPointerCapture?.(e.pointerId)) {
        session.select.releasePointerCapture?.(e.pointerId);
      }
    } catch {}
    if (!isCancel && session.scrubbed) {
      try { session.select.blur(); } catch {}
      suppressClicks.set(session.select, Date.now() + SUPPRESS_CLICK_MS);
    } else if (!isCancel && !session.scrubbed && typeof session.select.showPicker === "function") {
      try { session.select.showPicker(); } catch {}
    }
  };

  win.addEventListener("pointerup", (e) => endPointer(e, false));
  win.addEventListener("pointercancel", (e) => endPointer(e, true));

  root.addEventListener("click", (e) => {
    const now = Date.now();
    const expiry = suppressClicks.get(e.target);
    if (expiry != null) {
      suppressClicks.delete(e.target);
      if (now <= expiry) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }
    for (const [el, exp] of suppressClicks) {
      if (now > exp) suppressClicks.delete(el);
    }
  }, true);
}

export const installSelectScrub = installSelectTouchScrub;
