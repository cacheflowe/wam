/**
 * Media store — embedded samples / clips / recordings kept once, by content
 * hash, in the `media` store of the wam IndexedDB (plan:
 * docs/exec-plans/completed/indexeddb-storage.md, step 2).
 *
 * The song in memory keeps its `data:` URLs exactly as before, so share links,
 * downloaded song files and repo saves (all built from the live state) carry
 * the media inline and never change. Only browser storage swaps big embedded
 * media for a reference:
 *
 *   "data:audio/wav;base64,UklGR…"   ⇄   "wam-media:<sha-256 hex>"
 *
 * - externalize(state): sync, for the autosave. Media already stored becomes a
 *   reference; new media stays inline in this save and is stored in the
 *   background (`pending` resolves when it's in), so the next save is small.
 * - inline(state): async, before a stored state is applied. A reference whose
 *   media is gone becomes null (the instrument falls back to its library
 *   folder / file, if any) and is reported in `missing`.
 * - sweep(referenced): delete media nothing references any more, sparing
 *   anything stored in the last few minutes (another tab may be about to save
 *   a reference to it).
 *
 * Records: { bytes: ArrayBuffer, header: "data:<mime>;base64", size, createdAt }.
 * ArrayBuffer rather than Blob: plain bytes clone the same way in every engine.
 */
import { getWamDB } from "./wam-db.js";
import { requestPersistentStorage } from "./storage-info.js";

/** Ask the browser to keep wam's storage, but only right after a user action (a drop), never during startup or background saves. */
function persistAfterUserAction() {
  if (globalThis.navigator?.userActivation?.isActive) requestPersistentStorage().catch?.(() => {});
}

export const MEDIA_REF_PREFIX = "wam-media:";
/** Embedded media below this many characters stays inline (not worth a lookup). */
export const MIN_EXTERNAL_CHARS = 16 * 1024;
/** Media stored this recently is never swept. */
export const SWEEP_GRACE_MS = 10 * 60 * 1000;
/** How many data URL ⇄ hash pairs to remember (each holds a string the song already holds). */
const CACHE_LIMIT = 24;

const DATA_URL_RE = /^data:[^,]*;base64,/;
const REF_RE = /wam-media:([0-9a-f]{16,64})/g;

/** True for a base64 `data:` URL big enough to keep out of line. */
export function isExternalizable(v) {
  return typeof v === "string" && v.length >= MIN_EXTERNAL_CHARS && DATA_URL_RE.test(v.slice(0, 256));
}

export function isMediaRef(v) {
  return typeof v === "string" && v.startsWith(MEDIA_REF_PREFIX);
}

/** Every media hash referenced anywhere in a value (object tree or raw JSON string). */
export function collectMediaRefs(value, out = new Set()) {
  if (typeof value === "string") {
    if (value.includes(MEDIA_REF_PREFIX)) for (const m of value.matchAll(REF_RE)) out.add(m[1]);
  } else if (Array.isArray(value)) {
    for (const v of value) collectMediaRefs(v, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectMediaRefs(v, out);
  }
  return out;
}

/** True when a value holds any embedded media big enough to keep out of line. */
export function hasExternalizable(value) {
  let found = false;
  mapStrings(value, (v) => {
    if (!found && isExternalizable(v)) found = true;
    return v;
  });
  return found;
}

export function hasMediaRefs(value) {
  return collectMediaRefs(value).size > 0;
}

/** Copy `value`, replacing strings through `fn` (structural sharing: untouched branches are reused). */
function mapStrings(value, fn) {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) {
    let out = null;
    for (let i = 0; i < value.length; i++) {
      const next = mapStrings(value[i], fn);
      if (next !== value[i]) (out ??= value.slice())[i] = next;
    }
    return out ?? value;
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    let out = null;
    for (const k of Object.keys(value)) {
      const next = mapStrings(value[k], fn);
      if (next !== value[k]) (out ??= { ...value })[k] = next;
    }
    return out ?? value;
  }
  return value;
}

// ---- bytes ⇄ base64 ----

function base64ToBytes(b64) {
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (subtle?.digest) {
    const buf = await subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // No WebCrypto (insecure context): FNV-1a 64-bit-ish over the bytes + length. Weaker, still content-addressed.
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ bytes[i], 0x5bd1e995) >>> 0;
  }
  return [h1, h2, bytes.length >>> 0].map((n) => n.toString(16).padStart(8, "0")).join("");
}

export class MediaStore {
  /**
   * @param {object} [o]
   * @param {() => Promise<import("./wam-db.js").WamDB>} [o.getDB]
   * @param {() => number} [o.now]
   * @param {() => void} [o.onNewMedia] called when new media is stored (default: ask for persistent storage after a user action)
   */
  constructor({ getDB = () => getWamDB(), now = () => Date.now(), onNewMedia = persistAfterUserAction } = {}) {
    this._getDB = getDB;
    this._onNewMedia = onNewMedia;
    this._now = now;
    this._toHash = new Map(); // data URL → hash (LRU)
    this._toUrl = new Map(); // hash → data URL (LRU)
    this._storing = new Map(); // data URL → Promise<hash>
    this._failed = new Set(); // data URLs that couldn't be stored: keep inline, don't retry every save
    this._checked = new Map(); // hash → when ensure() last found it
  }

  _remember(url, hash) {
    for (const [map, k, v] of [[this._toHash, url, hash], [this._toUrl, hash, url]]) {
      map.delete(k);
      map.set(k, v);
      if (map.size > CACHE_LIMIT) map.delete(map.keys().next().value);
    }
  }

  /** The hash for a data URL this store already holds (refreshes its LRU slot), else undefined. */
  _known(url) {
    const hash = this._toHash.get(url);
    if (hash) this._remember(url, hash);
    return hash;
  }

