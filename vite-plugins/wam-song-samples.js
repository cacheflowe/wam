/**
 * Base64 song sample embedder + build-time fallback Vite plugin:
 * embeds local/uncommitted sample files referenced by `src/data/songs/*.json`
 * (`/__wam/samples/...`, `samples2/...`, or `_assets/...`) as inline base64
 * `state.fileData` data URIs rather than emitting loose WAV files into `dist/`.
 *
 * When songs already contain `state.fileData` (committed via `wam-song-store`
 * or `scripts/embed-song-samples.js`), CI/remote builds work with zero disk lookups
 * and zero loose audio assets exposed on the web.
 */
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

const AUDIO_MIME_BY_EXT = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".webm": "audio/webm",
  // Video Slicer clips (`_assets/video/…`) embed the same way; Mediabunny sniffs the container.
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
};

/**
 * Infer audio MIME type from file extension for base64 data URIs.
 */
export function mimeTypeForAudio(filePath) {
  const ext = path.extname(String(filePath ?? "")).toLowerCase();
  // .webm is audio or video: a clip in the video library (`_assets/video/…`) is video.
  if (ext === ".webm" && /(^|[\\/])_assets[\\/]video[\\/]/i.test(String(filePath))) return "video/webm";
  return AUDIO_MIME_BY_EXT[ext] || "application/octet-stream";
}

/**
 * Embed local-only sample files referenced by `song.instruments[*].state.file`
 * as base64 data URIs in `state.fileData` (without mutating `song`).
 */
export function embedLocalSongSamples(
  song,
  {
    rootDir = process.cwd(),
    samplesDir = process.env.WAM_SAMPLES_DIR || "D:/workspace/interphase/data/audio/samples2",
    assetsDir = "_assets",
    onInvalid,
    onMissing,
  } = {},
) {
  if (!song || !Array.isArray(song.instruments)) {
    return { song, changed: false, embeddedCount: 0, totalBytes: 0 };
  }

  let changed = false;
  let embeddedCount = 0;
  let totalBytes = 0;
  const cache = new Map();

  const nextInstruments = song.instruments.map((inst) => {
    const fileUrl = inst?.state?.file;
    if (typeof fileUrl !== "string" || !fileUrl) return inst;
    if (typeof inst.state.fileData === "string" && inst.state.fileData.startsWith("data:")) {
      return inst;
    }

    const candidates = resolveLocalSampleCandidates(fileUrl, { rootDir, samplesDir, assetsDir });
    if (!candidates) return inst;
    if (candidates === "INVALID") {
      onInvalid?.(fileUrl);
      return inst;
    }

    const srcPath = candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
    let encoded = cache.get(srcPath);
    if (!encoded) {
      let bytes;
      try {
        bytes = fs.readFileSync(srcPath);
      } catch {
        onMissing?.(srcPath, fileUrl);
        return inst;
      }
      const dataUri = `data:${mimeTypeForAudio(srcPath)};base64,${bytes.toString("base64")}`;
      encoded = { dataUri, byteLength: bytes.length };
      cache.set(srcPath, encoded);
    }

    changed = true;
    embeddedCount += 1;
    totalBytes += encoded.byteLength;
    return {
      ...inst,
      state: {
        ...inst.state,
        fileData: encoded.dataUri,
      },
    };
  });

  return {
    song: changed ? { ...song, instruments: nextInstruments } : song,
    changed,
    embeddedCount,
    totalBytes,
  };
}

export default function wamSongSamples({
  songsDir = "src/data/songs",
  samplesDir = process.env.WAM_SAMPLES_DIR || "D:/workspace/interphase/data/audio/samples2",
  assetsDir = "_assets",
} = {}) {
  let rootDir = process.cwd();
  let resolvedSongsDir = path.resolve(rootDir, songsDir);
  let resolvedSamplesDir = path.resolve(samplesDir);
  let buildEmbeddedCount = 0;
  let buildEmbeddedBytes = 0;

  return {
    name: "wam-song-samples",
    apply: "build",
    enforce: "pre",

    configResolved(config) {
      rootDir = config.root;
      resolvedSongsDir = path.resolve(rootDir, songsDir);
      resolvedSamplesDir = path.resolve(samplesDir);
      buildEmbeddedCount = 0;
      buildEmbeddedBytes = 0;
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

      const result = embedLocalSongSamples(song, {
        rootDir,
        samplesDir: resolvedSamplesDir,
        assetsDir,
        onInvalid: (fileUrl) => {
          this.warn?.(`[wam-song-samples] Rejected unsafe sample path "${fileUrl}" in ${path.basename(absId)}`);
        },
        onMissing: (srcPath, fileUrl) => {
          this.warn?.(`[wam-song-samples] Referenced sample not found on disk: ${srcPath} (${fileUrl})`);
        },
      });

      buildEmbeddedCount += result.embeddedCount;
      buildEmbeddedBytes += result.totalBytes;
      return JSON.stringify(result.song);
    },

    generateBundle() {
      if (buildEmbeddedCount === 0) return;
      const mb = (buildEmbeddedBytes / (1024 * 1024)).toFixed(2);
      console.log(`[wam-song-samples] Embedded ${buildEmbeddedCount} local sample reference(s) (${mb} MB raw) inline as base64`);
    },
  };
}
