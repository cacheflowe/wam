/**
 * Build-time Vite plugin: bundles ONLY the sample files actually referenced
 * by `src/data/songs/*.json` — from BOTH `samples2/` (`WAM_SAMPLES_DIR` /
 * `D:/workspace/interphase/data/audio/samples2` or `<root>/samples2`) AND
 * local `_assets/samples/` — into `dist/audio/song-samples/` and rewrites
 * those song URLs in the production bundle.
 *
 * Keeps the ~190 MB sample packs (`samples2/` + `_assets/samples/`) out of
 * static production builds while ensuring every bundled song plays on static web hosting.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const WAM_SAMPLES_PREFIX = "/__wam/samples/";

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

function resolveInside(baseDir, relParts) {
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, ...relParts);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

/**
 * Resolve a local/uncommitted sample URL from a song JSON (`/__wam/samples/...`,
 * `samples2/...`, or `_assets/...`) to its primary absolute file path on disk, or
 * `null` for committed / external URLs (`audio/samples/...`, `data:`, `https:`).
 * Returns `"INVALID"` if a local URL fails traversal/safety checks.
 */
export function resolveLocalSamplePath(fileUrl, { rootDir, samplesDir, assetsDir = "_assets" } = {}) {
  const candidates = resolveLocalSampleCandidates(fileUrl, { rootDir, samplesDir, assetsDir });
  if (candidates === "INVALID" || candidates === null) return candidates;
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

/**
 * Return ordered candidate disk paths across `samples2/` and `_assets/samples/`
 * for a local song sample URL, `"INVALID"` on unsafe segments, or `null` for public URLs.
 */
export function resolveLocalSampleCandidates(fileUrl, { rootDir, samplesDir, assetsDir = "_assets" } = {}) {
  if (typeof fileUrl !== "string") return null;
  const clean = fileUrl.split("?")[0].trim();
  if (!clean) return null;

  // 1) `/__wam/samples/<category>/<...file>` -> primary: samples2 (`samplesDir`), fallback: `<root>/samples2` & `<root>/_assets/samples`
  if (clean.startsWith(WAM_SAMPLES_PREFIX)) {
    const rest = clean.slice(WAM_SAMPLES_PREFIX.length);
    const parts = rest.split("/").map((s) => decodeURIComponent(s));
    if (parts.length < 2 || parts.some((s) => !isSafeSegment(s))) return "INVALID";
    const list = [];
    if (samplesDir) {
      const p = resolveInside(samplesDir, parts);
      if (!p) return "INVALID";
      list.push(p);
    }
    if (rootDir) {
      const repoSamples2 = resolveInside(path.resolve(rootDir, "samples2"), parts);
      const repoAssets = resolveInside(path.resolve(rootDir, assetsDir, "samples"), parts);
      if (repoSamples2 && !list.includes(repoSamples2)) list.push(repoSamples2);
      if (repoAssets && !list.includes(repoAssets)) list.push(repoAssets);
    }
    return list.length ? list : "INVALID";
  }

  const trimmed = clean.startsWith("/") ? clean.slice(1) : clean;

  // 2) `samples2/<...file>` -> primary: `samplesDir` (`D:/.../samples2`), fallback: `<root>/samples2` & `<root>/_assets/samples`
  if (trimmed === "samples2" || trimmed.startsWith("samples2/")) {
    const relParts = trimmed
      .slice("samples2".length + 1)
      .split("/")
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));
    if (relParts.length === 0 || relParts.some((s) => !isSafeSegment(s))) return "INVALID";
    const list = [];
    if (samplesDir) {
      const p = resolveInside(samplesDir, relParts);
      if (!p) return "INVALID";
      list.push(p);
    }
    if (rootDir) {
      const repoSamples2 = resolveInside(path.resolve(rootDir, "samples2"), relParts);
      const repoAssets = resolveInside(path.resolve(rootDir, assetsDir, "samples"), relParts);
      if (repoSamples2 && !list.includes(repoSamples2)) list.push(repoSamples2);
      if (repoAssets && !list.includes(repoAssets)) list.push(repoAssets);
    }
    return list.length ? list : "INVALID";
  }

  // 3) `_assets/<...file>` -> primary: `<root>/_assets`, fallback: `samplesDir` (`samples2/`) when under `_assets/samples/`
  const assetsNorm = assetsDir.replace(/^\/+|\/+$/g, "");
  if (trimmed === assetsNorm || trimmed.startsWith(`${assetsNorm}/`)) {
    const relParts = trimmed
      .slice(assetsNorm.length + 1)
      .split("/")
      .map((s) => decodeURIComponent(s));
    if (relParts.length === 0 || relParts.some((s) => !isSafeSegment(s))) return "INVALID";
    const primary = resolveInside(path.resolve(rootDir, assetsNorm), relParts);
    if (!primary) return "INVALID";
    const list = [primary];
    if (relParts[0] === "samples" && relParts.length >= 2 && samplesDir) {
      const fallback = resolveInside(samplesDir, relParts.slice(1));
      if (fallback && !list.includes(fallback)) list.push(fallback);
    }
    return list;
  }

  return null;
}

