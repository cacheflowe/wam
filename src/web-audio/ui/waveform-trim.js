/**
 * Shared high-resolution waveform peak extractor, canvas renderer, and
 * interactive start / end / slice-boundary pointer drag handler.
 *
 * Used by both Break Slicer (`sample-slicer.js`) and Loop Player (`sample-looper.js`).
 */

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function sameHandle(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.kind === b.kind && a.index === b.index;
}

/**
 * Downmix up to 2 channels of an AudioBuffer into high-resolution peak & RMS bins.
 *
 * @param {AudioBuffer | null | undefined} buffer
 * @param {number} [binCount=512]
 * @returns {{ peaks: Float32Array, rms: Float32Array }}
 */
export function extractHighResPeaks(buffer, binCount = 512) {
  const n = Math.max(16, binCount | 0);
  const peaks = new Float32Array(n);
  const rms = new Float32Array(n);
  if (!buffer || !buffer.length) return { peaks, rms };

  const numCh = Math.min(2, buffer.numberOfChannels || 1);
  const ch0 = buffer.getChannelData?.(0);
  if (!ch0) return { peaks, rms };
  const ch1 = numCh > 1 ? buffer.getChannelData?.(1) : null;
  const len = ch0.length;

  for (let i = 0; i < n; i++) {
    const start = Math.floor((i * len) / n);
    const end = Math.max(start + 1, Math.floor(((i + 1) * len) / n));
    let maxPeak = 0;
    let sumSq = 0;
    let count = 0;
    for (let s = start; s < end && s < len; s++) {
      let v = ch0[s];
      if (ch1) v = 0.5 * (v + ch1[s]);
      const abs = Math.abs(v);
      if (abs > maxPeak) maxPeak = abs;
      sumSq += v * v;
      count++;
    }
    peaks[i] = maxPeak;
    rms[i] = count > 0 ? Math.sqrt(sumSq / count) : 0;
  }

  return { peaks, rms };
}

/**
 * Draw a DPR-scaled waveform with trimmed outer shading, optional interior slice
 * dividers, and crisp draggable `[` / `]` bracket handles.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{ peaks?: Float32Array | number[], rms?: Float32Array | number[] } | Float32Array | null} waveData
 * @param {object} [opts]
 */
