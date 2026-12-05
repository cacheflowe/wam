/**
 * UndoHistory — a small, headless undo / redo stack shared by knobs, faders and sequencers.
 *
 * Entries are plain `{ label, undo(), redo(), valid?() }` objects, so anything can participate (see
 * global/undo-recorder.js, which turns knob / slider / step gestures into entries). While an entry is being
 * applied `suspended` is true, so recorders ignore the events the undo itself causes.
 *
 * Emits `Events.UNDO_CHANGE` on `document` ({ canUndo, canRedo, action, label }) for buttons and the value HUD.
 */
import { Events } from "./events.js";

const LIMIT = 150;

function lastIndexMatching(arr, pred) {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

export class UndoHistory {
  constructor(limit = LIMIT) {
    this._limit = limit;
    this._undo = [];
    this._redo = [];
    this._beforeApply = [];
    this._pendingProviders = [];
    this._onClear = [];
    this.suspended = false;
  }

  _pending(scope = null) {
    const items = [];
    for (const fn of this._pendingProviders) {
      for (const item of fn() ?? []) {
        if (scope == null || item.scope === scope) items.push(item);
      }
    }
    return items;
  }

  get canUndo() {
    return this._undo.length > 0 || this._pending().length > 0;
  }

  get canRedo() {
    return this._redo.length > 0;
  }

  /** Label of the entry `undo()` would revert (for tooltips). */
  get nextUndoLabel() {
    return this._pending().at(-1)?.label ?? this._undo.at(-1)?.label ?? null;
  }

  get nextRedoLabel() {
    return this._redo.at(-1)?.label ?? null;
  }

  canUndoFor(scope) {
    return this._undo.some((e) => e.scope === scope) || this._pending(scope).length > 0;
  }

  canRedoFor(scope) {
    return this._redo.some((e) => e.scope === scope);
  }

  nextUndoLabelFor(scope) {
    const pending = this._pending(scope);
    if (pending.length) return pending.at(-1)?.label ?? null;
    const idx = lastIndexMatching(this._undo, (e) => e.scope === scope);
    return idx >= 0 ? this._undo[idx]?.label ?? null : null;
  }

  nextRedoLabelFor(scope) {
    const idx = lastIndexMatching(this._redo, (e) => e.scope === scope);
    return idx >= 0 ? this._redo[idx]?.label ?? null : null;
  }

  /** Register a hook that runs before every undo/redo (recorders flush their open gestures into the stack). */
  onBeforeApply(fn) {
    this._beforeApply.push(fn);
    return () => {
      this._beforeApply = this._beforeApply.filter((f) => f !== fn);
    };
  }

  /** Register a provider returning open/unflushed gesture descriptors `{ label, scope }`. */
  onPending(fn) {
    this._pendingProviders.push(fn);
    return () => {
      this._pendingProviders = this._pendingProviders.filter((f) => f !== fn);
    };
  }

  /** Register a hook that runs when `clear()` discards history. */
  onClear(fn) {
    this._onClear.push(fn);
    return () => {
      this._onClear = this._onClear.filter((f) => f !== fn);
    };
  }

  /** Notify listeners (buttons, HUD) that availability or labels changed (e.g. an open gesture began). */
  notifyState() {
    this._announce(null, null);
  }

  /** True when `entry` is the next one `undo()` (or `undo({ scope })`) would revert. */
  isTop(entry, scope = null) {
    if (!entry) return false;
    if (scope == null) return this._undo.at(-1) === entry;
    const idx = lastIndexMatching(this._undo, (e) => e.scope === scope);
    return idx >= 0 && this._undo[idx] === entry;
  }

  push(entry) {
    if (this.suspended || !entry?.undo || !entry?.redo) return;
    this._undo.push(entry);
    if (this._undo.length > this._limit) this._undo.shift();
    this._redo = [];
    this._announce(null, entry.label);
  }

  undo(opts = null) {
    return this._apply("undo", opts?.scope ?? null);
  }

  redo(opts = null) {
    return this._apply("redo", opts?.scope ?? null);
  }

  clear() {
    for (const hook of this._onClear) hook();
    this._undo = [];
    this._redo = [];
    this._announce(null, null);
  }

  _apply(action, scope = null) {
    // Hooks first: flushing an open gesture pushes onto the stack (and resets redo), so read the stacks after.
    for (const hook of this._beforeApply) hook();
    const from = action === "undo" ? this._undo : this._redo;
    const to = action === "undo" ? this._redo : this._undo;
    while (from.length) {
      const idx = scope == null ? from.length - 1 : lastIndexMatching(from, (e) => e.scope === scope);
      if (idx < 0) break;
      const [entry] = from.splice(idx, 1);
      if (entry.valid && !entry.valid(action)) continue; // its target went away or changed underneath it
      this.suspended = true;
      try {
        if (action === "undo") entry.undo();
        else entry.redo();
      } finally {
        this.suspended = false;
      }
      to.push(entry);
      this._announce(action, entry.label);
      return entry.label ?? true;
    }
    this._announce(null, null);
    return null;
  }

  _announce(action, label) {
    if (typeof document === "undefined") return;
    document.dispatchEvent(
      new CustomEvent(Events.UNDO_CHANGE, {
        detail: { canUndo: this.canUndo, canRedo: this.canRedo, action, label, nextUndo: this.nextUndoLabel, nextRedo: this.nextRedoLabel },
      }),
    );
  }
}

/** App-wide history (tests construct their own). */
export const undoHistory = new UndoHistory();
