/**
 * Sample folders — the one model every sample-loading instrument shares:
 * a list of folders, each holding sample files, and one active sample inside
 * the active folder.
 *
 *   folder: { id, label, melodic?, files: [{ label, file }] }
 *
 * Folder ids are the sample-library directory names ("01-kick", "09-breaks"),
 * the same in the dev library (`/__wam/samples`) and the committed fallback
 * sets, so a saved `folder` resolves in both. Older saves used other names
 * (`pool: "breaks"`, the `loop-breaks` instrument id); `normalizeFolderId`
 * maps them.
 *
 * Two layers:
 *  - pure helpers (`normalizeFolderId`, `findSampleInFolders`, `filterFolders`)
 *  - `installSampleCatalog(proto)`: the lazy-decoding sample catalog installed
 *    on instruments that keep decoded buffers per key (Sampler, Break Slicer).
 *    The host class implements `loadSample(url, label, key)`.
 *
 * The UI half is `ui/sample-folder-picker.js`.
 */
import { sampleLabelFromFile, buildFallbackSamples } from "./sample-utils.js";

/**
 * Committed fallback sample folders (static builds / no dev library). Folder ids
 * match the dev library's directory names so saved `folder`s resolve in both.
 */
export const FALLBACK_SAMPLE_FOLDERS = [
  ["01-kick", "Kick", "audio/samples/kicks/", ["B.DRUM_14.wav", "B.DRUM_17.wav", "B.DRUM_23.wav", "B.DRUM_27.wav"]],
  ["02-snare", "Snare", "audio/samples/snares/", ["CLAP_5.wav", "SNARE_5.wav", "SNARE_7.wav", "SNARE_14.wav"]],
  ["04-perc", "Perc", "audio/samples/hits/", [
    "AMINDDR11.wav", "BATA_HI.wav", "BLOCK_1.wav", "BONGO_1.wav", "BOTTLE_1.wav", "COWBELL_1.wav", "ZAP_4.wav",
  ]],
  ["09-breaks", "Breaks", "audio/samples/breaks/", [
    "funky-drummer-loop-8.wav", "shack-up-loop-16.wav", "think-bad-sister-loop-4.wav", "hot-pants-loop-4.wav",
  ]],
  ["10-perc-loops", "Perc Loops", "audio/samples/perc-loops/", ["FX_Loops_058_loop_4_.wav", "FX_Loops_068_loop_4_.wav"]],
  ["11-vocals", "Vocals", "audio/samples/vocals/", ["eek-a-mouse-loop-8.wav"]],
].map(([id, label, dir, files]) => ({ id, label, melodic: false, files: buildFallbackSamples(dir, files) }));
// Video Slicer clips (only the Video Slicer offers `video: true` folders).
FALLBACK_SAMPLE_FOLDERS.push({
  id: "video",
  label: "Video",
  melodic: false,
  video: true,
  files: [{ label: "Beat Pattern", file: "video/beat-pattern-loop-8.mp4" }],
});

/** Pre-2026-12-09 folder names → library folder ids. */
export const LEGACY_FOLDER_IDS = Object.freeze({
  breaks: "09-breaks",
  percloops: "10-perc-loops",
  vocals: "11-vocals",
  kicks: "01-kick",
  snares: "02-snare",
  hits: "04-perc",
});

/** Map a saved folder / pool / category name to a library folder id. */
export function normalizeFolderId(id) {
  if (id == null || id === "") return null;
  return LEGACY_FOLDER_IDS[id] ?? id;
}

/**
 * Find a folder by id: an exact match first (a library can hold a folder
 * literally named "breaks"), then the legacy-name mapping.
 */
export function resolveFolder(folders, id) {
  if (id == null || id === "" || !Array.isArray(folders)) return null;
  return folders.find((f) => f.id === id) ?? folders.find((f) => f.id === normalizeFolderId(id)) ?? null;
}

/** Folders that hold loops (vs one-shots), judged by folder id. */
export function isLoopFolder(folder) {
  // "dropped" (files saved from a drop, _assets/samples/dropped/) can be loops or one-shots: offer it everywhere.
  return /loop|break|vocal|^dropped$/i.test(folder?.id ?? "");
}

/** Folders of video clips (`video: true` in the library manifest) — only the Video Slicer offers them. */
export function isVideoFolder(folder) {
  return folder?.video === true;
}

/**
 * Folders an instrument offers: "all", "loops" (loop players & slicer), or
 * "video" (Video Slicer). Audio kinds never include video folders; "loops"
 * falls back to every audio folder when the filter would leave none.
 */
export function filterFolders(folders, kind = "all") {
  const list = Array.isArray(folders) ? folders : [];
  if (kind === "video") return list.filter(isVideoFolder);
  const audio = list.some(isVideoFolder) ? list.filter((f) => !isVideoFolder(f)) : list;
  if (kind !== "loops") return audio;
  const loops = audio.filter(isLoopFolder);
  return loops.length ? loops : audio;
}

