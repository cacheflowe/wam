/**
 * Dev-only Vite plugin: serves curated sample folders (e.g. Interphase samples2)
 * without copying ~190 MB of WAVs into the repository.
 *
 *   GET /__wam/samples                     -> { available, folders: [{ id, label, melodic, files }], categories (= folders, older name) }
 *   GET /__wam/samples/<category>/<file>   -> audio stream
 *
 * The manifest is the sample folder library for every sample instrument
 * (Sampler, Break Slicer, Loop Player): each subfolder of the samples2 dir,
 * merged with the same-named subfolders of `<project>/_assets/samples/`.
 *
 * Only active under `vite dev` (apply: "serve"). When the configured directory
 * is absent (or in static production builds), callers fall back to committed
 * samples under `public/audio/samples/`.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const ROUTE = "/__wam/samples";
const LOCAL_ROUTE = "/__wam/local-samples";
const AUDIO_EXT_RE = /\.(wav|mp3|ogg|flac)$/i;
const MELODIC_DIR_RE = /(?:^|[-_])(bass|keys|lead|chord|pad|synth|melod|pluck|arp)/i;
const LOCAL_SET_DIRS = {
  breaks: "09-breaks",
  percloops: "10-perc-loops",
  kicks: "01-kick",
  snares: "02-snare",
  hits: "04-perc",
  vocals: "11-vocals",
};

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
export async function scanSampleCategories(rootDir, { urlFor = (dirName, name) => `${ROUTE}/${encodeURIComponent(dirName)}/${encodeURIComponent(name)}` } = {}) {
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
        file: urlFor(dirName, name),
      })),
    });
  }

  return { available: categories.length > 0, categories };
}

/**
 * The full folder library: samples2 subfolders merged with `<projectRoot>/_assets/samples/`
 * subfolders of the same name (files deduped by filename, samples2 first).
 * @returns {Promise<{ available: boolean, folders: object[], categories: object[] }>}
 */
