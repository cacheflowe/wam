import { describe, it, expect, afterEach, vi } from "vitest";
import { BroadcastBridge, SNAPSHOT_REQUEST_KEY } from "../src/web-audio/global/broadcast-bridge.js";
import { PerformanceStream } from "../src/web-audio/global/performance-stream.js";
import { AppStoreBroadcast } from "../src/site/app-store-broadcast.js";
import { VisualBus } from "../src/visuals/engine/visual-bus.js";
import { VisualSyncAdapter, PLAYGROUND_SYNC_KEY } from "../src/visuals/engine/sync-adapter.js";
import { StoreKeys } from "../src/web-audio/global/store-keys.js";
import "../src/app/playground.js";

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

describe("BroadcastBridge & embeddable Visuals iframe panel", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("uses the AppStoreBroadcastChannel { key, value, store: true, type } envelope, filters self-echo, and handles snapshot requests", () => {
    const hub = makeMockChannelHub();
    const host = new BroadcastBridge({ channelName: "test-ch", createChannel: hub });
    const viewer = new BroadcastBridge({ channelName: "test-ch", createChannel: hub });

    const seen = [];
    let snapshotReqs = 0;
    const rawEnvelopes = [];

    // Spy raw envelope on host channel
    const observerPort = hub("test-ch");
    observerPort.addEventListener("message", (e) => rawEnvelopes.push(JSON.parse(e.data)));

    viewer.subscribe((key, value) => seen.push({ key, value }));
    host.onSnapshotRequest(() => {
      snapshotReqs++;
      host.publish("song.name", "Acid Dusk");
    });

    host.publish("bpm", 132);
    expect(seen).toEqual([{ key: "bpm", value: 132 }]);
    expect(rawEnvelopes[0]).toMatchObject({ key: "bpm", value: 132, store: true, type: "number" });

    // Viewer requests snapshot -> host receives it (viewer does not self-echo) and replies
    viewer.requestSnapshot();
    expect(snapshotReqs).toBe(1);
    expect(seen.at(-1)).toEqual({ key: "song.name", value: "Acid Dusk" });
    expect(seen.some((m) => m.key === SNAPSHOT_REQUEST_KEY)).toBe(false);

    host.dispose();
    viewer.dispose();
    observerPort.close();
  });

  it("PerformanceStream + VisualSyncAdapter stream triggers, beats, and late-join snapshots over BroadcastChannel", () => {
    const hub = makeMockChannelHub();
    const hostBridge = new BroadcastBridge({ channelName: "live-vis", createChannel: hub });
    const stream = new PerformanceStream({
      getStore: () => null, // works even with zero WebSocket / local store
      bridge: hostBridge,
    });

    const slots = [{ slot: 1, id: 10, instrument: "acid", name: "Acid", color: "#8f0" }];
    stream.instruments(slots);
    stream.songName("Neon Dub");
    stream.transportState({ playing: true, bpm: 134 });

    // Late-opening visual iframe creates VisualSyncAdapter on same channel -> requests & receives snapshot
    const bus = new VisualBus();
    const sync = new VisualSyncAdapter(bus, { broadcastChannel: "live-vis", createChannel: hub });
    sync.start();

    expect(sync.status).toBe("local");
    expect(bus.slots.map((s) => s.name)).toEqual(["Acid"]);
    expect(bus.clock.bpm).toBe(134);
    expect(bus.clock.playing).toBe(true);
    expect(bus.songName).toBe("Neon Dub");

    // Live beat + trigger stream directly into VisualBus
    stream.beat({ bar: 1, beat: 2, step: 8, bpm: 134 }, 0);
    stream.note({ id: 10, slot: 1, instrument: "acid", name: "Acid", color: "#8f0", velocity: 0.9, note: 48 }, 0);
    expect(bus.clock.bar).toBe(1);
    expect(bus.slotEnv.get(10).lastNote).toBe(48);
    expect(bus.typeEnv.get("acid").lastNote).toBe(48);
    expect(sync.messages[0].source).toBe("bc");
    expect(sync.messages[0].key).toBe(StoreKeys.TRIGGER);

    sync.dispose();
    hostBridge.dispose();
  });

  it("<playground-app> toggles an embedded Visuals iframe lazily (?embed=1#hud-visuals-app <-> ?embed=1#visuals-app) and tears down when closed", () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    expect(app._mainVisualsSlot.hidden).toBe(true);
    expect(app._visualsBody.querySelector("iframe")).toBeNull();

    // Opening Visuals mounts embedded Data HUD iframe
    app.toggleVisuals(true);
    expect(app._mainVisualsSlot.hidden).toBe(false);
    expect(app._visualsToggleBtn.hasAttribute("data-active")).toBe(true);
    let iframe = app._visualsBody.querySelector("iframe.wam-vis-iframe");
    expect(iframe).toBeTruthy();
    expect(iframe.getAttribute("src")).toBe("?embed=1#hud-visuals-app");
    expect(app._visHudBtn.hasAttribute("data-active")).toBe(true);

    // Switching to 3D Stage updates iframe src cleanly
    app.setVisualsMode("3d");
    expect(iframe.getAttribute("src")).toBe("?embed=1#visuals-app");
    expect(app._vis3dBtn.hasAttribute("data-active")).toBe(true);
    expect(app._visPopoutLink.getAttribute("href")).toBe("#visuals-app");

    // Closing tears down the iframe so visuals consume zero CPU/GPU while closed
    app._mainVisualsSlot.querySelector("[data-vis-close]").click();
    expect(app._mainVisualsSlot.hidden).toBe(true);
    expect(app._visualsBody.querySelector("iframe")).toBeNull();
    expect(app._visualsToggleBtn.hasAttribute("data-active")).toBe(false);
  });

  it("PerformanceStream + AppStoreBroadcast + VisualSyncAdapter stream once (zero duplicates) and switch cleanly to distributed", () => {
    const hub = makeMockChannelHub();
    const hostStore = new AppStoreBroadcast("show-ch", "pg_host", { createChannel: hub, setGlobal: false });
    const stream = new PerformanceStream({
      getStore: () => hostStore,
      bridge: new BroadcastBridge({ channelName: "unused", createChannel: hub }),
    });
    stream.bindStoreSnapshot(hostStore);

    stream.instruments([{ slot: 1, id: 5, instrument: "kick", name: "Kick", color: "#f44" }]);
    stream.songName("Broadcast Set");
    stream.transportState({ playing: true, bpm: 130 }, { echoLocal: false });

    const fakeWsStore = {
      isConnected: () => false,
      get: () => null,
      addListener: () => {},
      removeListener: () => {},
      solidSocket: { dispose: vi.fn() },
    };

    const bus = new VisualBus();
    const sync = new VisualSyncAdapter(bus, {
      search: "?sync=broadcast&channel=show-ch",
      createChannel: hub,
      createStore: () => fakeWsStore,
    });
    sync.start();

    expect(sync.settings.transport).toBe("broadcast");
    expect(sync.status).toBe("connected");
    expect(bus.slots.map((s) => s.name)).toEqual(["Kick"]);
    expect(bus.songName).toBe("Broadcast Set");
    expect(bus.clock.bpm).toBe(130);

    const beforeCount = sync.messages.length;
    stream.note({ id: 5, slot: 1, instrument: "kick", velocity: 0.9, step: 0, bar: 0 }, 0);
    expect(sync.messages).toHaveLength(beforeCount + 1); // no duplicate delivery
    expect(sync.messages[0].source).toBe("bc");

    // Switching VisualSyncAdapter to AppStoreDistributed disposes the active broadcast store cleanly
    const bcDispose = vi.spyOn(sync.store, "dispose");
    sync.connect({ transport: "distributed", url: "ws://localhost:3003/ws", channel: "show-ch" }, { save: false });
    expect(bcDispose).toHaveBeenCalled();
    expect(sync.settings.transport).toBe("distributed");

    sync.dispose();
    expect(fakeWsStore.solidSocket.dispose).toHaveBeenCalled();
    hostStore.dispose();
  });

  it("VisualSyncAdapter.setTransport('broadcast') persists transport and restores it on reload", () => {
    localStorage.clear();
    const hub = makeMockChannelHub();
    const bus = new VisualBus();
    const sync = new VisualSyncAdapter(bus, { search: "", createChannel: hub });

    sync.setTransport("broadcast");
    expect(sync.settings.transport).toBe("broadcast");
    expect(sync.settings.enabled).toBe(true);
    expect(sync.status).toBe("connected");

    // Reloaded adapter picks up persisted BroadcastChannel transport
    const reloaded = new VisualSyncAdapter(new VisualBus(), { search: "", createChannel: hub });
    expect(reloaded.settings.transport).toBe("broadcast");
    expect(reloaded.settings.enabled).toBe(true);

    sync.dispose();
    reloaded.dispose();
    localStorage.clear();
  });

  it("VisualSyncAdapter connects via directStream without WebSocket even when Playground sync points to an offline WS server", () => {
    localStorage.setItem(
      PLAYGROUND_SYNC_KEY,
      JSON.stringify({ enabled: true, transport: "distributed", url: "wss://dead/ws", channel: "wam" }),
    );
    const disconnectedWsStore = {
      isConnected: () => false,
      set: vi.fn(),
    };
    const stream = new PerformanceStream({ getStore: () => disconnectedWsStore, bridge: null });
    stream.instruments([{ slot: 1, id: 7, instrument: "kick", name: "Kick", color: "#f44" }]);
    stream.songName("Direct Jam");
    stream.transportState({ playing: true, bpm: 128 });

    const createStore = vi.fn();
    const bus = new VisualBus();
    const sync = new VisualSyncAdapter(bus, {
      directStream: stream,
      createStore,
      search: "?embed=1",
    });
    sync.start();

    expect(createStore).not.toHaveBeenCalled();
    expect(sync.status).toBe("direct");
    expect(bus.slots.map((s) => s.name)).toEqual(["Kick"]);
    expect(bus.songName).toBe("Direct Jam");
    expect(bus.clock.bpm).toBe(128);
    expect(bus.clock.playing).toBe(true);

    stream.beat({ bar: 2, beat: 1, step: 4, bpm: 128 }, 0);
    stream.note({ id: 7, slot: 1, instrument: "kick", velocity: 0.85, note: 36 }, 0);
    stream.param({ id: 7, slot: 1, instrument: "kick", param: "tune", value: 55 }, { throttleMs: 0 });

    expect(bus.clock.bar).toBe(2);
    expect(bus.slotEnv.get(7).lastNote).toBe(36);
    expect(sync.messages[0].source).toBe("direct");
    expect(sync.messages[0].key).toBe(StoreKeys.PARAM_CHANGE);

    sync.dispose();
    localStorage.clear();
  });

  it("unsubscribes cleanly from directStream on connect() switch or dispose() without duplicates", () => {
    const hub = makeMockChannelHub();
    const stream = new PerformanceStream({ getStore: () => null, bridge: null });
    const bus = new VisualBus();
    const sync = new VisualSyncAdapter(bus, {
      directStream: stream,
      createChannel: hub,
      search: "?embed=1",
    });
    sync.start();
    expect(stream._directListeners.size).toBe(1);

    // Switch to BroadcastChannel transport -> direct listener is removed
    sync.connect({ transport: "broadcast", channel: "ch-2" }, { save: false });
    expect(stream._directListeners.size).toBe(0);
    const msgCountBefore = sync.messages.length;
    stream.note({ id: 1, slot: 1, instrument: "kick", velocity: 0.9 }, 0);
    expect(sync.messages).toHaveLength(msgCountBefore);

    // Re-connect direct and verify dispose() also unsubscribes cleanly
    sync.connectDirect(stream);
    expect(stream._directListeners.size).toBe(1);
    sync.dispose();
    expect(stream._directListeners.size).toBe(0);
  });

  it("PerformanceStream falls back to BroadcastBridge when AppStoreDistributed is disconnected", () => {
    const hub = makeMockChannelHub();
    const bridge = new BroadcastBridge({ channelName: "ws-fallback", createChannel: hub });
    const viewer = new BroadcastBridge({ channelName: "ws-fallback", createChannel: hub });
    const seen = [];
    viewer.subscribe((key, value) => seen.push({ key, value }));

    const disconnectedWsStore = {
      isConnected: () => false,
      set: vi.fn(),
    };
    const stream = new PerformanceStream({ getStore: () => disconnectedWsStore, bridge });
    stream.note({ id: 3, slot: 1, instrument: "snare", velocity: 0.8 }, 0);

    expect(disconnectedWsStore.set).toHaveBeenCalledTimes(2); // sendOnly + echoLocal
    expect(seen).toHaveLength(1);
    expect(seen[0].key).toBe(StoreKeys.TRIGGER);

    viewer.dispose();
    bridge.dispose();
  });

  it("<playground-app> registers globalThis.__wamPerformanceStream on mount and clears it on unmount", () => {
    delete globalThis.__wamPerformanceStream;
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    expect(globalThis.__wamPerformanceStream).toBeTruthy();
    expect(typeof globalThis.__wamPerformanceStream.subscribe).toBe("function");

    document.body.removeChild(app);
    expect(globalThis.__wamPerformanceStream).toBeUndefined();
  });
});
