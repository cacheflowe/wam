/**
 * PerformanceStream — broadcasts what the music is doing, for external
 * visualizers (TouchDesigner, p5.js, a second browser…) over AppStore.
 *
 * Keys (see docs/references/performance-stream.md for the wire contract):
 *   trigger           one message per played note         (high rate, not echoed)
 *   transport.beat    one message per 16th-note tick      (high rate, not echoed)
 *   instruments.list  slot → instrument / name / color    (low rate, persisted)
 *
 * Timing: the sequencer schedules audio ~100ms ahead. Notes are held until
 * their AudioContext time (plus the device's output latency) so visuals land
 * with the sound, not before it. Chrome doesn't throttle timers in a tab that
 * is playing audio, so this holds up even when the wam tab is in the background.
 *
 * Works with any AppStore on the page (window._store by default), using only
 * its public API: local AppStore → set(); AppStoreDistributed →
 * set(key, value, true, null, sendOnly). High-rate keys are sendOnly (the server
 * relays them to everyone except us) and are also set() locally so in-page
 * listeners see them.
 *
 * No DOM and no oversite import — the store is duck-typed.
 */

import { StoreKeys } from "./store-keys.js";
import { getBroadcastBridge } from "./broadcast-bridge.js";

export const STREAM_KEYS = Object.freeze({
  TRIGGER: StoreKeys.TRIGGER,
  BEAT: StoreKeys.TRANSPORT_BEAT,
  INSTRUMENTS: StoreKeys.INSTRUMENTS_LIST,
  PARAM: StoreKeys.PARAM_CHANGE,
});

export class PerformanceStream {
  /**
   * @param {object} [o]
   * @param {() => object|null} [o.getStore]     defaults to window._store
   * @param {() => boolean} [o.canPublish]       e.g. only the "host" role publishes
   * @param {(fn: Function, ms: number) => any} [o.setTimer]
   */
  constructor({
    getStore = () => globalThis._store ?? null,
    canPublish = () => true,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    bridge = undefined,
  } = {}) {
    this._getStore = getStore;
    this._canPublish = canPublish;
    this._setTimer = setTimer;
    this._bridge = bridge;
    this._customBridge = bridge !== undefined;
    this._broadcastChannelName = null;
    this._bridgeWired = false;
    this._unsubStoreSnapshot = null;
    this._directListeners = new Set();
    this._ctx = null;
    this.enabled = true;
    /** Keys switched off individually (e.g. from the Sync drawer). */
    this.disabledKeys = new Set();
    /** Extra visual delay (ms), + or −, to line visuals up with what you hear. */
    this.offsetMs = 0;
    this._paramThrottle = new Map();
    this._snapshot = {
      instruments: null,
      songName: null,
      playing: null,
      bpm: null,
    };
  }

  _ensureBridge() {
    if (this._bridge === null) return null;
    if (this._bridge === undefined) {
      this._bridge = getBroadcastBridge(this._broadcastChannelName || undefined);
    }
    if (this._bridge && !this._bridgeWired) {
      this._bridgeWired = true;
      this._bridge.onSnapshotRequest(() => {
        if (!this._getStore()?.isBroadcast) this.replaySnapshot();
      });
    }
    return this._bridge;
  }

  /** Subscribe to in-page/same-origin direct stream events (no WebSocket or BroadcastChannel needed). */
  subscribe(fn) {
    if (typeof fn !== "function") return () => {};
    this._directListeners.add(fn);
    return () => this._directListeners.delete(fn);
  }

  /** Return a copy of the latest cached structure/song/transport snapshot. */
  getSnapshot() {
    return { ...this._snapshot };
  }

  _notifyDirect(key, value) {
    for (const fn of this._directListeners) {
      try {
        fn(key, value);
      } catch {}
    }
  }

  /** Listen for snapshot requests on an active AppStoreBroadcast store. */
  bindStoreSnapshot(store) {
    this._unsubStoreSnapshot?.();
    this._unsubStoreSnapshot = null;
    if (typeof store?.onSnapshotRequest === "function") {
      this._unsubStoreSnapshot = store.onSnapshotRequest(() => this.replaySnapshot());
    }
  }

