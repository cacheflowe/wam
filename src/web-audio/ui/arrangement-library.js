import { canWriteSongs, saveSongToRepo, songSlug } from "../global/songs-store.js";
import { injectUiKitCSS } from "./ui-kit-css.js";
import { confirmPopover, alertPopover, promptPopover } from "./confirm-popover.js";
import { setIcon, setLabel } from "./icons.js";

const DB_NAME = "WamArrangementLibrary";
const STORE_NAME = "arrangements";
const DB_VERSION = 1;

async function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
}

const SORT_KEY = "wam_songs_sort_bundled";
/** Bundled-song sort modes: [id, label, tooltip]. Saved songs are always newest first. */
const SORTS = [
  ["recent", "Newest", "Newest first, by the date the song was created"],
  ["az", "A–Z", "Alphabetical"],
];

function readPref(key, fallback, allowed) {
  try {
    const v = localStorage.getItem(key);
    if (allowed.includes(v)) return v;
  } catch {}
  return fallback;
}

function writePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/** "just now" / "5m ago" / "3h ago" / "4d ago" / "Nov 3" / "Nov 3, 2025". */
/** A bundled song's created time (ms): meta.created, the loaded state's `created`, else its modified time. */
function songCreated(song) {
  const fromState = Date.parse(song?.state?.created);
  return song?.meta?.created ?? (Number.isFinite(fromState) ? fromState : null) ?? song?.meta?.modified ?? 0;
}

