/**
 * Seamless N-bar Audio + Visual loop exporter helpers & coordinator.
 *
 * Keeps audio capture sample-exact via `PcmLoopTap` (`pcm-capture.worklet.js`)
 * when AudioWorklet is available (falling back cleanly to decoded MediaRecorder
 * buffer trimming) and aligns video capture onto exact musical downbeats.
 */

export const EXPORT_ASPECTS = Object.freeze([
  Object.freeze({ id: "16:9", label: "16:9 Landscape", width: 1920, height: 1080, ratio: 16 / 9 }),
  Object.freeze({ id: "1:1", label: "1:1 Square", width: 1080, height: 1080, ratio: 1 }),
  Object.freeze({ id: "9:16", label: "9:16 Vertical", width: 1080, height: 1920, ratio: 9 / 16 }),
]);

export const EXPORT_BAR_OPTIONS = Object.freeze([2, 4, 8]);
export const EXPORT_PREROLL_OPTIONS = Object.freeze([0, 1, 2]);

const loadedWorkletContexts = new WeakSet();

export function sanitizeFilename(str) {
  return String(str || "wam-loop")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "wam-loop";
}

export function computeLoopPlan({ bpm = 128, bars = 4, prerollBars = 1, sampleRate = 48000 } = {}) {
  const safeBpm = Math.max(20, Math.min(300, Number(bpm) || 128));
  const safeBars = Math.max(1, Math.round(Number(bars) || 4));
  const safePreroll = Math.max(0, Math.round(Number(prerollBars) || 0));
  const safeRate = Math.max(8000, Math.round(Number(sampleRate) || 48000));
  const barSec = (60 / safeBpm) * 4;
  const loopSec = barSec * safeBars;
  const prerollSec = barSec * safePreroll;
  const totalSec = prerollSec + loopSec;
  const totalFrames = Math.round(loopSec * safeRate);
  return {
    bpm: safeBpm,
    bars: safeBars,
    prerollBars: safePreroll,
    sampleRate: safeRate,
    barSec,
    loopSec,
    prerollSec,
    totalSec,
    totalFrames,
  };
}

export function pickVideoMimeType(
  isSupported = (t) => typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(t),
) {
  const candidates = [
    { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" },
    { mimeType: "video/mp4;codecs=avc1,mp4a", ext: "mp4" },
    { mimeType: "video/mp4", ext: "mp4" },
    { mimeType: "video/webm;codecs=vp9,opus", ext: "webm" },
    { mimeType: "video/webm;codecs=vp8,opus", ext: "webm" },
    { mimeType: "video/webm", ext: "webm" },
  ];
  for (const c of candidates) {
    try {
      if (isSupported(c.mimeType)) return c;
    } catch {}
  }
  return { mimeType: "video/webm", ext: "webm" };
}

export function encodeWavFromChannels(channels, sampleRate = 48000) {
  const chList = Array.isArray(channels) && channels.length ? channels : [new Float32Array(0)];
  const numChannels = chList.length;
  const length = chList[0].length;
  const rate = Math.max(8000, Math.round(Number(sampleRate) || 48000));
  const bytesPerSample = 2;
  const dataSize = length * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bytesPerSample * 8, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let off = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, chList[ch][i] ?? 0));
      view.setInt16(off, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export function trimAudioBufferToFrames(audioBuffer, targetFrames) {
  const numCh = Math.max(1, audioBuffer.numberOfChannels || 1);
  const frames = Math.max(0, Math.round(Number(targetFrames) || audioBuffer.length || 0));
  const channels = [];
  for (let ch = 0; ch < numCh; ch++) {
    const src = audioBuffer.getChannelData(ch);
    const out = new Float32Array(frames);
    const copyLen = Math.min(frames, src.length);
    out.set(src.subarray(0, copyLen), 0);
    channels.push(out);
  }
  return encodeWavFromChannels(channels, audioBuffer.sampleRate || 48000);
}

export function buildExportUrl({ source = "hud", loopBars = 4, scene = "", palette = "chroma", morph = "2bar" } = {}) {
  const params = new URLSearchParams();
  params.set("embed", "1");
  params.set("export", "1");
  params.set("loopBars", String(Math.max(1, Math.round(Number(loopBars) || 4))));
  if (source === "3d") {
    if (scene) params.set("scene", scene);
    return `?${params.toString()}#visuals-app`;
  }
  if (palette) params.set("palette", palette);
  if (morph) params.set("morph", morph);
  return `?${params.toString()}#hud-visuals-app`;
}

export class PcmLoopTap {
  constructor(ctx, sourceNode) {
    this._ctx = ctx;
    this._source = sourceNode;
    this._node = null;
    this._pendingResolve = null;
    this._pendingReject = null;
  }

  async init() {
    if (!this._ctx?.audioWorklet?.addModule || typeof AudioWorkletNode !== "function") {
      return null;
    }
    if (!loadedWorkletContexts.has(this._ctx)) {
      const url = new URL("./pcm-capture.worklet.js", import.meta.url).href;
      await this._ctx.audioWorklet.addModule(url);
      loadedWorkletContexts.add(this._ctx);
    }
    const node = new AudioWorkletNode(this._ctx, "wam-pcm-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 2,
    });
    node.port.onmessage = (e) => {
      const msg = e.data;
      if (msg?.type === "complete" && this._pendingResolve) {
        const wavBlob = encodeWavFromChannels([msg.left, msg.right], msg.sampleRate || this._ctx.sampleRate);
        const resolve = this._pendingResolve;
        this._pendingResolve = null;
        this._pendingReject = null;
        resolve({ wavBlob, frames: msg.frames, sampleRate: msg.sampleRate });
      }
    };
    this._source?.connect?.(node);
    this._node = node;
    return this;
  }

  arm(startFrame, endFrame) {
    if (!this._node) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      this._pendingResolve = resolve;
      this._pendingReject = reject;
      this._node.port.postMessage({ cmd: "arm", startFrame, endFrame });
    });
  }

  cancel() {
    try {
      this._node?.port?.postMessage({ cmd: "cancel" });
    } catch {}
    if (this._pendingResolve) {
      this._pendingResolve(null);
      this._pendingResolve = null;
      this._pendingReject = null;
    }
  }

  dispose() {
    this.cancel();
    try {
      if (this._node) this._source?.disconnect?.(this._node);
    } catch {}
    try {
      this._node?.disconnect?.();
    } catch {}
    this._node = null;
  }
}

