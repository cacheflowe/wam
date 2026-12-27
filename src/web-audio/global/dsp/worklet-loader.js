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
const MAX_PARAM_QUEUE = 2048;

export class WorkletVoiceHost {
  /**
   * @param {AudioContext} ctx
   * @param {string|URL} moduleUrl
   * @param {string} processorName
   * @param {{ outputChannelCount?: number, input?: AudioNode, onMessage?: (data: any) => void }} [options]
   *   `input`: feeds the processor (it has no input otherwise); `onMessage`: what it posts back
   */
  constructor(ctx, moduleUrl, processorName, { outputChannelCount = 2, input = null, onMessage = null } = {}) {
    this._input = input;
    this._onMessage = onMessage;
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
    this._paramProxies = new Map();
    this._paramQueue = []; // automation scheduled before the node exists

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
        numberOfInputs: this._input ? 1 : 0,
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
      this._input?.connect(node);
      if (this._onMessage && node.port) node.port.onmessage = (e) => this._onMessage?.(e.data);
      this._ready = true;
      for (const [name, args] of this._paramQueue) this._scheduleParam(name, args);
      this._paramQueue.length = 0;
      this._flushQueue();
    } catch (err) {
      this._failed = true;
      this._paramQueue.length = 0;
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
    if (msg?.type === "params" || msg?.type === "buffer" || msg?.type === "live") {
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

  /**
   * One of the processor's AudioParams, for scheduling: `{ setTargetAtTime }`.
   * Usable before the module has loaded (the events are kept and replayed).
   */
  param(name) {
    let proxy = this._paramProxies.get(name);
    if (!proxy) {
      proxy = { setTargetAtTime: (...args) => this._scheduleParam(name, args) };
      this._paramProxies.set(name, proxy);
    }
    return proxy;
  }

  _scheduleParam(name, args) {
    if (this._destroyed || this._failed) return;
    if (this._node) {
      this._node.parameters?.get(name)?.setTargetAtTime(...args);
      return;
    }
    if (this._paramQueue.length >= MAX_PARAM_QUEUE) this._paramQueue.shift();
    this._paramQueue.push([name, args]);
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
    this._paramQueue.length = 0;
    this._onMessage = null;
    try { this._input?.disconnect(); } catch {}
    if (this._node) {
      try { this._node.port?.postMessage?.({ type: "destroy" }); } catch {}
      try { this._node.disconnect(); } catch {}
      this._node = null;
    }
    try { this._out.disconnect(); } catch {}
  }
}
