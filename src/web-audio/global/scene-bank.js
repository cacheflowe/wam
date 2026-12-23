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
/** A scene's default length in song mode (bars), and preset length choices. */
export const DEFAULT_SCENE_BARS = 4;
export const SCENE_LENGTH_BARS = Object.freeze([1, 2, 4, 8, 16, 32]);
export const MAX_BLOCK_BARS = 128;

const clampBars = (n) => Math.max(1, Math.min(MAX_BLOCK_BARS, Math.round(Number(n)) || 1));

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
    /** @type {{ id:string, name:string, bars:number, hold:boolean, cells:Object<string,object> }[]} */
    this.scenes = [];
    this.quantizeBars = quantizeBars;
    /** Id of the scene that launched most recently (null = none / free jam). */
    this.currentId = null;
    /** Scene that was current before the last launch (for "back"). */
    this.previousId = null;
    /** Pending launch: { id, tick } or null. */
    this.pending = null;
    this._listeners = new Set();
    /** Optional `(before, after) => void` called after every content edit (the app pushes undo entries). */
    this.onRecord = null;
    /** Song mode at the end: wrap to the first scene (true) or release at the end (false). */
    this.songLoop = true;
    /** Armed / playing song: `{ index, from, startTick, blockStartTick, endTick, advancing, ignoreHold? }` or null. */
    this.song = null;
    /** Live-performance recording: `{ log: [{ sceneId, tick }] }` or null. */
    this.recording = null;
    this._lastTick = 0;
    this._last = this.snapshot();
  }

  /** Full editable state (ids kept), for undo. */
  snapshot() {
    return {
      quantizeBars: this.quantizeBars,
      songLoop: this.songLoop,
      list: this.scenes.map((s) => ({
        id: s.id,
        name: s.name,
        bars: s.bars,
        hold: !!s.hold,
        cells: structuredClone(s.cells),
      })),
    };
  }

  /** Put a snapshot back (undo / redo). Keeps the current scene when it still exists. */
  restore(snap) {
    this.scenes = snap.list.map((s) => ({
      id: s.id,
      name: s.name,
      bars: s.bars ?? DEFAULT_SCENE_BARS,
      hold: !!s.hold,
      cells: structuredClone(s.cells),
    }));
    this.quantizeBars = snap.quantizeBars;
    this.songLoop = snap.songLoop ?? true;
    if (!this.scenes.length) this.song = null;
    else if (this.song && this.song.index >= this.scenes.length) this.song = null;
    if (this.currentId && !this.get(this.currentId)) this.currentId = null;
    if (this.previousId && !this.get(this.previousId)) this.previousId = null;
    if (this.pending && !this.get(this.pending.id)) this.pending = null;
    this._last = this.snapshot();
    this._changed("restore");
  }

  /** Subscribe to any change (scenes edited, queued, launched). Returns unsubscribe. */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
  _changed(reason) {
    if (reason === "edit") {
      const after = this.snapshot();
      if (JSON.stringify(after) !== JSON.stringify(this._last)) this.onRecord?.(this._last, after);
      this._last = after;
    } else if (reason === "load") {
      this._last = this.snapshot();
    }
    for (const fn of this._listeners) fn(reason);
  }

  get(id) {
    return this.scenes.find((s) => s.id === id) ?? null;
  }
  indexOf(id) {
    return this.scenes.findIndex((s) => s.id === id);
  }

  /** Add a scene (cells keyed by track instanceId). Returns it. */
  add({ name, bars, hold = false, cells = {} } = {}, index = this.scenes.length) {
    const at = Math.max(0, Math.min(index, this.scenes.length));
    const scene = {
      id: newId(),
      name: name || `Scene ${this.scenes.length + 1}`,
      bars: clampBars(bars ?? DEFAULT_SCENE_BARS),
      hold: !!hold,
      cells: {},
    };
    for (const [trackId, cell] of Object.entries(cells)) scene.cells[trackId] = normalizeCell(cell);
    this.scenes.splice(at, 0, scene);
    this._fixSongIndex(at, 1);
    this._changed("edit");
    return scene;
  }

  /** Duplicate a scene row right below it. */
  duplicate(id) {
    const i = this.indexOf(id);
    if (i < 0) return null;
    const src = this.scenes[i];
    return this.add({ name: src.name, bars: src.bars, hold: src.hold, cells: structuredClone(src.cells) }, i + 1);
  }

  remove(id) {
    const i = this.indexOf(id);
    if (i < 0) return false;
    this.scenes.splice(i, 1);
    if (!this.scenes.length) this.song = null;
    else this._fixSongIndex(i, -1);
    if (this.currentId === id) this.currentId = null;
    if (this.previousId === id) this.previousId = null;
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

  /** Move a scene to insertion slot `to` (`0..scenes.length`). */
  moveTo(id, to) {
    const i = this.indexOf(id);
    if (i < 0) return false;
    const playing = this.song?.index >= 0 ? this.scenes[this.song.index] : null;
    const [scene] = this.scenes.splice(i, 1);
    const at = Math.max(0, Math.min(to > i ? to - 1 : to, this.scenes.length));
    this.scenes.splice(at, 0, scene);
    if (playing) this.song.index = this.scenes.indexOf(playing);
    this._changed("edit");
    return true;
  }

  /** Move a scene by `delta` rows. */
  move(id, delta) {
    const i = this.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.scenes.length) return false;
    return this.moveTo(id, delta > 0 ? j + 1 : j);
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

  /** Replace every cell of a scene in one edit (recapture). */
  replaceCells(id, cells) {
    const scene = this.get(id);
    if (!scene) return;
    scene.cells = {};
    for (const [trackId, cell] of Object.entries(cells)) {
      const norm = normalizeCell(cell);
      if (!(norm.hold && !norm.params && !norm.fx)) scene.cells[trackId] = norm;
    }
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

  /** Mark a scene as launched (immediate launches, or after due()). Returns the scene. `tick` = launch tick (for recording). */
  launchNow(id, tick = null, { fromSong = false } = {}) {
    const scene = this.get(id);
    if (!scene) return null;
    if (!fromSong && this.song) this.song = null; // a hand launch takes over from the arrangement
    if (this.recording) this.recording.log.push({ sceneId: id, tick: tick ?? 0 });
    if (this.currentId && this.currentId !== id) this.previousId = this.currentId;
    this.currentId = id;
    if (this.pending?.id === id) this.pending = null;
    this._changed("launch");
    return scene;
  }

  /** Called once per clock tick: returns the scene to apply on this tick, or null. */
  due(tick) {
    if (!this.pending || tick < this.pending.tick) return null;
    return this.launchNow(this.pending.id, tick);
  }

  // ---- Song mode (plays down the scene list) ----

  /** Keep `song.index` pointing at the same scene after an insert (+1) / removal (-1) at `at`. */
  _fixSongIndex(at, delta) {
    const s = this.song;
    if (!s || s.index < 0) return;
    if (delta > 0 && at <= s.index) s.index += 1;
    else if (delta < 0) {
      if (at < s.index) s.index -= 1;
      else if (at === s.index) this.song = null;
    }
  }

  setSceneBars(id, bars) {
    const i = this.indexOf(id);
    if (i < 0) return;
    const scene = this.scenes[i];
    scene.bars = clampBars(bars);
    const s = this.song;
    if (s && s.index === i && !s.advancing && Number.isFinite(s.endTick)) {
      s.endTick = Math.max(this._lastTick + 1, s.blockStartTick + scene.bars * STEPS);
    }
    this._changed("edit");
  }

  setSceneHold(id, hold) {
    const i = this.indexOf(id);
    if (i < 0) return;
    const scene = this.scenes[i];
    scene.hold = !!hold;
    const s = this.song;
    if (s && s.index === i) {
      if (scene.hold) {
        s.endTick = Infinity;
        s.advancing = false;
      } else {
        const natural = s.blockStartTick + scene.bars * STEPS;
        s.endTick = natural > this._lastTick ? natural : nextLaunchTick(this._lastTick + 1, this.quantizeBars);
        s.advancing = false;
      }
    }
    this._changed("edit");
  }

  setSongLoop(on) {
    this.songLoop = !!on;
    this._changed("edit");
  }

  get totalBars() {
    return this.scenes.reduce((n, s) => n + s.bars, 0);
  }

  /**
   * Arm song mode: play down the scene list from `from`. While running it begins on the next
   * quantize boundary (`nextTick` = next tick the clock will emit); stopped (`null`) it begins at
   * tick 0 of the next Play. Returns false when there are no scenes. `ignoreHold` plays hold scenes
   * for their `bars` instead of waiting for Next (shared links); re-arming a song keeps it.
   */
  armSong(nextTick = null, from = 0, { bars, ignoreHold = !!this.song?.ignoreHold } = {}) {
    if (!this.scenes.length) return false;
    this.pending = null;
    this.song = {
      index: -1,
      from: Math.max(0, Math.min(from, this.scenes.length - 1)),
      startTick: nextTick == null ? 0 : nextLaunchTick(nextTick, bars ?? this.quantizeBars),
      blockStartTick: 0,
      endTick: 0,
      advancing: false,
      ...(ignoreHold ? { ignoreHold: true } : {}),
    };
    this._changed("song");
    return true;
  }

  /** Return to Free mode (stop following the song list; the current scene keeps playing). */
  disarmSong() {
    if (!this.song) return;
    this.song = null;
    this._changed("song");
  }

  /** "Next": end the playing scene at the next quantize boundary (hold scenes wait for this). */
  songNext(nextTick, { bars } = {}) {
    const s = this.song;
    if (!s || s.index < 0) return false;
    if (nextTick == null) {
      s.endTick = this._lastTick;
      s.advancing = true;
    } else {
      const at = nextLaunchTick(nextTick, bars ?? this.quantizeBars);
      s.endTick = Math.min(s.endTick, at);
      s.advancing = true;
    }
    this._changed("song");
    return true;
  }

  /** Called once per clock tick (after `due`): the scene the song launches on this tick, or null. */
  songTick(tick) {
    this._lastTick = tick;
    const s = this.song;
    if (!s) return null;
    if (s.index < 0) return tick >= s.startTick ? this._songGo(s.from, tick) : null;
    if (tick < s.endTick) return null;
    let next = s.index + 1;
    if (next >= this.scenes.length) {
      if (!this.songLoop) {
        this.song = null;
        this._changed("song");
        return null;
      }
      next = 0;
    }
    return this._songGo(next, tick);
  }

  _songGo(index, tick) {
    const scene = this.scenes[index];
    if (!scene) {
      this.song = null;
      return null;
    }
    Object.assign(this.song, {
      index,
      blockStartTick: tick,
      endTick: scene.hold && !this.song.ignoreHold ? Infinity : tick + scene.bars * STEPS,
      advancing: false,
    });
    this.pending = null;
    return this.launchNow(scene.id, tick, { fromSong: true });
  }

  get songHolding() {
    return !!(this.song && this.song.index >= 0 && !Number.isFinite(this.song.endTick));
  }

  get songAdvancing() {
    return !!(this.song && this.song.index >= 0 && this.song.advancing);
  }

  /** Bars left in the playing scene at `tick` (null when no song is playing or the scene holds). */
  songBarsLeft(tick) {
    const s = this.song;
    if (!s || s.index < 0 || !Number.isFinite(s.endTick)) return null;
    return Math.max(0, Math.ceil((s.endTick - tick) / STEPS));
  }

  /** Progress 0..1 through the playing timed scene (null when holding / stopped). */
  songProgress(tick) {
    const s = this.song;
    if (!s || s.index < 0 || !Number.isFinite(s.endTick)) return null;
    return Math.max(0, Math.min(1, (tick - s.blockStartTick) / Math.max(1, s.endTick - s.blockStartTick)));
  }

  // ---- Record a live performance into the scene list ----

  /** Start logging scene launches. `tick` = now (null when stopped); the current scene counts as the first entry. */
  startRecording(tick = null) {
    this.recording = { log: [] };
    if (this.currentId) this.recording.log.push({ sceneId: this.currentId, tick: tick ?? 0 });
    this._changed("rec");
  }

  /**
   * Stop logging and replace the scene list with what was performed: each launch becomes a scene row
   * with its bar duration (rounded to whole bars; the last runs to `endTick`).
   * @returns {number} scenes written
   */
  stopRecording(endTick = 0) {
    const rec = this.recording;
    this.recording = null;
    if (!rec) return 0;
    const log = rec.log;
    if (!log.length) {
      this._changed("rec");
      return 0;
    }
    const next = [];
    log.forEach((e, i) => {
      const src = this.get(e.sceneId);
      if (!src) return;
      const end = i + 1 < log.length ? log[i + 1].tick : Math.max(endTick, e.tick);
      next.push({
        id: newId(),
        name: src.name,
        bars: clampBars(Math.round((end - e.tick) / STEPS) || 1),
        hold: false,
        cells: structuredClone(src.cells),
      });
    });
    if (!next.length) {
      this._changed("rec");
      return 0;
    }
    this.scenes = next;
    this.currentId = next.at(-1).id;
    this.previousId = null;
    this.pending = null;
    this.song = null;
    this._changed("edit");
    this._changed("rec");
    return next.length;
  }

  /** Transport stopped: forget any pending launch (the current scene stays). */
  stop() {
    this.cancelPending();
    this._lastTick = 0;
    // An armed song restarts from its first scene on the next Play.
    if (this.song) this.song = { ...this.song, index: -1, from: 0, startTick: 0, blockStartTick: 0, endTick: 0, advancing: false };
  }

  /** Leave scene / song mode and return to free jam (clears current scene, pending launch, and song). */
  exit() {
    const had = !!(this.currentId || this.pending || this.song);
    this.currentId = null;
    this.pending = null;
    this.song = null;
    if (had) this._changed("exit");
    return had;
  }

  /** Song JSON (`state.scenes`); null when there are no scenes so old-style songs stay unchanged. */
  toJSON() {
    if (!this.scenes.length) return null;
    return {
      ...(this.quantizeBars !== DEFAULT_SCENE_QUANTIZE ? { quantizeBars: this.quantizeBars } : {}),
      list: this.scenes.map((s) => ({
        name: s.name,
        ...(s.bars !== DEFAULT_SCENE_BARS ? { bars: s.bars } : {}),
        ...(s.hold ? { hold: true } : {}),
        cells: structuredClone(s.cells),
      })),
      ...(this.songLoop ? {} : { songLoop: false }),
    };
  }

  /**
   * Load from song JSON. `remapId(oldInstanceId)` → new instanceId (null drops the cell).
   * Missing / invalid input clears the bank.
   */
  fromJSON(obj, remapId = (id) => id) {
    this.scenes = [];
    this.currentId = null;
    this.previousId = null;
    this.pending = null;
    this.song = null;
    this.recording = null;
    this._lastTick = 0;
    this.songLoop = obj?.songLoop !== false;
    this.quantizeBars = SCENE_QUANTIZE_BARS.includes(obj?.quantizeBars) ? obj.quantizeBars : DEFAULT_SCENE_QUANTIZE;
    for (const s of obj?.list ?? []) {
      const cells = {};
      for (const [oldId, cell] of Object.entries(s?.cells ?? {})) {
        const id = remapId(oldId);
        if (id != null) cells[id] = normalizeCell(cell);
      }
      this.scenes.push({
        id: newId(),
        name: s?.name || `Scene ${this.scenes.length + 1}`,
        bars: clampBars(s?.bars ?? DEFAULT_SCENE_BARS),
        hold: !!s?.hold,
        cells,
      });
    }
    this._changed("load");
  }
}
