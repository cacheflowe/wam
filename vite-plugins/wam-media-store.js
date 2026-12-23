/**
 * Dev-only Vite plugin: save a dropped file into the local library.
 *
 *   POST /__wam/media/video?name=<file name>   body: the file's raw bytes
 *     → { ok, file: "_assets/video/<name>", folder: "video", name, reused }
 *   POST /__wam/media/audio?name=<file name>
 *     → { ok, file: "_assets/samples/dropped/<name>", folder: "dropped", name, reused }
 *
 * Video lands at the top of `_assets/video/` (the Video Slicer's "Video" folder,
 * `scanVideoLibrary`); audio in `_assets/samples/dropped/` (the "Dropped" folder,
 * `scanSampleLibrary`), under the same keys the library manifest uses. A file with
 * the same name and the same bytes is reused; a different file with that name gets
 * `-2`, `-3`, … added.
 *
 * Songs then reference the library file instead of embedding it; saving a song
 * to the repo (wam-song-store) or building embeds `_assets/...` files again
 * (wam-song-samples.js), the same rule as other library samples.
 */
import fs from "node:fs/promises";
import path from "node:path";

const ROUTE = "/__wam/media/";
const MAX_BODY = 64 * 1024 * 1024; // above the Video Slicer's 48 MB hard limit

/** Per kind: accepted extensions (what the library scan lists), folder on disk, folder id, key. */
export const MEDIA_KINDS = {
  video: {
    ext: /\.(mp4|m4v|mov|webm)$/i,
    dir: "_assets/video",
    folder: "video",
    keyFor: (name) => `_assets/video/${encodeURIComponent(name)}`,
  },
  audio: {
    ext: /\.(wav|mp3|ogg|flac)$/i,
    dir: "_assets/samples/dropped",
    folder: "dropped",
    keyFor: (name) => `_assets/samples/dropped/${String(name).replace(/[%#?]/g, encodeURIComponent)}`,
  },
};

/**
 * A safe file name for the library: no path parts or control characters, a video
 * extension, at most 120 characters. Returns null when nothing usable is left.
 */
export function cleanMediaName(name, kind = "video") {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const ext = (base.match(MEDIA_KINDS[kind]?.ext ?? /$^/)?.[0] ?? "").toLowerCase();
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

/** The library key the manifest uses for a saved file. */
export const libraryKeyFor = (name, kind = "video") => MEDIA_KINDS[kind].keyFor(name);

export default function wamMediaStore() {
  let root = process.cwd();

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
      root = config.root;
    },

    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://x");
        if (!url.pathname.startsWith(ROUTE)) return next();
        const kind = url.pathname.slice(ROUTE.length);
        const spec = Object.hasOwn(MEDIA_KINDS, kind) ? MEDIA_KINDS[kind] : null;
        if (!spec) return send(res, 404, { error: "unknown media kind" });
        if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
        try {
          const name = cleanMediaName(url.searchParams.get("name"), kind);
          if (!name) {
            const exts = kind === "video" ? ".mp4, .m4v, .mov, .webm" : ".wav, .mp3, .ogg, .flac";
            return send(res, 400, { error: `needs a ${kind} file name (${exts})` });
          }
          const bytes = await readBody(req);
          if (!bytes.length) return send(res, 400, { error: "empty file" });
          const dir = path.resolve(root, spec.dir);
          await fs.mkdir(dir, { recursive: true });
          const picked = await pickLibraryName(dir, name, bytes);
          if (!picked.reused) await fs.writeFile(path.join(dir, picked.name), bytes);
          return send(res, 200, {
            ok: true,
            file: libraryKeyFor(picked.name, kind),
            folder: spec.folder,
            name: picked.name,
            reused: picked.reused,
          });
        } catch (err) {
          return send(res, 500, { error: err?.message || String(err) });
        }
      });
    },
  };
}
