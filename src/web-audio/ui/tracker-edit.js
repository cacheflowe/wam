/**
 * Pure editing/history helpers for `<wam-tracker>` (`ui/tracker-view.js`):
 * block selection bounds, clipboard snapshots, scale-aware transposition, and undo stack.
 */
import { undoHistory } from "../global/undo-history.js";

export function selectionRect(anchor, cursorCol, cursorRow) {
  const c0 = anchor ? Math.min(anchor.col, cursorCol) : cursorCol;
  const c1 = anchor ? Math.max(anchor.col, cursorCol) : cursorCol;
  const r0 = anchor ? Math.min(anchor.row, cursorRow) : cursorRow;
  const r1 = anchor ? Math.max(anchor.row, cursorRow) : cursorRow;
  return { c0, c1, r0, r1 };
}

export function isCellInRect(col, row, rect) {
  return !!rect && col >= rect.c0 && col <= rect.c1 && row >= rect.r0 && row <= rect.r1;
}

/** Snap a MIDI note to `ctrl`'s scale `noteOptions` when `snap` is true. */
export function snapNoteToTrack(ctrl, targetMidi, snap = true) {
  const m = Number.isFinite(Number(targetMidi)) ? Number(targetMidi) : 60;
  const opts = snap ? (ctrl?.sequencer?.noteOptions ?? []) : [];
  if (!opts.length) return m;
  const midis = opts.map(([, n]) => n);
  return midis.reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a), midis[0]);
}

/** Resolve next MIDI pitch along a track's scale noteOptions (or raw chromatic MIDI). */
export function transposeStepNote(ctrl, step, dir) {
  const opts = ctrl?.sequencer?.noteOptions ?? [];
  if (opts.length > 0) {
    const midis = opts.map(([, m]) => m);
    const cur = step?.note ?? midis[0];
    let idx = midis.findIndex((m) => m === cur);
    if (idx < 0) {
      idx = midis.reduce((best, m, i) => (Math.abs(m - cur) < Math.abs(midis[best] - cur) ? i : best), 0);
    }
    const nextIdx = Math.max(0, Math.min(midis.length - 1, idx + dir));
    return midis[nextIdx];
  }
  const cur = step?.note ?? 60;
  return Math.max(0, Math.min(127, cur + dir));
}

/** Snapshot all visible tracks' current pattern steps for Undo/Redo. */
export function captureTrackerSnapshot(tracks) {
  return tracks.map((ctrl) => ({
    ctrl,
    pattern: ctrl.editedPattern ?? "A",
    steps: (ctrl.sequencer?.steps ?? []).map((s) => ({ ...s })),
  }));
}

/** Apply a captured snapshot back through public `updateStep()` APIs. */
export function restoreTrackerSnapshot(snapshot) {
  if (!Array.isArray(snapshot)) return;
  for (const item of snapshot) {
    const { ctrl, pattern, steps } = item;
    if (!ctrl?.sequencer) continue;
    if (pattern && ctrl.editedPattern !== pattern) ctrl.selectPattern?.(pattern);
    steps.forEach((step, row) => ctrl.updateStep(row, step));
  }
}

export function cloneStepForClipboard(step) {
  if (!step) return { active: false, note: 60 };
  const copy = { active: !!step.active };
  if (Number.isFinite(step.note)) copy.note = step.note;
  if ("accent" in step) copy.accent = !!step.accent;
  if ("probability" in step) copy.probability = step.probability;
  if ("ratchet" in step) copy.ratchet = step.ratchet;
  if ("conditions" in step) copy.conditions = step.conditions;
  return copy;
}

export function copySelectionRect(tracks, rect) {
  const rows = [];
  for (let r = rect.r0; r <= rect.r1; r++) {
    const rowData = [];
    for (let c = rect.c0; c <= rect.c1; c++) {
      rowData.push(cloneStepForClipboard(tracks[c]?.sequencer?.steps?.[r]));
    }
    rows.push(rowData);
  }
  return rows;
}

export function pasteClipboardRows(tracks, clipboard, startCol, startRow, maxSteps = 16) {
  clipboard.forEach((rowData, dr) => {
    const r = startRow + dr;
    if (r >= maxSteps) return;
    rowData.forEach((cellData, dc) => {
      const ctrl = tracks[startCol + dc];
      if (ctrl) ctrl.updateStep(r, cellData);
    });
  });
}

export function transposeSelectionRect(tracks, rect, dir, onlyActive = false) {
  for (let c = rect.c0; c <= rect.c1; c++) {
    const ctrl = tracks[c];
    if (!ctrl) continue;
    for (let r = rect.r0; r <= rect.r1; r++) {
      const step = ctrl.sequencer?.steps?.[r];
      if (!step || (onlyActive && !step.active)) continue;
      ctrl.updateStep(r, { active: true, note: transposeStepNote(ctrl, step, dir) });
    }
  }
}

