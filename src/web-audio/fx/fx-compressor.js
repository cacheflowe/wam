/**
 * WebAudioFxCompressor — per-channel sidechain ducking compressor effect.
 *
 * Wraps an AudioWorkletNode (sidechain-compressor-processor) with two inputs:
 *   input 0 — the channel signal to be ducked  (connect via `get input()`)
 *   input 1 — the sidechain key                 (set via `setSidechainSource()`)
 *
 * Lazy activation: starts on a dry bypass GainNode with zero AudioWorkletNode
 * instantiated until `setSidechainSource(tapNode)` receives a non-null source.
 * Clearing the source (`null`) disconnects the key and returns cleanly to dry
 * bypass so unused tracks incur zero worklet DSP or postMessage traffic.
 *
 * Standard effect interface: `get input()`, `connect(node)`.
 */

import { holdTap, releaseTap } from "../global/channel.js";

const loadedWorkletCtxs = new WeakMap();

export default class WebAudioFxCompressor {
  /**
   * @param {AudioContext} ctx
   * @param {object} [options]
   * @param {number} [options.amount=0.7]      Max gain reduction (0..1)
   * @param {number} [options.attack=0.01]     Attack time in seconds
   * @param {number} [options.release=0.2]     Release time in seconds
   * @param {number} [options.threshold=0.1]   Key level (0..1) at which ducking begins
   */
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._out = ctx.createGain();

    // Dry bypass until a sidechain source is picked and worklet finishes loading.
    this._bypass = ctx.createGain();
    this._in.connect(this._bypass);
    this._bypass.connect(this._out);
    this._bypassConnected = true;

    this._node = null;
    this._spliced = false;
    this._destroyed = false;
    this._initPromise = null;
    this._sidechainTap = null;
    this._reduction = 0;
    this._onReduction = null;
    this._params = {
      amount: options.amount ?? 0.7,
      attack: options.attack ?? 0.01,
      release: options.release ?? 0.2,
      threshold: options.threshold ?? 0.1,
    };
  }

  async _loadWorkletModule() {
    if (!this.ctx?.audioWorklet?.addModule) return;
    let p = loadedWorkletCtxs.get(this.ctx);
    if (!p) {
      const url = new URL("./fx-compressor.worklet.js", import.meta.url);
      p = Promise.resolve(this.ctx.audioWorklet.addModule(url)).catch((err) => {
        loadedWorkletCtxs.delete(this.ctx);
        throw err;
      });
      loadedWorkletCtxs.set(this.ctx, p);
    }
    return p;
  }

  _ensureWorklet() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      try {
        await this._loadWorkletModule();
        if (this._destroyed || !this._sidechainTap) return;

        const node = new AudioWorkletNode(this.ctx, "sidechain-compressor-processor", {
          numberOfInputs: 2,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        this._node = node;

        for (const [name, value] of Object.entries(this._params)) {
          const p = node.parameters?.get?.(name);
          if (p) p.value = value;
        }

        node.port.onmessage = (e) => {
          if (!this._spliced) return;
          this._reduction = e.data?.reduction ?? 0;
          if (this._onReduction) this._onReduction(this._reduction);
        };

        this._spliceWorklet();
      } catch (err) {
        // Stay cleanly on dry bypass if worklet loading is unsupported or fails.
        console.warn("[fx-compressor] Worklet unavailable, staying on dry bypass:", err);
      }
    })();
    return this._initPromise;
  }

  _spliceWorklet() {
    if (this._destroyed || !this._node || !this._sidechainTap) return;
    if (!this._spliced) {
      this._in.connect(this._node, 0, 0);
      this._node.connect(this._out);
      if (this._bypassConnected) {
        try { this._in.disconnect(this._bypass); } catch {}
        try { this._bypass.disconnect(this._out); } catch {}
        this._bypassConnected = false;
      }
      this._spliced = true;
    }
    this._sidechainTap.connect(this._node, 0, 1);
  }

  _revertToBypass() {
    if (this._node && this._spliced) {
      try { this._in.disconnect(this._node, 0, 0); } catch {}
      try { this._node.disconnect(this._out); } catch {}
      this._spliced = false;
    }
    if (!this._destroyed && !this._bypassConnected) {
      this._in.connect(this._bypass);
      this._bypass.connect(this._out);
      this._bypassConnected = true;
    }
    this._reduction = 0;
    if (this._onReduction) this._onReduction(0);
  }

  /** Resolves when any in-flight AudioWorklet initialization completes (immediate when idle). */
  get ready() {
    return this._initPromise ?? Promise.resolve();
  }

  get input() {
    return this._in;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  /** Select the sidechain key source (a tap GainNode). Pass null to disable & bypass. */
  setSidechainSource(tapNode) {
    if (this._destroyed) return;
    if (this._sidechainTap && this._node) {
      try {
        this._sidechainTap.disconnect(this._node, 0, 1);
      } catch {
        // already disconnected
      }
    }
    // The source must keep running while it's muted.
    holdTap(tapNode);
    releaseTap(this._sidechainTap);
    this._sidechainTap = tapNode ?? null;
    if (!this._sidechainTap) {
      this._revertToBypass();
      return;
    }
    if (this._node) {
      this._spliceWorklet();
    } else {
      // Allow immediate retry if an earlier load failed before worklet creation.
      if (this._initPromise && !this._node) this._initPromise = null;
      this._ensureWorklet();
    }
  }

  _setParam(name, v) {
    this._params[name] = v;
    const p = this._node?.parameters?.get?.(name);
    if (p) p.setValueAtTime(v, this.ctx.currentTime);
  }

  get amount() { return this._params.amount; }
  set amount(v) { this._setParam("amount", v); }

  get attack() { return this._params.attack; }
  set attack(v) { this._setParam("attack", v); }

  get release() { return this._params.release; }
  set release(v) { this._setParam("release", v); }

  get threshold() { return this._params.threshold; }
  set threshold(v) { this._setParam("threshold", v); }

  /** Current gain reduction (0..1), updated ~30ms from the worklet when active. */
  get reduction() { return this._reduction; }

  /** Callback invoked with the latest gain reduction (0..1) for live metering. */
  set onReduction(fn) { this._onReduction = fn; }

  reset() {}

  destroy() {
    this._destroyed = true;
    if (this._sidechainTap && this._node) {
      try { this._sidechainTap.disconnect(this._node, 0, 1); } catch {}
    }
    releaseTap(this._sidechainTap);
    this._sidechainTap = null;
    this._onReduction = null;
    if (this._node) {
      this._node.port.onmessage = null;
      try { this._node.port.postMessage?.({ type: "destroy" }); } catch {}
    }
    try { this._node?.disconnect(); } catch {}
    try { this._bypass.disconnect(); } catch {}
    try { this._in.disconnect(); } catch {}
    try { this._out.disconnect(); } catch {}
    this._spliced = false;
    this._bypassConnected = false;
  }
}