export function formatAge(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  const d = new Date(ms);
  const opts = { month: "short", day: "numeric" };
  if (d.getFullYear() !== new Date(now).getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(undefined, opts);
}

/** "118 bpm · 7 tracks" from a song-meta entry or factsFromState(). */
function songFacts({ bpm, instruments } = {}) {
  const bits = [];
  if (Number.isFinite(bpm)) bits.push(`${Math.round(bpm)} bpm`);
  if (Number.isFinite(instruments)) bits.push(`${instruments} track${instruments === 1 ? "" : "s"}`);
  return bits.join(" · ");
}

const factsFromState = (state) => ({ bpm: state?.transport?.bpm, instruments: state?.instruments?.length });

let _cssInjected = false;
function injectCSS() {
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const s = document.createElement("style");
  s.textContent = `
    wam-arrangement-library { display: flex; flex-direction: column; gap: 8px; }
    wam-arrangement-library .wam-al-section { display: flex; flex-direction: column; }
    wam-arrangement-library .wam-al-section[hidden] { display: none; }
    /* Each list scrolls within a moderate height; the panel itself never scrolls. */
    wam-arrangement-library [data-song-list="bundled"] .wam-list { max-height: min(40vh, 360px); }
    wam-arrangement-library [data-song-list="saved"] .wam-list { max-height: min(30vh, 260px); }
    wam-arrangement-library .wam-al-field { display: flex; align-items: center; gap: 8px; margin: 0; }
    wam-arrangement-library .wam-al-field > .wam-kit-title { flex: none; white-space: nowrap; }
    wam-arrangement-library .wam-al-field > input.wam-input { flex: 1 1 auto; }
    wam-arrangement-library .wam-al-sort { margin: 0 0 4px; }
  `;
  document.head.appendChild(s);
}

/**
 * <wam-arrangement-library> — the Songs drawer panel: save/load/share the
 * current song, the bundled songs (src/data/songs, with modified date, bpm and
 * track count from `song.meta`, see vite-plugins/wam-song-meta.js), and
 * arrangements saved in this browser (IndexedDB). Both lists filter by name
 * and the bundled list sorts Recent / A–Z (remembered per browser); saved songs
 * are newest first. Built from the shared UI kit (ui-kit-css.js).
 *
 * Events: arrangement-save {name, callback(state)}, arrangement-load {state, name, slug},
 * arrangement-export {callback(state)}.
 */
export default class WebAudioArrangementLibrary extends HTMLElement {
  constructor() {
    super();
    this._built = false;
    this._sampleSongs = [];
    this._savedItems = [];
    this._activeSampleSlug = "";
    this._activeSavedId = "";
    this._filter = "";
    this.repoSaveEnabled = canWriteSongs();
  }

  connectedCallback() {
    if (!this._built) this._buildUI();
    this._refreshList();
  }

  _buildUI() {
    this._built = true;
    injectUiKitCSS();
    injectCSS();

    const mkBtn = (label, { title = "", tone = null, onClick } = {}) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-btn";
      setLabel(b, label);
      if (title) b.title = title;
      if (tone) b.dataset.tone = tone;
      if (onClick) b.addEventListener("click", onClick);
      return b;
    };

    // "Song title" label + field on one row, then Save (browser) + Save to repo (dev).
    const titleField = document.createElement("label");
    titleField.className = "wam-al-field";
    const titleLabel = document.createElement("span");
    titleLabel.className = "wam-kit-title";
    titleLabel.textContent = "Song title";
    this._nameInput = document.createElement("input");
    this._nameInput.type = "text";
    this._nameInput.className = "wam-input";
    this._nameInput.placeholder = "Enter a title, then Save";
    titleField.append(titleLabel, this._nameInput);
    const saveRow = document.createElement("div");
    saveRow.className = "wam-grid-2";
    this._nameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this._handleSave();
    });
    this._saveBtn = mkBtn("Save to browser", { tone: "accent", title: "Save the current song in this browser", onClick: () => this._handleSave() });
    this._repoSaveBtn = mkBtn("icon:save Save to repo", {
      title: "Write src/data/songs/<slug>.json in the repo (dev server)",
      onClick: () => this._handleRepoSave(),
    });
    this._repoSaveBtn.hidden = !this.repoSaveEnabled;
    // Without the dev-only repo button, Save to browser spans the whole row.
    if (!this.repoSaveEnabled) this._saveBtn.dataset.span = "2";
    saveRow.append(this._saveBtn, this._repoSaveBtn);

    // JSON in/out: a 2 × 2 grid (clipboard row, file row).
    const ioRow = document.createElement("div");
    ioRow.className = "wam-grid-2";
    ioRow.append(
      mkBtn("Copy JSON", { title: "Copy the current song as JSON", onClick: () => this._handleCopyJSON() }),
      mkBtn("Paste JSON", { title: "Load a song from JSON on the clipboard", onClick: () => this._handlePasteJSON() }),
      mkBtn("Export .json", { title: "Download the current song as a .json file", onClick: () => this._handleExport() }),
      mkBtn("Import .json", { title: "Load a song from a .json file", onClick: () => this._fileInput.click() }),
    );

    this._fileInput = document.createElement("input");
    this._fileInput.type = "file";
    this._fileInput.accept = ".json";
    this._fileInput.hidden = true;
    this._fileInput.addEventListener("change", (e) => this._handleImport(e));

    this._statusEl = document.createElement("div");
    this._statusEl.className = "wam-song-repo-status wam-kit-status";
    this._statusEl.hidden = true;

    this._filterInput = document.createElement("input");
    this._filterInput.type = "search";
    this._filterInput.className = "wam-input";
    this._filterInput.placeholder = "Filter songs…";
    this._filterInput.setAttribute("aria-label", "Filter songs");
    this._filterInput.addEventListener("input", () => {
      this._filter = this._filterInput.value.trim().toLowerCase();
      this._renderSampleSongs();
      this._renderSaved();
    });

    this._sort = readPref(SORT_KEY, "az", SORTS.map((o) => o[0]));

    const mkSection = (kind, title, sortable) => {
      const sec = document.createElement("section");
      sec.className = "wam-al-section";
      sec.dataset.songList = kind;
      const head = document.createElement("div");
      head.className = "wam-kit-head";
      const h = document.createElement("h4");
      h.className = "wam-kit-title";
      h.textContent = title;
      const count = document.createElement("span");
      count.className = "wam-kit-count";
      head.append(h, count);
      sec.appendChild(head);
      let seg = null;
      if (sortable) {
        const sortRow = document.createElement("div");
        sortRow.className = "wam-row wam-al-sort";
        seg = document.createElement("div");
        seg.className = "wam-seg";
        seg.setAttribute("role", "group");
        seg.setAttribute("aria-label", `Sort ${title.toLowerCase()}`);
        for (const [id, label, tip] of SORTS) {
          const b = mkBtn(label, { title: `Sort: ${tip}` });
          b.dataset.sort = id;
          b.addEventListener("click", () => this.setSort(id));
          seg.appendChild(b);
        }
        const sortLabel = document.createElement("span");
        sortLabel.className = "wam-kit-hint";
        sortLabel.textContent = "Sort";
        sortRow.append(sortLabel, seg);
        sec.appendChild(sortRow);
      }
      const list = document.createElement("div");
      list.className = "wam-list";
      sec.appendChild(list);
      return { sec, count, seg, list };
    };
    this._bundled = mkSection("bundled", "Bundled songs", true);
    this._saved = mkSection("saved", "Saved in this browser (newest first)", false);
    this._syncSegs();

    this.append(titleField, saveRow, ioRow, this._fileInput, this._statusEl, this._filterInput, this._bundled.sec, this._saved.sec);
    this._renderSampleSongs();
    this._renderSaved();
  }

  /** Bundled-song sort: "recent" | "az"; remembered per browser. */
  setSort(id) {
    if (!SORTS.some((o) => o[0] === id)) return;
    this._sort = id;
    writePref(SORT_KEY, id);
    this._syncSegs();
    this._renderSampleSongs();
  }

  _syncSegs() {
    this._bundled?.seg?.querySelectorAll("[data-sort]").forEach((b) => b.toggleAttribute("data-active", b.dataset.sort === this._sort));
  }

  setSampleSongs(songs) {
    this._sampleSongs = songs || [];
    if (this._built) this._renderSampleSongs();
  }

  syncSongName(name) {
    if (!name) return;
    if (this._nameInput) this._nameInput.value = name;
    const slug = songSlug(name);
    const match = this._sampleSongs.find(
      (s) => (s.slug || songSlug(s.name)) === slug || (s.slug || "").replace(/-/g, "") === slug.replace(/-/g, ""),
    );
    this._activeSampleSlug = match ? match.slug || slug : "";
    const saved = this._savedItems.find((i) => i.id === this._activeSavedId);
    if (match || (saved && (saved.name || "").toLowerCase() !== String(name).toLowerCase())) this._activeSavedId = "";
    if (this._built) {
      this._renderSampleSongs();
      this._renderSaved();
    }
  }

  clearSongName() {
    if (this._nameInput) this._nameInput.value = "";
    this._activeSampleSlug = "";
    this._activeSavedId = "";
    if (this._built) {
      this._renderSampleSongs();
      this._renderSaved();
    }
  }

  _matchesFilter(...texts) {
    if (!this._filter) return true;
    return texts.some((t) => String(t ?? "").toLowerCase().includes(this._filter));
  }

  _renderSampleSongs() {
    if (!this._bundled) return;
    const { sec, count, list } = this._bundled;
    sec.hidden = !this._sampleSongs.length;
    if (!this._sampleSongs.length) return;

    const songs = this._orderedSampleSongs();
    count.textContent = this._filter ? `${songs.length}/${this._sampleSongs.length}` : String(this._sampleSongs.length);

    list.replaceChildren();
    if (!songs.length) {
      list.appendChild(this._empty("No bundled songs match."));
      return;
    }
    for (const { song, slug } of songs) {
      const active = slug === this._activeSampleSlug;
      const facts = songFacts(song.meta ?? factsFromState(song.state));
      const created = songCreated(song);
      const modified = song.meta?.modified;
      const row = this._row({
        name: song.name,
        sub: facts ? `${facts} · ${slug}.json` : `${slug}.json`,
        meta: formatAge(created),
        metaTitle: [
          created ? `Created ${new Date(created).toLocaleString()}` : "",
          modified ? `Modified ${new Date(modified).toLocaleString()}` : "",
        ].filter(Boolean).join(" · "),
        active,
      });
      row.dataset.slug = slug;
      row.title = `Load "${song.name}"`;
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        this._loadSample(slug);
      });
      if (active && this.repoSaveEnabled) {
        const overwriteBtn = document.createElement("button");
        overwriteBtn.type = "button";
        overwriteBtn.className = "wam-btn wam-repo-overwrite-btn";
        setIcon(overwriteBtn, "save", "Overwrite");
        overwriteBtn.title = `Save the current playground state over src/data/songs/${slug}.json`;
        overwriteBtn.addEventListener("click", () => this._handleRepoSave(slug));
        row.querySelector(".wam-list-actions").appendChild(overwriteBtn);
      }
      list.appendChild(row);
    }
  }

  /** Bundled songs as the panel lists them (current filter and sort): [{ song, slug }]. */
  _orderedSampleSongs() {
    const songs = this._sampleSongs
      .map((song) => ({ song, slug: song.slug || songSlug(song.name) }))
      .filter(({ song, slug }) => this._matchesFilter(song.name, slug));
    const byName = (a, b) => a.song.name.localeCompare(b.song.name, undefined, { sensitivity: "base", numeric: true });
    if (this._sort === "recent") {
      songs.sort((a, b) => songCreated(b.song) - songCreated(a.song) || byName(a, b));
    } else {
      songs.sort(byName);
    }
    return songs;
  }

  /**
   * Load the next (+1) or previous (-1) bundled song in list order, wrapping
   * around. Steps from the last bundled song requested here, so repeated
   * presses while a load is queued for the next bar keep advancing.
   * Used by lock-screen / hardware next & previous track (media-session.js).
   */
  stepSampleSong(delta = 1) {
    const songs = this._orderedSampleSongs();
    if (!songs.length) return;
    const from = this._lastSampleSlug || this._activeSampleSlug;
    const i = songs.findIndex((s) => s.slug === from);
    const next = i < 0 ? (delta > 0 ? 0 : songs.length - 1) : (i + delta + songs.length) % songs.length;
    return this._loadSample(songs[next].slug);
  }

  async _loadSample(slug) {
    const song = this._sampleSongs.find((s) => (s.slug || songSlug(s.name)) === slug);
    if (!song) return;
    this._lastSampleSlug = slug;
    const state = song.state ?? (await song.load?.());
    if (!state) return;
    this._activeSavedId = "";
    this._fireLoad(state, state.songName || song.name, slug);
    this._renderSampleSongs();
    this._renderSaved();
  }

  /** A list row: name, sub line, right-aligned meta, and an actions slot. */
  _row({ name, sub = "", meta = "", metaTitle = "", active = false }) {
    const row = document.createElement("div");
    row.className = "wam-list-row";
    row.dataset.clickable = "";
    if (active) row.dataset.active = "";
    const main = document.createElement("div");
    main.className = "wam-list-main";
    const n = document.createElement("span");
    n.className = "wam-list-name";
    n.textContent = name || "Untitled";
    main.appendChild(n);
    if (sub) {
      const s = document.createElement("span");
      s.className = "wam-list-sub";
      s.textContent = sub;
      main.appendChild(s);
    }
    const m = document.createElement("span");
    m.className = "wam-list-meta";
    m.textContent = meta;
    if (metaTitle) m.title = metaTitle;
    const actions = document.createElement("span");
    actions.className = "wam-list-actions";
    row.append(main, m, actions);
    return row;
  }

  _empty(text) {
    const d = document.createElement("div");
    d.className = "wam-kit-empty";
    d.textContent = text;
    return d;
  }

  async _refreshList() {
    let items = [];
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      items = await new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      console.warn("Failed to load library items", e);
      items = [];
    }
    this._savedItems = items;
    this._renderSaved();
  }

  _renderSaved() {
    if (!this._saved) return;
    const { count, list } = this._saved;
    const all = this._savedItems;
    const items = all.filter((i) => this._matchesFilter(i.name));
    items.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    count.textContent = this._filter ? `${items.length}/${all.length}` : String(all.length);

    list.replaceChildren();
    if (!all.length) {
      list.appendChild(this._empty("Nothing saved yet. Name the song and press Save."));
      return;
    }
    if (!items.length) {
      list.appendChild(this._empty("No saved songs match."));
      return;
    }
    for (const item of items) {
      const row = this._row({
        name: item.name,
        sub: songFacts(factsFromState(item.state)),
        meta: formatAge(item.timestamp),
        metaTitle: item.timestamp ? `Saved ${new Date(item.timestamp).toLocaleString()}` : "",
        active: item.id === this._activeSavedId,
      });
      row.dataset.id = item.id;
      row.title = `Load "${item.name || "Untitled"}"`;
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        this._activeSavedId = item.id;
        this._fireLoad(item.state, item.name);
        this._renderSampleSongs();
        this._renderSaved();
      });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "wam-btn";
      del.dataset.tone = "danger";
      setIcon(del, "x");
      del.title = `Delete "${item.name || "Untitled"}" from this browser`;
      del.setAttribute("aria-label", del.title);
      del.addEventListener("click", () => this._handleDelete(item.id));
      row.querySelector(".wam-list-actions").appendChild(del);
      list.appendChild(row);
    }
  }

  _handleSave() {
    const name = this._nameInput.value.trim() || "Untitled Arrangement";
    this.dispatchEvent(
      new CustomEvent("arrangement-save", {
        detail: {
          name,
          callback: async (state) => {
            try {
              const db = await openDB();

              // Check for existing arrangement with the same name
              const readTx = db.transaction(STORE_NAME, "readonly");
              const readStore = readTx.objectStore(STORE_NAME);
              const items = await new Promise((resolve, reject) => {
                const req = readStore.getAll();
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
              });

              const existing = items.find((i) => i.name.toLowerCase() === name.toLowerCase());
              let id = generateId();
              if (existing) {
                if (
                  !(await confirmPopover(`An arrangement named "${existing.name}" already exists. Do you want to update it?`, {
                    confirmLabel: "Overwrite",
                    tone: "accent",
                  }))
                ) {
                  return; // Cancel save
                }
                id = existing.id; // Overwrite the existing entry
              }

              const tx = db.transaction(STORE_NAME, "readwrite");
              const store = tx.objectStore(STORE_NAME);
              const savedName = existing ? existing.name : name;
              store.put({ id, name: savedName, state, timestamp: Date.now() });
              tx.oncomplete = () => {
                this._activeSavedId = id;
                this._activeSampleSlug = "";
                this._showStatus(`Saved "${savedName}" in this browser`);
                this._refreshList();
                this._renderSampleSongs();
              };
            } catch (e) {
              console.error("Failed to save", e);
            }
          },
        },
      }),
    );
  }

  async _handleDelete(id) {
    if (!(await confirmPopover("Are you sure you want to delete this arrangement?", { confirmLabel: "Delete", tone: "danger" }))) return;
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => this._refreshList();
    } catch (e) {
      console.error("Failed to delete", e);
    }
  }

  _showStatus(msg, isError = false) {
    if (!this._statusEl) return;
    this._statusEl.textContent = msg;
    if (isError) this._statusEl.dataset.level = "error";
    else delete this._statusEl.dataset.level;
    this._statusEl.hidden = false;
    clearTimeout(this._statusTimer);
    if (!isError) this._statusTimer = setTimeout(() => (this._statusEl.hidden = true), 4000);
  }

  async _handleRepoSave(explicitSlug = null) {
    const existingSong = explicitSlug
      ? this._sampleSongs.find((s) => (s.slug || songSlug(s.name)) === explicitSlug)
      : null;
    const rawName =
      existingSong?.state?.songName || existingSong?.name || this._nameInput.value.trim() || this._activeSampleSlug || "";
    const slug = explicitSlug || songSlug(rawName);
    if (!slug) {
      await alertPopover("Enter a song name first to save to src/data/songs/.");
      return;
    }
    const displayName =
      rawName || slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    const match = this._sampleSongs.find((s) => (s.slug || songSlug(s.name)) === slug);
    if (
      match &&
      !(await confirmPopover(`Overwrite bundled song "src/data/songs/${slug}.json"?`, {
        confirmLabel: "Overwrite",
        tone: "accent",
      }))
    ) {
      return;
    }

    this.dispatchEvent(
      new CustomEvent("arrangement-save", {
        detail: {
          name: displayName,
          callback: async (state) => {
            try {
              const payload = { ...state, songName: displayName };
              await saveSongToRepo(slug, payload);
              const meta = { ...(match?.meta ?? {}), modified: Date.now(), ...factsFromState(payload), name: displayName };
              if (!meta.created) meta.created = Date.now();
              if (match) {
                match.name = displayName;
                match.state = payload;
                match.meta = meta;
              } else {
                this._sampleSongs.push({ slug, name: displayName, state: payload, meta });
              }
              this._activeSampleSlug = slug;
              this._nameInput.value = displayName;
              this._renderSampleSongs();
              this._showStatus(`Saved to src/data/songs/${slug}.json`);
            } catch (err) {
              console.error(err);
              this._showStatus(`Repo save failed: ${err.message}`, true);
            }
          },
        },
      }),
    );
  }

  _fireLoad(state, name, slug = null) {
    if (name) this._nameInput.value = name;
    this._activeSampleSlug = slug || "";
    this._lastSampleSlug = slug || "";
    this.dispatchEvent(
      new CustomEvent("arrangement-load", {
        detail: { state, name, slug: this._activeSampleSlug || null },
      }),
    );
  }

  _handleExport() {
    this.dispatchEvent(
      new CustomEvent("arrangement-export", {
        detail: {
          callback: (state) => {
            const name = this._nameInput.value.trim() || "Wam_Arrangement";
            const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.style.display = "none";
            a.href = url;
            a.download = `${name.replace(/\\W+/g, "_")}.json`;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
            }, 100);
          },
        },
      }),
    );
  }

  _handleCopyJSON() {
    this.dispatchEvent(
      new CustomEvent("arrangement-export", {
        detail: {
          callback: (state) => {
            const jsonText = JSON.stringify(state, null, 2);
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(jsonText).then(
                () => alertPopover("JSON copied to clipboard! You can paste it to a friend."),
                () => promptPopover("Copy this JSON:", jsonText, { confirmLabel: "Done", multiline: true, readOnly: true }),
              );
            } else {
              promptPopover("Copy this JSON:", jsonText, { confirmLabel: "Done", multiline: true, readOnly: true });
            }
          },
        },
      }),
    );
  }

  async _handlePasteJSON() {
    let text = "";
    // Try reading gracefully from clipboard
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        text = await navigator.clipboard.readText();
      }
    } catch (e) {
      // Permission denied or not supported; just fall through to the prompt
    }

    // Only prompt if we didn't automatically get JSON from the clipboard
    if (!text || !text.trim().startsWith("{")) {
      text = await promptPopover("Paste your arrangement JSON here:", "", {
        confirmLabel: "Load",
        multiline: true,
      });
    }

    if (!text || !text.trim()) return;

    try {
      const state = JSON.parse(text);
      const name = state.songName || "Pasted Arrangement";
      this._fireLoad(state, name);
    } catch (err) {
      await alertPopover("Failed to parse the pasted JSON. Ensure you copied the entire configuration correctly.", {
        tone: "danger",
      });
    }
  }

  _handleImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const state = JSON.parse(ev.target.result);
        const name = state.songName || file.name.replace(".json", "");
        this._fireLoad(state, name);
      } catch (err) {
        alertPopover("Failed to parse JSON file.", { tone: "danger" });
      }
    };
    reader.readAsText(file);
    e.target.value = ""; // reset
  }
}

if (!customElements.get("wam-arrangement-library")) {
  customElements.define("wam-arrangement-library", WebAudioArrangementLibrary);
}
