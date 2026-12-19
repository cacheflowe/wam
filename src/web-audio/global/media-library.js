/**
 * Save a dropped file into the dev library, through the dev-only endpoint in
 * vite-plugins/wam-media-store.js: video → `_assets/video/`, audio →
 * `_assets/samples/dropped/`. Production builds have no endpoint, so callers
 * check `canWriteMediaLibrary()` first.
 */

/** True on the dev server (where the endpoint exists). */
export function canWriteMediaLibrary() {
  try {
    return !!import.meta.env?.DEV;
  } catch {
    return false;
  }
}

/** Extensions the library lists (and the endpoint takes), per kind. */
export const LIBRARY_EXT = {
  video: /\.(mp4|m4v|mov|webm)$/i,
  audio: /\.(wav|mp3|ogg|flac)$/i,
};

const EXT_BY_MIME = {
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/mp4": ".mp4",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/wave": ".wav",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/ogg": ".ogg",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
};

/**
 * The file name to save under: `name` when it already has an extension the library
 * lists, else `name` + the extension of the data URI's type. Null when the type
 * isn't one the library lists (e.g. an .m4a or .aiff drop).
 */
export function libraryFileName(name, dataUri, kind) {
  const re = LIBRARY_EXT[kind];
  if (!re) return null;
  const base = String(name || (kind === "video" ? "clip" : "sample")).split(/[\\/]/).pop();
  if (re.test(base)) return base;
  const mime = /^data:([^;,]+)/.exec(String(dataUri ?? ""))?.[1]?.toLowerCase() ?? "";
  const ext = EXT_BY_MIME[mime];
  if (!ext || !re.test(ext)) return null;
  return base.replace(/\.[a-z0-9]{1,5}$/i, "") + ext;
}

/**
 * POST the file's bytes. Resolves `{ file, folder, name, reused }`: `file` is the
 * library key (as the library manifest lists it), `folder` its folder id; `reused`
 * when a file with the same name and bytes was already there.
 * @param {"video" | "audio"} kind
 * @param {string} name   file name with an extension the library lists
 * @param {ArrayBuffer | Uint8Array} bytes
 */
export async function saveToMediaLibrary(kind, name, bytes) {
  const res = await fetch(`/__wam/media/${kind}?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {}
  if (!res.ok || !body?.ok) throw new Error(body?.error || `Saving to the library failed (${res.status}).`);
  return { file: body.file, folder: body.folder, name: body.name, reused: !!body.reused };
}

/** Older name (video only). */
export const saveVideoToLibrary = (name, bytes) => saveToMediaLibrary("video", name, bytes);