  /** Keep the fallback BroadcastBridge channel aligned with Sync settings. */
  setBroadcastChannel(channelName) {
    if (this._customBridge) return;
    const next = channelName || "wam";
    if (this._broadcastChannelName === next) return;
    this._broadcastChannelName = next;
    this._bridge = undefined;
    this._bridgeWired = false;
  }

  /** Replay last known structure/song/transport snapshot over BroadcastChannel (e.g. new iframe mount). */
  replaySnapshot() {
    if (!this.enabled || !this._canPublish()) return;
    const s = this._snapshot;
    const store = this._getStore();
    if (store?.isBroadcast && typeof store.isConnected === "function" && store.isConnected()) {
      if (Array.isArray(s.instruments)) store.set(STREAM_KEYS.INSTRUMENTS, s.instruments, true, null, true);
      if (s.songName != null) store.set(StoreKeys.SONG_NAME, s.songName, true, null, true);
      if (typeof s.bpm === "number") store.set(StoreKeys.TRANSPORT_BPM, s.bpm, true, null, true);
      if (typeof s.playing === "boolean") store.set(StoreKeys.TRANSPORT_PLAYING, s.playing, true, null, true);
      return;
    }
    const bridge = this._ensureBridge();
    if (!bridge) return;
    if (Array.isArray(s.instruments)) bridge.publish(STREAM_KEYS.INSTRUMENTS, s.instruments);
    if (s.songName != null) bridge.publish(StoreKeys.SONG_NAME, s.songName);
    if (typeof s.bpm === "number") bridge.publish(StoreKeys.TRANSPORT_BPM, s.bpm);
    if (typeof s.playing === "boolean") bridge.publish(StoreKeys.TRANSPORT_PLAYING, s.playing);
  }

  /** AudioContext used to convert scheduled audio times into wall-clock delays. */
  setContext(ctx) {
    this._ctx = ctx;
  }

  /** ms from now until `audioTime` is audible. 0 when unknown or already past. */
  delayFor(audioTime) {
    const ctx = this._ctx;
    if (!ctx || typeof audioTime !== "number") return Math.max(0, this.offsetMs);
    const latency = (ctx.outputLatency || ctx.baseLatency || 0) * 1000;
    return Math.max(0, (audioTime - ctx.currentTime) * 1000 + latency + this.offsetMs);
  }

  /** Turn one stream key on/off. */
  setKeyEnabled(key, on) {
    if (on) this.disabledKeys.delete(key);
    else this.disabledKeys.add(key);
  }

  /** Publish a note at the moment it's heard. */
  note(payload, audioTime, { guard } = {}) {
    if (this.disabledKeys.has(STREAM_KEYS.TRIGGER)) return;
    this._at(audioTime, () => {
      if (guard && !guard()) return;
      this.publish(STREAM_KEYS.TRIGGER, payload, { sendOnly: true });
    });
  }

  /** Publish a 16th-note tick at the moment it's heard. */
  beat(payload, audioTime) {
    if (this.disabledKeys.has(STREAM_KEYS.BEAT)) return;
    this._at(audioTime, () => this.publish(STREAM_KEYS.BEAT, payload, { sendOnly: true }));
  }

  /** Publish the slot → instrument table (persisted, so late joiners get it). */
  instruments(list) {
    this._snapshot.instruments = Array.isArray(list) ? list : null;
    if (this.disabledKeys.has(STREAM_KEYS.INSTRUMENTS)) return;
    this.publish(STREAM_KEYS.INSTRUMENTS, list, { sendOnly: false });
  }

