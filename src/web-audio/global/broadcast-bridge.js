/**
 * BroadcastBridge — lightweight BroadcastChannel transport inspired by
 * AppStoreBroadcastChannel (`{ key, value, store: true, type }`).
 *
 * Enables instant same-origin streaming between Playground and embedded iframes
 * or separate visual tabs with zero WebSocket server setup.
 */

export const DEFAULT_BROADCAST_CHANNEL = "wam";
export const SNAPSHOT_REQUEST_KEY = "wam.request_snapshot";

function makeSenderId() {
  return `wam_bc_${Math.random().toString(36).slice(2, 10)}`;
}

export class BroadcastBridge {
  /**
   * @param {object} [opts]
   * @param {string} [opts.channelName]
   * @param {string|null} [opts.senderId]
   * @param {(name: string) => BroadcastChannel|null} [opts.createChannel]
   */
  constructor({ channelName = DEFAULT_BROADCAST_CHANNEL, senderId = null, createChannel = null } = {}) {
    this.channelName = channelName || DEFAULT_BROADCAST_CHANNEL;
    this.senderId = senderId || makeSenderId();
    this._listeners = new Set();
    this._snapshotListeners = new Set();
    this.bc = null;
    this._onMessage = (e) => this._handleRawMessage(e);

    try {
      if (createChannel) {
        this.bc = createChannel(channelName);
      } else if (typeof BroadcastChannel === "function") {
        this.bc = new BroadcastChannel(channelName);
      }
      if (this.bc) {
        if (typeof this.bc.addEventListener === "function") {
          this.bc.addEventListener("message", this._onMessage);
        } else {
          this.bc.onmessage = this._onMessage;
        }
      }
    } catch {
      this.bc = null;
    }
  }

  get available() {
    return !!this.bc;
  }

  _handleRawMessage(event) {
    let data = event?.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!data || typeof data !== "object") return;
    const sender = data.sender ?? data.senderId ?? null;
    if (sender && sender === this.senderId) return;
    if (data.receiver && data.receiver !== this.senderId) return;
    if (!data.store || !data.key) return;

    if (data.key === SNAPSHOT_REQUEST_KEY) {
      for (const fn of this._snapshotListeners) {
        try {
          fn(data);
        } catch {}
      }
      return;
    }

    for (const fn of this._listeners) {
      try {
        fn(data.key, data.value, data);
      } catch {}
    }
  }

  /** Publish `{ key, value, store: true, type }` matching AppStoreBroadcastChannel. */
  publish(key, value, { receiver = null, sendOnly = false } = {}) {
    if (!this.bc || !key) return;
    let type = "object";
    if (typeof value === "number") type = "number";
    else if (typeof value === "boolean") type = "boolean";
    else if (typeof value === "string") type = "string";

    const envelope = {
      key,
      value,
      store: true,
      type,
      sender: this.senderId,
      senderId: this.senderId,
    };
    if (receiver) envelope.receiver = receiver;
    if (sendOnly) envelope.sendonly = true;
    try {
      this.bc.postMessage(JSON.stringify(envelope));
    } catch {
      // ignore non-serializable or closed channel errors
    }
  }

  /** Ask any active host tab/parent to replay its current snapshot. */
  requestSnapshot() {
    this.publish(SNAPSHOT_REQUEST_KEY, true);
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  onSnapshotRequest(fn) {
    this._snapshotListeners.add(fn);
    return () => this._snapshotListeners.delete(fn);
  }

  dispose() {
    if (this.bc) {
      try {
        if (typeof this.bc.removeEventListener === "function") {
          this.bc.removeEventListener("message", this._onMessage);
        } else {
          this.bc.onmessage = null;
        }
        this.bc.close?.();
      } catch {}
      this.bc = null;
    }
    this._listeners.clear();
    this._snapshotListeners.clear();
  }
}

const bridges = new Map();

export function getBroadcastBridge(channelName = DEFAULT_BROADCAST_CHANNEL) {
  if (!bridges.has(channelName)) {
    bridges.set(channelName, new BroadcastBridge({ channelName }));
  }
  return bridges.get(channelName);
}