export function drawHighResWaveform(canvas, waveData, opts = {}) {
  if (!canvas) return;
  const {
    color = "#4dd4ac",
    start = 0,
    end = 1,
    slicePoints = null,
    activeSlice = -1,
    hoverHandle = null,
    dragHandle = null,
    emptyText = "",
  } = opts;

  const w = Math.max(200, canvas.clientWidth || 320);
  const h = Math.max(44, canvas.clientHeight || 68);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const ctx2d = canvas.getContext?.("2d");
  if (!ctx2d) return;

  ctx2d.setTransform?.(dpr, 0, 0, dpr, 0, 0);
  ctx2d.clearRect(0, 0, w, h);

  const peaks = ArrayBuffer.isView(waveData) ? waveData : waveData?.peaks;
  const rms = ArrayBuffer.isView(waveData) ? waveData : (waveData?.rms ?? peaks);

  // Subtle center zero-line
  const mid = h / 2;
  ctx2d.fillStyle = "rgba(255,255,255,0.07)";
  ctx2d.fillRect(0, mid - 0.5, w, 1);

  const sNorm = clamp(start, 0, 1);
  const eNorm = clamp(end, sNorm, 1);
  const sx = sNorm * w;
  const ex = eNorm * w;

  // Highlight active slice span
  if (Array.isArray(slicePoints) && slicePoints.length >= 2 && activeSlice >= 0 && activeSlice < slicePoints.length - 1) {
    const aX = clamp(slicePoints[activeSlice], 0, 1) * w;
    const bX = clamp(slicePoints[activeSlice + 1], 0, 1) * w;
    if (bX > aX) {
      ctx2d.save();
      ctx2d.globalAlpha = 0.2;
      ctx2d.fillStyle = color;
      ctx2d.fillRect(aX, 0, bX - aX, h);
      ctx2d.restore();
    }
  }

  // Two-layer waveform (peak halo + RMS core), dimmed outside [start, end]
  if (peaks && peaks.length > 0) {
    const nBins = peaks.length;
    const barW = w / nBins;
    const drawW = Math.max(0.9, barW - 0.25);

    for (let i = 0; i < nBins; i++) {
      const binNorm = (i + 0.5) / nBins;
      const inWindow = binNorm >= sNorm && binNorm <= eNorm;
      const x = i * barW;
      const peakAmp = Math.max(0.025, peaks[i]) * (h * 0.44);
      const rmsAmp = Math.max(0.015, rms?.[i] ?? peaks[i] * 0.6) * (h * 0.44);

      if (inWindow) {
        ctx2d.fillStyle = color;
        ctx2d.globalAlpha = 0.34;
        ctx2d.fillRect(x, mid - peakAmp, drawW, peakAmp * 2);
        ctx2d.globalAlpha = 0.92;
        ctx2d.fillRect(x, mid - rmsAmp, drawW, rmsAmp * 2);
      } else {
        ctx2d.fillStyle = "rgba(148, 163, 184, 0.22)";
        ctx2d.globalAlpha = 1;
        ctx2d.fillRect(x, mid - peakAmp, drawW, peakAmp * 2);
        ctx2d.fillStyle = "rgba(148, 163, 184, 0.36)";
        ctx2d.fillRect(x, mid - rmsAmp, drawW, rmsAmp * 2);
      }
    }
    ctx2d.globalAlpha = 1;
  } else if (emptyText) {
    ctx2d.font = "11px monospace";
    ctx2d.fillStyle = "rgba(148, 163, 184, 0.72)";
    ctx2d.textAlign = "center";
    ctx2d.textBaseline = "middle";
    ctx2d.fillText(emptyText, w / 2, mid);
    ctx2d.textAlign = "start";
    ctx2d.textBaseline = "alphabetic";
  }

  // Shaded exterior masks outside [start, end]
  if (sx > 1) {
    ctx2d.fillStyle = "rgba(4, 6, 10, 0.54)";
    ctx2d.fillRect(0, 0, sx, h);
  }
  if (ex < w - 1) {
    ctx2d.fillStyle = "rgba(4, 6, 10, 0.54)";
    ctx2d.fillRect(ex, 0, w - ex, h);
  }

  // Interior slice dividers & slice number labels
  if (Array.isArray(slicePoints) && slicePoints.length >= 2) {
    const nSlices = slicePoints.length - 1;
    ctx2d.font = "9px monospace";
    for (let i = 0; i < nSlices; i++) {
      const lx = clamp(slicePoints[i], 0, 1) * w;
      const rx = clamp(slicePoints[i + 1], 0, 1) * w;
      if (i > 0) {
        const isHot =
          (hoverHandle?.kind === "slice" && hoverHandle.index === i) ||
          (dragHandle?.kind === "slice" && dragHandle.index === i);
        const lineX = Math.round(lx) + 0.5;
        ctx2d.strokeStyle = isHot ? "#ffffff" : "rgba(255, 255, 255, 0.28)";
        ctx2d.lineWidth = isHot ? 2 : 1;
        ctx2d.beginPath();
        ctx2d.moveTo(lineX, 0);
        ctx2d.lineTo(lineX, h);
        ctx2d.stroke();

        // Small center drag pip on interior boundary when hot
        if (isHot) {
          ctx2d.fillStyle = "#ffffff";
          ctx2d.fillRect(lineX - 3, mid - 5, 6, 10);
        }
      }
      if (rx - lx >= 13 && (nSlices <= 16 || i % 2 === 0)) {
        ctx2d.fillStyle = "rgba(255, 255, 255, 0.58)";
        ctx2d.fillText(String(i + 1), lx + 3, 10);
      }
    }
  }

  // Outer '[' (start) and ']' (end) bracket handles
  const drawBracket = (xPos, side) => {
    const hot =
      (hoverHandle?.kind === side) ||
      (dragHandle?.kind === side);
    const x = clamp(Math.round(xPos) + 0.5, 1, w - 1);
    const dir = side === "start" ? 1 : -1;
    ctx2d.strokeStyle = hot ? "#ffffff" : color;
    ctx2d.lineWidth = hot ? 2.5 : 2;
    ctx2d.beginPath();
    ctx2d.moveTo(x + dir * 6, 1);
    ctx2d.lineTo(x, 1);
    ctx2d.lineTo(x, h - 1);
    ctx2d.lineTo(x + dir * 6, h - 1);
    ctx2d.stroke();

    // Top grip tab
    ctx2d.fillStyle = hot ? "#ffffff" : color;
    const tabX = side === "start" ? x : x - 7;
    ctx2d.fillRect(tabX, 0, 7, 10);
  };

  drawBracket(sx, "start");
  drawBracket(ex, "end");
}

/** Share of the strip's height (from the bottom) where lane: "bottom" handles hit. */
export const BOTTOM_LANE = 0.4;

/**
 * Attach pointer drag + double-click reset + between-handle click interaction
 * to a waveform container element.
 *
 * @param {HTMLElement} containerEl
 * @param {object} opts  getState() → { start, end, slicePoints, extraHandles? }; extra
 *   handles ({ handle, norm, lane? }) reach onChange / onReset with their own `handle`.
 * @returns {{ dispose: () => void }}
 */
