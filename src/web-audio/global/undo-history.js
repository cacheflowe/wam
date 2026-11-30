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

export class UndoHistory {
  constructor(limit = LIMIT) {
    this._limit = limit;
    this._undo = [];
    this._redo = [];
    this._beforeApply = [];
    this.suspended = false;
  }

  get canUndo() {
    return this._undo.length > 0;
  }

  get canRedo() {
    return this._redo.length > 0;
  }

  /** Label of the entry `undo()` would revert (for tooltips). */
  get nextUndoLabel() {
    return this._undo.at(-1)?.label ?? null;
  }

  get nextRedoLabel() {
    return this._redo.at(-1)?.label ?? null;
  }

  /** Register a hook that runs before every undo/redo (recorders flush their open gestures into the stack). */
  onBeforeApply(fn) {
    this._beforeApply.push(fn);
    return () => {
      this._beforeApply = this._beforeApply.filter((f) => f !== fn);
    };
  }

  /** True when `entry` is the next one `undo()` would revert. */
  isTop(entry) {
    return !!entry && this._undo.at(-1) === entry;
  }

  push(entry) {
    if (this.suspended || !entry?.undo || !entry?.redo) return;
    this._undo.push(entry);
    if (this._undo.length > this._limit) this._undo.shift();
    this._redo = [];
    this._announce(null, entry.label);
  }

  undo() {
    return this._apply("undo");
  }

  redo() {
    return this._apply("redo");
  }

  clear() {
    this._undo = [];
    this._redo = [];
    this._announce(null, null);
  }

  _apply(action) {
    // Hooks first: flushing an open gesture pushes onto the stack (and resets redo), so read the stacks after.
    for (const hook of this._beforeApply) hook();
    const from = action === "undo" ? this._undo : this._redo;
    const to = action === "undo" ? this._redo : this._undo;
    while (from.length) {
      const entry = from.pop();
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
