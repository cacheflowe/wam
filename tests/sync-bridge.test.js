import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TransportSync } from "../src/site/sync-bridge.js";
import { SyncManager, DEFAULT_SETTINGS, syncManager } from "../src/site/sync-manager.js";
import { AppStoreBroadcast } from "../src/site/app-store-broadcast.js";
import "../src/site/sync-panel.js";

function makeMockChannelHub() {
  const peers = new Map();
  return (name) => {
    if (!peers.has(name)) peers.set(name, new Set());
    const listeners = new Set();
    const port = {
      addEventListener(type, fn) {
        if (type === "message") listeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === "message") listeners.delete(fn);
      },
      postMessage(raw) {
        for (const other of peers.get(name)) {
          if (other === port) continue;
          for (const fn of other._listeners) fn({ data: raw });
        }
      },
      close() {
        peers.get(name)?.delete(port);
        listeners.clear();
      },
      _listeners: listeners,
    };
    peers.get(name).add(port);
    return port;
  };
}

/**
 * Minimal AppStoreDistributed stand-in using only its public surface:
 * set(k, v, broadcast) + getData(k) + senderId. `receive()` mimics an inbound
 * socket message (getData updated, then local set → listeners).
 */
function fakeDistributedStore(senderId = "me") {
  const store = {
    senderId,
    state: {},
    listeners: [],
    methods: {},
    sent: [],
    data: {},
    isConnected: () => true,
    addListener(obj) { this.listeners.push(obj); },
    removeListener(obj) { this.listeners = this.listeners.filter((l) => l !== obj); },
    getData(k) { return this.data[k]; },
    set(k, v, broadcast = false) {
      if (broadcast) { this.sent.push([k, v]); return; }
      this.state[k] = v;
      for (const l of this.listeners) l.storeUpdated(k, v);
    },
    receive(k, v, sender) {
      this.data[k] = { key: k, value: v, sender, time: Date.now() };
      this.set(k, v);
    },
  };
  return store;
}

function fakeTransport() {
  return {
    playing: false,
    bpm: 120,
    calls: [],
    play() { this.playing = true; this.calls.push("play"); window._store.set("transport.playing", true); },
    stop() { this.playing = false; this.calls.push("stop"); window._store.set("transport.playing", false); },
  };
}

describe("TransportSync (both ways, echo-safe)", () => {
  let store, manager, transport, sync;

  beforeEach(() => {
    store = fakeDistributedStore("me");
    window._store = store;
    manager = new SyncManager();
    manager.settings = { ...manager.settings, enabled: true, syncTransport: true, role: "host" };
    transport = fakeTransport();
    // bpm setter mirrors <wam-transport>: local set of transport.bpm
    let bpm = 120;
    Object.defineProperty(transport, "bpm", { get: () => bpm, set: (v) => { bpm = v; window._store.set("transport.bpm", v); } });
    sync = new TransportSync(transport, manager);
    store.addListener(sync);
  });

  afterEach(() => {
    delete window._store;
  });

  it("broadcasts local play/stop and BPM once", () => {
    transport.play();
    transport.bpm = 132;
    transport.stop();
    expect(store.sent).toEqual([["transport.playing", true], ["transport.bpm", 132], ["transport.playing", false]]);
  });

  it("our own echo is a no-op (no re-broadcast, no re-apply)", () => {
    transport.play();
    store.receive("transport.playing", true, "me");
    expect(store.sent).toHaveLength(1);
    expect(transport.calls).toEqual(["play"]);
  });

  it("applies remote play / BPM without re-broadcasting them", () => {
    store.receive("transport.playing", true, "other");
    store.receive("transport.bpm", 140, "other");
    expect(transport.calls).toEqual(["play"]);
    expect(transport.bpm).toBe(140);
    expect(store.sent).toEqual([]);
  });

  it("a local change after a remote one is still broadcast", () => {
    store.receive("transport.playing", true, "other");
    transport.stop();
    expect(store.sent).toEqual([["transport.playing", false]]);
  });

  it("observers apply remote changes but never broadcast", () => {
    manager.settings.role = "observer";
    transport.play();
    expect(store.sent).toEqual([]);
    store.receive("transport.bpm", 99, "host");
    expect(transport.bpm).toBe(99);
  });

  it("does nothing when transport sync is off", () => {
    manager.settings.syncTransport = false;
    transport.play();
    store.receive("transport.bpm", 99, "host");
    expect(store.sent).toEqual([]);
    expect(transport.bpm).toBe(120);
  });
});

