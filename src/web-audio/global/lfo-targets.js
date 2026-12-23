/**
 * What a track's LFOs can move (headless): channel Vol / Pan, the instrument
 * params that can change while sound plays (`instrument.canModulate`), and the
 * FX params in FX_LOCK_PARAMS. Shared by the Controls panel (ui/controls/mods.js,
 * which adds the knob elements) and SongPlayer.
 */
import { FX_LOCK_PARAMS } from "../fx/fx-chain.js";
import { isNumeric } from "./param-schema.js";

/**
 * @param {{ channel?: object, instrument?: object, chain?: object }} track
 * @returns {Map<string, object>} key → { key, label, group, min, max, scale?, get, schedule } (see track-lfo.js)
 */
export function lfoTargets({ channel, instrument, chain } = {}) {
  const map = new Map();
  if (channel) {
    map.set("volume", {
      key: "volume", label: "Vol", group: "Channel", min: 0, max: 1,
      get: () => channel.volume,
      schedule: (v, t, tc) => channel.scheduleVolume(v, t, tc),
    });
    map.set("pan", {
      key: "pan", label: "Pan", group: "Channel", min: -1, max: 1,
      get: () => channel.pan,
      schedule: (v, t, tc) => channel.schedulePan(v, t, tc),
    });
  }
  // Instrument params that can move while sound plays (instrument._liveParam):
  // shared filters (FM, Pad, 808…) and the per-voice cutoff of Acid / Mono / Poly.
  const params = instrument?.constructor?.PARAMS;
  if (typeof instrument?.canModulate === "function" && Array.isArray(params)) {
    for (const def of params) {
      if (!def || !isNumeric(def) || map.has(def.param) || !instrument.canModulate(def.param)) continue;
      map.set(def.param, {
        key: def.param, label: def.label ?? def.param, group: "Instrument", min: def.min, max: def.max, scale: def.scale,
        get: () => instrument[def.param],
        // A step's p-lock on a live param wins while it holds.
        schedule: (v, t, tc) => {
          if (!instrument.isParamLocked?.(def.param, t)) instrument.scheduleParam(def.param, v, t, tc);
        },
      });
    }
  }
  if (chain) {
    for (const def of FX_LOCK_PARAMS) {
      map.set(def.param, {
        key: def.param, fxParam: def.fxParam, label: def.label, group: `FX: ${def.group}`, min: def.min, max: def.max, scale: def.scale,
        get: () => chain.get(def.fxParam),
        // A step's FX p-lock wins while it holds.
        schedule: (v, t, tc) => {
          if (!chain._fxLockUntil?.has(def.fxParam)) chain.scheduleParam(def.fxParam, v, t, tc);
        },
      });
    }
  }
  return map;
}
