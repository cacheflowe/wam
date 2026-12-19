/**
 * Save a dropped video clip into the dev library (`_assets/video/`), through the
 * dev-only endpoint in vite-plugins/wam-media-store.js. Production builds have no
 * endpoint, so callers check `canWriteMediaLibrary()` first.
 */

/** True on the dev server (where the endpoint exists). */
export function canWriteMediaLibrary() {
  try {
    return !!import.meta.env?.DEV;
  } catch {
    return false;
  }
}

/**
 * POST the clip's bytes. Resolves `{ file, name, reused }`: `file` is the library
 * key (`_assets/video/<name>`, as the library manifest lists it); `reused` when a
 * file with the same name and bytes was already there.
 * @param {string} name   file name with a video extension
 * @param {ArrayBuffer | Uint8Array} bytes
 */
export async function saveVideoToLibrary(name, bytes) {
  const res = await fetch(`/__wam/media/video?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {}
  if (!res.ok || !body?.ok) throw new Error(body?.error || `Saving to the library failed (${res.status}).`);
  return { file: body.file, name: body.name, reused: !!body.reused };
}
