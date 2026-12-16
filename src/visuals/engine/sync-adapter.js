/**
 * VisualSyncAdapter — Connects `#visuals-app` or `#hud-visuals-app` as an
 * Observer to either:
 * - AppStoreBroadcast (`BroadcastChannel`, zero-server same-browser sync), or
 * - AppStoreDistributed (Oversite WebSocket server sync),
 * reusing Playground's saved defaults without mutating Playground's Host role.
 */
import AppStoreDistributed from "oversite/src/app-store/app-store-distributed.mjs";
import { AppStoreBroadcast } from "../../site/app-store-broadcast.js";
import { resolveSyncUrl } from "../../site/sync-url.js";
import { BroadcastBridge, DEFAULT_BROADCAST_CHANNEL } from "../../web-audio/global/broadcast-bridge.js";
import { StoreKeys } from "../../web-audio/global/store-keys.js";

export const PLAYGROUND_SYNC_KEY = "wam_sync_settings";
export const VISUALS_SYNC_KEY = "wam_visuals_sync";

const MAX_LOG_MESSAGES = 150;

function readJsonStorage(key) {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function normalizeTransport(value) {
  return value === "broadcast" ? "broadcast" : "distributed";
}

function isLiveSource(source) {
  return source === "ws" || source === "bc" || source === "direct";
}

export function detectDirectStream() {
  if (typeof globalThis !== "undefined" && typeof globalThis.__wamPerformanceStream?.subscribe === "function") {
    return globalThis.__wamPerformanceStream;
  }
  try {
    if (
      typeof window !== "undefined" &&
      window.parent &&
      window.parent !== window &&
      typeof window.parent.__wamPerformanceStream?.subscribe === "function"
    ) {
      return window.parent.__wamPerformanceStream;
    }
  } catch {
    // Cross-origin parent access denied
  }
  return null;
}

export function loadVisualSyncDefaults(search = typeof location !== "undefined" ? location.search : "") {
  const pg = readJsonStorage(PLAYGROUND_SYNC_KEY) || {};
  const vis = readJsonStorage(VISUALS_SYNC_KEY) || {};
  const settings = {
    enabled: Boolean(vis.enabled ?? pg.enabled ?? false),
    transport: normalizeTransport(vis.transport || pg.transport),
    url: resolveSyncUrl(vis.url || pg.url),
    channel: vis.channel || pg.channel || "wam",
    authKey: vis.authKey ?? pg.authKey ?? "",
    name: vis.name || "wam_visuals",
  };

  try {
    const params = new URLSearchParams(search || "");
    const syncParam = params.get("sync");
    const transportParam = params.get("transport");
    if (syncParam) {
      settings.enabled = true;
      if (syncParam.trim().toLowerCase() === "broadcast") {
        settings.transport = "broadcast";
      } else {
        settings.transport = "distributed";
        settings.url = syncParam;
      }
    } else if (transportParam === "broadcast" || transportParam === "distributed") {
      settings.transport = transportParam;
    }
    if (params.get("channel")) settings.channel = params.get("channel");
    if (params.get("authKey")) settings.authKey = params.get("authKey");
    if (params.get("name")) settings.name = params.get("name");
  } catch {}

  return settings;
}

export function summarizeMessage(key, value) {
  if (key === StoreKeys.TRIGGER && value && typeof value === "object") {
    const note = value.note != null ? ` n=${value.note}` : "";
    const acc = value.accent ? " !" : "";
    return `#${value.slot ?? "?"} ${value.instrument ?? "inst"} v=${Number(value.velocity ?? 0).toFixed(2)}${note}${acc}`;
  }
  if (key === StoreKeys.TRANSPORT_BEAT && value && typeof value === "object") {
    return `bar ${Number(value.bar ?? 0) + 1} · beat ${Number(value.beat ?? 0) + 1} · step ${Number(value.step ?? 0) + 1} (${value.bpm ?? "?"} bpm)`;
  }
  if (key === StoreKeys.INSTRUMENTS_LIST && Array.isArray(value)) {
    return `${value.length} slot(s): ${value.map((s) => s.instrument).join(", ")}`;
  }
  if (key === StoreKeys.PARAM_CHANGE && value && typeof value === "object") {
    const val = Number.isFinite(Number(value.value)) ? Number(value.value).toFixed(2).replace(/\.00$/, "") : value.value;
    return `#${value.slot ?? "?"} ${value.instrument ?? "inst"} ${value.param}=${val}`;
  }
  if (key === AppStoreDistributed.CONNECTED) return "connected";
  if (key === AppStoreDistributed.DISCONNECTED) return "disconnected";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export class VisualSyncAdapter {
  constructor(
    bus,
    {
      createStore = null,
      createBroadcastStore = null,
      createChannel = null,
      broadcastChannel = null,
      directStream = undefined,
      search = undefined,
    } = {},
  ) {
    this.bus = bus;
    this._createStore =
      createStore ||
      ((url, senderId, channel, authKey) => new AppStoreDistributed(url, senderId, channel, authKey || null));
    this._createBroadcastStore =
      createBroadcastStore ||
      ((channel, senderId) =>
        new AppStoreBroadcast(channel, senderId, { createChannel: this._createChannel, setGlobal: false }));
    this._createChannel = createChannel;
    this._broadcastChannel = broadcastChannel;
    this._directStreamOpt = directStream;
    this._directStream = null;
    this._unsubDirect = null;
    let hasExplicitUrlSync = false;
    try {
      const s = search !== undefined ? search : (typeof location !== "undefined" ? location.search : "");
      hasExplicitUrlSync = Boolean(new URLSearchParams(s || "").get("sync"));
    } catch {}
    this._hasExplicitUrlSync = hasExplicitUrlSync;
    this._bc = null;
    this._unsubBc = null;
    this.settings = loadVisualSyncDefaults(search);
    this.store = null;
    this.status = "off"; // "off" | "direct" | "local" | "connecting" | "connected"
    this.messages = [];
    this.logPaused = false;
    this._seq = 0;
    this._lastSnapshotReqAt = 0;
    this._listeners = new Set();

    this._storeListener = {
      storeUpdated: (key, value) => this._handleMessage(key, value, "ws"),
    };
    this._bcStoreListener = {
      storeUpdated: (key, value) => this._handleMessage(key, value, "bc"),
    };
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify() {
    for (const fn of this._listeners) {
      try {
        fn(this);
      } catch {}
    }
  }

  setLogPaused(paused) {
    this.logPaused = !!paused;
    this._notify();
  }

  clearMessages() {
    this.messages = [];
    this._notify();
  }

  recordEvent(key, value, source = "sim") {
    this._handleMessage(key, value, source, { bypassBus: source === "sim" });
  }

  _handleMessage(key, value, source = "ws", { bypassBus = false } = {}) {
    if (key === AppStoreDistributed.CONNECTED) {
      this.status = "connected";
      this._pushLog(key, value, source);
      this._notify();
      return;
    }
    if (key === AppStoreDistributed.DISCONNECTED) {
      this.status = this.settings.enabled ? "connecting" : "off";
      this._pushLog(key, value, source);
      this._notify();
      return;
    }

    if (!bypassBus) {
      if (isLiveSource(source) && (key === StoreKeys.TRIGGER || key === StoreKeys.PARAM_CHANGE)) {
        const added = this.bus.ensureSlotFromPayload(value);
        if (added) this._requestSnapshotThrottled(1000);
      }
      if (
        isLiveSource(source) &&
        (key === StoreKeys.TRANSPORT_BEAT || key === StoreKeys.TRANSPORT_PLAYING) &&
        (this.bus._slotsFromSim || this.bus.slots.length === 0)
      ) {
        this._requestSnapshotThrottled(1500);
      }
      if (key === StoreKeys.TRIGGER) {
        this.bus.pushTrigger(value);
      } else if (key === StoreKeys.TRANSPORT_BEAT) {
        this.bus.pushBeat(value);
      } else if (key === StoreKeys.INSTRUMENTS_LIST) {
        this.bus.setInstruments(value);
      } else if (key === StoreKeys.TRANSPORT_PLAYING) {
        this.bus.setPlaying(value);
      } else if (key === StoreKeys.TRANSPORT_BPM) {
        this.bus.setBpm(value);
      } else if (key === StoreKeys.SONG_NAME) {
        this.bus.setSongName(value);
      } else if (key === StoreKeys.PARAM_CHANGE) {
        this.bus.pushParam(value);
      }
    }

    if (
      key === StoreKeys.TRIGGER ||
      key === StoreKeys.TRANSPORT_BEAT ||
      key === StoreKeys.INSTRUMENTS_LIST ||
      key === StoreKeys.TRANSPORT_PLAYING ||
      key === StoreKeys.TRANSPORT_BPM ||
      key === StoreKeys.SONG_NAME ||
      key === StoreKeys.PARAM_CHANGE
    ) {
      this._pushLog(key, value, source);
    }
  }

  _pushLog(key, value, source) {
    if (this.logPaused) return;
    this._seq += 1;
    const entry = {
      id: this._seq,
      ts: Date.now(),
      source,
      key,
      summary: summarizeMessage(key, value),
      payload: value,
    };
    this.messages.unshift(entry);
    if (this.messages.length > MAX_LOG_MESSAGES) {
      this.messages.length = MAX_LOG_MESSAGES;
    }
    this._notify();
  }

  _ensureFallbackBc() {
    if (this._bc) return;
    this._bc = new BroadcastBridge({
      channelName: this._broadcastChannel || this.settings.channel || DEFAULT_BROADCAST_CHANNEL,
      createChannel: this._createChannel,
    });
    this._unsubBc = this._bc.subscribe((key, value) => {
      if (this.status === "off") this.status = "local";
      this._handleMessage(key, value, "bc");
    });
    this._bc.requestSnapshot();
  }

  _disposeFallbackBc() {
    this._unsubBc?.();
    this._unsubBc = null;
    this._bc?.dispose?.();
    this._bc = null;
  }

  _hydrateFromDirectStream(stream) {
    const snap = stream?.getSnapshot?.();
    if (!snap) return;
    if (Array.isArray(snap.instruments)) {
      this._handleMessage(StoreKeys.INSTRUMENTS_LIST, snap.instruments, "direct");
    }
    if (snap.songName != null) {
      this._handleMessage(StoreKeys.SONG_NAME, snap.songName, "direct");
    }
    if (typeof snap.bpm === "number") {
      this._handleMessage(StoreKeys.TRANSPORT_BPM, snap.bpm, "direct");
    }
    if (typeof snap.playing === "boolean") {
      this._handleMessage(StoreKeys.TRANSPORT_PLAYING, snap.playing, "direct");
    }
  }

  connectDirect(stream) {
    if (!stream || typeof stream.subscribe !== "function") return;
    this.disconnect({ keepEnabled: true });
    this._disposeFallbackBc();
    this._disposeDirect();
    this._directStream = stream;
    this.status = "direct";
    this._unsubDirect = stream.subscribe((key, value) => {
      this._handleMessage(key, value, "direct");
    });
    this._hydrateFromDirectStream(stream);
    this._notify();
  }

  _disposeDirect() {
    this._unsubDirect?.();
    this._unsubDirect = null;
    this._directStream = null;
  }

  /** Connect to direct same-page/parent stream if available, else saved/URL transport, else local store + BroadcastChannel. */
  start() {
    if (!this._hasExplicitUrlSync) {
      const direct = this._directStreamOpt !== undefined ? this._directStreamOpt : detectDirectStream();
      if (direct) {
        this.connectDirect(direct);
        return;
      }
    }
    if (this.settings.enabled && (this.settings.transport === "broadcast" || this.settings.url)) {
      this.connect(this.settings, { save: false });
      return;
    }
    if (typeof globalThis !== "undefined" && globalThis._store?.addListener) {
      this.store = globalThis._store;
      this.store.addListener(this._storeListener);
      this._hydrateFromStore(this.store);
    }
    this._ensureFallbackBc();
  }

  _hydrateFromStore(store) {
    if (!store?.get) return;
    const list = store.get(StoreKeys.INSTRUMENTS_LIST);
    if (Array.isArray(list)) this.bus.setInstruments(list);
    const bpm = store.get(StoreKeys.TRANSPORT_BPM);
    if (bpm != null) this.bus.setBpm(bpm);
    const playing = store.get(StoreKeys.TRANSPORT_PLAYING);
    if (playing != null) this.bus.setPlaying(playing);
    const songName = store.get(StoreKeys.SONG_NAME);
    if (songName != null) this.bus.setSongName(songName);
  }

  requestSnapshot() {
    if (this._directStream) {
      this._hydrateFromDirectStream(this._directStream);
      return;
    }
    this.store?.requestSnapshot?.();
    this._bc?.requestSnapshot?.();
  }

  _requestSnapshotThrottled(minIntervalMs = 1000) {
    const now = Date.now();
    if (now - this._lastSnapshotReqAt < minIntervalMs) return;
    this._lastSnapshotReqAt = now;
    this.requestSnapshot();
  }

  /** Persist transport immediately and auto-connect/hot-swap when switching to BroadcastChannel or while active. */
  setTransport(transport, { save = true, autoConnect = true } = {}) {
    const next = normalizeTransport(transport);
    this.settings.transport = next;
    if (save) this._saveVisualSettings();
    if (autoConnect && (this.settings.enabled || next === "broadcast")) {
      this.connect({ transport: next }, { save });
    } else {
      this._notify();
    }
  }

  connect(patch = {}, { save = true } = {}) {
    Object.assign(this.settings, patch, { enabled: true });
    this.settings.transport = normalizeTransport(this.settings.transport);
    if (save) this._saveVisualSettings();
    this.disconnect({ keepEnabled: true });
    this._disposeFallbackBc();
    this._disposeDirect();

    // Force Observer role so #visuals-app never competes with Playground's Host stream
    if (typeof globalThis !== "undefined") {
      globalThis._syncRole = "observer";
    }

    const baseName = (this.settings.name || "wam_visuals").replace(/[^\w-]/g, "_");
    const senderId = `${baseName}_observer_${Math.random().toString(36).slice(2, 6)}`;

    if (this.settings.transport === "broadcast") {
      const store = this._createBroadcastStore(this.settings.channel || DEFAULT_BROADCAST_CHANNEL, senderId);
      this.store = store;
      this.status = store?.isConnected?.() ? "connected" : "off";
      store?.addListener?.(this._bcStoreListener);
      this._hydrateFromStore(store);
      store?.requestSnapshot?.();
      this._notify();
      return;
    }

    const store = this._createStore(
      this.settings.url,
      senderId,
      this.settings.channel || "wam",
      this.settings.authKey || null,
    );
    this.store = store;
    this.status = store?.isConnected?.() ? "connected" : "connecting";
    store?.addListener?.(this._storeListener);
    this._hydrateFromStore(store);
    this._notify();
  }

  disconnect({ keepEnabled = false, save = false } = {}) {
    this._disposeDirect();
    if (!keepEnabled) {
      this.settings.enabled = false;
      if (save) this._saveVisualSettings();
    }
    if (this.store) {
      this.store.removeListener?.(this._storeListener);
      this.store.removeListener?.(this._bcStoreListener);
      this.store.dispose?.();
      this.store.solidSocket?.dispose?.();
      this.store = null;
    }
    this.status = keepEnabled ? "connecting" : "off";
    this._notify();
  }

  _saveVisualSettings() {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(VISUALS_SYNC_KEY, JSON.stringify(this.settings));
    } catch {}
  }

  dispose() {
    this.disconnect({ keepEnabled: false, save: false });
    this._disposeFallbackBc();
    this._disposeDirect();
    this._listeners.clear();
  }
}