  /**
   * Store one base64 data URL (deduped by content). Resolves with its hash.
   * @param {string} url
   */
  store(url) {
    const known = this._known(url);
    if (known) return Promise.resolve(known);
    let p = this._storing.get(url);
    if (p) return p;
    p = (async () => {
      const comma = url.indexOf(",");
      const header = url.slice(0, comma);
      const bytes = base64ToBytes(url.slice(comma + 1));
      const hash = await sha256Hex(bytes);
      const db = await this._getDB();
      const existing = await db.get("media", hash);
      if (!existing) {
        const buf = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
        await db.put("media", hash, { bytes: buf, header, size: bytes.byteLength, createdAt: this._now() });
        this._onNewMedia?.();
      }
      this._remember(url, hash);
      return hash;
    })();
    this._storing.set(url, p);
    p.then(
      () => this._storing.delete(url),
      (err) => {
        this._storing.delete(url);
        this._failed.add(url);
        if (this._failed.size > CACHE_LIMIT) this._failed.delete(this._failed.values().next().value);
        console.warn("[WAM media] Couldn't store embedded media in IndexedDB; it stays inline in the autosave.", err);
      },
    );
    return p;
  }

  /**
   * Sync: swap stored media for references; start storing new media.
   * @returns {{ state: any, refs: string[], pending: Promise<void> | null }}
   *   `refs`: hashes written as references; `pending` settles once every new item is stored (or failed)
   */
  externalize(state) {
    const started = [];
    const refs = new Set();
    const out = mapStrings(state, (v) => {
      if (!isExternalizable(v)) return v;
      const hash = this._known(v);
      if (hash) {
        refs.add(hash);
        return MEDIA_REF_PREFIX + hash;
      }
      if (!this._failed.has(v)) started.push(this.store(v).catch(() => {}));
      return v;
    });
    return { state: out, refs: [...refs], pending: started.length ? Promise.all(started).then(() => {}) : null };
  }

  /**
   * Async, for states written somewhere slower (saved songs): every big data URL
   * becomes a reference, waiting for it to be stored. Ones that fail stay inline.
   */
  async externalizeAll(state) {
    const urls = new Set();
    mapStrings(state, (v) => (isExternalizable(v) && urls.add(v), v));
    await Promise.all([...urls].map((u) => this.store(u).catch(() => {})));
    return this.externalize(state).state;
  }

  /**
   * Async: references → data URLs.
   * @returns {Promise<{ state: any, missing: string[] }>}
   */
  async inline(state) {
    const hashes = [...collectMediaRefs(state)];
    if (!hashes.length) return { state, missing: [] };
    const urls = new Map();
    const missing = [];
    const db = await this._getDB().catch(() => null);
    for (const hash of hashes) {
      let url = this._toUrl.get(hash);
      if (!url && db) {
        const rec = await db.get("media", hash).catch(() => null);
        if (rec?.bytes) url = `${rec.header},${bytesToBase64(new Uint8Array(rec.bytes))}`;
      }
      if (url) {
        this._remember(url, hash);
        urls.set(hash, url);
      } else {
        missing.push(hash);
      }
    }
    if (missing.length) console.warn(`[WAM media] ${missing.length} embedded sample(s) missing from browser storage`);
    const out = mapStrings(state, (v) => {
      if (!isMediaRef(v)) return v;
      return urls.get(v.slice(MEDIA_REF_PREFIX.length)) ?? null;
    });
    return { state: out, missing };
  }

  /**
   * Delete media no `referenced` hash points at, except items stored in the
   * last `graceMs` (or still being stored by this page).
   * @param {Iterable<string>} referenced
   * @returns {Promise<number>} how many were deleted
   */
  async sweep(referenced, { graceMs = SWEEP_GRACE_MS } = {}) {
    const keep = new Set(referenced);
    for (const p of this._storing.values()) {
      const h = await p.catch(() => null);
      if (h) keep.add(h);
    }
    const db = await this._getDB();
    const cutoff = this._now() - graceMs;
    let deleted = 0;
    // Keys first (cheap); read a record (to check its age) only for unreferenced ones.
    for (const hash of await db.keys("media")) {
      if (keep.has(hash)) continue;
      const rec = await db.get("media", hash);
      if ((rec?.createdAt ?? 0) > cutoff) continue;
      await db.delete("media", hash);
      this._forget(hash);
      deleted++;
    }
    return deleted;
  }

  _forget(hash) {
    const url = this._toUrl.get(hash);
    this._toUrl.delete(hash);
    if (url !== undefined) this._toHash.delete(url);
    for (const [u, h] of this._toHash) if (h === hash) this._toHash.delete(u);
  }

  /**
   * After a save that wrote references: make sure each one is still in the
   * database (another tab's sweep could have removed it), storing it again from
   * this page's copy if not. Each hash is checked at most once a minute.
   * @param {Iterable<string>} hashes
   * @returns {Promise<boolean>} true when something had to be stored again (save once more)
   */
  async ensure(hashes) {
    const now = this._now();
    let restored = false;
    let db = null;
    for (const hash of hashes) {
      if (now - (this._checked.get(hash) ?? -Infinity) < 60_000) continue;
      this._checked.set(hash, now);
      db ??= await this._getDB();
      if (await db.has("media", hash)) continue;
      const url = this._toUrl.get(hash);
      this._forget(hash);
      if (url) {
        await this.store(url).catch(() => {});
        restored = true;
      }
    }
    if (this._checked.size > CACHE_LIMIT * 4) this._checked.clear();
    return restored;
  }
}

/** The page's shared media store (on the shared wam DB). */
export const mediaStore = new MediaStore();
