/**
 * PcmCaptureProcessor — sample-exact stereo PCM tap driven by `currentFrame`.
 *
 * Armed via port message `{ cmd: "arm", startFrame, endFrame }`, captures the
 * exact `[startFrame, endFrame)` frame span, and posts transferable Float32Arrays
 * back to the main thread for zero-seam WAV encoding.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._armed = false;
    this._done = false;
    this._startFrame = 0;
    this._endFrame = 0;
    this._chunksL = [];
    this._chunksR = [];
    this._captured = 0;

    this.port.onmessage = (e) => {
      const msg = e.data || {};
      if (msg.cmd === "arm") {
        this._reset();
        this._startFrame = Math.max(0, Number(msg.startFrame) || 0);
        this._endFrame = Math.max(this._startFrame, Number(msg.endFrame) || this._startFrame);
        this._armed = this._endFrame > this._startFrame;
        this._done = false;
      } else if (msg.cmd === "cancel") {
        this._reset();
      }
    };
  }

  _reset() {
    this._armed = false;
    this._done = false;
    this._startFrame = 0;
    this._endFrame = 0;
    this._chunksL = [];
    this._chunksR = [];
    this._captured = 0;
  }

  process(inputs) {
    if (!this._armed || this._done) return true;
    const inBus = inputs[0];
    const in0 = inBus?.[0];
    const blockLen = in0 ? in0.length : 128;
    const in1 = inBus?.[1] || in0;

    const blockStart = currentFrame;
    const blockEnd = blockStart + blockLen;
    const lo = Math.max(blockStart, this._startFrame);
    const hi = Math.min(blockEnd, this._endFrame);

    if (hi > lo) {
      const s0 = lo - blockStart;
      const s1 = hi - blockStart;
      const sliceLen = s1 - s0;
      const copyL = in0 ? in0.slice(s0, s1) : new Float32Array(sliceLen);
      const copyR = in1 ? in1.slice(s0, s1) : new Float32Array(sliceLen);
      this._chunksL.push(copyL);
      this._chunksR.push(copyR);
      this._captured += sliceLen;
    }

    if (blockEnd >= this._endFrame) {
      const total = Math.max(0, this._endFrame - this._startFrame);
      const left = new Float32Array(total);
      const right = new Float32Array(total);
      let off = 0;
      for (let i = 0; i < this._chunksL.length && off < total; i++) {
        const cL = this._chunksL[i];
        const cR = this._chunksR[i];
        const copyLen = Math.min(cL.length, total - off);
        left.set(copyLen === cL.length ? cL : cL.subarray(0, copyLen), off);
        right.set(copyLen === cR.length ? cR : cR.subarray(0, copyLen), off);
        off += copyLen;
      }
      this._done = true;
      this._armed = false;
      this._chunksL = [];
      this._chunksR = [];
      this.port.postMessage(
        { type: "complete", left, right, sampleRate, frames: total },
        [left.buffer, right.buffer],
      );
    }

    return true;
  }
}

registerProcessor("wam-pcm-capture", PcmCaptureProcessor);
