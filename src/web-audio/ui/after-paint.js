/**
 * Resolves once the browser has painted, so what's on screen updates before (or
 * between) long tasks. Hidden pages (lock-screen Next) get no animation frames:
 * there it only lets other tasks run.
 */
export function afterPaint() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function" || document.hidden) {
      setTimeout(resolve, 0);
      return;
    }
    const fallback = setTimeout(resolve, 150); // e.g. hidden while we wait
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(fallback);
        resolve();
      }, 0),
    );
  });
}