/**
 * Rewrite `song.instruments[*].state.file` (without mutating `song`) via `mapUrl(fileUrl)`.
 */
export function rewriteSongSamples(song, mapUrl) {
  if (!song || !Array.isArray(song.instruments)) return song;
  let changed = false;
  const nextInstruments = song.instruments.map((inst) => {
    const file = inst?.state?.file;
    if (typeof file !== "string" || !file) return inst;
    const mapped = mapUrl(file);
    if (!mapped || mapped === file) return inst;
    changed = true;
    return {
      ...inst,
      state: {
        ...inst.state,
        file: mapped,
      },
    };
  });
  return changed ? { ...song, instruments: nextInstruments } : song;
}

function sanitizeOutName(sourcePath, hash8) {
  const base = path.basename(sourcePath).replace(/[^a-zA-Z0-9._-]+/g, "_");
  return `${hash8}-${base}`;
}

export default function wamSongSamples({
  songsDir = "src/data/songs",
  samplesDir = process.env.WAM_SAMPLES_DIR || "D:/workspace/interphase/data/audio/samples2",
  assetsDir = "_assets",
  outDir = "audio/song-samples",
} = {}) {
  let rootDir = process.cwd();
  let resolvedSongsDir = path.resolve(rootDir, songsDir);
  let resolvedSamplesDir = path.resolve(samplesDir);
  /** @type {Map<string, { fileName: string, bytes: Buffer }>} */
  const collected = new Map();

  return {
    name: "wam-song-samples",
    apply: "build",
    enforce: "pre",

    configResolved(config) {
      rootDir = config.root;
      resolvedSongsDir = path.resolve(rootDir, songsDir);
      resolvedSamplesDir = path.resolve(samplesDir);
      collected.clear();
    },

    load(id) {
      const cleanId = id.split("?")[0];
      if (!cleanId.endsWith(".json")) return null;
      const absId = path.resolve(cleanId);
      const songsPrefix = resolvedSongsDir.endsWith(path.sep) ? resolvedSongsDir : resolvedSongsDir + path.sep;
      if (!absId.startsWith(songsPrefix)) return null;

      let raw;
      let song;
      try {
        raw = fs.readFileSync(absId, "utf8");
        song = JSON.parse(raw);
      } catch {
        return null;
      }

      const rewritten = rewriteSongSamples(song, (fileUrl) => {
        const candidates = resolveLocalSampleCandidates(fileUrl, {
          rootDir,
          samplesDir: resolvedSamplesDir,
          assetsDir,
        });
        if (!candidates) return fileUrl;
        if (candidates === "INVALID") {
          this.warn?.(`[wam-song-samples] Rejected unsafe sample path "${fileUrl}" in ${path.basename(absId)}`);
          return fileUrl;
        }

        const srcPath = candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
        const existing = collected.get(srcPath);
        if (existing) return existing.fileName;

        let bytes;
        try {
          bytes = fs.readFileSync(srcPath);
        } catch {
          this.warn?.(`[wam-song-samples] Referenced sample not found on disk: ${srcPath} (${fileUrl})`);
          return fileUrl;
        }

        const hash8 = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 8);
        const fileName = `${outDir.replace(/^\/+|\/+$/g, "")}/${sanitizeOutName(srcPath, hash8)}`;
        collected.set(srcPath, { fileName, bytes });
        return fileName;
      });

      return JSON.stringify(rewritten);
    },

    generateBundle() {
      if (collected.size === 0) return;
      let totalBytes = 0;
      for (const entry of collected.values()) {
        totalBytes += entry.bytes.length;
        this.emitFile({
          type: "asset",
          fileName: entry.fileName,
          source: entry.bytes,
        });
      }
      const mb = (totalBytes / (1024 * 1024)).toFixed(2);
      console.log(`[wam-song-samples] Bundled ${collected.size} song sample(s) (${mb} MB) into ${outDir}/`);
    },
  };
}