const encodeLocalSegment = (seg) => String(seg).replace(/[%#?]/g, encodeURIComponent);

export async function scanSampleLibrary(rootDir, projectRoot) {
  const primary = await scanSampleCategories(rootDir);
  const local = await scanSampleCategories(path.resolve(projectRoot, "_assets", "samples"), {
    urlFor: (dirName, name) => `_assets/samples/${encodeLocalSegment(dirName)}/${encodeLocalSegment(name)}`,
  });
  const byId = new Map(primary.categories.map((c) => [c.id, { ...c, files: [...c.files] }]));
  for (const folder of local.categories) {
    const existing = byId.get(folder.id);
    if (!existing) {
      byId.set(folder.id, folder);
      continue;
    }
    const seen = new Set(existing.files.map((f) => decodeURIComponent(f.file.split("/").pop()).toLowerCase()));
    for (const f of folder.files) {
      const name = decodeURIComponent(f.file.split("/").pop()).toLowerCase();
      if (!seen.has(name)) {
        seen.add(name);
        existing.files.push(f);
      }
    }
  }
  const audioFolders = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const folders = [...audioFolders, ...(await scanVideoLibrary(projectRoot))];
  return { available: folders.length > 0, folders, categories: folders };
}

const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm)$/i;

/**
 * Video Slicer clips: `<projectRoot>/_assets/video/` — files at the top level form
 * the "Video" folder, each subfolder its own folder. Folders carry `video: true`
 * so audio instruments never offer them (`filterFolders`). Served by Vite as-is.
 * @returns {Promise<object[]>}
 */
export async function scanVideoLibrary(projectRoot) {
  const base = path.resolve(projectRoot, "_assets", "video");
  let entries;
  try {
    entries = await fsp.readdir(base, { withFileTypes: true });
  } catch {
    return [];
  }
  const isClip = (e) => e.isFile() && VIDEO_EXT_RE.test(e.name) && isSafeSegment(e.name) && !e.name.startsWith(".");
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const toFiles = (names, rel) =>
    names.sort(byName).map((name) => ({
      label: name.replace(VIDEO_EXT_RE, "").replace(/[-_]+/g, " ").trim(),
      file: `_assets/video/${rel.map((s) => encodeURIComponent(s) + "/").join("")}${encodeURIComponent(name)}`,
    }));

  const folders = [];
  const top = entries.filter(isClip).map((e) => e.name);
  if (top.length) folders.push({ id: "video", label: "Video", melodic: false, video: true, files: toFiles(top, []) });
  const dirs = entries.filter((e) => e.isDirectory() && isSafeSegment(e.name) && !e.name.startsWith(".")).map((e) => e.name).sort(byName);
  for (const dir of dirs) {
    let sub;
    try {
      sub = await fsp.readdir(path.join(base, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    const clips = sub.filter(isClip).map((e) => e.name);
    if (clips.length) {
      folders.push({ id: `video-${dir}`, label: `Video: ${categoryLabelFromDir(dir)}`, melodic: false, video: true, files: toFiles(clips, [dir]) });
    }
  }
  return folders;
}

/**
 * (Older per-set manifest, `/__wam/local-samples`; the playground now uses `scanSampleLibrary`.)
 * Scan `<samples2Dir>` AND `<projectRoot>/_assets/samples/` subfolders into `{ available, sets }`
 * so Loop Players (`breaks`, `percloops`, `vocals`) and legacy sample sets include `samples2/`
 * alongside `_assets/samples/`, deduplicating identical filenames per set.
 */
export async function scanLocalSampleSets(projectRoot, samples2Dir = null) {
  const localBase = path.resolve(projectRoot, "_assets", "samples");
  const s2Base = samples2Dir ? path.resolve(samples2Dir) : null;
  const sets = {};
  let available = false;

  async function listAudio(dirPath) {
    try {
      const entries = await fsp.readdir(dirPath, { withFileTypes: true });
      return entries
        .filter((e) => e.isFile() && AUDIO_EXT_RE.test(e.name) && isSafeSegment(e.name) && !e.name.startsWith("."))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    } catch {
      return [];
    }
  }

  for (const [key, subDir] of Object.entries(LOCAL_SET_DIRS)) {
    const seen = new Set();
    const merged = [];

    if (s2Base) {
      for (const name of await listAudio(path.join(s2Base, subDir))) {
        seen.add(name.toLowerCase());
        merged.push({
          label: sampleLabelFromFilename(name),
          file: `${ROUTE}/${encodeURIComponent(subDir)}/${encodeURIComponent(name)}`,
        });
      }
    }

    for (const name of await listAudio(path.join(localBase, subDir))) {
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      merged.push({
        label: sampleLabelFromFilename(name),
        file: `_assets/samples/${encodeLocalSegment(subDir)}/${encodeLocalSegment(name)}`,
      });
    }

    if (merged.length > 0) {
      available = true;
      sets[key] = merged;
    }
  }
  return { available, sets };
}

export default function wamSampleLibrary({
  dir = process.env.WAM_SAMPLES_DIR || "D:/workspace/interphase/data/audio/samples2",
} = {}) {
  const rootDir = path.resolve(dir);
  let projectRoot = process.cwd();

  function sendJson(res, status, body) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.end(JSON.stringify(body));
  }

  return {
    name: "wam-sample-library",
    apply: "serve",

    configResolved(config) {
      projectRoot = config.root;
    },

    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url) return next();
        const cleanUrl = req.url.split("?")[0];
        if (cleanUrl === LOCAL_ROUTE || cleanUrl === `${LOCAL_ROUTE}/`) {
          if (req.method !== "GET" && req.method !== "HEAD") {
            return sendJson(res, 405, { error: "method not allowed" });
          }
          const manifest = await scanLocalSampleSets(projectRoot, rootDir);
          return sendJson(res, 200, manifest);
        }
        if (cleanUrl !== ROUTE && !cleanUrl.startsWith(`${ROUTE}/`)) return next();

        if (req.method !== "GET" && req.method !== "HEAD") {
          return sendJson(res, 405, { error: "method not allowed" });
        }

        // Manifest request: GET /__wam/samples
        if (cleanUrl === ROUTE || cleanUrl === `${ROUTE}/`) {
          const manifest = await scanSampleLibrary(rootDir, projectRoot);
          return sendJson(res, 200, manifest);
        }

        // Audio file request: GET /__wam/samples/<category>/<...file>
        const rest = cleanUrl.slice(ROUTE.length + 1);
        const parts = rest.split("/").map((s) => decodeURIComponent(s ?? ""));
        if (parts.length < 2) return sendJson(res, 400, { error: "bad sample path" });

        const filename = parts.at(-1) ?? "";
        if (parts.some((s) => !isSafeSegment(s)) || !AUDIO_EXT_RE.test(filename)) {
          return sendJson(res, 400, { error: "invalid sample path" });
        }

        const resolved = path.resolve(rootDir, ...parts);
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
