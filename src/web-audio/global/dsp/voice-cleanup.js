/**
 * Disconnect a fire-and-forget voice once its source has ended.
 *
 * Per-note chains (source → filter → amp → instrument output) stay attached
 * to the long-lived output after the source stops. Chrome keeps processing
 * every one of those dead chains until garbage collection, so a busy track
 * (a 16th-note bassline, hats) piles up hundreds of idle filters/gains and
 * the audio thread underruns. Disconnecting the tail node when the source
 * ends removes the whole chain from the render graph. See
 * docs/learnings/web-audio-dsp.md "Disconnect finished voices".
 */

/** Disconnect `nodes` when `source` fires "ended" (keeps any existing onended handler). */
export function disconnectOnEnded(source, ...nodes) {
  if (!source) return;
  const done = () => {
    for (const n of nodes) {
      try {
        n?.disconnect();
      } catch {}
    }
  };
  if (typeof source.addEventListener === "function") {
    source.addEventListener("ended", done, { once: true });
  } else {
    const prev = source.onended;
    source.onended = (e) => {
      prev?.call(source, e);
      done();
    };
  }
}

/** Disconnect `nodes` once every source in `sources` has ended. */
export function disconnectWhenAllEnded(sources, ...nodes) {
  const list = sources.filter(Boolean);
  if (!list.length) return;
  let left = list.length;
  const tail = { disconnect: () => nodes.forEach((n) => n?.disconnect()) };
  for (const s of list) {
    const counter = { disconnect: () => --left === 0 && tail.disconnect() };
    disconnectOnEnded(s, counter);
  }
}
