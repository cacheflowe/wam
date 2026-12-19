import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { openWamDB, getWamDB, resetWamDB, STORES, DB_NAME, DB_VERSION, STORAGE_BLOCKED_EVENT } from "../src/web-audio/global/storage/wam-db.js";
import { estimateStorage, requestPersistentStorage, resetPersistRequest, formatBytes, isStoragePersisted, describeStorage } from "../src/web-audio/global/storage/storage-info.js";

describe("wam-db", () => {
  let factory;
  let db;
  beforeEach(async () => {
    factory = new IDBFactory();
    db = await openWamDB({ factory });
  });
  afterEach(async () => {
    db?.close();
    await resetWamDB();
  });

  it("creates every store on first open", () => {
    expect(db.idb.name).toBe(DB_NAME);
    expect(db.idb.version).toBe(DB_VERSION);
    expect([...db.idb.objectStoreNames].sort()).toEqual([...STORES].sort());
  });

  it("put / get / delete / clear round-trip JSON-ish values and Blobs", async () => {
    await db.put("presets", "WebAudioSynthAcid", { Squelch: { cutoff: 400 } });
    expect(await db.get("presets", "WebAudioSynthAcid")).toEqual({ Squelch: { cutoff: 400 } });
    const blob = new Blob(["hello"], { type: "audio/wav" });
    await db.put("media", "abc", { blob, type: "audio/wav", size: 5 });
    const rec = await db.get("media", "abc");
    expect(rec.size).toBe(5);
    expect(rec.type).toBe("audio/wav");
    expect(await db.get("presets", "missing")).toBeUndefined();
    await db.delete("presets", "WebAudioSynthAcid");
    expect(await db.get("presets", "WebAudioSynthAcid")).toBeUndefined();
    await db.clear("media");
    expect(await db.keys("media")).toEqual([]);
  });

  it("keys / entries filter by prefix", async () => {
    await db.put("autosave", "tab:a", { savedAt: 1 });
    await db.put("autosave", "tab:b", { savedAt: 2 });
    await db.put("autosave", "backup", { savedAt: 3 });
    expect((await db.keys("autosave")).sort()).toEqual(["backup", "tab:a", "tab:b"]);
    expect((await db.keys("autosave", "tab:")).sort()).toEqual(["tab:a", "tab:b"]);
    const entries = await db.entries("autosave", "tab:");
    expect(Object.fromEntries(entries)).toEqual({ "tab:a": { savedAt: 1 }, "tab:b": { savedAt: 2 } });
  });

  it("tx writes several stores atomically and rolls back when the callback throws", async () => {
    await db.tx(["songs", "media"], "readwrite", (s) => {
      s.songs.put({ name: "One" }, "s1");
      s.media.put({ size: 1 }, "m1");
    });
    expect(await db.get("songs", "s1")).toEqual({ name: "One" });
    expect(await db.get("media", "m1")).toEqual({ size: 1 });

    await expect(
      db.tx(["songs", "media"], "readwrite", (s) => {
        s.songs.put({ name: "Two" }, "s2");
        throw new Error("nope");
      }),
    ).rejects.toThrow("nope");
    expect(await db.get("songs", "s2")).toBeUndefined();
  });

  it("tx resolves with the callback's return value", async () => {
    const out = await db.tx("meta", "readwrite", (s) => {
      s.meta.put(1, "schema");
      return "done";
    });
    expect(out).toBe("done");
  });

  it("data survives closing and re-opening", async () => {
    await db.put("songs", "x", { name: "Keep" });
    db.close();
    db = await openWamDB({ factory });
    expect(await db.get("songs", "x")).toEqual({ name: "Keep" });
  });

  it("closes itself when another tab upgrades the schema, so the upgrade isn't blocked", async () => {
    const onclose = vi.fn();
    db.onclose = onclose;
    const req = factory.open(DB_NAME, DB_VERSION + 1);
    const blocked = vi.fn();
    req.onblocked = blocked;
    const upgraded = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    expect(db.closed).toBe(true);
    expect(onclose).toHaveBeenCalled();
    expect(blocked).not.toHaveBeenCalled();
    upgraded.close();
  });

  it("reports a blocked upgrade on globalThis", async () => {
    // At schema v1 nothing real can block, so drive the open request by hand.
    const req = {};
    const stub = { open: () => req };
    const seen = vi.fn();
    globalThis.addEventListener(STORAGE_BLOCKED_EVENT, seen);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pending = openWamDB({ factory: stub });
    req.onblocked();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    req.error = new Error("gave up");
    req.onerror();
    await expect(pending).rejects.toThrow("gave up");
    globalThis.removeEventListener(STORAGE_BLOCKED_EVENT, seen);
    warn.mockRestore();
  });

  it("getWamDB shares one connection and re-opens after it closes", async () => {
    const a = await getWamDB({ factory });
    const b = await getWamDB({ factory });
    expect(a).toBe(b);
    a.close();
    const c = await getWamDB({ factory });
    expect(c).not.toBe(a);
    expect(c.closed).toBe(false);
  });

  it("rejects clearly when IndexedDB is missing", async () => {
    await expect(openWamDB({ factory: null })).rejects.toThrow(/IndexedDB is not available/);
  });
});

describe("storage-info", () => {
  beforeEach(() => resetPersistRequest());

  it("estimateStorage returns usage / quota, or null where unsupported or failing", async () => {
    expect(await estimateStorage({ estimate: async () => ({ usage: 10, quota: 100 }) })).toEqual({ usage: 10, quota: 100 });
    expect(await estimateStorage({})).toBeNull();
    expect(await estimateStorage(undefined)).toBeNull();
    expect(await estimateStorage({ estimate: async () => { throw new Error("x"); } })).toBeNull();
  });

  it("requestPersistentStorage asks once per page load and skips the ask when already persistent", async () => {
    const persist = vi.fn(async () => true);
    const storage = { persisted: async () => false, persist };
    expect(await requestPersistentStorage(storage)).toBe(true);
    expect(await requestPersistentStorage(storage)).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);

    resetPersistRequest();
    const persist2 = vi.fn(async () => true);
    expect(await requestPersistentStorage({ persisted: async () => true, persist: persist2 })).toBe(true);
    expect(persist2).not.toHaveBeenCalled();

    resetPersistRequest();
    expect(await requestPersistentStorage({ persisted: async () => false, persist: async () => false })).toBe(false);
    resetPersistRequest();
    expect(await requestPersistentStorage({})).toBe(false);
  });

  it("describeStorage: one line + tooltip; '(kept)' when persistent; null without estimate()", async () => {
    const MB = 1024 * 1024;
    const kept = await describeStorage({ estimate: async () => ({ usage: 42 * MB, quota: 1024 * MB }), persisted: async () => true });
    expect(kept.text).toBe("Using 42 MB of browser storage (kept)");
    expect(kept.title).toMatch(/About 1.0 GB available/);
    expect(kept.title).toMatch(/keeps it/);
    const loose = await describeStorage({ estimate: async () => ({ usage: 512, quota: 0 }), persisted: async () => false });
    expect(loose.text).toBe("Using 512 B of browser storage");
    expect(loose.title).toMatch(/may clear it/);
    expect(await describeStorage({})).toBeNull();
    expect(await isStoragePersisted({})).toBeNull();
  });

  it("formatBytes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(3.4 * 1024)).toBe("3.4 KB");
    expect(formatBytes(42 * 1024 * 1024)).toBe("42 MB");
    expect(formatBytes(1.25 * 1024 ** 3)).toBe("1.3 GB");
    expect(formatBytes(-5)).toBe("0 B");
  });
});
