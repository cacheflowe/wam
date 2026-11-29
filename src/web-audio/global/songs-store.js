/**
 * Client helpers for writing song JSON files back to `src/data/songs/` under
 * the Vite dev server (`vite-plugins/wam-song-store.js`).
 */

const ENDPOINT = "/__wam/songs";

/** Normalize a display song name or filename into a repo-safe kebab slug (`"Synth House"` -> `"synth-house"`). */
export function songSlug(name) {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.json$/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** True when running under `vite dev` where `/__wam/songs` is mounted. */
export function canWriteSongs() {
  try {
    return !!import.meta.env?.DEV;
  } catch {
    return false;
  }
}

/** Dev only: write or overwrite `src/data/songs/<slug>.json` in the repo. */
export async function saveSongToRepo(slugOrName, state) {
  const slug = songSlug(slugOrName);
  if (!slug) throw new Error("[WAM] song name required");
  const res = await fetch(`${ENDPOINT}/${encodeURIComponent(slug)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state }),
  });
  if (!res.ok) throw new Error(`[WAM] song save failed: ${res.status} ${await res.text()}`);
  return res.json();
}

/** Dev only: delete `src/data/songs/<slug>.json` from the repo. */
export async function deleteSongFromRepo(slugOrName) {
  const slug = songSlug(slugOrName);
  if (!slug) throw new Error("[WAM] song slug required");
  const res = await fetch(`${ENDPOINT}/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`[WAM] song delete failed: ${res.status} ${await res.text()}`);
  return res.json();
}
