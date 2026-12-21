/**
 * MicCaptureProcessor — open-ended, frame-exact capture of its input (the mic).
 *
 * Port messages:
 *   { cmd: "start", startFrame, endFrame? }  capture from `startFrame` (an AudioContext
 *                                            frame), until `endFrame` if given
 *   { cmd: "stop", endFrame? }               end at `endFrame` (default: now)
 *   { cmd: "cancel" }                        drop everything
 * Posts back:
 *   { type: "chunk", channels: Float32Array[] }   every ~CHUNK frames while capturing
 *   { type: "done", frames }                      after the last chunk
 *   { type: "level", peak }                       input peak, ~every 50 ms (armed or not)
 *
 * The node passes nothing to its output (silence), so it can sit on the graph to
 * keep being processed without the mic reaching the speakers.
 * Used by global/mic-recorder.js.
 */
const CHUNK = 4096;

class MicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._reset();
    this._levelPeak = 0;
    this._levelFrames = 0;
    this.port.onmessage = (e) => {
      const msg = e.data || {};
      if (msg.cmd === "start") {
        this._reset();
        this._startFrame = Math.max(0, Math.round(Number(msg.startFrame) || 0));
        this._endFrame = Number.isFinite(msg.endFrame) ? Math.round(msg.endFrame) : Infinity;
        this._armed = true;
      } else if (msg.cmd === "stop") {
        if (!this._armed) return;
        const end = Number.isFinite(msg.endFrame) ? Math.round(msg.endFrame) : currentFrame;
        this._endFrame = Math.max(this._startFrame, Math.min(this._endFrame, end));
      } else if (msg.cmd === "cancel") {
        this._reset();
      }
    };
  }

  _reset() {
    this._armed = false;
    this._startFrame = 0;
    this._endFrame = Infinity;
    this._pending = [];
    this._pendingLen = 0;
    this._frames = 0;
  }

  _flush() {
    if (!this._pendingLen) return;
    const nCh = this._pending[0].length;
    const channels = [];
    for (let c = 0; c < nCh; c++) {
      const out = new Float32Array(this._pendingLen);
      let off = 0;
      for (const block of this._pending) {
        out.set(block[c], off);
        off += block[c].length;
      }
      channels.push(out);
    }
    this._pending = [];
    this._pendingLen = 0;
    this.port.postMessage({ type: "chunk", channels }, channels.map((c) => c.buffer));
  }

  process(inputs) {
    const input = inputs[0] || [];
    const len = input[0]?.length || 128;

    // Level meter: input peak over ~50 ms.
    for (const ch of input) for (let i = 0; i < ch.length; i++) {
      const v = Math.abs(ch[i]);
      if (v > this._levelPeak) this._levelPeak = v;
    }
    this._levelFrames += len;
    if (this._levelFrames >= sampleRate * 0.05) {
      this.port.postMessage({ type: "level", peak: this._levelPeak });
      this._levelPeak = 0;
      this._levelFrames = 0;
    }

    if (!this._armed) return true;
    const blockStart = currentFrame;
    const blockEnd = blockStart + len;
    const lo = Math.max(blockStart, this._startFrame);
    const hi = Math.min(blockEnd, this._endFrame);
    if (hi > lo) {
      const s0 = lo - blockStart;
      const s1 = hi - blockStart;
      const nCh = Math.max(1, input.length);
      const block = [];
      for (let c = 0; c < nCh; c++) block.push(input[c] ? input[c].slice(s0, s1) : new Float32Array(s1 - s0));
      this._pending.push(block);
      this._pendingLen += s1 - s0;
      this._frames += s1 - s0;
      if (this._pendingLen >= CHUNK) this._flush();
    }
    if (blockEnd >= this._endFrame) {
      this._flush();
      this.port.postMessage({ type: "done", frames: this._frames });
      this._reset();
    }
    return true;
  }
}

registerProcessor("wam-mic-capture", MicCaptureProcessor);
