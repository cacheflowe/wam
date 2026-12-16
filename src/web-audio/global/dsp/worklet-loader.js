/**
 * Shared AudioWorklet module cache and voice-host wrapper for synth instruments.
 *
 * Keeps module loading deduplicated per AudioContext, buffers trigger/param/PCM
 * messages while the processor is loading, drops stale queued triggers, and
 * ensures clean teardown via destroy().
 */

const loadedModulesByCtx = new WeakMap();

/**
 * Load an AudioWorklet processor module once per AudioContext.
 * Rejections evict the cache entry so subsequent attempts can retry.
 * @param {AudioContext} ctx
 * @param {string|URL} moduleUrl
 * @returns {Promise<void>}
 */
export function loadWorkletModule(ctx, moduleUrl) {
  if (!ctx?.audioWorklet?.addModule) {
    return Promise.reject(new Error("AudioWorklet not supported on this AudioContext"));
  }
  const key = String(moduleUrl);
  let byUrl = loadedModulesByCtx.get(ctx);
  if (!byUrl) {
    byUrl = new Map();
    loadedModulesByCtx.set(ctx, byUrl);
  }
  let p = byUrl.get(key);
  if (!p) {
    p = Promise.resolve(ctx.audioWorklet.addModule(key)).catch((err) => {
      byUrl.delete(key);
      throw err;
    });
    byUrl.set(key, p);
  }
  return p;
}

const MAX_QUEUE_LENGTH = 128;

export class WorkletVoiceHost {
  /**
   * @param {AudioContext} ctx
   * @param {string|URL} moduleUrl
   * @param {string} processorName
   * @param {{ outputChannelCount?: number }} [options]
   */
  constructor(ctx, moduleUrl, processorName, { outputChannelCount = 2 } = {}) {
    this.ctx = ctx;
    this._moduleUrl = moduleUrl;
    this._processorName = processorName;
    this._outputChannelCount = outputChannelCount;

    this._out = ctx.createGain();
    this._node = null;
    this._ready = false;
    this._destroyed = false;
    this._failed = false;
    this._queue = [];

    this._initPromise = this._init();
  }

  async _init() {
    if (!this.ctx?.audioWorklet?.addModule || typeof AudioWorkletNode === "undefined") {
      this._failed = true;
      return;
    }
    try {
      await loadWorkletModule(this.ctx, this._moduleUrl);
      if (this._destroyed) return;

      const node = new AudioWorkletNode(this.ctx, this._processorName, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [this._outputChannelCount],
      });
      if (this._destroyed) {
        try { node.port?.postMessage?.({ type: "destroy" }); } catch {}
        try { node.disconnect(); } catch {}
        return;
      }

      this._node = node;
      node.connect(this._out);
      this._ready = true;
      this._flushQueue();
    } catch (err) {
      this._failed = true;
      this._queue.length = 0;
      console.warn(`[worklet-loader] Failed to init "${this._processorName}":`, err);
    }
  }

  _flushQueue() {
    if (!this._node || !this._ready || this._destroyed) return;
    const staleCutoff = (this.ctx?.currentTime ?? 0) - 0.5;
    const pending = this._queue;
    this._queue = [];
    for (const item of pending) {
      const { msg, transfer } = item;
      if (msg?.type === "trigger" && typeof msg.time === "number" && msg.time < staleCutoff) {
        continue;
      }
      try {
        this._node.port.postMessage(msg, transfer);
      } catch {
        // Ignore postMessage failure if port closed concurrently
      }
    }
  }

  get output() {
    return this._out;
  }

  get ready() {
    return this._initPromise;
  }

  get isReady() {
    return this._ready && !this._destroyed && !!this._node;
  }

  get failed() {
    return this._failed;
  }

  /**
   * Post a message to the AudioWorkletProcessor (or queue it while loading).
   * @param {object} msg
   * @param {Transferable[]} [transfer]
   */
  post(msg, transfer) {
    if (this._destroyed || this._failed) return;
    if (this._node && this._ready) {
      try {
        this._node.port.postMessage(msg, transfer);
      } catch {
        // Ignore if port closed
      }
      return;
    }

    // Replace older queued state snapshots of the same type so latest params/buffer win
    if (msg?.type === "params" || msg?.type === "buffer") {
      const idx = this._queue.findIndex((entry) => entry.msg?.type === msg.type);
      if (idx >= 0) this._queue.splice(idx, 1);
    }

    if (this._queue.length >= MAX_QUEUE_LENGTH) {
      const trigIdx = this._queue.findIndex((entry) => entry.msg?.type === "trigger");
      if (trigIdx >= 0) {
        this._queue.splice(trigIdx, 1);
      } else {
        this._queue.shift();
      }
    }
    this._queue.push({ msg, transfer });
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._ready = false;
    this._queue.length = 0;
    if (this._node) {
      try { this._node.port?.postMessage?.({ type: "destroy" }); } catch {}
      try { this._node.disconnect(); } catch {}
      this._node = null;
    }
    try { this._out.disconnect(); } catch {}
  }
}