describe("SyncManager", () => {
  it("isRemote: only new inbound messages from other senders", () => {
    const store = fakeDistributedStore("me");
    window._store = store;
    const m = new SyncManager();
    expect(m.isRemote("k")).toBe(false); // nothing received
    store.data.k = { value: 1, sender: "other" };
    expect(m.isRemote("k")).toBe(true);
    expect(m.isRemote("k")).toBe(false); // same message already seen → a later local set
    store.data.k = { value: 2, sender: "me" };
    expect(m.isRemote("k")).toBe(false); // our own echo
    delete window._store;
  });

  it("warns about ws:// from an https page to a non-local host", () => {
    const m = new SyncManager();
    m.settings.url = "not a url";
    expect(m.warnings[0]).toMatch(/valid URL/);
    m.settings.url = "http://x";
    expect(m.warnings[0]).toMatch(/ws:\/\//);
  });

  it("shareLink carries server, channel and role (and broadcast mode when selected)", () => {
    const m = new SyncManager();
    m.settings = { ...m.settings, transport: "distributed", url: "wss://sync.example/ws", channel: "set1" };
    const u = new URL(m.shareLink("control"));
    expect(u.searchParams.get("sync")).toBe("wss://sync.example/ws");
    expect(u.searchParams.get("channel")).toBe("set1");
    expect(u.searchParams.get("role")).toBe("control");

    m.settings.transport = "broadcast";
    const bcUrl = new URL(m.shareLink("observer"));
    expect(bcUrl.searchParams.get("sync")).toBe("broadcast");
    expect(bcUrl.searchParams.get("channel")).toBe("set1");
    expect(bcUrl.searchParams.get("role")).toBe("observer");
  });

  it("AppStoreBroadcast syncs two peers, tracks remote senders for isRemote, and honors sendOnly", () => {
    const hub = makeMockChannelHub();
    const hostStore = new AppStoreBroadcast("jam-room", "host_1", { createChannel: hub, setGlobal: false });
    const ctrlStore = new AppStoreBroadcast("jam-room", "ctrl_1", { createChannel: hub, setGlobal: false });
    const ctrlEvents = [];
    const hostEvents = [];
    ctrlStore.addListener({ storeUpdated: (k, v) => ctrlEvents.push([k, v]) });
    hostStore.addListener({ storeUpdated: (k, v) => hostEvents.push([k, v]) });

    // Non-sendOnly broadcast updates local listeners + remote peer
    hostStore.set("transport.bpm", 128, true, null, false);
    expect(hostEvents).toEqual([["transport.bpm", 128]]);
    expect(ctrlEvents).toEqual([["transport.bpm", 128]]);
    expect(ctrlStore.getData("transport.bpm")?.sender).toBe("host_1");
    expect(hostStore.getData("transport.bpm")).toBeUndefined(); // not remote

    // sendOnly broadcast relays to remote without firing local listeners automatically
    hostStore.set("trigger", { slot: 1 }, true, null, true);
    expect(hostEvents).toHaveLength(1);
    expect(ctrlEvents.at(-1)).toEqual(["trigger", { slot: 1 }]);

    hostStore.dispose();
    ctrlStore.dispose();
  });

  it("SyncManager hot-swaps between AppStoreBroadcast and AppStoreDistributed and syncs transport cleanly", () => {
    const hub = makeMockChannelHub();
    const fakeWsStore = {
      senderId: "ws_me",
      state: {},
      listeners: [],
      methods: {},
      isConnected: () => true,
      addListener(obj, key) {
        if (key) (this.methods[key] ??= []).push(obj);
        else this.listeners.push(obj);
      },
      solidSocket: { dispose: vi.fn() },
    };

    const m = new SyncManager({
      createBroadcastChannel: hub,
      createDistributedStore: () => fakeWsStore,
    });
    m.init("?sync=broadcast&channel=live-bc&role=host");

    expect(m.settings.enabled).toBe(true);
    expect(m.transport).toBe("broadcast");
    expect(m.isBroadcast).toBe(true);
    expect(m.status).toBe("connected");
    expect(m.warnings).toEqual([]);

    // Bidirectional TransportSync over BroadcastChannel between SyncManager host and a peer control store
    const peer = new AppStoreBroadcast("live-bc", "ctrl_peer", { createChannel: hub, setGlobal: false });
    m.update({ syncTransport: true }, { save: false });
    const transport = {
      playing: false,
      bpm: 120,
      play() { this.playing = true; window._store.set("transport.playing", true); },
      stop() { this.playing = false; window._store.set("transport.playing", false); },
    };
    const ts = new TransportSync(transport, m);
    window._store.addListener(ts);

    peer.set("transport.playing", true, true);
    expect(transport.playing).toBe(true);

    // Hot-swap to AppStoreDistributed — disposes broadcast channel and migrates listener
    const prevBcStore = window._store;
    const disposeSpy = vi.spyOn(prevBcStore, "dispose");
    m.update({ transport: "distributed", url: "ws://localhost:3003/ws" }, { save: false });
    expect(disposeSpy).toHaveBeenCalled();
    expect(m.transport).toBe("distributed");
    expect(m.isBroadcast).toBe(false);
    expect(window._store.listeners).toContain(ts);

    // Disconnects WebSocket store cleanly
    m.update({ enabled: false }, { save: false });
    expect(fakeWsStore.solidSocket.dispose).toHaveBeenCalled();
    expect(m.status).toBe("off");
    peer.dispose();
    delete window._store;
  });

  it("<wam-sync-panel> switches and immediately persists transport selection across reloads", () => {
    localStorage.clear();
    syncManager.settings = { ...DEFAULT_SETTINGS };
    const panel = document.createElement("wam-sync-panel");
    document.body.appendChild(panel);

    const transportSelect = panel.querySelector('select[name="transport"]');
    const urlLabel = panel.querySelector('input[name="url"]').closest("label");
    const authLabel = panel.querySelector('input[name="authKey"]').closest("label");

    expect(transportSelect.value).toBe("distributed");
    expect(urlLabel.hidden).toBe(false);
    expect(authLabel.hidden).toBe(false);

    transportSelect.value = "broadcast";
    transportSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(urlLabel.hidden).toBe(true);
    expect(authLabel.hidden).toBe(true);
    expect(panel.querySelector(".wam-sync-warn").hidden).toBe(true);

    // Persisted immediately to localStorage and restored on a fresh SyncManager.init()
    expect(JSON.parse(localStorage.getItem("wam_sync_settings")).transport).toBe("broadcast");
    const restored = new SyncManager({ createBroadcastChannel: makeMockChannelHub() }).init("", { localOnly: true });
    expect(restored.transport).toBe("broadcast");

    panel.remove();
    syncManager.update({ ...DEFAULT_SETTINGS }, { save: false });
    localStorage.clear();
    delete window._store;
  });
});
