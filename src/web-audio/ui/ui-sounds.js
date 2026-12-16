/**
 * Zero-dependency Web Audio UI micro-sounds for interactive controls.
 *
 * Inspired by Cuelume's live-synthesized UI sound palette: ultra-short,
 * fire-and-forget oscillator + filtered noise transients routed directly to
 * an AudioContext destination (bypassing Master FX and audio recorders).
 * Works across desktop, iOS Safari, and Android with no asset files.
 */
import { Events } from "../global/events.js";

export const UI_SOUNDS_STORAGE_KEY = "wam_ui_sounds";

export const UI_SOUND_PRESETS = Object.freeze([
  "tap",
  "toggle",
  "select",
  "notch",
  "edge",
  "center",
  "press",
  "open",
  "close",
  "reset",
  "success",
  "error",
]);

const PRESET_SET = new Set(UI_SOUND_PRESETS);

let _enabledOverride = null;
let _ctx = null;
let _dest = null;
let _fallbackCtx = null;
let _transportPlaying = false;
let _isPlayingCheck = null;
const _noiseBuffers = new WeakMap();
const _installedButtonSoundRoots = new WeakSet();
const _installedTransportRoots = new WeakSet();

function clamp01(v) {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

/**
 * Whether UI feedback sounds are currently enabled (defaults to true).
 */
export function getUiSoundsEnabled() {
  if (_enabledOverride != null) return _enabledOverride;
  try {
    const saved = globalThis.localStorage?.getItem?.(UI_SOUNDS_STORAGE_KEY);
    if (saved === "0" || saved === "false") return false;
  } catch {}
  return true;
}

/**
 * Enable or disable UI feedback sounds, persist preference to localStorage,
 * and broadcast `Events.UI_SOUNDS_CHANGE`.
 */
export function setUiSoundsEnabled(enabled, { persist = true } = {}) {
  const next = !!enabled;
  _enabledOverride = next;
  if (persist) {
    try {
      globalThis.localStorage?.setItem?.(UI_SOUNDS_STORAGE_KEY, next ? "1" : "0");
    } catch {}
  }
  if (typeof document !== "undefined") {
    document.dispatchEvent(new CustomEvent(Events.UI_SOUNDS_CHANGE, { detail: { enabled: next } }));
  }
  return next;
}

/**
 * Whether UI sounds are currently muted because the musical transport is playing.
 */
export function isUiSoundsSuppressedByTransport() {
  if (_transportPlaying) return true;
  try {
    return Boolean(_isPlayingCheck?.());
  } catch {
    return false;
  }
}

/**
 * Explicitly update transport playback state for UI sound suppression.
 */
export function setUiSoundsTransportPlaying(playing) {
  _transportPlaying = !!playing;
}

/**
 * Register the app's AudioContext, optional destination node (for example
 * `MediaSessionBridge.input` so UI sounds bypass Master FX and the recorder),
 * and an optional `isPlaying` callback to suppress UI sounds during playback.
 * Pass `null` to clear the registered context.
 */
export function setUiSoundContext(ctx, destination = null, { isPlaying = null } = {}) {
  if (!ctx) {
    _ctx = null;
    _dest = null;
    _isPlayingCheck = null;
    return;
  }
  if (_fallbackCtx && _fallbackCtx !== ctx) {
    try {
      if (_fallbackCtx.state !== "closed") _fallbackCtx.close?.();
    } catch {}
    _fallbackCtx = null;
  }
  _ctx = ctx;
  _dest = destination ?? null;
  _isPlayingCheck = typeof isPlaying === "function" ? isPlaying : null;
}

function _resolveContext() {
  if (_ctx && _ctx.state !== "closed") return _ctx;
  if (_fallbackCtx && _fallbackCtx.state !== "closed") return _fallbackCtx;
  if (typeof AudioContext === "undefined") return null;
  try {
    _fallbackCtx = new AudioContext();
    return _fallbackCtx;
  } catch {
    return null;
  }
}

function _getNoiseBuffer(ctx) {
  let buf = _noiseBuffers.get(ctx);
  if (buf) return buf;
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(64, Math.round(sampleRate * 0.04));
  buf = ctx.createBuffer(1, length, sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  _noiseBuffers.set(ctx, buf);
  return buf;
}

function _scheduleTone(ctx, dest, { start, dur, freqStart, freqEnd = freqStart, gain = 0.07, type = "sine" }) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freqStart), start);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), start + dur);
  }
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(gain, start + Math.min(0.002, dur * 0.2));
  env.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(env);
  env.connect(dest);
  osc.onended = () => {
    try {
      osc.disconnect();
      env.disconnect();
    } catch {}
  };
  osc.start(start);
  osc.stop(start + dur + 0.004);
}

