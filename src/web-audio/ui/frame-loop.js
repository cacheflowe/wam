/**
 * One shared requestAnimationFrame loop for canvas views that animate while
 * visible (ui/instrument-scope.js). Clients are plain functions called once a
 * frame with the frame count; the loop stops when there are none, and skips
 * frames while the tab is hidden.
 *
 *   const stop = addFrameClient((frame) => draw());
 *   stop(); // unregister
 *
 * `<wam-waveform>` and `<wam-level-meter>` still run their own pooled loops;
 * moving them here is a follow-up (docs/exec-plans/active/instrument-scope.md).
 */
const clients = new Set();
let raf = null;
let frame = 0;

function tick() {
  if (clients.size === 0) {
    raf = null;
    return;
  }
  raf = requestAnimationFrame(tick);
  frame++;
  if (typeof document !== "undefined" && document.hidden) return;
  for (const fn of [...clients]) {
    try {
      fn(frame);
    } catch (err) {
      console.error("[frame-loop]", err);
    }
  }
}

/** Register a per-frame function; returns its unregister function. */
export function addFrameClient(fn) {
  clients.add(fn);
  if (raf == null && typeof requestAnimationFrame === "function") raf = requestAnimationFrame(tick);
  return () => removeFrameClient(fn);
}

export function removeFrameClient(fn) {
  clients.delete(fn);
  if (clients.size === 0 && raf != null) {
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    raf = null;
  }
}

/** Number of registered clients (tests / perf readouts). */
export function frameClientCount() {
  return clients.size;
}
