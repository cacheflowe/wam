/**
 * AppStoreBroadcast — BroadcastChannel-backed AppStore adapter matching
 * AppStoreDistributed's public surface (`set`, `get`, `getData`, `isConnected`,
 * `senderId`) and the AppStoreBroadcastChannel `{ key, value, store: true, type }`
 * wire format.
 *
 * Syncs across same-origin tabs and embedded iframes with zero WebSocket server.
 */
import AppStore from "oversite/src/app-store/app-store-.mjs";
import AppStoreDistributed from "oversite/src/app-store/app-store-distributed.mjs";
import { BroadcastBridge, DEFAULT_BROADCAST_CHANNEL } from "../web-audio/global/broadcast-bridge.js";

export class AppStoreBroadcast extends AppStore {
  static CONNECTED = AppStoreDistributed.CONNECTED;
  static DISCONNECTED = AppStoreDistributed.DISCONNECTED;

  constructor(channelId = DEFAULT_BROADCAST_CHANNEL, senderId = null, { createChannel = null, setGlobal = true } = {}) {
    const hadGlobal = typeof window !== "undefined";
    const prevStore = hadGlobal ? window._store : undefined;
    super();
    if (!setGlobal && hadGlobal) {
      window._store = prevStore;
    }

    this.stateData = {};
    this.channelId = channelId || DEFAULT_BROADCAST_CHANNEL;
    this.senderId = senderId || `bc_${Math.round(Math.random() * 9999)}`;
    this.isBroadcast = true;
    this.transport = "broadcast";

    this._bridge = new BroadcastBridge({
      channelName: this.channelId,
      senderId: this.senderId,
      createChannel,
    });
    this._unsub = this._bridge.subscribe((key, value, data) => this._onBridgeMessage(key, value, data));
    this._connected = this._bridge.available;
  }

  _onBridgeMessage(key, value, data) {
    this.stateData[key] = {
      ...data,
      key,
      value,
      sender: data.sender ?? data.senderId ?? null,
      time: Date.now(),
    };
    super.set(key, value);
  }

  isConnected() {
    return Boolean(this._connected && this._bridge?.available);
  }

  set(key, value, broadcast = false, receiverId = null, sendOnly = false) {
    if (broadcast) {
      this._bridge?.publish(key, value, { receiver: receiverId, sendOnly });
      // BroadcastChannel does not echo back to the sender; update local state/listeners
      // for persisted keys without touching stateData so isRemote(key) stays false.
      if (!sendOnly) {
        super.set(key, value);
      }
      return;
    }
    super.set(key, value);
  }

  remove(key) {
    delete this.stateData[key];
    super.remove(key);
  }

  getData(key) {
    return this.stateData[key];
  }

  getSender(key) {
    return this.stateData[key]?.sender ?? null;
  }

  getReceiver(key) {
    return this.stateData[key]?.receiver ?? null;
  }

  requestSnapshot() {
    this._bridge?.requestSnapshot();
  }

  onSnapshotRequest(fn) {
    return this._bridge?.onSnapshotRequest(fn) ?? (() => {});
  }

  dispose() {
    this._connected = false;
    this._unsub?.();
    this._unsub = null;
    this._bridge?.dispose();
    this._bridge = null;
  }
}

export default AppStoreBroadcast;