export async function acquireStageVideoStream({
  source = "hud",
  iframe,
  stageEl,
  fps = 60,
  getDisplayMedia = typeof navigator !== "undefined" && navigator.mediaDevices?.getDisplayMedia
    ? (opts) => navigator.mediaDevices.getDisplayMedia(opts)
    : null,
  CropTargetClass = typeof globalThis !== "undefined" ? globalThis.CropTarget : undefined,
  RestrictionTargetClass = typeof globalThis !== "undefined" ? globalThis.RestrictionTarget : undefined,
} = {}) {
  if (source === "3d") {
    const canvas = iframe?.contentDocument?.querySelector?.("canvas");
    if (!canvas || typeof canvas.captureStream !== "function") {
      throw new Error("3D Stage canvas is not ready for capture yet.");
    }
    const stream = canvas.captureStream(fps);
    return {
      stream,
      method: "canvas",
      cleanup() {
        for (const t of stream.getTracks()) t.stop?.();
      },
    };
  }

  if (typeof getDisplayMedia !== "function") {
    throw new Error("Tab capture (getDisplayMedia) is unavailable in this browser.");
  }

  const stream = await getDisplayMedia({
    video: { displaySurface: "browser", frameRate: { ideal: fps } },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
  });
  const track = stream.getVideoTracks?.()[0] ?? null;
  let method = "tab-uncropped";

  if (track && stageEl) {
    if (CropTargetClass?.fromElement && typeof track.cropTo === "function") {
      try {
        const target = await CropTargetClass.fromElement(stageEl);
        await track.cropTo(target);
        method = "crop-target";
      } catch {}
    } else if (RestrictionTargetClass?.fromElement && typeof track.restrictTo === "function") {
      try {
        const target = await RestrictionTargetClass.fromElement(stageEl);
        await track.restrictTo(target);
        method = "restriction-target";
      } catch {}
    }
  }

  return {
    stream,
    method,
    cleanup() {
      for (const t of stream.getTracks?.() ?? []) t.stop?.();
    },
  };
}

