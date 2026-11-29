/**
 * Dev-only Vite plugin: serves curated sample folders (e.g. Interphase samples2)
 * without copying ~190 MB of WAVs into the repository.
 *
 *   GET /__wam/samples                     -> { available, categories: [{ id, label, melodic, files }] }
 *   GET /__wam/samples/<category>/<file>   -> audio stream
 *
 * Only active under `vite dev` (apply: "serve"). When the configured directory
 * is absent (or in static production builds), callers fall back to committed
 * samples under `public/audio/samples/`.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const ROUTE = "/__wam/samples";
const AUDIO_EXT_RE = /\.(wav|mp3|ogg|flac)$/i;
const MELODIC_DIR_RE = /(?:^|[-_])(bass|keys|lead|chord|pad|synth|melod|pluck|arp)/i;

function isSafeSegment(seg) {
  return (
    typeof seg === "string" &&
    seg.length > 0 &&
    seg !== "." &&
    seg !== ".." &&
    !seg.includes("..") &&
    !/[/\\\x00-\x1f]/.test(seg)
  );
}

const MIME_BY_EXT = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

const UPPER_WORDS = new Set(["fx", "fm", "sfx", "ukg", "dnb", "808", "909", "303"]);

/**
 * Turn a folder name like "01-kick" or "05-fx" into "Kick" or "FX".
 * @param {string} dirName
 * @returns {string}
 */
export function categoryLabelFromDir(dirName) {
  const stripped = dirName.replace(/^\d+[-_\s]*/, "").trim() || dirName;
  return stripped
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => (UPPER_WORDS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

/**
 * Clean audio filename into a concise dropdown label.
 * @param {string} filename
 * @returns {string}
 */
export function sampleLabelFromFilename(filename) {
  return filename.replace(AUDIO_EXT_RE, "").replace(/[-_]+/g, " ").trim();
}

/**
 * Scan a root directory of category subfolders into a manifest.
 * Returns `{ available: false, categories: [] }` if rootDir does not exist.
 * @param {string} rootDir
 */
export async function scanSampleCategories(rootDir) {
  let entries;
  try {
    entries = await fsp.readdir(rootDir, { withFileTypes: true });
  } catch {
    return { available: false, categories: [] };
  }

  const dirs = entries
    .filter((e) => e.isDirectory() && isSafeSegment(e.name) && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const categories = [];
  for (const dirName of dirs) {
    const subPath = path.join(rootDir, dirName);
    let subEntries;
    try {
      subEntries = await fsp.readdir(subPath, { withFileTypes: true });
    } catch {
      continue;
    }
    const audioFiles = subEntries
      .filter((e) => e.isFile() && AUDIO_EXT_RE.test(e.name) && isSafeSegment(e.name) && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (audioFiles.length === 0) continue;

    categories.push({
      id: dirName,
      label: categoryLabelFromDir(dirName),
      melodic: MELODIC_DIR_RE.test(dirName),
      files: audioFiles.map((name) => ({
        label: sampleLabelFromFilename(name),
        file: `${ROUTE}/${encodeURIComponent(dirName)}/${encodeURIComponent(name)}`,
      })),
    });
  }

  return { available: categories.length > 0, categories };
}

export default function wamSampleLibrary({
  dir = process.env.WAM_SAMPLES_DIR || "D:/workspace/interphase/data/audio/samples2",
} = {}) {
  const rootDir = path.resolve(dir);

  function sendJson(res, status, body) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.end(JSON.stringify(body));
  }

  return {
    name: "wam-sample-library",
    apply: "serve",

    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url) return next();
        const cleanUrl = req.url.split("?")[0];
        if (cleanUrl !== ROUTE && !cleanUrl.startsWith(`${ROUTE}/`)) return next();

        if (req.method !== "GET" && req.method !== "HEAD") {
          return sendJson(res, 405, { error: "method not allowed" });
        }

        // Manifest request: GET /__wam/samples
        if (cleanUrl === ROUTE || cleanUrl === `${ROUTE}/`) {
          const manifest = await scanSampleCategories(rootDir);
          return sendJson(res, 200, manifest);
        }

        // Audio file request: GET /__wam/samples/<category>/<file>
        const rest = cleanUrl.slice(ROUTE.length + 1);
        const parts = rest.split("/");
        if (parts.length !== 2) return sendJson(res, 400, { error: "bad sample path" });

        const category = decodeURIComponent(parts[0] ?? "");
        const filename = decodeURIComponent(parts[1] ?? "");
        if (!isSafeSegment(category) || !isSafeSegment(filename) || !AUDIO_EXT_RE.test(filename)) {
          return sendJson(res, 400, { error: "invalid sample path" });
        }

        const resolved = path.resolve(rootDir, category, filename);
        const expectedPrefix = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
        if (!resolved.startsWith(expectedPrefix)) {
          return sendJson(res, 403, { error: "forbidden" });
        }

        let stat;
        try {
          stat = await fsp.stat(resolved);
          if (!stat.isFile()) return sendJson(res, 404, { error: "sample not found" });
        } catch {
          return sendJson(res, 404, { error: "sample not found" });
        }

        const ext = path.extname(filename).toLowerCase();
        res.statusCode = 200;
        res.setHeader("Content-Type", MIME_BY_EXT[ext] || "application/octet-stream");
        res.setHeader("Content-Length", stat.size);
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");

        if (req.method === "HEAD") {
          res.end();
          return;
        }

        const stream = fs.createReadStream(resolved);
        stream.on("error", () => {
          if (!res.headersSent) sendJson(res, 500, { error: "read error" });
          else res.destroy();
        });
        stream.pipe(res);
      });
    },
  };
}
