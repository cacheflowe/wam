/**
 * Playground autosave — keeps unsaved work safe across reloads.
 *
 * - PER-TAB saves: each tab writes `<prefix>:tab:<tabId>`; the tab id lives in
 *   sessionStorage, which survives a refresh. A refresh restores THAT tab's
 *   work, so another open tab (e.g. one receiving the same MIDI or sync
 *   messages) can never overwrite it. A new tab starts from the newest save.
 * - Flushes immediately when the page is hidden/unloaded (pagehide,
 *   visibilitychange) — no lost edits inside the debounce window.
 * - Never fails silently: serialization/storage errors are logged and
 *   reported via onStatus. On a full store, prunes old tab saves and retries.
 * - backup(): copy of the state about to be loaded, so a failed load can't
 *   destroy it.
 * - recent(): recent autosaves from any tab, for a "Recover" list.
 *
 * - Embedded media (big `data:` URLs) is kept out of the save when a media
 *   store is given: it's stored once in IndexedDB and the save holds a
 *   `wam-media:<hash>` reference (global/storage/media-store.js). States read
 *   back from here may contain references; the playground inlines them in
 *   _applyState. afterStartup() sweeps media no save references any more.
 *
 * - Storage: with `db` (the wam IndexedDB), saves live in its `autosave` store
 *   and an in-memory copy keeps reads (load / recent / loadBackup) synchronous;
 *   call `await ready()` before reading. Writes go to IndexedDB in the
 *   background. When the page hides or closes (flush), a synchronous
 *   localStorage copy is written too, since an async write may not finish as
 *   the tab closes. ready() / refresh() merge those copies back (newest
 *   `savedAt` wins) and remove them, which also migrates saves from before
 *   IndexedDB. Without `db`, or if IndexedDB won't open, everything stays in
 *   localStorage as before.
 *
 * Migrates the legacy single-key save (`wam_playground_settings`) on first load.
 */

import { collectMediaRefs, hasExternalizable } from "../web-audio/global/storage/media-store.js";

const LEGACY_KEY = "wam_playground_settings";
const KEEP_TABS = 6;

function makeId() {
  return Math.random().toString(36).slice(2, 10);
}

export class PlaygroundAutosave {
  /**
   * @param {object} o
   * @param {() => object} o.getState
   * @param {string} [o.prefix]
   * @param {number} [o.debounceMs]
   * @param {(status: {ok: boolean, savedAt?: number, error?: string}) => void} [o.onStatus]
   * @param {Storage} [o.storage]          localStorage (injectable for tests)
   * @param {Storage} [o.session]          sessionStorage
   * @param {EventTarget} [o.win]          window (pagehide/visibilitychange)
   * @param {import("../web-audio/global/storage/media-store.js").MediaStore} [o.media] keeps embedded media out of the save
   * @param {() => Promise<import("../web-audio/global/storage/wam-db.js").WamDB>} [o.db] IndexedDB (else localStorage only)
   * @param {() => Promise<Iterable<string>>} [o.otherMediaRefs] media hashes referenced outside the autosave (saved songs);
   *   the sweep keeps them. If it fails, nothing is swept.
   */
  constructor({ getState, prefix = "wam_playground", debounceMs = 400, onStatus = () => {}, storage = globalThis.localStorage, session = globalThis.sessionStorage, win = globalThis.window, media = null, db = null, otherMediaRefs = null } = {}) {
    this._otherMediaRefs = otherMediaRefs;
    this._media = media;
    this._getDB = db;
    this._mirror = new Map(); // IndexedDB mode: key → record, kept in step with the autosave store
    this._readyPromise = null;
    this._waitingMedia = false;
    this._getState = getState;
    this._prefix = prefix;
    this._debounceMs = debounceMs;
    this._onStatus = onStatus;
    this._ls = storage;
    this._ss = session;
    this._timer = null;
    this._pending = false;
    this.suspended = false; // true while a state is being applied — edits during load aren't saved
    this.tabId = this._initTabId();
    this._flush = () => this.flush();
    this._onVis = () => {
      if (globalThis.document?.visibilityState === "hidden") this.flush();
    };
    win?.addEventListener?.("pagehide", this._flush);
    win?.addEventListener?.("beforeunload", this._flush);
    globalThis.document?.addEventListener?.("visibilitychange", this._onVis);
  }

