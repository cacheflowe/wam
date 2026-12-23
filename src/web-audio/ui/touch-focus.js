/**
 * Global touch-release button blur so mobile/tablet buttons (Ctrl / FX / Seq /
 * Scope toggles, Jam pads, action buttons, pills) return to their unfocused
 * state as soon as the finger lifts, while preserving keyboard :focus-visible
 * navigation and text input / <select> focus.
 */

const BUTTON_SELECTOR = 'button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]';
const TOUCH_CLICK_WINDOW_MS = 600;
const _installedRoots = new WeakSet();

function isTouchPointer(e) {
  return e?.pointerType === "touch" || e?.pointerType === "pen";
}

function resolveDoc(root) {
  if (!root) return typeof document !== "undefined" ? document : null;
  if (root.nodeType === 9) return root;
  return root.ownerDocument ?? (typeof document !== "undefined" ? document : null);
}

function blurButton(el) {
  if (el?.matches?.(BUTTON_SELECTOR) && typeof el.blur === "function") {
    el.blur();
  }
}

function scheduleBlur(btn, doc) {
  const blurNow = () => {
    blurButton(btn);
    if (doc?.activeElement?.matches?.(BUTTON_SELECTOR)) {
      doc.activeElement.blur();
    }
  };
  blurNow();
  if (typeof queueMicrotask === "function") queueMicrotask(blurNow);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(blurNow);
}

/**
 * Install delegated touch/pen blur handlers on `root` (idempotent per root).
 * Returns a teardown function.
 */
export function installTouchButtonBlur(root = typeof document !== "undefined" ? document : null) {
  if (!root || _installedRoots.has(root)) return () => {};
  _installedRoots.add(root);

  const doc = resolveDoc(root);
  const releaseTarget = root === doc && typeof window !== "undefined" ? window : root;
  const pressedByPointer = new Map();
  let lastTouchReleaseAt = 0;

  const onPointerDown = (e) => {
    if (!isTouchPointer(e)) return;
    const btn = e.target?.closest?.(BUTTON_SELECTOR);
    if (btn) pressedByPointer.set(e.pointerId ?? "touch", btn);
  };

  const onPointerRelease = (e) => {
    const id = e.pointerId ?? "touch";
    const hadPressed = pressedByPointer.has(id);
    if (!isTouchPointer(e) && !hadPressed) return;
    const pressed = pressedByPointer.get(id) ?? null;
    pressedByPointer.delete(id);
    lastTouchReleaseAt = Date.now();
    scheduleBlur(pressed, doc);
    scheduleBlur(e.target?.closest?.(BUTTON_SELECTOR) ?? null, doc);
  };

  const onTouchEnd = (e) => {
    lastTouchReleaseAt = Date.now();
    scheduleBlur(e.target?.closest?.(BUTTON_SELECTOR) ?? null, doc);
  };

  const onClick = (e) => {
    // Keyboard activation (Enter / Space) dispatches click with detail === 0: keep focus.
    if (e.detail === 0) return;
    const fromTouch = isTouchPointer(e) || Date.now() - lastTouchReleaseAt < TOUCH_CLICK_WINDOW_MS;
    if (!fromTouch) return;
    const btn = e.target?.closest?.(BUTTON_SELECTOR);
    if (!btn) return;
    btn.blur?.();
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (doc?.activeElement === btn) btn.blur?.();
      });
    }
  };

  root.addEventListener("pointerdown", onPointerDown, true);
  releaseTarget.addEventListener("pointerup", onPointerRelease, true);
  releaseTarget.addEventListener("pointercancel", onPointerRelease, true);
  root.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });
  root.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: true });
  root.addEventListener("click", onClick, false);

  return () => {
    root.removeEventListener("pointerdown", onPointerDown, true);
    releaseTarget.removeEventListener("pointerup", onPointerRelease, true);
    releaseTarget.removeEventListener("pointercancel", onPointerRelease, true);
    root.removeEventListener("touchend", onTouchEnd, { capture: true });
    root.removeEventListener("touchcancel", onTouchEnd, { capture: true });
    root.removeEventListener("click", onClick, false);
    pressedByPointer.clear();
    _installedRoots.delete(root);
  };
}
