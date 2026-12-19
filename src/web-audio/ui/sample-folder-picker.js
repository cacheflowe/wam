/**
 * SampleFolderPicker — the Folder + Sample dropdowns shared by every
 * sample-loading instrument (Sampler, Break Slicer, Loop Player).
 *
 *   Folder  [Breaks (34)    ▾]
 *   Loop    [◀][Amen break ▾][▶]
 *
 * It owns the folder list, the file dropdown, ◀ ▶ stepping, random pick,
 * embedded (`data:`) samples, and save/restore. Saves `{ folder, file, fileData? }`;
 * restore also reads the older `category` (Sampler) and `pool` (Break Slicer)
 * keys and legacy folder names via `normalizeFolderId`.
 *
 * Instruments differ only in how a selection reaches audio, so the host passes
 * a small backend:
 *
 *   backend = {
 *     setFolders?(folders)                 // the instrument keeps its own copy (catalog instruments)
 *     selectFolder(folder, selectKey, { user }) → key | ""   // switch folder, select + load, return the active key
 *     selectSample(key)                    // select + load one key
 *     registerExternal(key, label, dataUri) // a sample outside the folders (saved URL / dropped file)
 *     setDataUri(key, dataUri)             // decode `key` from embedded data
 *     getDataUri(key) → string | null
 *   }
 *
 * `catalogBackend(instrument)` builds it for instruments with
 * `installSampleCatalog` (global/sample-folders.js).
 *
 * Folders can arrive late (the dev library manifest is fetched after the
 * panel exists): a restored selection is held in `pending` and re-applied by
 * `setFolders` until the user picks something.
 */
import { createCtrl } from "./controls-base.js";
import { setIcon } from "./icons.js";
import { findSampleInFolders, labelForSample, resolveFolder } from "../global/sample-folders.js";

export class SampleFolderPicker {
  /**
   * @param {object} o
   * @param {object} o.backend            see file header
   * @param {string} [o.fileLabel]        label over the file dropdown ("Sample", "Loop")
   * @param {string} [o.fileTooltip]
   * @param {string} [o.noun]             used in ◀ ▶ titles ("sample", "loop")
   * @param {boolean} [o.allowNone]       add a "— None —" option (Loop Player)
   * @param {(key: string, info: { user: boolean }) => void} [o.onSelect]   after a selection
   * @param {(folder: object, info: { user: boolean }) => void} [o.onFolder] after a folder switch
   */
  constructor({ backend, fileLabel = "Sample", fileTooltip = null, noun = "sample", allowNone = false, onSelect = null, onFolder = null }) {
    this.backend = backend;
    this.allowNone = allowNone;
    this.onSelect = onSelect;
    this.onFolder = onFolder;
    this.folders = [];
    this.folderId = null;
    this.pending = null; // { folder, file, fileData } from restore / drop, until the user picks

    this.folderWrap = createCtrl("Folder", { tooltip: "Choose a sample folder." });
    this.folderSelect = document.createElement("select");
    this.folderSelect.className = "wam-select";
    this.folderSelect.dataset.sampleFolder = "";
    this.folderSelect.addEventListener("change", () => this.showFolder(this.folderSelect.value, { user: true }));
    this.folderWrap.appendChild(this.folderSelect);
    this.folderWrap.hidden = true;

    this.fileWrap = createCtrl(fileLabel, { tooltip: fileTooltip ?? `Select a ${noun}. Use the prev/next buttons to step through the folder.` });
    this.fileSelect = document.createElement("select");
    this.fileSelect.className = "wam-select";
    this.fileSelect.dataset.sampleFile = "";
    this.fileSelect.style.cssText = "flex:1 1 auto;min-width:0;";
    this.fileSelect.addEventListener("change", () => this.select(this.fileSelect.value, { user: true }));
    const row = document.createElement("div");
    row.className = "wam-preset-row";
    row.style.cssText = "display:flex;gap:.25rem;align-items:stretch;";
    const stepBtn = (iconName, dir) => {
      const b = document.createElement("button");
      b.type = "button";
      setIcon(b, iconName);
      b.className = "wam-action-btn wam-preset-step";
      b.title = `${dir < 0 ? "Previous" : "Next"} ${noun}`;
      b.style.cssText = "flex:0 0 auto;padding:0 .4rem;";
      b.addEventListener("click", () => this.step(dir));
      return b;
    };
    row.append(stepBtn("chevron-left", -1), this.fileSelect, stepBtn("chevron-right", 1));
    this.fileWrap.appendChild(row);
  }

  /** Active sample key ("" when none). */
  get value() {
    return this.fileSelect.value || "";
  }

  get activeFolder() {
    return this.folders.find((f) => f.id === this.folderId) ?? null;
  }

  /** Files in the active folder. */
  get files() {
    return this.activeFolder?.files ?? [];
  }

