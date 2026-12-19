import { describe, it, expect, beforeEach, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { openWamDB } from "../src/web-audio/global/storage/wam-db.js";
import { UserPresetStore, USER_PRESET_KEY_PREFIX } from "../src/web-audio/global/storage/user-presets.js";
import { serializeUserPresetsBundle, importUserPresetsBundle } from "../src/web-audio/global/presets.js";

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

/** In-process BroadcastChannel: every channel with the same name hears the others. */
function channelHub() {
  const subs = new Set();
  return class FakeChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      subs.add(this);
    }
    postMessage(data) {
      for (const c of subs) if (c !== this && c.name === this.name) queueMicrotask(() => c.onmessage?.({ data: structuredClone(data) }));
    }
    close() {
      subs.delete(this);
    }
  };
}

describe("UserPresetStore (IndexedDB)", () => {
  let db, ls, Channel;
  beforeEach(async () => {
    db = await openWamDB({ factory: new IDBFactory() });
    ls = memStorage();
    Channel = channelHub();
  });
  const store = (opts = {}) => new UserPresetStore({ getDB: async () => db, storage: ls, Channel, ...opts });

  it("set / get round-trip, persisted to IndexedDB; get returns a copy", async () => {
    const s = store();
    await s.ready();
    s.set("WebAudioSynthAcid", { Squelch: { cutoff: 400 } });
    const got = s.get("WebAudioSynthAcid");
    expect(got).toEqual({ Squelch: { cutoff: 400 } });
    got.Other = {};
    expect(s.get("WebAudioSynthAcid")).toEqual({ Squelch: { cutoff: 400 } });
    await vi.waitFor(async () => expect(await db.get("presets", "WebAudioSynthAcid")).toEqual({ Squelch: { cutoff: 400 } }));
    expect(ls.length).toBe(0);
    // A fresh page load reads it back.
    const next = store();
    await next.ready();
    expect(next.get("WebAudioSynthAcid")).toEqual({ Squelch: { cutoff: 400 } });
  });

  it("an empty map deletes the class", async () => {
    const s = store();
    await s.ready();
    s.set("WebAudioSynthMono", { A: { x: 1 } });
    s.set("WebAudioSynthMono", {});
    await vi.waitFor(async () => expect(await db.has("presets", "WebAudioSynthMono")).toBe(false));
    expect(s.all()).toEqual({});
  });

  it("migrates localStorage presets (merging with any already stored) and removes them", async () => {
    await db.put("presets", "WebAudioSynthAcid", { Stored: { cutoff: 1 } });
    ls.setItem(`${USER_PRESET_KEY_PREFIX}WebAudioSynthAcid`, JSON.stringify({ Local: { cutoff: 2 } }));
    ls.setItem(`${USER_PRESET_KEY_PREFIX}WebAudioSynthPad`, JSON.stringify({ Wide: { spread: 0.8 } }));
    ls.setItem("wam_ui_theme", "dark");
    const s = store();
    // Before loading finishes, presets still in localStorage are visible.
    expect(s.get("WebAudioSynthPad")).toEqual({ Wide: { spread: 0.8 } });
    await s.ready();
    expect(s.get("WebAudioSynthAcid")).toEqual({ Stored: { cutoff: 1 }, Local: { cutoff: 2 } });
    expect(s.all()).toEqual({ WebAudioSynthAcid: { Stored: { cutoff: 1 }, Local: { cutoff: 2 } }, WebAudioSynthPad: { Wide: { spread: 0.8 } } });
    expect([...ls._map.keys()]).toEqual(["wam_ui_theme"]);
    expect(await db.get("presets", "WebAudioSynthPad")).toEqual({ Wide: { spread: 0.8 } });
  });

  it("fires change when loading finishes (cls null) and on each set", async () => {
    const s = store();
    const seen = [];
    s.addEventListener("change", (e) => seen.push(e.detail.cls));
    await s.ready();
    s.set("WebAudioSynthFM", { Bell: { ratio: 3.5 } });
    expect(seen).toEqual([null, "WebAudioSynthFM"]);
  });

  it("other tabs hear about changes over BroadcastChannel", async () => {
    const a = store();
    const b = store();
    await Promise.all([a.ready(), b.ready()]);
    const seen = vi.fn();
    b.addEventListener("change", seen);
    a.set("WebAudioSynthPoly", { Keys: { attack: 0.01 } });
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    expect(seen.mock.calls[0][0].detail.cls).toBe("WebAudioSynthPoly");
    expect(b.get("WebAudioSynthPoly")).toEqual({ Keys: { attack: 0.01 } });
    a.set("WebAudioSynthPoly", {});
    await vi.waitFor(() => expect(b.get("WebAudioSynthPoly")).toEqual({}));
    a.close();
    b.close();
  });

  it("a save made before loading finishes isn't replaced by the stored copy", async () => {
    await db.put("presets", "WebAudioSynthAcid", { Old: { cutoff: 1 } });
    const s = store();
    s.set("WebAudioSynthAcid", { New: { cutoff: 2 } });
    await s.ready();
    expect(s.get("WebAudioSynthAcid")).toEqual({ New: { cutoff: 2 } });
    await vi.waitFor(async () => expect(await db.get("presets", "WebAudioSynthAcid")).toEqual({ New: { cutoff: 2 } }));
  });

  it("falls back to localStorage when IndexedDB won't open, keeping saves made meanwhile", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = store({ getDB: async () => { throw new Error("no idb"); } });
    s.set("WebAudioSynthAcid", { Early: { cutoff: 5 } });
    await s.ready();
    expect(JSON.parse(ls.getItem(`${USER_PRESET_KEY_PREFIX}WebAudioSynthAcid`))).toEqual({ Early: { cutoff: 5 } });
    s.set("WebAudioSynthAcid", { Early: { cutoff: 5 }, Later: { cutoff: 6 } });
    expect(s.get("WebAudioSynthAcid")).toEqual({ Early: { cutoff: 5 }, Later: { cutoff: 6 } });
    warn.mockRestore();
    err.mockRestore();
  });

  it("without IndexedDB it reads and writes localStorage, as before", () => {
    const s = new UserPresetStore({ getDB: null, storage: ls });
    s.set("WebAudioSynthAcid", { A: { cutoff: 1 } });
    expect(JSON.parse(ls.getItem(`${USER_PRESET_KEY_PREFIX}WebAudioSynthAcid`))).toEqual({ A: { cutoff: 1 } });
    expect(s.all()).toEqual({ WebAudioSynthAcid: { A: { cutoff: 1 } } });
    s.set("WebAudioSynthAcid", {});
    expect(ls.length).toBe(0);
  });
});

describe("preset bundle helpers", () => {
  it("serialize / import against an explicit localStorage-like store (format unchanged)", () => {
    const ls = memStorage();
    ls.setItem(`${USER_PRESET_KEY_PREFIX}WebAudioSynthAcid`, JSON.stringify({ Deep: { cutoff: 420 } }));
    const bundle = serializeUserPresetsBundle(ls);
    expect(bundle).toMatchObject({ format: "wam-user-presets", version: 1, instruments: { WebAudioSynthAcid: { Deep: { cutoff: 420 } } } });
    const res = importUserPresetsBundle({ format: "wam-user-presets", instruments: { WebAudioSynthPad: { Air: { spread: 1 } } } }, { storage: ls });
    expect(res).toEqual({ importedCount: 1, instrumentNames: ["WebAudioSynthPad"] });
    expect(JSON.parse(ls.getItem(`${USER_PRESET_KEY_PREFIX}WebAudioSynthPad`))).toEqual({ Air: { spread: 1 } });
  });
});
