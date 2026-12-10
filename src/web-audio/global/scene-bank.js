/**
 * Scene bank — headless scenes for performing and (later) arranging songs.
 *
 * A scene is one row across every track: for each track (keyed by the
 * playground's `instanceId`) a cell says what that track does in that section.
 *
 *   { chain:[0,0,1] }   play that chain from its top (pattern indices, 0 = A)
 *   { silent:true }     sit out: no new triggers; ringing notes / FX tails finish
 *   { hold:true }       keep doing whatever it's doing now (also: missing cell)
 *
 * Any cell may also carry a sound snapshot — `params` (instrument params, no
 * volume) and `fx` (insert FX, no sidechain source). Launching the scene
 * re-applies it, so knob tweaks made during a scene reset at the next one.
 * Live mute / solo / volume / pan are never part of a scene.
 *
 * Launches are quantized to the global bar grid (`quantizeBars`, default 4 =
 * one phrase, which also lines up with the longest 64-step pattern). While the
 * transport is stopped a launch applies immediately.
 *
 * No DOM and no audio: the app calls `queue()` from the UI / hardware and
 * `due(tick)` from its clock handler, then applies the returned scene's cells
 * (PatternTrack.applySceneCell + the Controls' sound restore).
 */
import { STEPS } from "./pattern-track.js";

/** Launch quantize choices, in bars. */
export const SCENE_QUANTIZE_BARS = Object.freeze([1, 2, 4, 8]);
export const DEFAULT_SCENE_QUANTIZE = 4;

/** First tick at or after `fromTick` that sits on a `bars`-bar boundary of the global grid. */
export function nextLaunchTick(fromTick, bars = DEFAULT_SCENE_QUANTIZE) {
  const q = Math.max(1, bars | 0) * STEPS;
  const t = Math.max(0, Math.ceil(fromTick));
  return Math.ceil(t / q) * q;
}

/** Normalize a stored cell: unknown / empty → hold. Keeps params / fx snapshots. */
export function normalizeCell(cell) {
  if (!cell || typeof cell !== "object") return { hold: true };
  const out = {};
  if (cell.silent) out.silent = true;
  else if (Array.isArray(cell.chain) && cell.chain.length) out.chain = cell.chain.map((i) => Math.max(0, i | 0));
  else out.hold = true;
  if (cell.params && typeof cell.params === "object" && Object.keys(cell.params).length) out.params = { ...cell.params };
  if (cell.fx && typeof cell.fx === "object" && Object.keys(cell.fx).length) out.fx = { ...cell.fx };
  return out;
}

/** Cell kind for display / cycling: "chain" | "silent" | "hold". */
export function cellKind(cell) {
  if (!cell || cell.hold) return "hold";
  if (cell.silent) return "silent";
  return cell.chain?.length ? "chain" : "hold";
}

let _idSeq = 0;
const newId = () => `sc${Date.now().toString(36)}${(_idSeq++).toString(36)}`;

export class SceneBank {
  constructor({ quantizeBars = DEFAULT_SCENE_QUANTIZE } = {}) {
    /** @type {{ id:string, name:string, cells:Object<string,object> }[]} */
    this.scenes = [];
    this.quantizeBars = quantizeBars;
    /** Id of the scene that launched most recently (null = none / free jam). */
    this.currentId = null;
    /** Pending launch: { id, tick } or null. */
    this.pending = null;
    this._listeners = new Set();
  }

  /** Subscribe to any change (scenes edited, queued, launched). Returns unsubscribe. */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
  _changed(reason) {
    for (const fn of this._listeners) fn(reason);
  }

  get(id) {
    return this.scenes.find((s) => s.id === id) ?? null;
  }
  indexOf(id) {
    return this.scenes.findIndex((s) => s.id === id);
  }

  /** Add a scene (cells keyed by track instanceId). Returns it. */
  add({ name, cells = {} } = {}, index = this.scenes.length) {
    const scene = { id: newId(), name: name || `Scene ${this.scenes.length + 1}`, cells: {} };
    for (const [trackId, cell] of Object.entries(cells)) scene.cells[trackId] = normalizeCell(cell);
    this.scenes.splice(Math.max(0, Math.min(index, this.scenes.length)), 0, scene);
    this._changed("edit");
    return scene;
  }