  _initTabId() {
    const key = `${this._prefix}:tabId`;
    try {
      let id = this._ss?.getItem(key);
      if (!id) {
        id = makeId();
        this._ss?.setItem(key, id);
      }
      return id;
    } catch {
      return makeId();
    }
  }

  get _key() {
    return `${this._prefix}:tab:${this.tabId}`;
  }

  /** Request a save (debounced). */
  schedule() {
    if (this.suspended) return;
    this._pending = true;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.save(), this._debounceMs);
  }

  /** Save now if a save is pending (page hiding / closing: doesn't wait for media to be stored). */
  flush() {
    if (this._pending) this.save({ final: true });
  }

  /**
   * Serialize + write now. Returns true on success (or when the write is
   * deferred until new embedded media is stored, which keeps it out of this save).
   * @param {{ final?: boolean }} [o] final: write now, with any not-yet-stored media inline
   */
  save({ final = false } = {}) {
    clearTimeout(this._timer);
    this._pending = false;
    let json;
    let refs = [];
    try {
      let state = this._getState();
      if (this._media) {
        const out = this._media.externalize(state);
        if (out.pending && !final) {
          this._pending = true;
          if (!this._waitingMedia) {
            this._waitingMedia = true;
            out.pending.finally(() => {
              this._waitingMedia = false;
              if (this._pending && !this.suspended) this.save();
            });
          }
          return true;
        }
        state = out.state;
        refs = out.refs;
      }
      json = JSON.stringify({ savedAt: Date.now(), tabId: this.tabId, state });
    } catch (err) {
      return this._fail("Couldn't serialize the song", err);
    }
    const ok = this._idb ? this._writeIdb(this._key, json, final) : this._write(json);
    if (ok && refs.length && this._media?.ensure) {
      this._media
        .ensure(refs)
        .then((again) => again && this.schedule())
        .catch(() => {});
    }
    return ok;
  }

  /** True while saves go to IndexedDB. */
  get _idb() {
    return !!this._getDB;
  }

  /**
   * IndexedDB mode: update the in-memory copy now, write to IndexedDB in the
   * background, and (at page close, or if IndexedDB fails) a localStorage copy.
   */
  _writeIdb(key, json, final) {
    const rec = JSON.parse(json);
    this._mirror.set(key, rec);
    if (final) this._writeLocalCopy(key, json);
    this._dbPut(key, rec).then(
      () => {
        if (this._mirror.get(key) === rec) this._onStatus({ ok: true, savedAt: rec.savedAt });
      },
      (err) => {
        this._fail("Couldn't write to browser storage", err);
        if (!final) this._writeLocalCopy(key, json);
      },
    );
    return true;
  }

  _writeLocalCopy(key, json) {
    try {
      this._ls?.setItem(key, json);
    } catch (err) {
      console.warn("[WAM autosave] localStorage copy failed (the IndexedDB save still runs):", err);
    }
  }

  async _dbPut(key, rec) {
    const db = await this._getDB();
    await db.put("autosave", key, rec);
  }

  _dbDelete(key) {
    Promise.resolve()
      .then(() => this._getDB())
      .then((db) => db.delete("autosave", key))
      .catch((err) => console.warn("[WAM autosave] delete failed:", err));
  }

  /** Our keys in localStorage: tab saves, the backup, the legacy single key. */
  _localKeys() {
    const tabPrefix = `${this._prefix}:tab:`;
    const out = [];
    for (let i = 0; i < (this._ls?.length ?? 0); i++) {
      const key = this._ls.key(i);
      if (key?.startsWith(tabPrefix) || key === this._backupKey || key === LEGACY_KEY) out.push(key);
    }
    return out;
  }

  get _backupKey() {
    return `${this._prefix}:backup`;
  }

  get _legacyKey() {
    return `${this._prefix}:legacy`;
  }

  /**
   * Load the autosave store into memory and fold in localStorage copies
   * (close-time copies, or saves from before IndexedDB), newest wins. Safe to
   * call more than once (resolves once). Falls back to localStorage-only if
   * IndexedDB won't open.
   */
  ready() {
    if (!this._idb) return Promise.resolve();
    this._readyPromise ??= this._sync().catch((err) => {
      console.warn("[WAM autosave] IndexedDB unavailable; autosave stays in localStorage:", err);
      // Keep anything saved since startup.
      for (const [key, rec] of this._mirror) this._writeLocalCopy(key, JSON.stringify(rec));
      this._getDB = null;
      this._mirror.clear();
    });
    return this._readyPromise;
  }

  /** Re-read the store (other tabs write to it too), e.g. before listing saves to recover. */
  async refresh() {
    if (!this._idb) return;
    await this.ready();
    if (this._idb) await this._sync().catch((err) => console.warn("[WAM autosave] refresh failed:", err));
  }

  async _sync() {
    const db = await this._getDB();
    const stored = new Map(await db.entries("autosave"));
    // Fold in localStorage copies.
    const moved = [];
    for (const key of this._localKeys()) {
      let rec;
      try {
        const raw = JSON.parse(this._ls.getItem(key));
        rec = key === LEGACY_KEY ? (raw ? { savedAt: 0, state: raw } : null) : raw;
      } catch {
        rec = null;
      }
      const target = key === LEGACY_KEY ? this._legacyKey : key;
      if (rec?.state && !((stored.get(target)?.savedAt ?? -1) >= (rec.savedAt ?? 0))) {
        await db.put("autosave", target, rec);
        stored.set(target, rec);
      }
      moved.push(key);
    }
    // Media written inline at page close (before it was stored) goes out of line now.
    if (this._media?.externalizeAll) {
      for (const [key, rec] of stored) {
        if (!rec?.state || !hasExternalizable(rec.state)) continue;
        const slim = { ...rec, state: await this._media.externalizeAll(rec.state) };
        // Another tab may have saved over it meanwhile: only replace the same save.
        if ((await db.get("autosave", key))?.savedAt !== rec.savedAt) continue;
        await db.put("autosave", key, slim);
        stored.set(key, slim);
      }
    }
    for (const key of moved) {
      try {
        this._ls.removeItem(key);
      } catch {}
    }
    // Rebuild the in-memory copy from the store, keeping anything newer saved meanwhile in this tab.
    const own = this._mirror.get(this._key);
    this._mirror = stored;
    if (own && (stored.get(this._key)?.savedAt ?? -1) < own.savedAt) {
      this._mirror.set(this._key, own);
      await db.put("autosave", this._key, own);
    }
  }

  /** One record by key ({ savedAt, state, ... }), from IndexedDB's in-memory copy or localStorage. */
  _getRec(key) {
    if (this._idb) return this._mirror.get(key) ?? null;
    try {
      return JSON.parse(this._ls.getItem(key) ?? "null");
    } catch {
      return null;
    }
  }

  _delRec(key) {
    if (this._idb) {
      this._mirror.delete(key);
      this._dbDelete(key);
    }
    try {
      this._ls?.removeItem(key);
    } catch {}
  }

  _write(json) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        this._ls.setItem(this._key, json);
        this._onStatus({ ok: true, savedAt: Date.now() });
        return true;
      } catch (err) {
        if (this._isQuota(err) && attempt === 0) {
          this._prune(1); // make room: drop all but the newest other-tab save, then retry
          continue;
        }
        if (this._isQuota(err) && attempt === 1) {
          this._prune(0); // drop all other-tab saves + startup backup if embedded audio is large
          try {
            this._ls.removeItem(this._backupKey);
          } catch {}
          continue;
        }
        return this._fail("Couldn't write to browser storage", err);
      }
    }
    return false;
  }

  _isQuota(err) {
    return err?.name === "QuotaExceededError" || err?.code === 22 || /quota/i.test(err?.message ?? "");
  }

  _fail(what, err) {
    console.error(`[WAM autosave] ${what}:`, err);
    this._onStatus({ ok: false, error: `${what}: ${err?.message ?? err}` });
    return false;
  }

  /** All tab saves, newest first: [{ key, tabId, savedAt, state }]. Skips unreadable entries. */
  _all() {
    const out = [];
    const prefix = `${this._prefix}:tab:`;
    if (this._idb) {
      for (const [key, rec] of this._mirror) {
        if (key.startsWith(prefix) && rec?.state) out.push({ key, tabId: rec.tabId ?? key.slice(prefix.length), savedAt: rec.savedAt ?? 0, state: rec.state });
      }
      return out.sort((a, b) => b.savedAt - a.savedAt);
    }
    for (let i = 0; i < (this._ls?.length ?? 0); i++) {
      const key = this._ls.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const rec = JSON.parse(this._ls.getItem(key));
        if (rec?.state) out.push({ key, tabId: rec.tabId ?? key.slice(prefix.length), savedAt: rec.savedAt ?? 0, state: rec.state });
      } catch {}
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  }

  /** Keep this tab's save plus the newest `keep` others. */
  _prune(keep = KEEP_TABS) {
    const others = this._all().filter((r) => r.tabId !== this.tabId);
    for (const r of others.slice(keep)) this._delRec(r.key);
  }

  /**
   * State to restore on startup: this tab's own save (refresh), else the
   * newest save from any tab (new tab), else the legacy single-key save.
   * @returns {{ state: object, source: "tab"|"newest"|"legacy" } | null}
   */
  load() {
    const all = this._all();
    const own = all.find((r) => r.tabId === this.tabId);
    if (own) return { state: own.state, source: "tab" };
    if (all.length) return { state: all[0].state, source: "newest" };
    if (this._idb) {
      const legacy = this._mirror.get(this._legacyKey);
      return legacy?.state ? { state: legacy.state, source: "legacy" } : null;
    }
    try {
      const raw = this._ls.getItem(LEGACY_KEY);
      if (raw) return { state: JSON.parse(raw), source: "legacy" };
    } catch {}
    return null;
  }

  /** Recent autosaves (any tab), newest first, for a recovery list. */
  recent(limit = KEEP_TABS) {
    return this._all()
      .slice(0, limit)
      .map(({ tabId, savedAt, state }) => ({
        tabId,
        savedAt,
        thisTab: tabId === this.tabId,
        instruments: state.instruments?.length ?? 0,
        songName: state.songName ?? null,
        state,
      }));
  }

  /** Keep a copy of a state we're about to load, so a failed load can't lose it. */
  backup(state, label = "before-load") {
    try {
      if (this._media) state = this._media.externalize(state).state;
      const json = JSON.stringify({ savedAt: Date.now(), label, state });
      if (this._idb) {
        const rec = JSON.parse(json);
        this._mirror.set(this._backupKey, rec);
        this._dbPut(this._backupKey, rec).catch((err) => console.warn("[WAM autosave] backup failed:", err));
      } else {
        this._ls.setItem(this._backupKey, json);
      }
    } catch (err) {
      console.warn("[WAM autosave] backup failed:", err);
    }
  }

  /** The last backup, if any. */
  loadBackup() {
    return this._getRec(this._backupKey);
  }

  /**
   * Delete one tab's autosave. This tab's own save is refused: it's the live
   * session and would be written again on the next edit.
   * @returns {boolean} true when something was removed
   */
  remove(tabId) {
    if (!tabId || tabId === this.tabId) return false;
    const rec = this._all().find((r) => r.tabId === tabId);
    if (!rec) return false;
    this._delRec(rec.key);
    return true;
  }

  /** Delete every other tab's autosave (keeps this tab's). @returns {number} how many were removed */
  removeOthers() {
    let n = 0;
    for (const r of this._all()) if (r.tabId !== this.tabId && this.remove(r.tabId)) n++;
    return n;
  }

  /** Delete the pre-load backup. */
  clearBackup() {
    this._delRec(this._backupKey);
  }

  /** Every media hash referenced by any save here (tab saves, backup, legacy). */
  referencedMedia() {
    const out = new Set();
    if (this._idb) for (const rec of this._mirror.values()) collectMediaRefs(rec, out);
    for (const key of this._localKeys()) {
      try {
        collectMediaRefs(this._ls.getItem(key) ?? "", out);
      } catch {}
    }
    return out;
  }

  /**
   * Housekeeping after a successful startup load: prune old tab saves, then
   * drop stored media that no save (or saved song, via otherMediaRefs) references any more.
   * @returns {Promise<number>} media items deleted
   */
  async afterStartup() {
    await this.refresh(); // another tab may have saved since startup; don't prune or sweep from a stale list
    this._prune();
    if (!this._media) return 0;
    try {
      const keep = this.referencedMedia();
      // Saved songs (and anything else) share the media store: never sweep what they reference.
      if (this._otherMediaRefs) for (const h of await this._otherMediaRefs()) keep.add(h);
      return await this._media.sweep(keep);
    } catch (err) {
      console.warn("[WAM autosave] media sweep failed:", err);
      return 0;
    }
  }
}
