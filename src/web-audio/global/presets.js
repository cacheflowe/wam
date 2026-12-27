/**
 * Preset data helpers. Presets live in JSON files under src/web-audio/presets/
 * (one per instrument) and are imported by each instrument module, so
 * "import one file, get presets" still holds:
 *
 *   import presetData from "../presets/synth-acid.json" with { type: "json" };
 *   static PRESET_DATA = presetData;
 *   static PRESETS = presetMap(presetData);   // { name: params } — legacy shape
 *
 * File shape:
 *   { "instrument": "synth-acid",
 *     "presets": [ { "name": "Squelch", "tags": ["bass"], "params": { … },
 *                    "mods": [ { "target": "cutoff", "shape": "sine", "rate": "1 bar", "depth": 0.4 } ] } ] }
 *
 * `mods` (optional) are track LFOs that come with the sound (see track-lfo.js).
 * A user preset is a plain params map, so its LFOs sit in it under `mods`.
 *
 * In dev, the Vite plugin in vite-plugins/wam-preset-store.js writes new or
 * deleted presets straight back to these files (see savePresetToRepo).
 */
import { UserPresetStore, userPresets, USER_PRESET_KEY_PREFIX } from "./storage/user-presets.js";

/** Roles/groups that describe the *part*, not the sound. Presets don't reset them. */
const PART_ROLES = new Set(["octave", "octaveJump", "gate", "voices"]);

/** Is this param part-level (octave, gate, voice limit…) rather than timbre? */
export function isPartParam(def) {
  return def.group === "seq" || PART_ROLES.has(def.role);
}

/** The schema params a complete preset must define (sound params only). */
export function presetParamDefs(params) {
  return params.filter((d) => !isPartParam(d));
}

/** `{ name: params }` map from a preset data file (the legacy PRESETS shape). */
export function presetMap(data) {
  const map = {};
  for (const p of data?.presets ?? []) map[p.name] = p.params;
  return map;
}

/** Tags for a named preset (empty array if none). */
export function presetTags(data, name) {
  return data?.presets?.find((p) => p.name === name)?.tags ?? [];
}

/** LFOs that come with a named preset (empty array if none). */
export function presetMods(data, name) {
  return data?.presets?.find((p) => p.name === name)?.mods ?? [];
}

/**
 * Insert or replace a preset in a data object (in memory) and keep the
 * legacy PRESETS map in sync. Returns the stored entry.
 */
export function upsertPreset(Cls, { name, tags = [], params, mods = [] }) {
  const data = Cls.PRESET_DATA;
  const entry = { name, tags, params, ...(mods.length ? { mods } : {}) };
  const i = data.presets.findIndex((p) => p.name === name);
  if (i >= 0) data.presets[i] = entry;
  else data.presets.push(entry);
  Cls.PRESETS[name] = params;
  return entry;
}

/** Remove a preset from a data object (in memory) and the PRESETS map. */
export function removePreset(Cls, name) {
  const data = Cls.PRESET_DATA;
  data.presets = data.presets.filter((p) => p.name !== name);
  delete Cls.PRESETS[name];
}

/** True when running under the Vite dev server (preset files are writable). */
export function canWritePresets() {
  try {
    return !!import.meta.env?.DEV;
  } catch {
    return false;
  }
}

const ENDPOINT = "/__wam/presets";

/** Dev only: write a preset into the instrument's JSON file in the repo. */
export async function savePresetToRepo(instrumentId, entry) {
  const res = await fetch(`${ENDPOINT}/${encodeURIComponent(instrumentId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  });
  if (!res.ok) throw new Error(`[WAM] preset save failed: ${res.status} ${await res.text()}`);
}

/** Dev only: delete a preset from the instrument's JSON file in the repo. */
export async function deletePresetFromRepo(instrumentId, name) {
  const res = await fetch(`${ENDPOINT}/${encodeURIComponent(instrumentId)}/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`[WAM] preset delete failed: ${res.status} ${await res.text()}`);
}

export { USER_PRESET_KEY_PREFIX };

/**
 * The store to read / write: a localStorage-only one when a `storage` is passed
 * (tests, old callers), else the page's shared store (IndexedDB when available).
 */
function presetStore(storage) {
  return storage ? new UserPresetStore({ getDB: null, storage }) : userPresets;
}

/**
 * Collect every instrument's user presets into one portable JSON bundle.
 * @param {Storage} [storage] read this localStorage-like store instead of the shared one
 */
export function serializeUserPresetsBundle(storage) {
  const instruments = presetStore(storage).all();
  return {
    format: "wam-user-presets",
    version: 1,
    exportedAt: new Date().toISOString(),
    instruments,
  };
}

/**
 * Validate and import user presets from a parsed object or JSON string (supports both
 * the multi-instrument `{ format: "wam-user-presets", instruments: {...} }` bundle and
 * single-instrument `{ PresetName: params }` maps when `fallbackInstrument` is supplied).
 */
export function importUserPresetsBundle(rawJson, { storage = null, fallbackInstrument = null } = {}) {
  const store = presetStore(storage);
  const data = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Preset JSON must be an object");
  }

  let mapByInstrument;
  if (data.instruments && typeof data.instruments === "object" && !Array.isArray(data.instruments)) {
    mapByInstrument = data.instruments;
  } else if (fallbackInstrument) {
    mapByInstrument = { [fallbackInstrument]: data };
  } else {
    throw new Error("Invalid preset bundle format (missing instruments map)");
  }

  let importedCount = 0;
  const instrumentNames = [];
  for (const [clsName, presets] of Object.entries(mapByInstrument)) {
    if (!clsName || !presets || typeof presets !== "object" || Array.isArray(presets)) continue;
    const existing = store.get(clsName);
    let addedHere = 0;
    for (const [presetName, params] of Object.entries(presets)) {
      if (!presetName || !params || typeof params !== "object" || Array.isArray(params)) continue;
      existing[presetName] = params;
      addedHere += 1;
      importedCount += 1;
    }
    if (addedHere > 0) {
      store.set(clsName, existing);
      instrumentNames.push(clsName);
    }
  }

  if (importedCount === 0) {
    throw new Error("No valid preset entries found in JSON");
  }
  return { importedCount, instrumentNames };
}