  remove(id) {
    const i = this.indexOf(id);
    if (i < 0) return false;
    this.scenes.splice(i, 1);
    if (this.currentId === id) this.currentId = null;
    if (this.pending?.id === id) this.pending = null;
    this._changed("edit");
    return true;
  }

  rename(id, name) {
    const scene = this.get(id);
    if (!scene || !name) return;
    scene.name = String(name);
    this._changed("edit");
  }

  /** Move a scene by `delta` rows. */
  move(id, delta) {
    const i = this.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.scenes.length) return false;
    const [scene] = this.scenes.splice(i, 1);
    this.scenes.splice(j, 0, scene);
    this._changed("edit");
    return true;
  }

  /** Replace one cell (null / hold with no snapshot removes it). */
  setCell(id, trackId, cell) {
    const scene = this.get(id);
    if (!scene) return;
    const norm = normalizeCell(cell);
    if (norm.hold && !norm.params && !norm.fx) delete scene.cells[trackId];
    else scene.cells[trackId] = norm;
    this._changed("edit");
  }

  /** Drop a track from every scene (track removed from the song). */
  forgetTrack(trackId) {
    let hit = false;
    for (const s of this.scenes) {
      if (trackId in s.cells) {
        delete s.cells[trackId];
        hit = true;
      }
    }
    if (hit) this._changed("edit");
  }

  setQuantize(bars) {
    const b = Number(bars);
    if (!SCENE_QUANTIZE_BARS.includes(b)) return;
    this.quantizeBars = b;
    this._changed("edit");
  }

  /**
   * Queue a scene. `nextTick` is the next tick the clock will emit, or null when
   * stopped (→ returns "now": the caller applies it immediately via `launchNow`).
   * @param {string} id
   * @param {number|null} nextTick
   * @param {{ bars?:number }} [opts]  override quantize (e.g. 1 = next bar)
   * @returns {"now"|"queued"|null}
   */
  queue(id, nextTick, { bars } = {}) {
    if (!this.get(id)) return null;
    if (nextTick == null) return "now";
    this.pending = { id, tick: nextLaunchTick(nextTick, bars ?? this.quantizeBars) };
    this._changed("queue");
    return "queued";
  }

  cancelPending() {
    if (!this.pending) return;
    this.pending = null;
    this._changed("queue");
  }

  /** Mark a scene as launched (immediate launches, or after due()). Returns the scene. */
  launchNow(id) {
    const scene = this.get(id);
    if (!scene) return null;
    this.currentId = id;
    if (this.pending?.id === id) this.pending = null;
    this._changed("launch");
    return scene;
  }

  /** Called once per clock tick: returns the scene to apply on this tick, or null. */
  due(tick) {
    if (!this.pending || tick < this.pending.tick) return null;
    return this.launchNow(this.pending.id);
  }

  /** Transport stopped: forget any pending launch (the current scene stays). */
  stop() {
    this.cancelPending();
  }

  /** Song JSON (`state.scenes`); null when there are no scenes so old-style songs stay unchanged. */
  toJSON() {
    if (!this.scenes.length) return null;
    return {
      ...(this.quantizeBars !== DEFAULT_SCENE_QUANTIZE ? { quantizeBars: this.quantizeBars } : {}),
      list: this.scenes.map((s) => ({ name: s.name, cells: structuredClone(s.cells) })),
    };
  }

  /**
   * Load from song JSON. `remapId(oldInstanceId)` → new instanceId (null drops the cell).
   * Missing / invalid input clears the bank.
   */
  fromJSON(obj, remapId = (id) => id) {
    this.scenes = [];
    this.currentId = null;
    this.pending = null;
    this.quantizeBars = SCENE_QUANTIZE_BARS.includes(obj?.quantizeBars) ? obj.quantizeBars : DEFAULT_SCENE_QUANTIZE;
    for (const s of obj?.list ?? []) {
      const cells = {};
      for (const [oldId, cell] of Object.entries(s?.cells ?? {})) {
        const id = remapId(oldId);
        if (id != null) cells[id] = normalizeCell(cell);
      }
      this.scenes.push({ id: newId(), name: s?.name || `Scene ${this.scenes.length + 1}`, cells });
    }
    this._changed("load");
  }
}