  /**
   * Set the folder list (initially, or when the library manifest arrives).
   * Keeps the current / restored selection when it can be found.
   */
  setFolders(folders, preferredId = null) {
    if (!Array.isArray(folders) || folders.length === 0) return;
    const savedFolder = this.pending?.folder ?? this.folderId ?? preferredId;
    const savedFile = this.pending ? this.pending.file : this.value;
    const savedData = this.pending?.fileData ?? (savedFile ? this.backend.getDataUri?.(savedFile) : null) ?? null;

    this.folders = folders;
    this.backend.setFolders?.(folders);
    this.folderSelect.innerHTML = "";
    for (const f of folders) {
      const opt = document.createElement("option");
      opt.value = f.id;
      opt.textContent = `${f.label} (${f.files?.length ?? 0})`;
      this.folderSelect.appendChild(opt);
    }
    this.folderWrap.hidden = folders.length <= 1;

    const match = findSampleInFolders(folders, savedFolder, savedFile);
    const target = match?.folderId
      ?? (resolveFolder(folders, savedFolder) ?? resolveFolder(folders, preferredId) ?? folders[0]).id;
    if (match && savedData) this.backend.setDataUri?.(match.file, savedData);
    this.showFolder(target, { selectKey: match?.file ?? null });
    if (!match && savedFile) this._external(savedFile, savedData);
  }

  /** Show a folder's files and select `selectKey` (or the backend's default). */
  showFolder(folderId, { selectKey = null, user = false } = {}) {
    const folder = resolveFolder(this.folders, folderId) ?? this.folders[0];
    if (!folder) return false;
    if (user) this.pending = null;
    this.folderId = folder.id;
    this.folderSelect.value = folder.id;
    this._fillFiles(folder.files);
    const key = this.backend.selectFolder(folder, selectKey, { user }) ?? "";
    this.fileSelect.value = key;
    this.onFolder?.(folder, { user });
    if (user) this.onSelect?.(key, { user });
    return true;
  }

  /** Select a sample key (adds an option for keys outside the folder). */
  select(key, { user = false } = {}) {
    if (user) this.pending = null;
    if (key) this._ensureOption(key);
    this.fileSelect.value = key || "";
    this.backend.selectSample(key || "");
    this.onSelect?.(key || "", { user });
    return key;
  }

  /** ◀ / ▶ through the active folder (wraps). */
  step(dir = 1) {
    const keys = this.files.map((f) => f.file);
    if (!keys.length) return null;
    const cur = keys.indexOf(this.value);
    const next = keys[cur < 0 ? (dir > 0 ? 0 : keys.length - 1) : (cur + dir + keys.length) % keys.length];
    return this.select(next, { user: true });
  }

  /** Random sample from the active folder. */
  pickRandom() {
    const files = this.files;
    if (!files.length) return null;
    return this.select(files[Math.floor(Math.random() * files.length)].file, { user: true });
  }

  /** Use a dropped / loaded audio file (embedded as a `data:` URI so it saves with the song). */
  loadEmbedded(fileName, dataUri) {
    if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) return Promise.resolve(null);
    const key = String(fileName || "dropped-sample.wav").trim() || "dropped-sample.wav";
    this.pending = { folder: this.folderId, file: key, fileData: dataUri };
    return Promise.resolve(this._external(key, dataUri));
  }

  /** `{ folder, file, fileData? }` for the instrument's saved state. */
  toJSON() {
    const out = {};
    if (this.folderId) out.folder = this.folderId;
    out.file = this.value;
    const data = out.file ? this.backend.getDataUri?.(out.file) : null;
    if (data && data !== out.file) out.fileData = data;
    return out;
  }

  /** Restore saved state; reads `folder`, legacy `category` / `pool`, `file`, `fileData`. */
  restore(obj = {}) {
    const fileData = typeof obj.fileData === "string" && obj.fileData.startsWith("data:") ? obj.fileData : null;
    const file = obj.file || (fileData ? "embedded-sample" : "");
    const folder = obj.folder ?? obj.category ?? obj.pool ?? null; // resolved (incl. legacy names) in setFolders
    if (!folder && !file) return;
    this.pending = { folder, file, fileData };
    if (this.folders.length) this.setFolders(this.folders);
    else if (file) this._external(file, fileData);
  }

  _external(key, dataUri) {
    const label = labelForSample(key);
    this._ensureOption(key, label);
    this.fileSelect.value = key;
    return this.backend.registerExternal(key, label, dataUri);
  }

  _fillFiles(files) {
    this.fileSelect.innerHTML = "";
    if (this.allowNone) this.fileSelect.appendChild(new Option("— None —", ""));
    for (const { label, file } of files || []) this.fileSelect.appendChild(new Option(label, file));
  }

  _ensureOption(key, label = null) {
    if (![...this.fileSelect.options].some((o) => o.value === key)) {
      this.fileSelect.appendChild(new Option(label || labelForSample(key), key));
    }
  }
}

/** Backend for instruments with `installSampleCatalog` (Sampler, Break Slicer). */
export function catalogBackend(getInstrument) {
  const inst = () => getInstrument();
  return {
    setFolders: (folders) => inst()?.defineFolders(folders),
    selectFolder: (folder, selectKey) => {
      const i = inst();
      if (!i) return "";
      i.selectFolder(folder.id, { selectKey });
      return i.activeSampleKey ?? "";
    },
    selectSample: (key) => (key ? inst()?.selectSample(key) : null),
    registerExternal: (key, label, dataUri) => inst()?.registerExternalSample(key, label, dataUri) ?? Promise.resolve(null),
    setDataUri: (key, dataUri) => inst()?.setSampleDataUri(key, dataUri),
    getDataUri: (key) => inst()?.getSampleDataUri(key) ?? null,
  };
}