/** Decoded filename of a sample URL ("a/b/Kick%201.wav" → "Kick 1.wav"). */
export function sampleBasename(file) {
  if (!file) return "";
  try {
    return decodeURIComponent(String(file).split("/").pop() || "");
  } catch {
    return String(file).split("/").pop() || "";
  }
}

/** Readable label for a sample key with no catalog entry. */
export function labelForSample(file) {
  if (typeof file === "string" && file.startsWith("data:")) return "Embedded sample";
  return sampleLabelFromFile(sampleBasename(file) || file || "");
}

/**
 * Find a saved sample in the folder list: exact URL first, then the same
 * filename anywhere (songs saved against the dev library vs the committed
 * fallback files). The hinted folder is searched first.
 * @returns {{ folderId: string, file: string } | null}
 */
export function findSampleInFolders(folders, folderHint, fileUrl) {
  if (!fileUrl || !Array.isArray(folders)) return null;
  const hint = resolveFolder(folders, folderHint)?.id ?? null;
  const ordered = hint
    ? [...folders.filter((f) => f.id === hint), ...folders.filter((f) => f.id !== hint)]
    : folders;
  for (const folder of ordered) {
    const exact = folder.files?.find((f) => f.file === fileUrl);
    if (exact) return { folderId: folder.id, file: exact.file };
  }
  const base = sampleBasename(fileUrl);
  if (base) {
    for (const folder of ordered) {
      const byName = folder.files?.find((f) => sampleBasename(f.file) === base);
      if (byName) return { folderId: folder.id, file: byName.file };
    }
  }
  return null;
}

/**
 * Lazy sample catalog: registers folder files without decoding, decodes the
 * active sample on demand, and dedupes concurrent loads. Embedded `data:` URIs
 * (dropped files, songs with bundled samples) are kept per key.
 */
