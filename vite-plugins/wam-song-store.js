/**
 * Dev-only Vite plugin: lets the playground write bundled song JSON files
 * directly into `src/data/songs/<slug>.json`.
 *
 *   POST   /__wam/songs/<slug>     body: { state } (or raw song state object)
 *   DELETE /__wam/songs/<slug>
 *
 * Each write stamps `created` (kept from the file being replaced) and
 * `modified` (now) as ISO strings; see `stampSongDates`.
 *
 * Embedded WAV samples are stored as FLAC (lossless, smaller; flac-samples.js).
 *
 * Writes made by this plugin skip HMR so saving/updating a song mid-jam
 * doesn't reload the page and stop playback.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { compressSongSamples } from "./flac-samples.js";
import { embedLocalSongSamples } from "./wam-song-samples.js";

const ROUTE = "/__wam/songs/";
const SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,79}$/;
const MAX_BODY = 20 * 1024 * 1024;

/**
 * Set `created` / `modified` (ISO strings) on a song being written. `created`
 * comes from the file being replaced (its JSON, else its mtime); a new file is
 * created now. Keys sit right after `songName` so they're easy to spot.
 */
export function stampSongDates(song, { previous = null, existed = false, now = new Date() } = {}) {
  const valid = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
  const created = existed
    ? valid(previous?.created) ? previous.created : new Date(previous?.mtimeMs ?? now).toISOString()
    : now.toISOString();
  const { v, songName, created: _c, modified: _m, ...rest } = song;
  return {
    ...(v !== undefined ? { v } : {}),
    ...(songName !== undefined ? { songName } : {}),
    created,
    modified: now.toISOString(),
    ...rest,
  };
}

export default function wamSongStore({
  dir = "src/data/songs",
  samplesDir = process.env.WAM_SAMPLES_DIR || "D:/workspace/interphase/data/audio/samples2",
  assetsDir = "_assets",
} = {}) {
  let rootDir = process.cwd();
  let songsDir;
  let resolvedSamplesDir = path.resolve(samplesDir);
  const selfWritten = new Set();

  const fileFor = (slug) => path.join(songsDir, `${slug}.json`);

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX_BODY) reject(new Error("body too large"));
        else chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  function send(res, status, body) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  }

  return {
    name: "wam-song-store",
    apply: "serve",

    configResolved(config) {
      rootDir = config.root;
      songsDir = path.resolve(config.root, dir);
      resolvedSamplesDir = path.resolve(samplesDir);
    },

    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith(ROUTE)) return next();
        try {
          const rawSlug = req.url.slice(ROUTE.length).split("?")[0].split("/")[0];
          const slug = decodeURIComponent(rawSlug ?? "");
          if (!SLUG_RE.test(slug)) return send(res, 400, { error: "bad song slug" });

          const file = fileFor(slug);

          if (req.method === "POST") {
            const parsed = JSON.parse(await readBody(req));
            const state =
              parsed && typeof parsed === "object" && parsed.state && typeof parsed.state === "object"
                ? parsed.state
                : parsed;
            if (!state || typeof state !== "object" || Array.isArray(state) || !Array.isArray(state.instruments)) {
              return send(res, 400, { error: "song state must contain an instruments array" });
            }

            let existed = false;
            let previous = null;
            try {
              const stat = await fs.stat(file);
              existed = true;
              previous = { mtimeMs: stat.mtimeMs };
              try {
                previous.created = JSON.parse(await fs.readFile(file, "utf8"))?.created;
              } catch {}
            } catch {
              await fs.mkdir(songsDir, { recursive: true });
            }

            const { song: embedded } = embedLocalSongSamples(state, {
              rootDir,
              samplesDir: resolvedSamplesDir,
              assetsDir,
            });

            const stateToWrite = stampSongDates(await compressSongSamples(embedded), { previous, existed });
            selfWritten.add(path.normalize(file));
            await fs.writeFile(file, JSON.stringify(stateToWrite, null, 2) + "\n", "utf8");
            return send(res, 200, { ok: true, slug, replaced: existed, path: `${dir}/${slug}.json` });
          }

          if (req.method === "DELETE") {
            try {
              await fs.access(file);
            } catch {
              return send(res, 404, { error: `no song file "${slug}.json"` });
            }
            selfWritten.add(path.normalize(file));
            await fs.unlink(file);
            return send(res, 200, { ok: true, slug });
          }

          return send(res, 405, { error: "method not allowed" });
        } catch (err) {
          return send(res, 500, { error: String(err?.message ?? err) });
        }
      });
    },

    handleHotUpdate(ctx) {
      const file = path.normalize(ctx.file);
      if (selfWritten.has(file)) {
        selfWritten.delete(file);
        return [];
      }
    },
  };
}