/** Handle keyboard navigation, block selection, copy/paste, transpose, undo/redo, and piano entry. */
export function handleTrackerKeyDown(tracker, e, lowerPiano, upperPiano) {
  const mod = e.metaKey || e.ctrlKey;
  const tracks = tracker.tracks();
  if (!tracks.length) return;
  const ctrl = tracks[tracker.cursorCol];
  const step = ctrl?.sequencer?.steps?.[tracker.cursorRow];
  const caps = ctrl?.sequencer?.capabilities ?? {};
  const key = e.key.toLowerCase();

  if (mod && key === "z") {
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey) {
      if (!tracker.redo()) undoHistory.redo();
    } else {
      if (!tracker.undo()) undoHistory.undo();
    }
    return;
  }
  if (mod && key === "y") {
    e.preventDefault();
    e.stopPropagation();
    if (!tracker.redo()) undoHistory.redo();
    return;
  }
  if (mod && key === "c") {
    e.preventDefault();
    e.stopPropagation();
    tracker.copySelection();
    return;
  }
  if (mod && key === "v") {
    e.preventDefault();
    e.stopPropagation();
    tracker.pasteClipboard();
    return;
  }
  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    e.stopPropagation();
    tracker.transposeSelection(e.key === "ArrowUp" ? 1 : -1);
    return;
  }
  if (mod || e.altKey) return;
  if (e.key === " ") return;

  const move = (dc, dr) => {
    if (e.shiftKey && !tracker._selAnchor) tracker._selAnchor = { col: tracker.cursorCol, row: tracker.cursorRow };
    tracker.setCursor(tracker.cursorCol + dc, tracker.cursorRow + dr, { keepSelection: e.shiftKey });
  };

  if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); move(0, -1); return; }
  if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); move(0, 1); return; }
  if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); move(-1, 0); return; }
  if (e.key === "ArrowRight" || e.key === "Tab") {
    e.preventDefault();
    e.stopPropagation();
    const keep = e.shiftKey && e.key !== "Tab";
    tracker._selAnchor = keep ? (tracker._selAnchor ?? { col: tracker.cursorCol, row: tracker.cursorRow }) : null;
    tracker.setCursor(tracker.cursorCol + (e.shiftKey && e.key === "Tab" ? -1 : 1), tracker.cursorRow, { keepSelection: keep });
    return;
  }
  if (e.key === "Enter" || e.key === ".") {
    e.preventDefault();
    e.stopPropagation();
    tracker._withUndo("Toggle step", () => {
      ctrl.updateStep(tracker.cursorRow, { active: !step?.active });
    });
    if (tracker.editStep > 0) tracker.setCursor(tracker.cursorCol, tracker.cursorRow + tracker.editStep);
    return;
  }
  if (e.key === "Backspace" || e.key === "Delete") {
    e.preventDefault();
    e.stopPropagation();
    const { c0, c1, r0, r1 } = tracker._rect();
    tracker._withUndo("Clear steps", () => {
      for (let c = c0; c <= c1; c++) {
        for (let r = r0; r <= r1; r++) tracks[c]?.updateStep(r, { active: false });
      }
    });
    if (!tracker._selAnchor && tracker.editStep > 0) tracker.setCursor(tracker.cursorCol, tracker.cursorRow + tracker.editStep);
    return;
  }
  if (e.key === "[" || e.key === "]") {
    e.preventDefault();
    e.stopPropagation();
    tracker._transposeStep(ctrl, tracker.cursorRow, step, e.key === "]" ? 1 : -1);
    return;
  }
  if (key === "a" && caps.accent) {
    e.preventDefault(); e.stopPropagation();
    tracker._withUndo("Toggle accent", () => {
      ctrl.updateStep(tracker.cursorRow, { active: true, accent: !step?.accent });
    });
    return;
  }
  if (key === "r" && caps.ratchet) {
    e.preventDefault(); e.stopPropagation();
    tracker._withUndo("Cycle ratchet", () => {
      ctrl.updateStep(tracker.cursorRow, { active: true, ratchet: ((step?.ratchet ?? 1) % 3) + 1 });
    });
    return;
  }
  if (key === "p" && caps.probability) {
    e.preventDefault(); e.stopPropagation();
    tracker._withUndo("Cycle probability", () => {
      tracker._cycleProb(ctrl, tracker.cursorRow, step);
    });
    return;
  }
  if (caps.notes && (key in lowerPiano || key in upperPiano)) {
    e.preventDefault(); e.stopPropagation();
    const semi = key in lowerPiano ? lowerPiano[key] : upperPiano[key];
    tracker._enterPianoNote(ctrl, tracker.cursorRow, semi);
  }
}