  /**
   * Publish a live parameter adjustment (throttled per instrument + param with
   * leading & trailing edge so smooth knob sweeps stay light over WebSocket
   * without dropping the final settled value).
   */
  param(payload, { throttleMs = 40 } = {}) {
    if (!this.enabled || !this._canPublish() || this.disabledKeys.has(STREAM_KEYS.PARAM)) return;
    if (!payload || typeof payload !== "object") return;
    if (throttleMs <= 0) {
      this.publish(STREAM_KEYS.PARAM, payload, { sendOnly: true });
      return;
    }
    const key = `${payload.id ?? payload.slot ?? "?"}:${payload.param ?? ""}`;
    const now = Date.now();
    let rec = this._paramThrottle.get(key);
    if (!rec) {
      rec = { lastSentAt: 0, timerId: null, pending: null };
      this._paramThrottle.set(key, rec);
    }
    const remaining = throttleMs - (now - rec.lastSentAt);
    if (remaining <= 0 && !rec.timerId) {
      rec.lastSentAt = now;
      rec.pending = null;
      this.publish(STREAM_KEYS.PARAM, payload, { sendOnly: true });
      return;
    }
    rec.pending = payload;
    if (rec.timerId != null) return;
    rec.timerId = this._setTimer(() => {
      rec.timerId = null;
      const next = rec.pending;
      rec.pending = null;
      if (!next || !this.enabled || !this._canPublish() || this.disabledKeys.has(STREAM_KEYS.PARAM)) return;
      rec.lastSentAt = Date.now();
      this.publish(STREAM_KEYS.PARAM, next, { sendOnly: true });
    }, Math.max(1, remaining));
  }

  /** Publish the active song name (persisted so late joiners/visualizers get it). */
  songName(name) {
    this._snapshot.songName = name ?? null;
    this.publish(StoreKeys.SONG_NAME, name ?? null, { sendOnly: false });
  }

  /**
   * Publish play/stop & BPM state for observers/visualizers (`sendOnly: true`
   * so Host doesn't echo back into its own TransportSync).
   */
  transportState({ playing, bpm } = {}, { echoLocal = true } = {}) {
    if (typeof playing === "boolean") {
      this._snapshot.playing = playing;
      this.publish(StoreKeys.TRANSPORT_PLAYING, playing, { sendOnly: true, echoLocal });
    }
    if (typeof bpm === "number" && Number.isFinite(bpm)) {
      this._snapshot.bpm = bpm;
      this.publish(StoreKeys.TRANSPORT_BPM, bpm, { sendOnly: true, echoLocal });
    }
  }

  _at(audioTime, fn) {
    if (!this.enabled || !this._canPublish()) return;
    const ms = this.delayFor(audioTime);
    if (ms <= 1) fn();
    else this._setTimer(fn, ms);
  }

  /**
   * Send one key through the store's own API.
   * - Local AppStore (no `isConnected`): set(key, value) locally + fallback BroadcastBridge
   *   so embedded same-origin visuals still work out of the box.
   * - Distributed / AppStoreBroadcast: set(key, value, true, null, sendOnly).
   *   High-rate keys are sendOnly and also set() locally when `echoLocal` is true.
   */
  publish(key, value, { sendOnly = false, echoLocal = true } = {}) {
    if (!this.enabled || !this._canPublish()) return;
    this._notifyDirect(key, value);

    const store = this._getStore();
    if (!store) {
      const bridge = this._ensureBridge();
      bridge?.publish(key, value);
      return;
    }
    const distributed = typeof store.isConnected === "function";
    if (!distributed) {
      const bridge = this._ensureBridge();
      bridge?.publish(key, value);
      if (echoLocal) store.set(key, value);
      return;
    }
    store.set(key, value, true, null, sendOnly);
    if (sendOnly && echoLocal) store.set(key, value); // broadcast=false → local listeners only
    if (!store.isConnected()) {
      const bridge = this._ensureBridge();
      bridge?.publish(key, value);
    }
  }
}

/** Shared singleton for the app. */
export const performanceStream = new PerformanceStream({
  // Only the host (default role) publishes; control/jam/observer clients would duplicate notes.
  canPublish: () => (globalThis._syncRole ?? "host") === "host",
});
