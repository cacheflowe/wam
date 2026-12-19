/**
 * Dev-only Vite plugin: save a dropped video clip into the local library.
 *
 *   POST /__wam/media/video?name=<file name>   body: the file's raw bytes
 *     → { ok, file: "_assets/video/<name>", name, reused }
 *
 * The file lands at the top of `_assets/video/`, so it shows in the Video Slicer's
 * "Video" folder (`scanVideoLibrary` in wam-sample-library.js) under the same key
 * the library manifest uses. A file with the same name and the same bytes is
 * reused; a different file with that name gets `-2`, `-3`, … added.
 *
 * Songs then reference the library file instead of embedding it; saving a song
 * to the repo (wam-song-store) or building embeds `_assets/...` files again
 * (wam-song-samples.js), the same rule as library audio.
 */
import fs from "node:fs/promises";
import path from "node:path";

const ROUTE = "/__wam/media/video";
const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm)$/i;
const MAX_BODY = 64 * 1024 * 1024; // above the Video Slicer's 48 MB hard limit

/**
 * A safe file name for the library: no path parts or control characters, a video
 * extension, at most 120 characters. Returns null when nothing usable is left.
 */
export function cleanMediaName(name) {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const ext = (base.match(VIDEO_EXT_RE)?.[0] ?? "").toLowerCase();
  if (!ext) return null;
  const stem = base
    .slice(0, -ext.length)
    .replace(/[\x00-\x1f<>:"|?*]/g, "")
    .replace(/\.+/g, ".")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 120 - ext.length);
  return stem ? stem + ext : null;
}

/**
 * Where to write `bytes` in `dir`: the name itself when free or holding the same
 * bytes (reused), else the first free `name-N.ext`.
 * @returns {Promise<{ name: string, reused: boolean }>}
 */
export async function pickLibraryName(dir, name, bytes) {
  const ext = path.extname(name);
  const stem = name.slice(0, -ext.length);
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? name : `${stem}-${n}${ext}`;
    let existing;
    try {
      existing = await fs.readFile(path.join(dir, candidate));
    } catch {
      return { name: candidate, reused: false };
    }
    if (existing.length === bytes.length && existing.equals(bytes)) return { name: candidate, reused: true };
  }
  throw new Error("too many files with this name");
}

/** The library key the manifest uses for a top-level clip. */
export const libraryKeyFor = (name) => `_assets/video/${encodeURIComponent(name)}`;

export default function wamMediaStore({ videoDir = "_assets/video" } = {}) {
  let dir = path.resolve(videoDir);

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error("file too large"));
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  }

  function send(res, status, body) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  }

  return {
    name: "wam-media-store",
    apply: "serve",

    configResolved(config) {
      dir = path.resolve(config.root, videoDir);
    },

    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://x");
        if (url.pathname !== ROUTE) return next();
        if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
        try {
          const name = cleanMediaName(url.searchParams.get("name"));
          if (!name) return send(res, 400, { error: "needs a video file name (.mp4, .m4v, .mov, .webm)" });
          const bytes = await readBody(req);
          if (!bytes.length) return send(res, 400, { error: "empty file" });
          await fs.mkdir(dir, { recursive: true });
          const picked = await pickLibraryName(dir, name, bytes);
          if (!picked.reused) await fs.writeFile(path.join(dir, picked.name), bytes);
          return send(res, 200, { ok: true, file: libraryKeyFor(picked.name), name: picked.name, reused: picked.reused });
        } catch (err) {
          return send(res, 500, { error: err?.message || String(err) });
        }
      });
    },
  };
}
