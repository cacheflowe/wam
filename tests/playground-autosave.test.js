import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PlaygroundAutosave } from "../src/app/playground-autosave.js";

/** Minimal Storage implementation (optionally with a byte quota). */
function memStorage(quota = Infinity) {
  const m = new Map();
  const size = () => [...m.values()].reduce((n, v) => n + v.length, 0);
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) {
      const next = size() - (m.get(k)?.length ?? 0) + String(v).length;
      if (next > quota) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; }
      m.set(k, String(v));
    },
    removeItem: (k) => m.delete(k),
    _map: m,
  };
}

const song = (n, name = null) => ({ v: 1, songName: name, instruments: Array.from({ length: n }, (_, i) => ({ id: "kick", state: { i } })) });

describe("PlaygroundAutosave", () => {
  let ls;
  beforeEach(() => {
    ls = memStorage();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  /** A "tab": its own sessionStorage, shared localStorage. */
  const tab = (state, session = memStorage(), opts = {}) =>
    new PlaygroundAutosave({ getState: () => state.current, storage: ls, session, win: null, ...opts });

  it("debounces, and flush() writes a pending save immediately", () => {
    const state = { current: song(1) };
    const a = tab(state);
    a.schedule();
    expect(a.load()).toBeNull();
    a.flush();
    expect(a.load().state.instruments).toHaveLength(1);
  });

  it("a refresh (same sessionStorage) restores THIS tab's work even if another tab saved later", () => {
    const sessA = memStorage();
    const a = tab({ current: song(3, "mine") }, sessA);
    a.save();
    vi.advanceTimersByTime(10);
    const b = tab({ current: song(1, "stale") });
    b.save(); // e.g. a background tab reacting to MIDI
    const aReloaded = tab({ current: null }, sessA);
    expect(aReloaded.tabId).toBe(a.tabId);
    expect(aReloaded.load()).toMatchObject({ source: "tab", state: { songName: "mine" } });
  });

  it("a new tab starts from the newest save across tabs", () => {
    tab({ current: song(1, "old") }).save();
    vi.setSystemTime(Date.now() + 1000);
    tab({ current: song(2, "new") }).save();
    expect(tab({ current: null }).load()).toMatchObject({ source: "newest", state: { songName: "new" } });
  });

  it("deletes other tabs' autosaves and the backup, but never this tab's own", () => {
    const a = tab({ current: song(1, "mine") });
    a.save();
    const b = tab({ current: song(2, "b") });
    b.save();
    const c = tab({ current: song(3, "c") });
    c.save();
    a.backup(song(4, "bk"));

    expect(a.remove(a.tabId)).toBe(false);
    expect(a.remove(b.tabId)).toBe(true);
    expect(a.recent().map((r) => r.songName).sort()).toEqual(["c", "mine"]);
    expect(a.removeOthers()).toBe(1);
    expect(a.recent().map((r) => r.songName)).toEqual(["mine"]);
    a.clearBackup();
    expect(a.loadBackup()).toBeNull();
  });

  it("migrates the legacy single-key save", () => {
    ls.setItem("wam_playground_settings", JSON.stringify(song(4, "legacy")));
    expect(tab({ current: null }).load()).toMatchObject({ source: "legacy", state: { songName: "legacy" } });
  });

  it("reports serialization errors instead of failing silently", () => {
    const statuses = [];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = tab({ get current() { throw new Error("toJSON blew up"); } }, memStorage(), { onStatus: (s) => statuses.push(s) });
    expect(a.save()).toBe(false);
    expect(statuses.at(-1)).toMatchObject({ ok: false });
    expect(statuses.at(-1).error).toMatch(/toJSON blew up/);
    err.mockRestore();
  });

  it("on a full store, prunes other tabs' old saves and retries", () => {
    ls = memStorage(2500);
    const big = (name) => ({ songName: name, instruments: [], pad: "x".repeat(600) });
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(1000 + i);
      tab({ current: big(`t${i}`) }).save();
    }
    const statuses = [];
    vi.setSystemTime(5000);
    const a = tab({ current: big("mine") }, memStorage(), { onStatus: (s) => statuses.push(s) });
    expect(a.save()).toBe(true);
    expect(a.load().state.songName).toBe("mine");
    expect(statuses.at(-1).ok).toBe(true);
  });

  it("schedule() is ignored while suspended (loading)", () => {
    const a = tab({ current: song(1) });
    a.suspended = true;
    a.schedule();
    a.flush();
    expect(a.load()).toBeNull();
  });

  it("backup() keeps the state about to be loaded; recent() lists sessions newest first", () => {
    const a = tab({ current: song(2, "x") });
    a.backup(song(5, "pre"), "startup");
    expect(a.loadBackup()).toMatchObject({ label: "startup", state: { songName: "pre" } });
    a.save();
    vi.setSystemTime(Date.now() + 1000);
    tab({ current: song(1, "other") }).save();
    const r = a.recent();
    expect(r.map((x) => [x.songName, x.thisTab])).toEqual([["other", false], ["x", true]]);
  });
});

describe("PlaygroundAutosave in IndexedDB mode", () => {
  let db, ls, getDB;
  beforeEach(async () => {
    const { IDBFactory } = await import("fake-indexeddb");
    const { openWamDB } = await import("../src/web-audio/global/storage/wam-db.js");
    db = await openWamDB({ factory: new IDBFactory() });
    getDB = async () => db;
    ls = memStorage();
  });
  const tab = (state, session = memStorage(), opts = {}) =>
    new PlaygroundAutosave({ getState: () => state.current, storage: ls, session, win: null, db: getDB, ...opts });
  const stored = (key) => db.get("autosave", key);

  it("saves to IndexedDB (not localStorage); a new tab reads the newest after ready()", async () => {
    const statuses = [];
    const a = tab({ current: song(2, "idb") }, memStorage(), { onStatus: (s) => statuses.push(s) });
    await a.ready();
    expect(a.save()).toBe(true);
    expect(a.load()).toMatchObject({ source: "tab", state: { songName: "idb" } }); // in-memory copy, sync
    await vi.waitFor(async () => expect(await stored(a._key)).toMatchObject({ state: { songName: "idb" } }));
    expect(ls.length).toBe(0);
    await vi.waitFor(() => expect(statuses.at(-1)).toMatchObject({ ok: true }));
    const b = tab({ current: null });
    await b.ready();
    expect(b.load()).toMatchObject({ source: "newest", state: { songName: "idb" } });
  });

  it("flush() at page close also writes a localStorage copy; the next load folds it in and removes it", async () => {
    const sess = memStorage();
    const a = tab({ current: song(1, "closing") }, sess);
    await a.ready();
    a.schedule();
    a.flush();
    expect(JSON.parse(ls.getItem(a._key))).toMatchObject({ state: { songName: "closing" } });
    // Simulate the IndexedDB write not finishing: drop it.
    await vi.waitFor(async () => expect(await stored(a._key)).toBeTruthy());
    await db.delete("autosave", a._key);
    const reloaded = tab({ current: null }, sess);
    await reloaded.ready();
    expect(reloaded.load()).toMatchObject({ source: "tab", state: { songName: "closing" } });
    expect(await stored(a._key)).toMatchObject({ state: { songName: "closing" } });
    expect(ls.getItem(a._key)).toBeNull();
  });

  it("a localStorage copy older than the stored save is discarded", async () => {
    const sess = memStorage();
    const a = tab({ current: song(1, "new") }, sess);
    await a.ready();
    a.save();
    await vi.waitFor(async () => expect(await stored(a._key)).toBeTruthy());
    ls.setItem(a._key, JSON.stringify({ savedAt: 1, tabId: a.tabId, state: song(1, "old") }));
    const reloaded = tab({ current: null }, sess);
    await reloaded.ready();
    expect(reloaded.load().state.songName).toBe("new");
    expect(ls.getItem(a._key)).toBeNull();
  });

  it("migrates localStorage saves from before IndexedDB: tab saves, backup and the legacy key", async () => {
    ls.setItem("wam_playground:tab:old1", JSON.stringify({ savedAt: 100, tabId: "old1", state: song(1, "one") }));
    ls.setItem("wam_playground:tab:old2", JSON.stringify({ savedAt: 200, tabId: "old2", state: song(2, "two") }));
    ls.setItem("wam_playground:backup", JSON.stringify({ savedAt: 150, label: "startup", state: song(3, "bk") }));
    ls.setItem("wam_playground_settings", JSON.stringify(song(4, "legacy")));
    ls.setItem("wam_ui_theme", "dark"); // not ours: left alone
    const a = tab({ current: null });
    await a.ready();
    expect(a.load()).toMatchObject({ source: "newest", state: { songName: "two" } });
    expect(a.recent().map((r) => r.songName)).toEqual(["two", "one"]);
    expect(a.loadBackup()).toMatchObject({ label: "startup", state: { songName: "bk" } });
    expect([...ls._map.keys()]).toEqual(["wam_ui_theme"]);
    expect((await db.keys("autosave")).sort()).toEqual(["wam_playground:backup", "wam_playground:legacy", "wam_playground:tab:old1", "wam_playground:tab:old2"]);
    // With only the legacy save left, it is still found.
    await db.clear("autosave");
    await db.put("autosave", "wam_playground:legacy", { savedAt: 0, state: song(4, "legacy") });
    const b = tab({ current: null });
    await b.ready();
    expect(b.load()).toMatchObject({ source: "legacy", state: { songName: "legacy" } });
  });

  it("remove / removeOthers / clearBackup delete from IndexedDB", async () => {
    const a = tab({ current: song(1, "mine") });
    const b = tab({ current: song(2, "b") });
    await Promise.all([a.ready(), b.ready()]);
    a.save();
    b.save();
    a.backup(song(3, "bk"));
    await vi.waitFor(async () => expect((await db.keys("autosave")).length).toBe(3));
    await a.refresh();
    expect(a.removeOthers()).toBe(1);
    a.clearBackup();
    await vi.waitFor(async () => expect(await db.keys("autosave")).toEqual([a._key]));
    expect(a.recent().map((r) => r.songName)).toEqual(["mine"]);
  });

  it("refresh() picks up another tab's saves", async () => {
    const a = tab({ current: song(1, "a") });
    await a.ready();
    const b = tab({ current: song(2, "b") });
    await b.ready();
    b.save();
    await vi.waitFor(async () => expect(await stored(b._key)).toBeTruthy());
    expect(a.recent()).toHaveLength(0);
    await a.refresh();
    expect(a.recent().map((r) => r.songName)).toEqual(["b"]);
  });

  it("a save made before ready() isn't replaced by an older stored copy", async () => {
    const sess = memStorage();
    const first = tab({ current: song(1, "older") }, sess);
    await first.ready();
    first.save();
    await vi.waitFor(async () => expect(await stored(first._key)).toBeTruthy());
    const next = tab({ current: song(2, "newer") }, sess);
    next.save(); // before ready()
    await next.ready();
    expect(next.load().state.songName).toBe("newer");
    await vi.waitFor(async () => expect((await stored(next._key)).state.songName).toBe("newer"));
  });

  it("falls back to localStorage when IndexedDB won't open", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = tab({ current: song(1, "fallback") }, memStorage(), { db: async () => { throw new Error("no idb"); } });
    await a.ready();
    expect(a.save()).toBe(true);
    expect(JSON.parse(ls.getItem(a._key))).toMatchObject({ state: { songName: "fallback" } });
    expect(a.load().state.songName).toBe("fallback");
    warn.mockRestore();
    err.mockRestore();
  });

  it("media written inline in a close-time copy goes out of line when folded in", async () => {
    const { MediaStore, MEDIA_REF_PREFIX } = await import("../src/web-audio/global/storage/media-store.js");
    const media = new MediaStore({ getDB });
    const big = `data:audio/wav;base64,${btoa("x".repeat(30000))}`;
    const withMedia = { ...song(1, "m"), instruments: [{ id: "sampler", state: { fileData: big } }] };
    const sess = memStorage();
    const a = tab({ current: withMedia }, sess, { media });
    await a.ready();
    a.schedule();
    a.flush(); // media not stored yet: written inline
    expect(ls.getItem(a._key)).toContain(big.slice(0, 100));
    await db.delete("autosave", a._key).catch(() => {});
    const reloaded = tab({ current: null }, sess, { media });
    await reloaded.ready();
    const fileData = (await stored(a._key)).state.instruments[0].state.fileData;
    expect(fileData.startsWith(MEDIA_REF_PREFIX)).toBe(true);
    expect((await media.inline(reloaded.load().state)).state.instruments[0].state.fileData).toBe(big);
  });
});