export function wireWaveformHandles(containerEl, opts = {}) {
  const {
    getState,
    onChange,
    onReset,
    onClickBetween,
    onHoverChange,
    hitPx = 9,
  } = opts;

  let dragHandle = null;
  let dragPointerId = null;
  let hoverHandle = null;

  const clientToNorm = (clientX) => {
    const rect = containerEl.getBoundingClientRect();
    const w = Math.max(1, rect.width || containerEl.clientWidth || 320);
    const x = clamp(clientX - rect.left, 0, w);
    return { norm: x / w, x, w };
  };

  // Extra handles (`state.extraHandles: [{ handle, norm, lane? }]`) with lane "bottom"
  // only hit in the lower part of the strip, so they can sit on a divider's x.
  const inBottomLane = (clientY) => {
    if (!Number.isFinite(clientY)) return false;
    const rect = containerEl.getBoundingClientRect();
    const h = rect.height || containerEl.clientHeight || 0;
    return h > 0 && clientY - rect.top >= h * (1 - BOTTOM_LANE);
  };

  const hitTest = (clientX, clientY) => {
    const state = getState?.();
    if (!state) return null;
    const { x, w } = clientToNorm(clientX);
    if (w <= 1) return null;

    if (Array.isArray(state.extraHandles) && inBottomLane(clientY)) {
      let best = null;
      let bestDist = hitPx + 0.001;
      for (const c of state.extraHandles) {
        if (c?.lane !== "bottom" || !Number.isFinite(c.norm)) continue;
        const dist = Math.abs(x - clamp(c.norm, 0, 1) * w);
        if (dist < bestDist) {
          bestDist = dist;
          best = c.handle;
        }
      }
      if (best) return best;
    }

    const candidates = [];
    if (Number.isFinite(state.start)) {
      candidates.push({ handle: { kind: "start" }, px: clamp(state.start, 0, 1) * w });
    }
    if (Number.isFinite(state.end)) {
      candidates.push({ handle: { kind: "end" }, px: clamp(state.end, 0, 1) * w });
    }
    if (Array.isArray(state.slicePoints) && state.slicePoints.length > 2) {
      for (let i = 1; i < state.slicePoints.length - 1; i++) {
        candidates.push({
          handle: { kind: "slice", index: i },
          px: clamp(state.slicePoints[i], 0, 1) * w,
        });
      }
    }
    if (Array.isArray(state.extraHandles)) {
      for (const c of state.extraHandles) {
        if (c?.lane === "bottom" || !Number.isFinite(c?.norm)) continue;
        candidates.push({ handle: c.handle, px: clamp(c.norm, 0, 1) * w });
      }
    }

    let best = null;
    let bestDist = hitPx + 0.001;
    for (const c of candidates) {
      const dist = Math.abs(x - c.px);
      if (dist < bestDist) {
        bestDist = dist;
        best = c.handle;
      }
    }
    return best;
  };

  const setHover = (next) => {
    if (sameHandle(hoverHandle, next)) return;
    hoverHandle = next;
    containerEl.style.cursor = next ? "ew-resize" : "pointer";
    onHoverChange?.(next);
  };

  const onPointerDown = (e) => {
    if (e.button > 0) return;
    if (dragHandle) return;
    const hit = hitTest(e.clientX, e.clientY);
    const { norm } = clientToNorm(e.clientX);
    if (hit) {
      dragHandle = hit;
      dragPointerId = e.pointerId ?? null;
      setHover(hit);
      try {
        containerEl.setPointerCapture?.(e.pointerId);
      } catch {
        // jsdom / detached pointer ids may throw
      }
      e.preventDefault();
      onChange?.(hit, norm);
    } else {
      onClickBetween?.(norm);
    }
  };

  const onPointerMove = (e) => {
    if (dragHandle) {
      if (dragPointerId != null && e.pointerId != null && e.pointerId !== dragPointerId) return;
      const { norm } = clientToNorm(e.clientX);
      onChange?.(dragHandle, norm);
      return;
    }
    setHover(hitTest(e.clientX, e.clientY));
  };

  const finishDrag = (e) => {
    if (!dragHandle) return;
    if (dragPointerId != null && e?.pointerId != null && e.pointerId !== dragPointerId) return;
    dragHandle = null;
    dragPointerId = null;
    try {
      if (e?.pointerId != null) containerEl.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    setHover(e?.type === "pointerup" ? hitTest(e.clientX, e.clientY) : null);
  };

  const onPointerLeave = () => {
    if (!dragHandle) setHover(null);
  };

  const onDblClick = (e) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (hit) {
      e.preventDefault();
      onReset?.(hit);
    }
  };

  containerEl.addEventListener("pointerdown", onPointerDown);
  containerEl.addEventListener("pointermove", onPointerMove);
  containerEl.addEventListener("pointerup", finishDrag);
  containerEl.addEventListener("pointercancel", finishDrag);
  containerEl.addEventListener("pointerleave", onPointerLeave);
  containerEl.addEventListener("dblclick", onDblClick);

  return {
    getDragHandle: () => dragHandle,
    dispose() {
      containerEl.removeEventListener("pointerdown", onPointerDown);
      containerEl.removeEventListener("pointermove", onPointerMove);
      containerEl.removeEventListener("pointerup", finishDrag);
      containerEl.removeEventListener("pointercancel", finishDrag);
      containerEl.removeEventListener("pointerleave", onPointerLeave);
      containerEl.removeEventListener("dblclick", onDblClick);
    },
  };
}
