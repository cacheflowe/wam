# Learnings — Browser Storage (IndexedDB)

Context: [exec-plans/completed/indexeddb-storage.md](../exec-plans/completed/indexeddb-storage.md), code in [src/web-audio/global/storage/](../../src/web-audio/global/storage/). How it works today: [RELIABILITY.md](../RELIABILITY.md) *Browser storage*.

## An IndexedDB write started at `pagehide` may never land

**Symptom:** an edit made just before closing or reloading the tab is gone on the next load, though saving "worked".

**Root cause:** IndexedDB is async. A transaction started in `pagehide` / `beforeunload` can be cut off when the page is torn down. localStorage writes are synchronous and finish before the handler returns.

**Fix:** `PlaygroundAutosave.flush()` (page hide / close) writes to IndexedDB *and* a synchronous localStorage copy under the same key. The next `ready()` merges copies by `savedAt` (newest wins) and removes them. The same merge migrates saves from before IndexedDB, so there is one code path for both.

## `indexedDB.open(name)` creates the database you were checking for

**Symptom:** after "migrating" from an old database that never existed, an empty `WamArrangementLibrary` appears in DevTools.

**Root cause:** `open()` without a version creates a version-1 database when none exists.

**Fix:** check `indexedDB.databases()` first (Chrome, Firefox, Safari all have it now); where it's missing, open, read nothing, and `deleteDatabase()` it again (`SongLibrary._migrate`).

## IndexedDB has no `storage` event

**Symptom:** a preset saved in one tab doesn't show in another tab's list until reload (localStorage used to fire `storage` there).

**Fix:** post changes on `BroadcastChannel("wam-storage")` and update the other tab's in-memory copy from the message (`UserPresetStore`). Send the new value in the message, so the receiver doesn't re-read the database.

## Don't `await` non-IndexedDB work inside a transaction

**Symptom:** `TransactionInactiveError`, or a write silently missing.

**Root cause:** a transaction auto-commits as soon as no request is pending on it. Awaiting `crypto.subtle.digest()`, `fetch()` or a timer inside it lets it commit.

**Fix:** do the async work (hashing, base64 decode) first, then open the transaction and issue only IDB requests (`MediaStore.store`, `WamDB.tx`).

## Keep sync callers sync: in-memory copy + background writes

Most callers (`load()` at startup, `recent()` for the Recover list, the preset panel's `loadUserPresets()`, the bundle export) were synchronous. Rather than make every caller async, the autosave and preset stores load once (`ready()`), serve reads from memory, and write through in the background. Two rules make that safe:

- A write made **before** loading finishes must win over the stored copy (`_dirty` in `UserPresetStore`, the own-key check in `PlaygroundAutosave._sync`).
- If IndexedDB won't open, fall back to the old localStorage behaviour, carrying over what was written meanwhile.

## A media sweep must know every place that references media

**Symptom (caught before shipping):** media used only by a song saved in the browser would have been deleted at startup, because the sweep only scanned autosaves.

**Fix:** the sweep takes the union of every holder's references (`PlaygroundAutosave` option `otherMediaRefs: () => songLibrary.referencedMedia()`), skips the sweep entirely if any holder can't be read, and spares anything stored in the last 10 minutes (another tab may be about to save a reference). After each save, `MediaStore.ensure()` re-stores a reference another tab swept.

## Keep references out of anything that leaves the browser

The live song in memory always holds `data:` URLs; only browser storage holds `wam-media:<hash>` references. Share links, downloads and repo saves are built from the live state, so they can't leak a reference, and `_applyState()` inlines references for any state read back from storage. Swapping references into the live state would have meant auditing every export path instead.

## Testing with `fake-indexeddb`

- Give each test its own `new IDBFactory()` (from `fake-indexeddb`) and pass it in (`openWamDB({ factory })`, `getDB: async () => db`). Don't import `fake-indexeddb/auto`: a global would turn on IndexedDB code paths in every other test (the playground checks `globalThis.indexedDB`).
- jsdom has no IndexedDB, so code that runs in playground tests must check for it and keep the localStorage path.
- A real open connection can't block an upgrade at schema version 1; drive `onblocked` with a stub factory instead.
- Media store tests need payloads of 16 K+ characters (`MIN_EXTERNAL_CHARS`); smaller data URLs stay inline by design.
