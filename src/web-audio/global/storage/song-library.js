/**
 * Saved songs ("Saved in this browser" in the Songs panel), in the `songs`
 * store of the wam IndexedDB (plan: docs/exec-plans/completed/indexeddb-storage.md,
 * step 5). Records: `{ id, name, state, timestamp }`, keyed by id.
 *
 * - Embedded media is kept by reference (`wam-media:<hash>`, see
 *   media-store.js): one stored copy shared with the autosave and every other
 *   saved song. The playground's _applyState() inlines references when a song
 *   loads, and share links / downloads are built from the live state, so they
 *   always carry the media inline.
 * - On first use, songs from the old `WamArrangementLibrary` database are
 *   copied in (media moved out of line) and that database is deleted.
 * - The first save asks the browser to keep wam's storage (persist()).
 */
import { getWamDB, requestResult } from "./wam-db.js";
import { mediaStore, collectMediaRefs } from "./media-store.js";
import { requestPersistentStorage } from "./storage-info.js";

export const LEGACY_SONGS_DB = "WamArrangementLibrary";
const LEGACY_SONGS_STORE = "arrangements";

export function generateSongId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export class SongLibrary {
  /**
   * @param {object} [o]
   * @param {() => Promise<import("./wam-db.js").WamDB>} [o.getDB]
   * @param {import("./media-store.js").MediaStore | null} [o.media]
   * @param {IDBFactory | null} [o.factory] where the old database lives (null: skip migration)
   * @param {() => Promise<boolean>} [o.persist]
   */
  constructor({ getDB = () => getWamDB(), media = mediaStore, factory = globalThis.indexedDB ?? null, persist = () => requestPersistentStorage() } = {}) {
    this._getDB = getDB;
    this._media = media;
    this._factory = factory;
    this._persist = persist;
    this._migrating = null;
  }

  /** Copy songs from the old database once per page load (then delete it). */
  ready() {
    this._migrating ??= this._migrate().catch((err) => {
      console.warn("[WAM songs] Couldn't move songs from the old browser library:", err);
    });
    return this._migrating;
  }

  async _migrate() {
    if (!this._factory) return 0;
    // Don't create the old database just to look: list databases where the browser can.
    if (typeof this._factory.databases === "function") {
      const names = (await this._factory.databases()).map((d) => d.name);
      if (!names.includes(LEGACY_SONGS_DB)) return 0;
    }
    const old = await new Promise((resolve, reject) => {
      const req = this._factory.open(LEGACY_SONGS_DB);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onupgradeneeded = () => {}; // it didn't exist: an empty version-1 database, deleted below
    });
    let items = [];
    try {
      if (old.objectStoreNames.contains(LEGACY_SONGS_STORE)) {
        items = await requestResult(old.transaction(LEGACY_SONGS_STORE, "readonly").objectStore(LEGACY_SONGS_STORE).getAll());
      }
    } finally {
      old.close();
    }
    const db = await this._getDB();
    let moved = 0;
    for (const item of items) {
      if (!item?.id || !item.state) continue;
      const existing = await db.get("songs", item.id);
      if (existing && (existing.timestamp ?? 0) >= (item.timestamp ?? 0)) continue;
      await db.put("songs", item.id, await this._slim(item));
      moved++;
    }
    await new Promise((resolve) => {
      const req = this._factory.deleteDatabase(LEGACY_SONGS_DB);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
    return moved;
  }

  async _slim(item) {
    if (!this._media?.externalizeAll) return item;
    return { ...item, state: await this._media.externalizeAll(item.state) };
  }

  /** Every saved song, newest first. */
  async list() {
    await this.ready();
    const db = await this._getDB();
    const items = (await db.entries("songs")).map(([, v]) => v).filter((v) => v?.state);
    return items.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
  }

  /** The saved song with this name (case-insensitive), if any. */
  async findByName(name) {
    const key = String(name ?? "").toLowerCase();
    return (await this.list()).find((i) => String(i.name ?? "").toLowerCase() === key) ?? null;
  }

  /**
   * Save (or overwrite, with an existing `id`) a song. Media goes out of line.
   * @returns {Promise<{ id: string, name: string, state: object, timestamp: number }>}
   */
  async save({ id = generateSongId(), name, state }) {
    await this.ready();
    const db = await this._getDB();
    const record = await this._slim({ id, name, state, timestamp: Date.now() });
    await db.put("songs", id, record);
    this._persist?.().catch?.(() => {});
    return record;
  }

  async remove(id) {
    await this.ready();
    const db = await this._getDB();
    await db.delete("songs", id);
  }

  /** Media hashes referenced by any saved song (for the media sweep). */
  async referencedMedia(out = new Set()) {
    for (const item of await this.list()) collectMediaRefs(item.state, out);
    return out;
  }
}

/** The page's shared saved-songs library. */
export const songLibrary = new SongLibrary();