const catalogMethods = {
  _initSampleCatalog() {
    this._samples = new Map(); // key → decoded entry (shape is the host's)
    this._catalog = new Map(); // key → { url, label, dataUri? }
    this._loadingPromises = new Map();
    this._folders = [];
    this._activeFolder = null;
    this._sampleKeys = []; // keys in the active folder, in order
    this._activeSampleKey = null;
  },

  /** True once the selected sample is decoded. */
  get audioReady() {
    return this._samples.has(this._activeSampleKey);
  },

  /** Play the samples another instrument of this type has decoded (buffers are shared, not copied). */
  async adoptSamples(from) {
    if (!from?._samples?.size) return;
    const keys = [];
    for (const [k, entry] of from._samples.entries()) {
      this._samples.set(k, entry);
      keys.push(k);
    }
    this._sampleKeys = Array.isArray(from._sampleKeys) && from._sampleKeys.length
      ? from._sampleKeys.filter((k) => this._samples.has(k))
      : keys;
    const key = from._activeSampleKey;
    if (key != null && this._samples.has(key)) {
      this._activeSampleKey = key;
      this.dispatchEvent(new CustomEvent("sample-loaded", { detail: { key } }));
    } else if (this._sampleKeys.length) {
      this._activeSampleKey = this._sampleKeys[0];
      this.dispatchEvent(new CustomEvent("sample-loaded", { detail: { key: this._activeSampleKey } }));
    }
  },

  /** Provide the folder list and select `initialId` (or the first folder). */
  setFolders(folders, initialId = null) {
    this._folders = Array.isArray(folders) ? folders : [];
    if (this._folders.length === 0) return false;
    return this.selectFolder((resolveFolder(this._folders, initialId) ?? this._folders[0]).id);
  },

  /** Store the folder list without changing the selection (the folder picker drives selection). */
  defineFolders(folders) {
    this._folders = Array.isArray(folders) ? folders : [];
  },

  /** Switch folder; selects `selectKey` when it's in the folder, else the first file. */
  selectFolder(folderId, { selectKey = null } = {}) {
    const folder = resolveFolder(this._folders, folderId);
    if (!folder) return false;
    this._activeFolder = folder.id;
    this.registerSamples("", folder.files, { selectFirst: true, selectKey });
    return true;
  },

  get folders() {
    return this._folders;
  },
  get activeFolder() {
    return this._activeFolder;
  },

  /** Register files without decoding; decodes only the selected one. */
  registerSamples(basePath, files, { selectFirst = true, selectKey = null } = {}) {
    this._sampleKeys = [];
    for (const { label, file } of files || []) {
      const key = (basePath ?? "") + file;
      const dataUri = this._catalog.get(key)?.dataUri ?? null;
      this._catalog.set(key, { url: dataUri || key, label: label || key, ...(dataUri ? { dataUri } : {}) });
      if (!this._sampleKeys.includes(key)) this._sampleKeys.push(key);
    }
    const target = selectKey && this._sampleKeys.includes(selectKey)
      ? selectKey
      : selectFirst ? (this._sampleKeys[0] ?? null) : null;
    this._activeSampleKey = null;
    if (target) this.selectSample(target);
  },

  getSampleDataUri(key) {
    return this._catalog.get(key)?.dataUri ?? null;
  },

  /** Decode `key` from an embedded `data:` URI instead of fetching it. */
  setSampleDataUri(key, dataUri) {
    if (!key || typeof dataUri !== "string" || !dataUri.startsWith("data:")) return;
    const prev = this._catalog.get(key);
    this._catalog.set(key, { url: dataUri, label: prev?.label || labelForSample(key), dataUri });
    if (prev && prev.url !== dataUri) this._samples.delete(key);
  },

  ensureSampleLoaded(key) {
    if (!key) return Promise.resolve(null);
    if (this._samples.has(key)) return Promise.resolve(key);
    if (this._loadingPromises.has(key)) return this._loadingPromises.get(key);
    const entry = this._catalog.get(key);
    if (!entry) return Promise.resolve(null);
    const p = this.loadSample(entry.url, entry.label, key)
      .catch((err) => {
        console.warn(`[${this.constructor.name}] Failed to load "${key}":`, err);
        return null;
      })
      .finally(() => this._loadingPromises.delete(key));
    this._loadingPromises.set(key, p);
    return p;
  },

  selectSample(key) {
    if (this._samples.has(key)) {
      this._activeSampleKey = key;
      this.dispatchEvent?.(new CustomEvent("sample-loaded", { detail: { key } }));
      return Promise.resolve(key);
    }
    if (this._catalog.has(key)) {
      this._activeSampleKey = key;
      return this.ensureSampleLoaded(key);
    }
    return Promise.resolve(null);
  },

  /** Register a sample outside the folder list (a saved URL, a dropped file) and select it. */
  registerExternalSample(key, label = null, dataUri = null) {
    if (!key) return Promise.resolve(null);
    const embedded = typeof dataUri === "string" && dataUri.startsWith("data:")
      ? dataUri
      : key.startsWith("data:") ? key : null;
    const prev = this._catalog.get(key);
    if (!prev || (embedded && prev.dataUri !== embedded)) {
      this._catalog.set(key, {
        url: embedded || key,
        label: prev?.label || label || labelForSample(key),
        ...(embedded ? { dataUri: embedded } : {}),
      });
      if (embedded && prev?.url !== embedded) this._samples.delete(key);
    }
    if (!this._sampleKeys.includes(key)) this._sampleKeys.push(key);
    return this.selectSample(key);
  },

  /**
   * Move a decoded sample to a new key without decoding again (an embedded file
   * was saved to the library: same audio, now a library URL with no data URI).
   * The new key becomes active if the old one was.
   */
  rekeySample(oldKey, newKey, { label = null } = {}) {
    if (!oldKey || !newKey || oldKey === newKey) return false;
    const decoded = this._samples.get(oldKey);
    const prev = this._catalog.get(oldKey);
    if (!decoded && !prev) return false;
    if (decoded) {
      this._samples.delete(oldKey);
      this._samples.set(newKey, decoded);
    }
    this._catalog.delete(oldKey);
    this._catalog.set(newKey, { url: newKey, label: label || prev?.label || labelForSample(newKey) });
    const i = this._sampleKeys.indexOf(oldKey);
    if (i >= 0) this._sampleKeys[i] = newKey;
    if (this._activeSampleKey === oldKey) this._activeSampleKey = newKey;
    return true;
  },

  /** Step -1 / +1 through the active folder (wraps). */
  stepSample(dir = 1) {
    const n = this._sampleKeys.length;
    if (!n) return null;
    const cur = Math.max(0, this._sampleKeys.indexOf(this._activeSampleKey));
    const next = this._sampleKeys[(cur + dir + n) % n];
    this.selectSample(next);
    return next;
  },

  getSample(key) {
    return this._samples.get(key) || null;
  },

  getRandomSample() {
    if (this._sampleKeys.length === 0) return null;
    const key = this._sampleKeys[Math.floor(Math.random() * this._sampleKeys.length)];
    if (!this._samples.has(key)) this.ensureSampleLoaded(key);
    const decoded = this._samples.get(key);
    return { ...(decoded || {}), label: decoded?.label ?? this._catalog.get(key)?.label ?? key, key };
  },

  get loaded() {
    return this._samples.size > 0 || this._catalog.size > 0;
  },
  get sampleKeys() {
    return this._sampleKeys;
  },
  get activeSampleKey() {
    return this._activeSampleKey;
  },

  // Older names for the folder API (Sampler said "category", Break Slicer "pool").
  setCategories(folders, initialId) {
    return this.setFolders(folders, initialId);
  },
  selectCategory(id, opts) {
    return this.selectFolder(id, opts);
  },
  get categories() {
    return this._folders;
  },
  get activeCategory() {
    return this._activeFolder;
  },
  setPools(folders, initialId) {
    return this.setFolders(folders, initialId);
  },
  selectPool(id, opts) {
    return this.selectFolder(id, opts);
  },
  get pools() {
    return this._folders;
  },
  get activePool() {
    return this._activeFolder;
  },
};

/** Install the sample catalog on an instrument prototype (call `_initSampleCatalog()` in its constructor). */
export function installSampleCatalog(proto) {
  for (const name of Object.getOwnPropertyNames(catalogMethods)) {
    Object.defineProperty(proto, name, { ...Object.getOwnPropertyDescriptor(catalogMethods, name), enumerable: false });
  }
}
