/**
 * TO LIBRARY: save a sample instrument's dropped (embedded) file into the dev
 * library and switch the track to the library file, so the song stops embedding
 * it. Dev server only (the endpoint is vite-plugins/wam-media-store.js); saving
 * the song to the repo or building embeds `_assets/...` files again.
 *
 * Installed on a Controls prototype with `installLibrarySave(proto)`. The class
 * sets `static LIBRARY_KIND = "audio" | "video"` and may override:
 *   _libraryTarget()            → { key, dataUri } | null   (default: the catalog's active key)
 *   _rekeyToLibrary(old, new)   move the loaded file to the library key without decoding again
 *                               (default: the catalog's `rekeySample`)
 *   _libraryError(message)      show a failure (default: a bubbling `wam-media-library-error`)
 * and calls `_buildLibraryButton(row)` once, `_refreshLibraryButton()` whenever the
 * loaded file may have changed (the mixin also refreshes on this panel's changes).
 *
 * On success it fires a bubbling `wam-media-library-changed` `{ kind, file, folder, name, reused }`;
 * the playground re-reads the library and toasts.
 */
import { setIcon } from "./icons.js";
import { decodeDataUri } from "../global/sample-utils.js";
import { sampleBasename } from "../global/sample-folders.js";
import { canWriteMediaLibrary, libraryFileName, saveToMediaLibrary } from "../global/media-library.js";
import { Events } from "../global/events.js";

const WHERE = { video: "_assets/video/", audio: "_assets/samples/dropped/" };

const methods = {
  get _libraryKind() {
    return this.constructor.LIBRARY_KIND ?? "audio";
  },

  _libraryTarget() {
    const inst = this._instrument;
    const key = inst?.activeSampleKey;
    const dataUri = key ? inst.getSampleDataUri?.(key) : null;
    return key && dataUri ? { key, dataUri } : null;
  },

  _rekeyToLibrary(oldKey, newKey) {
    this._instrument?.rekeySample?.(oldKey, newKey);
  },

  _libraryError(message) {
    this.dispatchEvent(new CustomEvent("wam-media-library-error", { bubbles: true, composed: true, detail: { message } }));
  },

  /** Add the (hidden until useful) TO LIBRARY button to `row`; no-op off the dev server. */
  _buildLibraryButton(row) {
    if (!row || !canWriteMediaLibrary() || this._libraryBtn) return null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wam-wave-btn";
    btn.setAttribute("data-to-library", "");
    setIcon(btn, "arrow-down", "TO LIBRARY");
    btn.setAttribute(
      "data-tooltip",
      `Save this dropped file into ${WHERE[this._libraryKind]} (dev server) and use it from there. The song stops embedding it; saving the song to the repo embeds it again.`,
    );
    btn.hidden = true;
    btn.addEventListener("click", () => this.saveToLibrary());
    this._libraryBtn = btn;
    row.append(btn);
    this.addEventListener(Events.CONTROLS_CHANGE, () => this._refreshLibraryButton());
    this._refreshLibraryButton();
    return btn;
  },

  /** Show the button while the loaded file is an embedded one the library can list. */
  _refreshLibraryButton() {
    const btn = this._libraryBtn;
    if (!btn) return;
    const t = this._libraryTarget();
    const busy = this._instrument?.clipStatus?.level === "loading";
    btn.hidden = !t || busy || !libraryFileName(sampleBasename(t.key), t.dataUri, this._libraryKind);
    const wrap = btn.closest("[data-library-wrap]");
    if (wrap) wrap.hidden = btn.hidden;
  },

  /**
   * Save the loaded embedded file into the dev library and switch the track to it.
   * @returns {Promise<{ file: string, folder: string, name: string, reused: boolean } | null>}
   */
  async saveToLibrary() {
    const kind = this._libraryKind;
    const t = this._libraryTarget();
    const name = t ? libraryFileName(sampleBasename(t.key), t.dataUri, kind) : null;
    if (!t || !name) return null;
    const btn = this._libraryBtn;
    if (btn) btn.disabled = true;
    try {
      const saved = await saveToMediaLibrary(kind, name, decodeDataUri(t.dataUri));
      if (this._libraryTarget()?.key !== t.key) return null; // the file changed while saving
      this._rekeyToLibrary(t.key, saved.file);
      const picker = this._picker;
      if (picker) {
        picker.pending = { folder: saved.folder, file: saved.file, fileData: null };
        picker._ensureOption(saved.file);
        picker.fileSelect.value = saved.file;
        for (const o of [...picker.fileSelect.options]) if (o.value === t.key) o.remove();
      }
      this._emitChange();
      this.dispatchEvent(new CustomEvent("wam-media-library-changed", { bubbles: true, composed: true, detail: { kind, ...saved } }));
      return saved;
    } catch (err) {
      this._libraryError(err?.message || String(err));
      return null;
    } finally {
      if (btn) btn.disabled = false;
      this._refreshLibraryButton();
    }
  },
};

/** Install TO LIBRARY on a Controls prototype (methods the class defines itself win). */
export function installLibrarySave(proto) {
  for (const name of Object.getOwnPropertyNames(methods)) {
    if (Object.prototype.hasOwnProperty.call(proto, name)) continue;
    Object.defineProperty(proto, name, { ...Object.getOwnPropertyDescriptor(methods, name), enumerable: false, configurable: true });
  }
}