function _scheduleNoise(ctx, dest, { start, dur, freq = 2400, q = 1.5, filterType = "highpass", gain = 0.04 }) {
  const src = ctx.createBufferSource();
  src.buffer = _getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(Math.max(40, freq), start);
  filter.Q.setValueAtTime(q, start);
  const env = ctx.createGain();
  env.gain.setValueAtTime(gain, start);
  env.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  src.connect(filter);
  filter.connect(env);
  env.connect(dest);
  src.onended = () => {
    try {
      src.disconnect();
      filter.disconnect();
      env.disconnect();
    } catch {}
  };
  src.start(start);
  src.stop(start + dur + 0.002);
}

/**
 * Synthesize a subtle fire-and-forget Web Audio UI sound.
 * Unknown preset names fall back cleanly to `"tap"`.
 */
export function playUiSound(preset = "tap", options = {}) {
  if (!getUiSoundsEnabled() || isUiSoundsSuppressedByTransport()) return false;
  const ctx = _resolveContext();
  if (!ctx || ctx.state === "closed") return false;
  if (ctx.state === "suspended") {
    try {
      ctx.resume?.();
    } catch {}
  }

  const dest = _dest ?? ctx.destination;
  if (!dest) return false;

  const t = ctx.currentTime || 0;
  const kind = PRESET_SET.has(preset) ? preset : "tap";
  const norm = clamp01(options.value ?? 0.5);

  switch (kind) {
    case "toggle": {
      if (options.active === true) {
        _scheduleTone(ctx, dest, { start: t, dur: 0.024, freqStart: 500, freqEnd: 740, gain: 0.065 });
      } else if (options.active === false) {
        _scheduleTone(ctx, dest, { start: t, dur: 0.024, freqStart: 640, freqEnd: 420, gain: 0.06 });
      } else {
        _scheduleTone(ctx, dest, { start: t, dur: 0.022, freqStart: 620, freqEnd: 480, gain: 0.06 });
      }
      _scheduleNoise(ctx, dest, { start: t, dur: 0.007, freq: 2600, q: 1.2, filterType: "highpass", gain: 0.025 });
      break;
    }
    case "select": {
      _scheduleNoise(ctx, dest, { start: t, dur: 0.01, freq: 2600, q: 3, filterType: "bandpass", gain: 0.035 });
      _scheduleTone(ctx, dest, { start: t, dur: 0.018, freqStart: 680 + norm * 840, freqEnd: 540 + norm * 720, gain: 0.05 });
      break;
    }
    case "notch": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.012, freqStart: 620 + norm * 1040, freqEnd: 560 + norm * 940, gain: 0.035 });
      _scheduleNoise(ctx, dest, { start: t, dur: 0.006, freq: 3200, q: 1.5, filterType: "highpass", gain: 0.018 });
      break;
    }
    case "edge": {
      const low = (options.edge ?? 0) < 0;
      _scheduleTone(ctx, dest, {
        start: t,
        dur: 0.032,
        freqStart: low ? 240 : 360,
        freqEnd: low ? 95 : 170,
        gain: 0.085,
      });
      break;
    }
    case "center": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.028, freqStart: 500, freqEnd: 660, gain: 0.075 });
      break;
    }
    case "press": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.034, freqStart: 320, freqEnd: 160, gain: 0.095 });
      _scheduleNoise(ctx, dest, { start: t, dur: 0.009, freq: 1800, q: 1.2, filterType: "highpass", gain: 0.03 });
      break;
    }
    case "open": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.024, freqStart: 520, freqEnd: 580, gain: 0.055 });
      _scheduleTone(ctx, dest, { start: t + 0.02, dur: 0.028, freqStart: 780, freqEnd: 820, gain: 0.065 });
      break;
    }
    case "close": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.024, freqStart: 680, freqEnd: 620, gain: 0.055 });
      _scheduleTone(ctx, dest, { start: t + 0.02, dur: 0.028, freqStart: 440, freqEnd: 400, gain: 0.06 });
      break;
    }
    case "reset": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.02, freqStart: 880, freqEnd: 820, gain: 0.065 });
      _scheduleTone(ctx, dest, { start: t + 0.022, dur: 0.032, freqStart: 587, freqEnd: 540, gain: 0.07 });
      break;
    }
    case "success": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.032, freqStart: 587, freqEnd: 610, gain: 0.065 });
      _scheduleTone(ctx, dest, { start: t + 0.034, dur: 0.04, freqStart: 880, freqEnd: 900, gain: 0.075 });
      break;
    }
    case "error": {
      _scheduleTone(ctx, dest, { start: t, dur: 0.032, freqStart: 220, freqEnd: 190, gain: 0.08 });
      _scheduleTone(ctx, dest, { start: t + 0.038, dur: 0.04, freqStart: 165, freqEnd: 130, gain: 0.08 });
      break;
    }
    case "tap":
    default: {
      _scheduleTone(ctx, dest, { start: t, dur: 0.022, freqStart: 780, freqEnd: 340, gain: 0.065 });
      _scheduleNoise(ctx, dest, { start: t, dur: 0.008, freq: 2400, q: 1.2, filterType: "highpass", gain: 0.025 });
      break;
    }
  }

  return true;
}

