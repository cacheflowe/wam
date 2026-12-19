import { describe, it, expect, beforeEach, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { openWamDB } from "../src/web-audio/global/storage/wam-db.js";
import { MediaStore, MEDIA_REF_PREFIX, SWEEP_GRACE_MS } from "../src/web-audio/global/storage/media-store.js";
import { SongLibrary, LEGACY_SONGS_DB } from "../src/web-audio/global/storage/song-library.js";
import { PlaygroundAutosave } from "../src/app/playground-autosave.js";

const big = (seed = 1) => `data:audio/wav;base64,${btoa(String.fromCharCode(seed).repeat(30000))}`;
const song = (name, fileData = null) => ({ v: 1, songName: name, transport: { bpm: 120 }, instruments: [{ id: "sampler", state: { fileData } }] });

/** Create the old WamArrangementLibrary database with some songs in it. */
async function seedLegacy(factory, items) {
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(LEGACY_SONGS_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("arrangements", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = db.transaction("arrangements", "readwrite");
  for (const it of items) tx.objectStore("arrangements").put(it);
  await new Promise((r) => (tx.oncomplete = r));
  db.close();
}

describe("SongLibrary", () => {
  let factory, db, media, clock, persist;
  beforeEach(async () => {
    factory = new IDBFactory();
    db = await openWamDB({ factory });
    clock = 1_000_000;
    media = new MediaStore({ getDB: async () => db, now: () => clock });
    persist = vi.fn(async () => true);
  });
  const lib = (opts = {}) => new SongLibrary({ getDB: async () => db, media, factory, persist, ...opts });

  it("save / list / findByName / remove; newest first", async () => {
    const l = lib();
    const a = await l.save({ name: "Alpha", state: song("Alpha") });
    await new Promise((r) => setTimeout(r, 2));
    const b = await l.save({ name: "Beta", state: song("Beta") });
    expect((await l.list()).map((s) => s.name)).toEqual(["Beta", "Alpha"]);
    expect((await l.findByName("alpha")).id).toBe(a.id);
    // Overwrite by id keeps one entry.
    await l.save({ id: a.id, name: "Alpha", state: song("Alpha v2") });
    expect((await l.list()).length).toBe(2);
    expect((await l.findByName("Alpha")).state.songName).toBe("Alpha v2");
    await l.remove(b.id);
    expect((await l.list()).map((s) => s.name)).toEqual(["Alpha"]);
  });

  it("stores embedded media by reference; inlining restores it exactly", async () => {
    const l = lib();
    const url = big(7);
    const live = song("Media", url);
    const saved = await l.save({ name: "Media", state: live });
    expect(saved.state.instruments[0].state.fileData.startsWith(MEDIA_REF_PREFIX)).toBe(true);
    expect(live.instruments[0].state.fileData).toBe(url); // the live song (shares, downloads) keeps it inline
    const listed = (await l.list())[0];
    expect((await media.inline(listed.state)).state.instruments[0].state.fileData).toBe(url);
    expect([...(await l.referencedMedia())]).toHaveLength(1);
  });

  it("asks for persistent storage on save", async () => {
    await lib().save({ name: "P", state: song("P") });
    expect(persist).toHaveBeenCalled();
  });

  it("moves songs from the old WamArrangementLibrary database (media out of line) and deletes it", async () => {
    await seedLegacy(factory, [
      { id: "old1", name: "Old One", state: song("Old One", big(3)), timestamp: 10 },
      { id: "old2", name: "Old Two", state: song("Old Two"), timestamp: 20 },
    ]);
    const l = lib();
    const list = await l.list();
    expect(list.map((s) => [s.id, s.name])).toEqual([["old2", "Old Two"], ["old1", "Old One"]]);
    expect(list[1].state.instruments[0].state.fileData.startsWith(MEDIA_REF_PREFIX)).toBe(true);
    expect((await factory.databases()).map((d) => d.name)).not.toContain(LEGACY_SONGS_DB);
    // A second library on the same page (or the next load) finds nothing more to move.
    expect((await lib().list()).length).toBe(2);
  });

  it("a song already moved (same id, newer or equal) isn't overwritten by the old copy", async () => {
    await db.put("songs", "s1", { id: "s1", name: "Kept", state: song("Kept"), timestamp: 50 });
    await seedLegacy(factory, [{ id: "s1", name: "Stale", state: song("Stale"), timestamp: 40 }]);
    expect((await lib().list()).map((s) => s.name)).toEqual(["Kept"]);
  });

  it("doesn't create the old database when it isn't there", async () => {
    await lib().list();
    expect((await factory.databases()).map((d) => d.name)).not.toContain(LEGACY_SONGS_DB);
  });

  it("without databases() it opens the old name, finds nothing, and deletes the empty database", async () => {
    const noList = new Proxy(factory, { get: (t, k) => (k === "databases" ? undefined : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
    const l = lib({ factory: noList });
    expect(await l.list()).toEqual([]);
    expect((await factory.databases()).map((d) => d.name)).not.toContain(LEGACY_SONGS_DB);
  });
});

describe("media sweep with saved songs", () => {
  it("keeps media referenced only by a saved song", async () => {
    const db = await openWamDB({ factory: new IDBFactory() });
    let clock = 1_000_000;
    const media = new MediaStore({ getDB: async () => db, now: () => clock });
    const lib = new SongLibrary({ getDB: async () => db, media, factory: null, persist: async () => true });
    const songUrl = big(5);
    await lib.save({ name: "Has media", state: song("Has media", songUrl) });
    const orphan = await media.store(big(9));
    clock += SWEEP_GRACE_MS + 1;
    const mem = new Map();
    const ls = { get length() { return mem.size; }, key: (i) => [...mem.keys()][i] ?? null, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    const autosave = new PlaygroundAutosave({ getState: () => song("live"), storage: ls, session: ls, win: null, media, otherMediaRefs: () => lib.referencedMedia() });
    expect(await autosave.afterStartup()).toBe(1);
    expect(await db.has("media", orphan)).toBe(false);
    const saved = (await lib.list())[0];
    expect((await media.inline(saved.state)).state.instruments[0].state.fileData).toBe(songUrl);
  });

  it("skips the sweep entirely when saved songs can't be read", async () => {
    const db = await openWamDB({ factory: new IDBFactory() });
    let clock = 1_000_000;
    const media = new MediaStore({ getDB: async () => db, now: () => clock });
    await media.store(big(2));
    clock += SWEEP_GRACE_MS + 1;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mem = new Map();
    const ls = { get length() { return mem.size; }, key: (i) => [...mem.keys()][i] ?? null, getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    const autosave = new PlaygroundAutosave({ getState: () => song("live"), storage: ls, session: ls, win: null, media, otherMediaRefs: async () => { throw new Error("songs unreadable"); } });
    expect(await autosave.afterStartup()).toBe(0);
    expect((await db.keys("media")).length).toBe(1);
    warn.mockRestore();
  });
});

describe("Songs panel with the song library", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  /** In-memory stand-in for songLibrary. */
  const fakeLibrary = (items = []) => ({
    items,
    list: vi.fn(async function () { return [...this.items].sort((a, b) => b.timestamp - a.timestamp); }),
    findByName: vi.fn(async function (n) { return this.items.find((i) => i.name.toLowerCase() === n.toLowerCase()) ?? null; }),
    save: vi.fn(async function ({ id = `id${this.items.length}`, name, state }) {
      const rec = { id, name, state, timestamp: Date.now() };
      this.items = this.items.filter((i) => i.id !== id).concat(rec);
      return rec;
    }),
    remove: vi.fn(async function (id) { this.items = this.items.filter((i) => i.id !== id); }),
  });
  const mount = async (library, usage = { text: "Using 42 MB of browser storage", title: "About 1.0 GB available to this site." }) => {
    await import("../src/web-audio/ui/arrangement-library.js");
    const el = document.createElement("wam-arrangement-library");
    el.repoSaveEnabled = false;
    el.library = library;
    el.describeStorage = async () => usage;
    document.body.appendChild(el);
    await flush();
    await flush();
    return el;
  };
  const savedNames = (el) => [...el.querySelectorAll('[data-song-list="saved"] .wam-list-row .wam-list-name')].map((n) => n.textContent);

  beforeEach(() => document.body.replaceChildren());

  it("lists saved songs from the library and shows the storage readout", async () => {
    const el = await mount(fakeLibrary([{ id: "a", name: "Old Clip", state: song("Old Clip"), timestamp: 2 }, { id: "b", name: "Older", state: song("Older"), timestamp: 1 }]));
    expect(savedNames(el)).toEqual(["Old Clip", "Older"]);
    const usage = el.querySelector(".wam-al-usage");
    expect(usage.hidden).toBe(false);
    expect(usage.textContent).toBe("Using 42 MB of browser storage");
    expect(usage.title).toMatch(/available/);
  });

  it("hides the readout where the browser can't estimate", async () => {
    const el = await mount(fakeLibrary(), null);
    expect(el.querySelector(".wam-al-usage").hidden).toBe(true);
  });

  it("Save to browser stores through the library and re-lists", async () => {
    const library = fakeLibrary();
    const el = await mount(library);
    el.addEventListener("arrangement-save", (e) => e.detail.callback(song(e.detail.name)));
    el._nameInput.value = "Fresh";
    el._handleSave();
    await vi.waitFor(() => expect(savedNames(el)).toEqual(["Fresh"]));
    expect(library.save).toHaveBeenCalledWith(expect.objectContaining({ name: "Fresh", id: undefined }));
  });

  it("a failed save shows an error status", async () => {
    const library = fakeLibrary();
    library.save = vi.fn(async () => { throw new Error("quota"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const el = await mount(library);
    el.addEventListener("arrangement-save", (e) => e.detail.callback(song("x")));
    el._handleSave();
    await vi.waitFor(() => expect(el._statusEl.dataset.level).toBe("error"));
    expect(el._statusEl.textContent).toMatch(/quota/);
    err.mockRestore();
  });
});
