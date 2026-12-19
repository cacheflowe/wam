/**
 * User presets store — every instrument's saved presets, one map per
 * instrument class: `{ PresetName: params }` (plan:
 * docs/exec-plans/completed/indexeddb-storage.md, step 4).
 *
 * - Kept in memory, so reads and writes stay synchronous for the preset panel
 *   and curator: `get(cls)` returns a copy, `set(cls, map)` replaces it.
 * - Persisted to the `presets` store of the wam IndexedDB in the background
 *   (key: class name). Loading starts on first use; a "change" event fires
 *   when it finishes (detail.cls null = every class), so panels re-list.
 * - Presets saved in localStorage (`wam-user-presets-<Class>`, before
 *   IndexedDB) are merged in on load and then removed.
 * - Other tabs hear about changes over BroadcastChannel("wam-storage")
 *   (IndexedDB has no `storage` event) and fire "change" too.
 * - Without IndexedDB (or if it won't open) it reads and writes localStorage
 *   directly, as before.
 */
import { getWamDB } from "./wam-db.js";

export const USER_PRESET_KEY_PREFIX = "wam-user-presets-";
export const STORAGE_CHANNEL = "wam-storage";

const isMap = (v) => !!v && typeof v === "object" && !Array.isArray(v);

export class UserPresetStore extends EventTarget {
  /**
   * @param {object} [o]
   * @param {(() => Promise<import("./wam-db.js").WamDB>) | null} [o.getDB] null: localStorage only
   * @param {Storage} [o.storage]
   * @param {typeof BroadcastChannel | null} [o.Channel]
   */
  constructor({ getDB = null, storage = globalThis.localStorage, Channel = globalThis.BroadcastChannel ?? null } = {}) {
    super();
    this._getDB = getDB;
    this._ls = storage;
    this._cache = new Map(); // class → map (IndexedDB mode)
    this._dirty = new Set(); // classes written before loading finished: keep them
    this._loaded = false;
    this._loading = null;
    this._channel = null;
    if (getDB && Channel) {
      try {
        this._channel = new Channel(STORAGE_CHANNEL);
        this._channel.onmessage = (e) => this._onMessage(e.data);
      } catch {}
    }
  }

  get _idb() {
    return !!this._getDB;
  }

  /** Load from IndexedDB (once), merging and removing old localStorage presets. */
  ready() {
    if (!this._idb) return Promise.resolve();
    this._loading ??= this._load().catch((err) => {
      console.warn("[WAM presets] IndexedDB unavailable; user presets stay in localStorage:", err);
      // Keep anything saved meanwhile.
      for (const cls of this._dirty) this._writeLocal(cls, this._cache.get(cls) ?? {});
      this._getDB = null;
      this._cache.clear();
      this._dirty.clear();
      this._loaded = true;
      this._emit(null);
    });
    return this._loading;
  }

  async _load() {
    const db = await this._getDB();
    const stored = new Map(await db.entries("presets"));
    // Fold in presets from localStorage (before IndexedDB, or from an old open tab).
    const moved = [];
    for (const key of this._localKeys()) {
      const cls = key.slice(USER_PRESET_KEY_PREFIX.length);
      const local = this._readLocal(cls);
      if (cls && Object.keys(local).length) {
        const merged = { ...(stored.get(cls) ?? {}), ...local };
        await db.put("presets", cls, merged);
        stored.set(cls, merged);
      }
      moved.push(key);
    }
    for (const key of moved) {
      try {
        this._ls.removeItem(key);
      } catch {}
    }
    for (const [cls, map] of stored) if (!this._dirty.has(cls) && isMap(map)) this._cache.set(cls, map);
    this._dirty.clear();
    this._loaded = true;
    this._emit(null);
  }

  _localKeys() {
    const out = [];
    for (let i = 0; i < (this._ls?.length ?? 0); i++) {
      const key = this._ls.key(i);
      if (key?.startsWith(USER_PRESET_KEY_PREFIX)) out.push(key);
    }
    return out;
  }

  _readLocal(cls) {
    try {
      const v = JSON.parse(this._ls?.getItem(USER_PRESET_KEY_PREFIX + cls) || "{}");
      return isMap(v) ? v : {};
    } catch {
      return {};
    }
  }

  _writeLocal(cls, map) {
    const key = USER_PRESET_KEY_PREFIX + cls;
    if (Object.keys(map).length) this._ls?.setItem(key, JSON.stringify(map));
    else this._ls?.removeItem(key);
  }

  /**
   * One instrument class's presets (a copy: change it, then `set()`).
   * Before loading finishes this reads localStorage, so presets not yet
   * migrated still show.
   */
  get(cls) {
    if (!this._idb) return this._readLocal(cls);
    this.ready();
    const map = this._cache.get(cls) ?? (this._loaded ? null : this._readLocal(cls));
    return { ...(map ?? {}) };
  }

  /** Replace one class's presets. An empty map deletes them. */
  set(cls, map) {
    const next = isMap(map) ? { ...map } : {};
    if (!this._idb) {
      this._writeLocal(cls, next);
      this._emit(cls);
      return;
    }
    this.ready();
    if (!this._loaded) this._dirty.add(cls);
    if (Object.keys(next).length) this._cache.set(cls, next);
    else this._cache.delete(cls);
    this._persist(cls, next);
    try {
      this._channel?.postMessage({ type: "user-presets", cls, map: next });
    } catch {}
    this._emit(cls);
  }

  _persist(cls, map) {
    Promise.resolve()
      .then(() => this._getDB())
      .then((db) => (Object.keys(map).length ? db.put("presets", cls, map) : db.delete("presets", cls)))
      .catch((err) => {
        console.error("[WAM presets] Couldn't save user presets to IndexedDB; kept in localStorage instead:", err);
        try {
          this._writeLocal(cls, map); // folded back in on the next load
        } catch {}
      });
  }

  /** Every class with presets: `{ cls: map }`. */
  all() {
    const out = {};
    if (!this._idb) {
      for (const key of this._localKeys()) {
        const cls = key.slice(USER_PRESET_KEY_PREFIX.length);
        const map = this._readLocal(cls);
        if (cls && Object.keys(map).length) out[cls] = map;
      }
      return out;
    }
    this.ready();
    if (!this._loaded) {
      for (const key of this._localKeys()) {
        const cls = key.slice(USER_PRESET_KEY_PREFIX.length);
        const map = this._readLocal(cls);
        if (cls && Object.keys(map).length) out[cls] = map;
      }
    }
    for (const [cls, map] of this._cache) if (Object.keys(map).length) out[cls] = { ...map };
    return out;
  }

  _onMessage(msg) {
    if (msg?.type !== "user-presets" || typeof msg.cls !== "string") return;
    const map = isMap(msg.map) ? msg.map : {};
    if (Object.keys(map).length) this._cache.set(msg.cls, map);
    else this._cache.delete(msg.cls);
    this._emit(msg.cls);
  }

  _emit(cls) {
    this.dispatchEvent(new CustomEvent("change", { detail: { cls } }));
  }

  close() {
    this._channel?.close?.();
    this._channel = null;
  }
}

/** The page's shared store (IndexedDB when the browser has it). */
export const userPresets = new UserPresetStore({ getDB: globalThis.indexedDB ? () => getWamDB() : null });
