/**
 * Single-instrument JSON clip serializer / validator for copying a single track
 * (type, custom trackName, params, FX, patterns/chain, embedded sample data)
 * from one song and pasting it into another.
 */
export const INSTRUMENT_CLIP_VERSION = 1;

/** Build a portable JSON-serializable single-instrument clip. */
export function serializeInstrumentClip({ id, trackName = "", state }) {
  if (typeof id !== "string" || !id.trim()) {
    throw new Error("Instrument clip requires a valid instrument id.");
  }
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    throw new Error("Instrument clip requires a valid serialized state object.");
  }
  return {
    wamInstrument: INSTRUMENT_CLIP_VERSION,
    id: id.trim(),
    trackName: typeof trackName === "string" ? trackName : "",
    state,
  };
}

/** Parse and validate a clipboard JSON string or parsed clip object. */
export function parseInstrumentClip(input) {
  let obj = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) throw new Error("Clipboard is empty — copy an instrument JSON first.");
    try {
      obj = JSON.parse(trimmed);
    } catch {
      throw new Error("Invalid JSON — could not parse instrument data.");
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("Expected a single instrument JSON object.");
  }
  if (Array.isArray(obj.instruments)) {
    throw new Error("That looks like a full song JSON — use Songs → Paste JSON instead.");
  }
  if (typeof obj.id !== "string" || !obj.id.trim()) {
    throw new Error("Instrument JSON is missing its `id` field.");
  }
  if (!obj.state || typeof obj.state !== "object" || Array.isArray(obj.state)) {
    throw new Error("Instrument JSON is missing its `state` object.");
  }
  return {
    wamInstrument: INSTRUMENT_CLIP_VERSION,
    id: obj.id.trim(),
    trackName: typeof obj.trackName === "string" ? obj.trackName : "",
    state: obj.state,
  };
}
