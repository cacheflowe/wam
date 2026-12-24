import { canWriteSongs, saveSongToRepo, songSlug } from "../global/songs-store.js";
import { injectUiKitCSS } from "./ui-kit-css.js";
import { confirmPopover, alertPopover, promptPopover } from "./confirm-popover.js";
import { setIcon, setLabel } from "./icons.js";
import { songLibrary } from "../global/storage/song-library.js";
import { describeStorage } from "../global/storage/storage-info.js";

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

/**
 * Resolves once the browser has painted, so a tap shows before a long task starts.
 * Hidden pages (lock-screen Next) get no animation frames: don't wait there.
 */
function afterPaint() {
  if (typeof requestAnimationFrame !== "function" || document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const fallback = setTimeout(resolve, 150);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(fallback);
        resolve();
      }, 0),
    );
  });
}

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
    wam-arrangement-library .wam-al-pending { flex: none; font-size: .68rem; color: var(--wam-ui-accent, #818cf8); }
    wam-arrangement-library .wam-list-row[data-pending] { background: color-mix(in srgb, var(--wam-ui-accent, #818cf8) 24%, transparent); }
    wam-arrangement-library .wam-list-row[data-pending] .wam-list-meta { display: none; }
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
 * A tapped song's row reads "Loading…" at once, then "Next" while it waits for its bar.
 * Only the last song tapped loads: an earlier one still downloading is dropped.
 *
 * Events: arrangement-save {name, callback(state)}, arrangement-load-start (a song was picked;
 * its file may still download), arrangement-load {state, name, slug} (the listener sets
 * `detail.queued = true` when the song waits for a bar),
 * arrangement-export {callback(state)}.
 */
export default class WebAudioArrangementLibrary extends HTMLElement {
  constructor() {
    super();
    this._built = false;
    this._sampleSongs = [];
    this._savedItems = [];
    /** Saved-songs storage (global/storage/song-library.js); swappable for tests. */
    this.library = songLibrary;
    this._activeSampleSlug = "";
    this._activeSavedId = "";
    this._filter = "";
    /** The song being loaded: { key: "sample:slug" | "saved:id", phase: "loading" | "next" }. */
    this._pending = null;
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
    // Storage readout: how much this site keeps in the browser (songs, autosaves, samples, presets).
    this._usageEl = document.createElement("p");
    this._usageEl.className = "wam-kit-hint wam-al-usage";
    this._usageEl.hidden = true;
    this._saved.sec.appendChild(this._usageEl);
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
    if (this._pending?.phase === "next") {
      if (this._pending.key.startsWith("saved:")) {
        this._activeSavedId = this._savedItems.find((i) => `saved:${i.id}` === this._pending.key)?.id ?? "";
      }
      this._pending = null;
    }
    const saved = this._savedItems.find((i) => i.id === this._activeSavedId);
    if (match || (saved && (saved.name || "").toLowerCase() !== String(name).toLowerCase())) this._activeSavedId = "";
    if (this._built) {
      this._renderSampleSongs();
      this._renderSaved();
    }
  }

  clearSongName() {
    if (this._pending?.phase === "next") this._pending = null;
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
    this._syncPending();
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
    await this._requestLoad(`sample:${slug}`, song.name, async () => {
      const state = song.state ?? (await song.load?.());
      if (!state) throw new Error("the song file is empty");
      return () => {
        this._activeSavedId = "";
        return this._fireLoad(state, state.songName || song.name, slug);
      };
    });
  }

  /**
   * Load a picked song: mark its row, let that paint, then load. A newer pick
   * replaces this one, and picking the same song again while it loads does nothing.
   * @param {string} key row key, see `_pending`
   * @param {() => Promise<() => boolean>} prepare fetches the song; the function it returns loads it
   */
  async _requestLoad(key, name, prepare) {
    if (this._pending?.key === key) return;
    const pending = { key, phase: "loading" };
    this._pending = pending;
    this._syncPending();
    this.dispatchEvent(new CustomEvent("arrangement-load-start"));
    try {
      const [fire] = await Promise.all([prepare(), afterPaint()]);
      if (this._pending !== pending) return;
      if (fire()) pending.phase = "next";
      else this._pending = null;
    } catch (e) {
      if (this._pending !== pending) return;
      this._pending = null;
      console.error(`Failed to load "${name}"`, e);
      this._showStatus(`Couldn't load "${name}": ${e?.message ?? e}`, true);
    }
    this._renderSampleSongs();
    this._renderSaved();
  }

  /** Forget a picked song that is still downloading (New Song does this). */
  cancelPendingLoad() {
    this._pending = null;
    this._syncPending();
  }

  /** Show the pending song on its row, without rebuilding the lists. */
  _syncPending() {
    for (const row of this.querySelectorAll(".wam-list-row")) {
      const key = row.dataset.slug != null ? `sample:${row.dataset.slug}` : `saved:${row.dataset.id}`;
      const phase = this._pending?.key === key ? this._pending.phase : null;
      let tag = row.querySelector(".wam-al-pending");
      if (!phase) {
        tag?.remove();
        delete row.dataset.pending;
        row.removeAttribute("aria-busy");
        continue;
      }
      if (!tag) {
        tag = document.createElement("span");
        tag.className = "wam-al-pending";
        tag.setAttribute("role", "status");
        row.querySelector(".wam-list-main").after(tag);
      }
      tag.textContent = phase === "next" ? "Next" : "Loading…";
      row.dataset.pending = phase;
      row.setAttribute("aria-busy", "true");
    }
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
      items = await this.library.list();
    } catch (e) {
      console.warn("Failed to load library items", e);
      items = [];
    }
    this._savedItems = items;
    this._renderSaved();
    this._renderUsage();
  }

  async _renderUsage() {
    if (!this._usageEl) return;
    const info = await this.describeStorage().catch(() => null);
    this._usageEl.hidden = !info;
    if (!info) return;
    this._usageEl.textContent = info.text;
    this._usageEl.title = info.title;
  }

  /** Storage readout source (swappable for tests). */
  describeStorage() {
    return describeStorage();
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
        this._requestLoad(`saved:${item.id}`, item.name, async () => () => {
          this._activeSavedId = item.id;
          return this._fireLoad(item.state, item.name);
        });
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
    this._syncPending();
  }

  _handleSave() {
    const name = this._nameInput.value.trim() || "Untitled Arrangement";
    this.dispatchEvent(
      new CustomEvent("arrangement-save", {
        detail: {
          name,
          callback: async (state) => {
            try {
              const existing = await this.library.findByName(name);
              if (
                existing &&
                !(await confirmPopover(`An arrangement named "${existing.name}" already exists. Do you want to update it?`, {
                  confirmLabel: "Overwrite",
                  tone: "accent",
                }))
              ) {
                return; // Cancel save
              }
              // Overwrite keeps the existing entry (and its name's spelling).
              const saved = await this.library.save({ id: existing?.id, name: existing ? existing.name : name, state });
              this._activeSavedId = saved.id;
              this._activeSampleSlug = "";
              this._showStatus(`Saved "${saved.name}" in this browser`);
              this._refreshList();
              this._renderSampleSongs();
            } catch (e) {
              console.error("Failed to save", e);
              this._showStatus(`Couldn't save in this browser: ${e?.message ?? e}`, true);
            }
          },
        },
      }),
    );
  }

  async _handleDelete(id) {
    if (!(await confirmPopover("Are you sure you want to delete this arrangement?", { confirmLabel: "Delete", tone: "danger" }))) return;
    try {
      await this.library.remove(id);
      this._refreshList();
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

  /** Hand the song to the app. Returns true when it was queued for a later bar. */
  _fireLoad(state, name, slug = null) {
    if (name) this._nameInput.value = name;
    this._activeSampleSlug = slug || "";
    this._lastSampleSlug = slug || "";
    const detail = { state, name, slug: this._activeSampleSlug || null, queued: false };
    this.dispatchEvent(new CustomEvent("arrangement-load", { detail }));
    return detail.queued;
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
      this.cancelPendingLoad();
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
        this.cancelPendingLoad();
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
