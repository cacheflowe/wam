# Plan: IndexedDB Storage (Songs, Autosave, Presets, Media)

Status: Proposed (2026-12-19), waiting on Justin's answers to the open decisions below
Owner: Justin Gitlin
Created: 2026-12-19

## Goal

Put everything **big or valuable** the browser keeps for wam in one IndexedDB database behind one async module, so that:

- dropped samples, video clips and (later) mic recordings survive a reload whatever their size, instead of hitting the ~5 MB localStorage limit;
- media is stored once as binary (`Blob`), not as base64 text (~33% bigger) copied into every autosave and saved song;
- the sample recorder, wave editor and Video Slicer have one place to keep audio / video ([video-slicer.md](video-slicer.md), roadmap *Sample Recorder & Wave Editor Notes*).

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

- When a sample / clip / recording is loaded or dropped, its bytes go into `media` once, and the in-browser song state carries a reference, e.g. `fileData: "wam-media:<hash>"`, instead of a `data:` URL.
- **Anything that leaves the browser is inlined back**: downloaded song files, share links, repo song save (dev), the preset bundle export. So song JSON on disk keeps today's portable format, and older songs load unchanged.
- Loading a `data:` URL (old songs, files dropped on the page) stores it into `media` and swaps in the reference.
- **Clean-up:** a media entry is deleted when no autosave or saved song references it. Run a mark-and-sweep at startup (after restore) rather than keeping counts, which are easy to get wrong across tabs.
- The Video Slicer's 3 MB autosave warning goes away; the limit becomes the browser quota, reported by `storage-info.js` if a write fails.

### Autosave

- Same behaviour as today (per-tab keys, debounce, backup, recent list for Recover, prune to 6 tabs), now async against the `autosave` store.
- **Flushing at close:** IndexedDB writes are async, and a transaction started in `pagehide` isn't guaranteed to finish. So:
  - save on `visibilitychange → hidden` (this fires earlier than `pagehide` and is the reliable point on mobile), as well as on the debounce;
  - **and** in `pagehide` write a synchronous localStorage copy of the latest state. It stays small, because media are references now. On startup, use whichever of the two copies is newer (`savedAt`). *(Decision 1)*
- Migration: on first run, move the localStorage tab saves, backup and legacy key into the store, then delete them from localStorage once the write is confirmed.

### Presets

- `PresetPanel` user presets read from / write to the `presets` store. The panel already re-renders its list after loading, so an async first read is fine; until then it shows the built-in presets.
- `serializeUserPresetsBundle` / `importUserPresetsBundle` become async; the bundle file format doesn't change.
- Other tabs learn about changes through a `BroadcastChannel("wam-storage")` message, since IndexedDB has no `storage` event.

### Saved songs

- Move `WamArrangementLibrary/arrangements` into `wam/songs` once, then delete the old database (`indexedDB.deleteDatabase`). Media inside saved songs is pulled out into `media` during that move.
- `arrangement-library.js` drops its own `openDB()` and uses `wam-db.js`.

### What stays in localStorage

Small prefs that are read while the page draws: theme, UI sounds, jam mode, scope prefs, MIDI input, Launchpad swap, sync settings, panel open / docked states, sort orders, preset-lab picks. They're tiny, and an async read would flash the default state first. sessionStorage keeps the tab id.

## Steps

1. **`wam-db.js` + `storage-info.js` + tests.** Use `fake-indexeddb` as a dev dependency in Vitest (`tests/setup.js` loads `fake-indexeddb/auto`). *(Decision 4)*
2. **Media store.** Hash and store, resolve `wam-media:` references to `Blob` / object URL / `ArrayBuffer` for the sample instruments and the Video Slicer, inline on export, sweep. Tests: round trip, dedupe by hash, the sweep keeps referenced media and drops the rest, export never contains a `wam-media:` reference.
3. **Autosave move** with migration and the pagehide localStorage copy. Tests: migration from each old key, newest-copy-wins, prune, Recover list, quota failure reported through `onStatus`.
4. **Presets move** with migration and the BroadcastChannel message.
5. **Saved songs move** from `WamArrangementLibrary`, media pulled out.
6. **Persistence and usage.** Ask for `navigator.storage.persist()` the first time the user saves a song or drops media *(Decision 3)*, and show usage in the Songs panel (e.g. "Using 42 MB of browser storage").
7. **Docs:** RELIABILITY (storage, quota, eviction, private browsing), FRONTEND (persistence), BACKEND (`fileData` references), INTEGRATION (song file format unchanged), the Video Slicer plan (embed limit gone), and a learnings entry for anything surprising.

## Risks

- **Eviction.** Without `persist()` granted, browsers may clear site storage under disk pressure, and Safari can clear script-written storage for a site not visited in 7 days (home-screen web apps are exempt). That already applies to localStorage today; `persist()` and the usage readout make it visible. Exported song files stay the real backup.
- **Private browsing** quotas are small or storage is session-only; failed writes must be reported, never silent (same rule as the autosave today).
- **Multi-tab upgrades:** an open old tab can block a schema upgrade. Handle `onblocked` / `versionchange` by closing the connection and telling the user to reload the other tab.
- **Blob support** in IndexedDB is solid in current Chrome, Firefox and Safari, but **[UNVERIFIED]** on the iOS versions we target; check on a device in step 2, with an `ArrayBuffer` fallback if needed.

## Open decisions (for Justin)

1. **Close-time safety copy:** also write a synchronous localStorage copy of the autosave on `pagehide`? *Recommended: yes.* It costs one small key and covers the case where an async write doesn't finish as the tab closes.
2. **Media in saved songs:** store by reference (one copy shared by the autosave and every saved song) and inline only on export? *Recommended: yes.* The alternative, keeping saved songs fully self-contained inside the browser, is simpler but stores each clip again in every save.
3. **When to ask for persistent storage:** on the first saved song or dropped media, rather than at startup? *Recommended: first save.* Chrome decides silently; Firefox shows a prompt, which reads better right after the user saved something.
4. **`fake-indexeddb` as a dev dependency** for tests? *Recommended: yes* (dev only; nothing ships to the browser).
5. **Order against the sample recorder:** do this before the recorder, so recordings land in the media store from day one? *Recommended: yes.*
