import { describe, it, expect, beforeEach, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { openWamDB } from "../src/web-audio/global/storage/wam-db.js";
import { MediaStore, MEDIA_REF_PREFIX, MIN_EXTERNAL_CHARS, SWEEP_GRACE_MS, collectMediaRefs, hasMediaRefs, isExternalizable } from "../src/web-audio/global/storage/media-store.js";
import { PlaygroundAutosave } from "../src/app/playground-autosave.js";

/** A base64 data URL of `n` pseudo-random bytes (seeded, so equal seeds give equal content). */
function dataUrl(n = 20000, seed = 1, mime = "audio/wav") {
  const bytes = new Uint8Array(n);
  let x = seed * 2654435761;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    bytes[i] = x >>> 24;
  }
  let s = "";
  for (let i = 0; i < n; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(s)}`;
}

const song = (fileData, extra = {}) => ({
  v: 1,
  songName: "Test",
  instruments: [
    { id: "sampler", state: { file: "kick.wav", fileData, small: "data:audio/wav;base64,AAAA" } },
    { id: "acid", state: { cutoff: 400 } },
  ],
  ...extra,
});

function memStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
}

describe("MediaStore", () => {
  let factory, db, clock, media;
  const make = () => new MediaStore({ getDB: async () => db, now: () => clock });
  beforeEach(async () => {
    factory = new IDBFactory();
    db = await openWamDB({ factory });
    clock = 1_000_000;
    media = make();
  });

  it("only big base64 data URLs are externalizable", () => {
    expect(isExternalizable(dataUrl())).toBe(true);
    expect(isExternalizable("data:audio/wav;base64,AAAA")).toBe(false);
    expect(isExternalizable("x".repeat(MIN_EXTERNAL_CHARS + 1))).toBe(false);
    expect(isExternalizable(`data:text/plain,${"a".repeat(MIN_EXTERNAL_CHARS)}`)).toBe(false);
  });

  it("externalize: new media stays inline and is stored in the background; the next pass writes a reference", async () => {
    const url = dataUrl();
    const live = song(url);
    const first = media.externalize(live);
    expect(first.pending).toBeTruthy();
    expect(first.state.instruments[0].state.fileData).toBe(url);
    await first.pending;
    const second = media.externalize(live);
    expect(second.pending).toBeNull();
    const ref = second.state.instruments[0].state.fileData;
    expect(ref.startsWith(MEDIA_REF_PREFIX)).toBe(true);
    expect(second.refs).toEqual([ref.slice(MEDIA_REF_PREFIX.length)]);
    // Small data URLs and everything else are untouched; untouched branches are shared, not copied.
    expect(second.state.instruments[0].state.small).toBe("data:audio/wav;base64,AAAA");
    expect(second.state.instruments[1]).toBe(live.instruments[1]);
    // The live state is never modified, so share links / downloads built from it stay inline.
    expect(live.instruments[0].state.fileData).toBe(url);
  });

  it("calls onNewMedia once per newly stored item (not for duplicates)", async () => {
    const onNewMedia = vi.fn();
    const m = new MediaStore({ getDB: async () => db, now: () => clock, onNewMedia });
    await m.store(dataUrl(20000, 4));
    await m.store((" " + dataUrl(20000, 4)).slice(1));
    expect(onNewMedia).toHaveBeenCalledTimes(1);
  });

  it("dedupes by content: equal media from different strings is stored once", async () => {
    const a = dataUrl(20000, 7);
    const b = (" " + dataUrl(20000, 7)).slice(1); // equal content, a different string
    const [ha, hb] = await Promise.all([media.store(a), media.store(b)]);
    expect(ha).toBe(hb);
    expect(await db.keys("media")).toEqual([ha]);
    const rec = await db.get("media", ha);
    expect(rec.size).toBe(20000);
    expect(rec.header).toBe("data:audio/wav;base64");
    expect(rec.createdAt).toBe(clock);
  });

  it("inline restores the exact data URL, from the database when this page never saw it", async () => {
    const url = dataUrl(30000, 3, "video/mp4");
    await media.store(url);
    const saved = media.externalize(song(url)).state;
    const fresh = make(); // another page load: empty caches
    const { state, missing } = await fresh.inline(saved);
    expect(missing).toEqual([]);
    expect(state.instruments[0].state.fileData).toBe(url);
    expect(state).toEqual(song(url));
  });

  it("inline: a reference whose media is gone becomes null and is reported", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gone = `${MEDIA_REF_PREFIX}${"ab".repeat(32)}`;
    const { state, missing } = await media.inline(song(gone));
    expect(state.instruments[0].state.fileData).toBeNull();
    expect(missing).toEqual(["ab".repeat(32)]);
    warn.mockRestore();
  });

  it("inline returns the same object when there is nothing to do", async () => {
    const s = song(null);
    expect((await media.inline(s)).state).toBe(s);
  });

  it("collectMediaRefs finds references in objects and raw JSON", async () => {
    const hash = await media.store(dataUrl());
    const state = media.externalize(song(dataUrl())).state;
    expect([...collectMediaRefs(state)]).toEqual([hash]);
    expect([...collectMediaRefs(JSON.stringify({ state }))]).toEqual([hash]);
    expect(hasMediaRefs(song("x"))).toBe(false);
  });

  it("sweep deletes unreferenced media older than the grace period, and forgets it", async () => {
    const keep = await media.store(dataUrl(20000, 1));
    const old = dataUrl(20000, 2);
    const drop = await media.store(old);
    clock += SWEEP_GRACE_MS + 1;
    const recent = await media.store(dataUrl(20000, 3));
    expect(await media.sweep([keep])).toBe(1);
    expect((await db.keys("media")).sort()).toEqual([keep, recent].sort());
    expect(await db.has("media", drop)).toBe(false);
    // The swept item is no longer "known": the next save stores it again instead of writing a dangling reference.
    expect(media.externalize(song(old)).pending).toBeTruthy();
  });

  it("ensure stores media again when another tab swept it", async () => {
    const url = dataUrl();
    const hash = await media.store(url);
    await db.delete("media", hash);
    expect(await media.ensure([hash])).toBe(true);
    expect(await db.has("media", hash)).toBe(true);
    // Checked recently: not looked up again within a minute.
    await db.delete("media", hash);
    expect(await media.ensure([hash])).toBe(false);
    clock += 60_001;
    expect(await media.ensure([hash])).toBe(true);
  });

  it("externalizeAll waits and references every big data URL", async () => {
    const out = await media.externalizeAll(song(dataUrl()));
    expect(out.instruments[0].state.fileData.startsWith(MEDIA_REF_PREFIX)).toBe(true);
  });

  it("when storing fails, media stays inline and isn't retried on every save", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = new MediaStore({ getDB: async () => { throw new Error("quota"); } });
    const url = dataUrl();
    const first = broken.externalize(song(url));
    await first.pending;
    await Promise.resolve();
    const second = broken.externalize(song(url));
    expect(second.pending).toBeNull();
    expect(second.state.instruments[0].state.fileData).toBe(url);
    warn.mockRestore();
  });
});

describe("PlaygroundAutosave with a media store", () => {
  let db, media, ls, clock;
  beforeEach(async () => {
    db = await openWamDB({ factory: new IDBFactory() });
    clock = 5_000_000;
    media = new MediaStore({ getDB: async () => db, now: () => clock });
    ls = memStorage();
  });
  const tab = (state, opts = {}) =>
    new PlaygroundAutosave({ getState: () => state.current, storage: ls, session: memStorage(), win: null, media, ...opts });
  const flushPromises = () => new Promise((r) => setTimeout(r, 0));

  it("waits for new media to be stored, then saves a small autosave with a reference", async () => {
    const url = dataUrl(60000);
    const state = { current: song(url) };
    const a = tab(state);
    expect(a.save()).toBe(true);
    expect(a.load()).toBeNull(); // deferred until the media is in
    await vi.waitFor(() => expect(a.load()).not.toBeNull());
    const raw = ls.getItem(a._key);
    expect(raw).not.toContain(url.slice(0, 200));
    expect(raw.length).toBeLessThan(2000);
    const restored = (await media.inline(a.load().state)).state;
    expect(restored.instruments[0].state.fileData).toBe(url);
  });

  it("flush() at page close writes now, with not-yet-stored media inline", () => {
    const url = dataUrl();
    const a = tab({ current: song(url) });
    a.schedule();
    a.flush();
    expect(a.load().state.instruments[0].state.fileData).toBe(url);
  });

  it("backup() keeps known media out of line", async () => {
    const url = dataUrl();
    await media.store(url);
    const a = tab({ current: song(null) });
    a.backup(song(url));
    expect(a.loadBackup().state.instruments[0].state.fileData.startsWith(MEDIA_REF_PREFIX)).toBe(true);
  });

  it("afterStartup sweeps media that no save references", async () => {
    const keepUrl = dataUrl(20000, 1);
    const a = tab({ current: song(keepUrl) });
    await media.store(keepUrl);
    a.save();
    const orphan = await media.store(dataUrl(20000, 9));
    clock += SWEEP_GRACE_MS + 1;
    expect(a.referencedMedia().size).toBe(1);
    expect(await a.afterStartup()).toBe(1);
    expect(await db.has("media", orphan)).toBe(false);
    expect((await db.keys("media")).length).toBe(1);
    await flushPromises();
  });

  it("without a media store, saves are unchanged (inline)", () => {
    const url = dataUrl();
    const a = tab({ current: song(url) }, { media: null });
    a.save();
    expect(a.load().state.instruments[0].state.fileData).toBe(url);
  });
});
