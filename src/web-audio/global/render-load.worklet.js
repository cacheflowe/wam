/**
 * RenderLoadProcessor — silent timing probe for global/render-load.js.
 *
 * Notes the wall-clock time each 128-frame block starts rendering and posts the
 * gaps between blocks about once a second. All the math is on the main thread.
 * `performance` exists here only in some browsers; Date.now() (1 ms steps) is
 * enough because the estimate averages many blocks.
 */
const clock = globalThis.performance?.now ? () => performance.now() : () => Date.now();

class RenderLoadProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._alive = true;
    this._size = Math.ceil(sampleRate / 128);
    this._reset();
    this.port.onmessage = (e) => {
      if (e.data?.type === "destroy") this._alive = false;
    };
  }

  _reset() {
    this._gaps = new Float32Array(this._size);
    this._n = 0;
    this._startFrame = 0;
  }

  process() {
    if (!this._alive) return false;
    const t = clock();
    // Paused since the last block (see render-load.js): start over.
    if (currentFrame !== this._nextFrame) {
      this._last = null;
      this._n = 0;
    }
    this._nextFrame = currentFrame + 128;
    if (this._last != null) {
      if (this._n === 0) this._startFrame = currentFrame;
      this._gaps[this._n++] = t - this._last;
    }
    this._last = t;
    if (this._n >= this._size) {
      const msg = { gaps: this._gaps, startFrame: this._startFrame };
      this.port.postMessage(msg, [msg.gaps.buffer]);
      this._reset();
    }
    return true;
  }
}

registerProcessor("wam-render-load", RenderLoadProcessor);
