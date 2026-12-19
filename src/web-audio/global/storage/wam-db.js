/**
 * wam-db — the one IndexedDB database for everything big or valuable the
 * browser keeps for wam (plan: docs/exec-plans/completed/indexeddb-storage.md).
 *
 * Stores (all with out-of-line keys, so every store has the same API):
 *   autosave  per-tab playground saves + the backup     key "tab:<id>" / "backup"
 *   songs     saved songs (Songs panel)                  key song id
 *   presets   user presets per instrument class          key class name
 *   media     sample / clip / recording Blobs            key content hash
 *   meta      schema + migration flags                   key name
 *
 * Small UI prefs stay in localStorage (read synchronously while the page draws).
 *
 *   const db = await getWamDB();
 *   await db.put("presets", "WebAudioSynthAcid", { Squelch: {...} });
 *   const map = await db.get("presets", "WebAudioSynthAcid");
 *
 * No dependency: a small promise wrapper over the IndexedDB API. Tests pass
 * their own `factory` (a fresh `IDBFactory` from fake-indexeddb).
 */

export const DB_NAME = "wam";
export const STORES = Object.freeze(["autosave", "songs", "presets", "media", "meta"]);

/**
 * Schema upgrades, one per version: UPGRADES[n] takes the database from
 * version n to n + 1. Append only; never edit a shipped step.
 */
const UPGRADES = [
  (db) => {
    for (const name of STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
  },
];
export const DB_VERSION = UPGRADES.length;

/** Event fired on globalThis when another open tab blocks a schema upgrade. */
export const STORAGE_BLOCKED_EVENT = "wam-storage-blocked";

/** Promise for an IDBRequest's result. */
export function requestResult(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Promise that settles when a transaction commits (or fails / aborts). */
function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new DOMException("Transaction aborted", "AbortError"));
  });
}

export class WamDB {
  /** @param {IDBDatabase} idb */
  constructor(idb) {
    this.idb = idb;
    this.closed = false;
    // Another tab wants to upgrade the schema: step aside so it isn't blocked.
    idb.onversionchange = () => this.close();
    // The browser closed it (e.g. storage cleared): let the shared handle re-open.
    idb.onclose = () => {
      this.closed = true;
      this.onclose?.();
    };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.idb.close();
    this.onclose?.();
  }

  /**
   * Run `fn(stores)` inside one transaction and resolve with its return value
   * once the transaction commits. `stores` maps each store name to its
   * IDBObjectStore. Use IDB requests only (no awaiting other work inside), or
   * the transaction auto-commits early.
   * @param {string|string[]} names
   * @param {"readonly"|"readwrite"} mode
   * @param {(stores: Record<string, IDBObjectStore>) => any} fn
   */
  async tx(names, mode, fn) {
    const list = Array.isArray(names) ? names : [names];
    const tx = this.idb.transaction(list, mode);
    const stores = Object.fromEntries(list.map((n) => [n, tx.objectStore(n)]));
    const done = transactionDone(tx);
    let result;
    try {
      result = fn(stores);
      if (result && typeof result.then === "function") result = await result;
    } catch (err) {
      try {
        tx.abort();
      } catch {}
      done.catch(() => {});
      throw err;
    }
    await done;
    return result;
  }

  async get(store, key) {
    let req;
    await this.tx(store, "readonly", (s) => {
      req = s[store].get(key);
    });
    return req.result;
  }

  async put(store, key, value) {
    await this.tx(store, "readwrite", (s) => {
      s[store].put(value, key);
    });
  }

  async delete(store, key) {
    await this.tx(store, "readwrite", (s) => {
      s[store].delete(key);
    });
  }

  async clear(store) {
    await this.tx(store, "readwrite", (s) => {
      s[store].clear();
    });
  }

  /** True when `key` exists, without reading its value. */
  async has(store, key) {
    let req;
    await this.tx(store, "readonly", (s) => {
      req = s[store].count(key);
    });
    return req.result > 0;
  }

  /** Every key in a store, optionally only those starting with `prefix` (string keys). */
  async keys(store, prefix = "") {
    let req;
    await this.tx(store, "readonly", (s) => {
      req = s[store].getAllKeys();
    });
    const all = req.result ?? [];
    return prefix ? all.filter((k) => typeof k === "string" && k.startsWith(prefix)) : all;
  }

  /** `[key, value]` pairs, optionally only keys starting with `prefix`. */
  async entries(store, prefix = "") {
    const pairs = [];
    await this.tx(store, "readonly", (s) => {
      const req = s[store].openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        if (!prefix || (typeof cur.key === "string" && cur.key.startsWith(prefix))) pairs.push([cur.key, cur.value]);
        cur.continue();
      };
    });
    return pairs;
  }
}

/**
 * Open (and create / upgrade) the database.
 * @param {object} [o]
 * @param {IDBFactory} [o.factory]  defaults to globalThis.indexedDB
 * @param {string} [o.name]
 * @returns {Promise<WamDB>}
 */
export function openWamDB({ factory = globalThis.indexedDB, name = DB_NAME } = {}) {
  if (!factory) return Promise.reject(new Error("[WAM] IndexedDB is not available in this browser"));
  return new Promise((resolve, reject) => {
    const req = factory.open(name, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      for (let v = e.oldVersion; v < DB_VERSION; v++) UPGRADES[v](db, req.transaction);
    };
    req.onsuccess = () => resolve(new WamDB(req.result));
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      console.warn("[WAM] Storage upgrade is waiting for another open wam tab to close or reload.");
      globalThis.dispatchEvent?.(new CustomEvent(STORAGE_BLOCKED_EVENT));
    };
  });
}

let shared = null;

/**
 * The shared connection for the page, opened on first use. Re-opens after the
 * connection was closed (e.g. another tab upgraded the schema).
 */
export function getWamDB(opts) {
  if (!shared) {
    shared = openWamDB(opts).then(
      (db) => {
        db.onclose = () => {
          shared = null;
        };
        return db;
      },
      (err) => {
        shared = null;
        throw err;
      },
    );
  }
  return shared;
}

/** Test helper: forget the shared connection (closing it if open). */
export async function resetWamDB() {
  const p = shared;
  shared = null;
  if (p) {
    try {
      (await p).close();
    } catch {}
  }
}