/**
 * Create a rate-limited audio detent tracker for rotary knobs, sliders, and faders.
 * Emits `"edge"` on endpoints, `"center"` on bipolar center crossings, `"select"` on
 * discrete steps, and `"notch"` on continuous bucket notches.
 */
export function createDragSounds({
  enabled = true,
  startNorm = 0,
  buckets = 12,
  discrete = false,
  startStepKey = undefined,
  centerNorm = null,
  minIntervalMs = 35,
  now,
} = {}) {
  const getNow = now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const clampedStart = clamp01(startNorm);
  let prevNorm = clampedStart;
  let lastBucket = Math.round(clampedStart * buckets);
  let lastStepKey = startStepKey;
  let lastEdge = clampedStart <= 0.001 ? -1 : clampedStart >= 0.999 ? 1 : 0;
  let wasAtCenter = centerNorm != null && Math.abs(clampedStart - centerNorm) <= 0.015;
  let lastTickAt = -Infinity;

  return {
    update(norm, stepKey) {
      if (!enabled) return null;
      const n = clamp01(norm);
      const t = getNow();

      const edge = n <= 0.001 ? -1 : n >= 0.999 ? 1 : 0;
      if (edge !== 0 && edge !== lastEdge) {
        lastEdge = edge;
        lastBucket = Math.round(n * buckets);
        lastStepKey = stepKey;
        prevNorm = n;
        lastTickAt = t;
        playUiSound("edge", { value: n, edge });
        return "edge";
      }
      if (edge === 0) lastEdge = 0;

      if (centerNorm != null) {
        const atCenter = Math.abs(n - centerNorm) <= 0.015;
        const crossedCenter = (prevNorm < centerNorm && n >= centerNorm) || (prevNorm > centerNorm && n <= centerNorm);
        if (!wasAtCenter && (atCenter || crossedCenter)) {
          wasAtCenter = true;
          lastBucket = Math.round(n * buckets);
          lastStepKey = stepKey;
          prevNorm = n;
          lastTickAt = t;
          playUiSound("center", { value: n });
          return "center";
        }
        if (Math.abs(n - centerNorm) > 0.025) {
          wasAtCenter = false;
        }
      }

      if (discrete) {
        if (stepKey !== lastStepKey) {
          lastStepKey = stepKey;
          prevNorm = n;
          if (t - lastTickAt >= minIntervalMs) {
            lastTickAt = t;
            playUiSound("select", { value: n });
            return "step";
          }
        }
      } else {
        const bucket = Math.round(n * buckets);
        if (bucket !== lastBucket) {
          lastBucket = bucket;
          prevNorm = n;
          if (t - lastTickAt >= minIntervalMs) {
            lastTickAt = t;
            playUiSound("notch", { value: n });
            return "notch";
          }
        }
      }

      prevNorm = n;
      return null;
    },
  };
}