export function runLoopExport({
  ctx,
  clock,
  transport = null,
  audioNode = null,
  audioStream = null,
  videoStream = null,
  bars = 4,
  prerollBars = 1,
  onProgress = null,
  createMediaRecorder = (stream, opts) => new MediaRecorder(stream, opts),
  createPcmTap = (c, node) => new PcmLoopTap(c, node),
} = {}) {
  if (!clock) throw new Error("Clock is required for loop export.");

  const sampleRate = ctx?.sampleRate || 48000;
  const plan = computeLoopPlan({ bpm: clock.bpm, bars, prerollBars, sampleRate });
  const { mimeType, ext } = pickVideoMimeType();

  const tracks = [
    ...(videoStream?.getVideoTracks?.() ?? []),
    ...(audioStream?.getAudioTracks?.() ?? []),
  ];
  const combinedStream = typeof MediaStream === "function" ? new MediaStream(tracks) : { getTracks: () => tracks };

  const chunks = [];
  const recorder = tracks.length
    ? createMediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 18_000_000,
        audioBitsPerSecond: 320_000,
      })
    : null;
  if (recorder) {
    recorder.ondataavailable = (e) => {
      if (e?.data?.size > 0) chunks.push(e.data);
    };
  }

  let cancelled = false;
  let unsub = null;
  let startTimer = null;
  let stopTimer = null;
  let startedTransport = false;
  let pcmTap = null;
  let pcmPromise = null;
  let settleAbort = null;

  const stopPromise = new Promise((resolveStop) => {
    if (!recorder) {
      resolveStop(new Blob([], { type: mimeType }));
      return;
    }
    recorder.onstop = () => {
      resolveStop(new Blob(chunks, { type: recorder.mimeType || mimeType }));
    };
  });

  const abortPromise = new Promise((resolve) => {
    settleAbort = resolve;
  });

  const cleanupRuntime = () => {
    unsub?.();
    unsub = null;
    if (startTimer) clearTimeout(startTimer);
    if (stopTimer) clearTimeout(stopTimer);
    startTimer = null;
    stopTimer = null;
    pcmTap?.dispose?.();
    pcmTap = null;
    if (startedTransport) {
      startedTransport = false;
      try {
        transport?.stop?.();
      } catch {}
    }
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    cleanupRuntime();
    try {
      if (recorder && recorder.state !== "inactive") recorder.stop();
    } catch {}
    settleAbort?.({ cancelled: true });
  };

  const promise = (async () => {
    if (audioNode && ctx) {
      try {
        const tap = createPcmTap(ctx, audioNode);
        pcmTap = (await tap?.init?.()) ?? null;
      } catch {
        pcmTap = null;
      }
    }
    if (cancelled) return { cancelled: true };

    const resultPromise = new Promise((resolveResult) => {
      let baseBar = null;
      let recStarted = false;
      let finished = false;

      unsub = clock.onTick((pos) => {
        if (cancelled || finished) return;
        if (baseBar == null) {
          if (!pos.downbeat) return;
          baseBar = pos.bar;
        }
        const relBar = pos.bar - baseBar;

        if (relBar < plan.prerollBars) {
          onProgress?.({
            phase: "preroll",
            bar: relBar + 1,
            totalBars: plan.prerollBars,
            step: pos.step,
            progress: plan.prerollBars > 0 ? (relBar + pos.step / 16) / plan.prerollBars : 0,
          });
          return;
        }

        if (!recStarted && pos.downbeat && relBar === plan.prerollBars) {
          recStarted = true;
          const startFrame = Math.round((pos.time ?? 0) * plan.sampleRate);
          const endFrame = startFrame + plan.totalFrames;
          pcmPromise = pcmTap ? pcmTap.arm(startFrame, endFrame) : Promise.resolve(null);

          const delayMs = ctx ? Math.max(0, ((pos.time ?? 0) - (ctx.currentTime ?? 0)) * 1000) : 0;
          const startRec = () => {
            if (cancelled) return;
            try {
              if (recorder && recorder.state === "inactive") recorder.start(100);
            } catch {}
          };
          if (delayMs > 0) startTimer = setTimeout(startRec, delayMs);
          else startRec();
        }

        if (relBar >= plan.prerollBars && relBar < plan.prerollBars + plan.bars) {
          const recBar = relBar - plan.prerollBars;
          onProgress?.({
            phase: "recording",
            bar: recBar + 1,
            totalBars: plan.bars,
            step: pos.step,
            progress: (recBar + pos.step / 16) / plan.bars,
          });
          return;
        }

        if (pos.downbeat && relBar >= plan.prerollBars + plan.bars) {
          finished = true;
          unsub?.();
          unsub = null;
          onProgress?.({ phase: "finalizing", bar: plan.bars, totalBars: plan.bars, step: 0, progress: 1 });

          const stopDelayMs = ctx ? Math.max(0, ((pos.time ?? 0) - (ctx.currentTime ?? 0)) * 1000) : 0;
          const finishCapture = async () => {
            if (cancelled) return;
            try {
              if (recorder && recorder.state !== "inactive") recorder.stop();
            } catch {}
            if (startedTransport) {
              startedTransport = false;
              try {
                transport?.stop?.();
              } catch {}
            }
            const [videoBlob, pcmRes] = await Promise.all([
              stopPromise,
              pcmPromise ?? Promise.resolve(null),
            ]);
            let wavBlob = pcmRes?.wavBlob ?? null;
            if (!wavBlob && ctx?.decodeAudioData && videoBlob?.size > 0) {
              try {
                const decoded = await ctx.decodeAudioData(await videoBlob.arrayBuffer());
                wavBlob = trimAudioBufferToFrames(decoded, plan.totalFrames);
              } catch {}
            }
            pcmTap?.dispose?.();
            pcmTap = null;
            resolveResult({
              cancelled: false,
              videoBlob,
              videoExt: ext,
              videoMimeType: videoBlob?.type || mimeType,
              wavBlob,
              plan,
            });
          };

          if (stopDelayMs > 0) stopTimer = setTimeout(finishCapture, stopDelayMs);
          else finishCapture();
        }
      });

      if (!clock.running && transport && typeof transport.play === "function") {
        startedTransport = true;
        transport.play();
      }
    });

    return Promise.race([resultPromise, abortPromise]);
  })();

  return { promise, cancel };
}
