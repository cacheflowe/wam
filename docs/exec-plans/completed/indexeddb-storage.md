# Plan: IndexedDB Storage (Songs, Autosave, Presets, Media)

Status: **Completed (2026-12-19).** All seven steps built: `global/storage/wam-db.js` + `storage-info.js` (`tests/wam-db.test.js`), the media store (`media-store.js`, `tests/media-store.test.js`), the autosave in IndexedDB (`app/playground-autosave.js`, `tests/playground-autosave.test.js`), user presets (`user-presets.js`, `tests/user-presets-store.test.js`), saved songs (`song-library.js`, `tests/song-library.test.js`), the Songs panel storage readout, and docs. Living docs: [RELIABILITY.md](../../RELIABILITY.md) *Browser storage*, [DESIGN.md §11](../../DESIGN.md#11-browser-storage-one-database-media-by-reference), [learnings/browser-storage.md](../../learnings/browser-storage.md)
Owner: Justin Gitlin
Created: 2026-12-19

## Goal

Put everything **big or valuable** the browser keeps for wam in one IndexedDB database behind one async module, so that:

- dropped samples, video clips and (later) mic recordings survive a reload whatever their size, instead of hitting the ~5 MB localStorage limit;
- media is stored once as binary (`Blob`), not as base64 text (~33% bigger) copied into every autosave and saved song;
- the sample recorder, wave editor and Video Slicer have one place to keep audio / video ([video-slicer.md](../active/video-slicer.md), roadmap *Sample Recorder & Wave Editor Notes*).

**Not a goal:** moving every setting. Small UI prefs stay in localStorage (see *What stays*).

## What we have today (checked 2026-12-19)

| Data | Where | Notes |
|---|---|---|
| Saved songs (Songs panel) | **IndexedDB already**: DB `WamArrangementLibrary`, store `arrangements` (`ui/arrangement-library.js`) | Its own hand-rolled `openDB()`; songs stored as full JSON, embedded media inline as `data:` URLs |
| Playground autosave | localStorage `wam_playground:tab:<id>` (+ `:backup`, legacy `wam_playground_settings`) via `app/playground-autosave.js` | Synchronous; prunes old tab saves on `QuotaExceededError`; tab id in sessionStorage. Startup restore (`playground.js`, `this._autosave.load()`) already runs inside an `async` path |
| User presets | localStorage `wam-user-presets-<Class>` (`ui/controls/preset-panel.js`, `global/presets.js` bundle export / import) | Small JSON, but grows with use and is user work worth keeping |
| Embedded media | `fileData` `data:` URLs inside song state (sampler, Break Slicer, Loop Player, Video Slicer, `sample-folder-picker.js`) | Video Slicer warns above `AUTOSAVE_EMBED_LIMIT` (3 MB) that a clip is too big for the autosave |
| Small prefs | localStorage: theme, UI sounds, jam mode, scope view / tap, MIDI input, Launchpad swap, sync settings, panel open / docked states, song sort, preset-lab instrument / guide | Read synchronously while the page draws |

## Design

### One module, one database

`src/web-audio/global/storage/` (no runtime dependency; a small promise wrapper over IndexedDB, ~100 lines):

- `wam-db.js`: opens DB **`wam`** with versioned upgrades, and exposes `get / put / delete / list(prefix) / tx` with promise results. One shared connection; closes on `versionchange` so another tab can upgrade.
- Stores:
  - `autosave` — per-tab saves and the backup (key `tab:<id>`, `backup`), value `{ savedAt, state }`
  - `songs` — saved songs (moved from `WamArrangementLibrary`)
  - `presets` — key `<Class>`, value the same `{ name: params }` map as today
  - `media` — `Blob`s keyed by content hash (SHA-256 via `crypto.subtle`), plus `{ type, size, name, createdAt }`
  - `meta` — schema version, migration flags
- `storage-info.js`: `navigator.storage.estimate()` for a usage readout and `navigator.storage.persist()` (asks the browser not to evict the data).

### Media by reference inside the browser, inline outside it

*As built (step 2):* the **live song keeps its `data:` URLs**; references exist only in browser storage. `mediaStore.externalize(state)` (sync) runs inside each autosave write and `_applyState()` inlines references back, so share links, downloads and repo saves, all built from the live state, can't contain a reference. The autosave waits for new media to be stored (except at page close, when it writes it inline). After each save `ensure()` re-stores any reference another tab's sweep removed. Checked in Chrome: an 11.9 MB dropped clip left a 1.5 K-character autosave and came back after a reload with all frames.

- When a sample / clip / recording is loaded or dropped, its bytes go into `media` once, and the in-browser song state carries a reference, e.g. `fileData: "wam-media:<hash>"`, instead of a `data:` URL.
- **Anything that leaves the browser is inlined back**: downloaded song files, share links, repo song save (dev), the preset bundle export. So song JSON on disk keeps today's portable format, and older songs load unchanged.
- Loading a `data:` URL (old songs, files dropped on the page) stores it into `media` and swaps in the reference.
- **Clean-up:** a media entry is deleted when no autosave or saved song references it. Run a mark-and-sweep at startup (after restore) rather than keeping counts, which are easy to get wrong across tabs.
- The Video Slicer's 3 MB autosave warning goes away; the limit becomes the browser quota, reported by `storage-info.js` if a write fails.

### Autosave

- Same behaviour as today (per-tab keys, debounce, backup, recent list for Recover, prune to 6 tabs), now async against the `autosave` store.
- **Flushing at close:** IndexedDB writes are async, and a transaction started in `pagehide` isn't guaranteed to finish. So:
  - save on `visibilitychange → hidden` (this fires earlier than `pagehide` and is the reliable point on mobile), as well as on the debounce;
  - **and** in `pagehide` write a synchronous localStorage copy of the latest state. It stays small, because media are references now. On startup, use whichever of the two copies is newer (`savedAt`). *(decided: yes)*
- Migration: on first run, move the localStorage tab saves, backup and legacy key into the store, then delete them from localStorage once the write is confirmed.

*As built (step 3):* `PlaygroundAutosave` takes `db`; it keeps an in-memory copy of the store so `load()` / `recent()` / `loadBackup()` stay synchronous, and the playground awaits `ready()` before restoring. `ready()` / `refresh()` merge localStorage copies (close-time copies and pre-IndexedDB saves, legacy key → `wam_playground:legacy`), slim any inline media out of stored saves, and remove the copies. A save made before `ready()` is never replaced by an older stored copy. The localStorage-only mode is unchanged (no `db`, no IndexedDB, or it fails to open). Checked in Chrome: an old localStorage save migrated and loaded; an edit made just before a reload survived; the 11.9 MB clip test still leaves a 1.5 K-character save.

### Presets

- `PresetPanel` user presets read from / write to the `presets` store. The panel already re-renders its list after loading, so an async first read is fine; until then it shows the built-in presets.
- `serializeUserPresetsBundle` / `importUserPresetsBundle` stay synchronous (they read and write the in-memory store); the bundle file format doesn't change.

*As built (step 4):* `userPresets` keeps every class's presets in memory; `get()` returns a copy, `set()` replaces the class (empty map deletes). Loading starts on first use and fires `change` (`cls: null`) when done; before that, `get()` falls back to the old localStorage key so migrating presets still show. Saves made before loading finishes are kept. The panel re-lists on `change` (keeping the selected preset) and stops listening once it's removed from the page. Checked in Chrome: an old localStorage preset migrated and the key was removed; a preset saved in one tab appeared in a second tab's list without a reload.
- Other tabs learn about changes through a `BroadcastChannel("wam-storage")` message, since IndexedDB has no `storage` event.

### Saved songs

- Move `WamArrangementLibrary/arrangements` into `wam/songs` once, then delete the old database (`indexedDB.deleteDatabase`). Media inside saved songs is pulled out into `media` during that move.
- `arrangement-library.js` drops its own `openDB()` and uses `wam-db.js`.

*As built (step 5):* `songLibrary` (`global/storage/song-library.js`) owns the `songs` store: `list()` (newest first), `findByName()`, `save({ id?, name, state })` (media out of line via `externalizeAll`; asks `persist()`), `remove()`, `referencedMedia()`. The migration checks `indexedDB.databases()` first so it never creates the old database just to look; a song already in `songs` with the same id and a newer or equal timestamp is kept. **The startup media sweep now also keeps media referenced by saved songs** (`PlaygroundAutosave` option `otherMediaRefs`); if saved songs can't be read, the sweep is skipped. The Songs panel (`this.library`, swappable) shows an error status if a save fails. Checked in Chrome: two songs seeded in the old database (one with an 11.9 MB clip inline) moved over, the old database was deleted, the clip song became a 213-character record, loading it from the panel restored all 240 frames with the live state inline, and the sweep kept its media.

### What stays in localStorage

Small prefs that are read while the page draws: theme, UI sounds, jam mode, scope prefs, MIDI input, Launchpad swap, sync settings, panel open / docked states, sort orders, preset-lab picks. They're tiny, and an async read would flash the default state first. sessionStorage keeps the tab id.

## Steps

1. *(Built 2026-12-19)* **`wam-db.js` + `storage-info.js` + tests.** Use `fake-indexeddb` as a dev dependency in Vitest: each test passes a fresh `IDBFactory` from it, so nothing global changes for other tests. *(decided: yes)*
2. *(Built 2026-12-19)* **Media store.** Hash and store, resolve `wam-media:` references to `Blob` / object URL / `ArrayBuffer` for the sample instruments and the Video Slicer, inline on export, sweep. Tests: round trip, dedupe by hash, the sweep keeps referenced media and drops the rest, export never contains a `wam-media:` reference.
3. *(Built 2026-12-19)* **Autosave move** with migration and the pagehide localStorage copy. Tests: migration from each old key, newest-copy-wins, prune, Recover list, quota failure reported through `onStatus`.
4. *(Built 2026-12-19)* **Presets move** with migration and the BroadcastChannel message.
5. *(Built 2026-12-19)* **Saved songs move** from `WamArrangementLibrary`, media pulled out.
6. *(Built 2026-12-19)* **Persistence and usage.** Ask for `navigator.storage.persist()` the first time the user saves a song or drops media *(decided: first save)*, and show usage in the Songs panel (e.g. "Using 42 MB of browser storage").
   *As built:* `songLibrary.save()` asks on every save (`requestPersistentStorage()` asks at most once per page load); the media store asks when new media is stored **only while `navigator.userActivation.isActive`**, so startup migration and background saves never prompt. The Songs panel shows `describeStorage()` (`storage-info.js`) under *Saved in this browser*: "Using 72 KB of browser storage", "(kept)" when persistent, and a tooltip with the quota and whether the browser may clear it; hidden where `estimate()` isn't available. It refreshes with the list (open, save, delete). Usage is the whole site's, not only songs.
7. *(Built 2026-12-19)* **Docs:** RELIABILITY (storage, quota, eviction, private browsing), FRONTEND (persistence), BACKEND (`fileData` references), INTEGRATION (song file format unchanged), the Video Slicer plan (embed limit gone), and a learnings entry for anything surprising.

## Risks

- **Eviction.** Without `persist()` granted, browsers may clear site storage under disk pressure, and Safari can clear script-written storage for a site not visited in 7 days (home-screen web apps are exempt). That already applies to localStorage today; `persist()` and the usage readout make it visible. Exported song files stay the real backup.
- **Private browsing** quotas are small or storage is session-only; failed writes must be reported, never silent (same rule as the autosave today).
- **Multi-tab upgrades:** an open old tab can block a schema upgrade. Handle `onblocked` / `versionchange` by closing the connection and telling the user to reload the other tab.
- **Blob support:** avoided. Media is stored as an `ArrayBuffer` plus its `data:` header, which every engine clones the same way. Still **[UNVERIFIED]** on an iOS device: private-mode quotas and eviction there.
- **Firefox prompt for `persist()`:** asked after a song save or a user-driven drop; whether Firefox shows its prompt for a drop (activation from a drag) is **[UNVERIFIED]**.

## Decisions (Justin, 2026-12-19)

1. **Close-time safety copy:** yes. Also write a synchronous localStorage copy of the autosave on `pagehide`; startup uses whichever copy is newer.
2. **Media in saved songs:** by reference (one copy shared by the autosave and every saved song), inlined on export. **Condition:** sharing must keep working unchanged, so share links, downloaded song files and repo saves always carry the media inline; a test pins that no `wam-media:` reference ever leaves the browser.
3. **Persistent storage:** ask the first time the user saves a song or drops media, not at startup.
4. **`fake-indexeddb`:** yes, as a dev dependency for tests only.
5. **Order:** storage goes before the sample recorder, so recordings use the media store from day one.