function _playDefaultButtonSound(el) {
  if (el.matches?.(".wam-play-btn, .wam-scene-launch, .wam-jam-btn")) {
    playUiSound("press");
    return;
  }
  if (
    el.matches?.(
      '.wass-step-btn, .wam-step-btn, .wam-toggle-btn, .wam-fx-stage-pill, input[type="checkbox"], input[type="radio"], [aria-pressed]',
    )
  ) {
    let active;
    if (el.matches?.('input[type="checkbox"], input[type="radio"]')) {
      active = !!el.checked;
    } else if (el.hasAttribute?.("aria-pressed")) {
      active = el.getAttribute("aria-pressed") !== "true";
    }
    playUiSound("toggle", { active });
    return;
  }
  playUiSound("tap");
}

/**
 * Install delegated capture-phase UI sounds for buttons, step pads, toggles,
 * checkboxes, and scene cells on `root` (once per root; works for mouse & touch).
 */
export function installButtonSounds(root = typeof document !== "undefined" ? document : null) {
  if (!root) return;
  if (!_installedTransportRoots.has(root)) {
    _installedTransportRoots.add(root);
    root.addEventListener(Events.TRANSPORT_PLAY, () => {
      _transportPlaying = true;
    });
    root.addEventListener(Events.TRANSPORT_STOP, () => {
      _transportPlaying = false;
    });
  }
  if (_installedButtonSoundRoots.has(root)) return;
  _installedButtonSoundRoots.add(root);

  root.addEventListener(
    "click",
    (e) => {
      if (!getUiSoundsEnabled()) return;
      const target = e.target;
      if (!target) return;

      const el = target.closest?.(
        '[data-ui-sound], button, [role="button"], input[type="checkbox"], input[type="radio"], .wam-scene-cell',
      );
      if (!el || el.disabled || el.getAttribute?.("aria-disabled") === "true") return;

      const attr = el.getAttribute?.("data-ui-sound") ?? el.closest?.("[data-ui-sound]")?.getAttribute?.("data-ui-sound");
      if (attr === "off" || attr === "none") return;
      if (attr && PRESET_SET.has(attr)) {
        playUiSound(attr);
        return;
      }

      _playDefaultButtonSound(el);
    },
    true,
  );
}

/**
 * Reset module state for deterministic Vitest runs.
 */
export function _resetUiSoundsForTests() {
  if (_fallbackCtx) {
    try {
      if (_fallbackCtx.state !== "closed") _fallbackCtx.close?.();
    } catch {}
  }
  _fallbackCtx = null;
  _ctx = null;
  _dest = null;
  _enabledOverride = null;
  _transportPlaying = false;
  _isPlayingCheck = null;
}
