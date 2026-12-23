/**
 * Shared sample-loading utilities for sample-based instruments.
 *
 * Usage:
 *   import {
 *     loadSample,
 *     decodeDataUri,
 *     buildReverseBuffer,
 *     tryGlobKeys,
 *     globSamples,
 *     buildFallbackSamples,
 *     resolveSamples,
 *   } from "../global/sample-utils.js";
 *   const buffer = await loadSample(ctx, "/audio/samples/kicks/kick-808.wav");
 *   const reversed = buildReverseBuffer(ctx, buffer);
 */

const AUDIO_EXT_RE = /\.(wav|mp3|ogg|flac|m4a|aac|webm|aiff?)$/i;
const MAX_SAMPLE_CACHE_PER_CTX = 64;
const sampleBufferCacheByCtx = new WeakMap();
const reverseBufferCache = new WeakMap();

function fnv1aHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function sampleCacheKey(url) {
  const s = String(url ?? "");
  if (s.length <= 256) return s;
  return `uri:${s.length}:${fnv1aHash(s)}`;
}

/** Clear cached decoded samples for a given AudioContext (mainly for tests). */
export function clearSampleCache(ctx) {
  if (ctx) sampleBufferCacheByCtx.delete(ctx);
}
const AUDIO_MIME_BY_EXT = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  webm: "audio/webm",
  aif: "audio/aiff",
  aiff: "audio/aiff",
};

/**
 * True when a File/Blob looks like a supported audio file (by MIME or extension).
 * @param {File | { name?: string, type?: string } | null | undefined} file
 * @returns {boolean}
 */
export function isAudioFile(file) {
  if (!file) return false;
  if (typeof file.type === "string" && file.type.toLowerCase().startsWith("audio/")) return true;
  return AUDIO_EXT_RE.test(String(file.name ?? ""));
}

/**
 * Read a File/Blob as a base64 `data:audio/...;base64,...` URI, normalizing
 * generic/missing MIME prefixes from the file extension when needed.
 * @param {Blob & { name?: string }} file
 * @returns {Promise<string>}
 */
export function readFileAsDataUri(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      let uri = String(reader.result ?? "");
      const extMatch = /\.([a-z0-9]+)$/i.exec(String(file?.name ?? ""));
      const mappedMime = extMatch ? AUDIO_MIME_BY_EXT[extMatch[1].toLowerCase()] : null;
      if (mappedMime) {
        uri = uri.replace(/^data:(?:application\/octet-stream)?;/i, `data:${mappedMime};`);
      }
      resolve(uri);
    };
    reader.onerror = () => reject(reader.error || new Error(`Failed to read "${file?.name || "audio file"}"`));
    reader.readAsDataURL(file);
  });
}

/**
 * Build a human-friendly label from an audio filename.
 * @param {string} file
 * @returns {string}
 */
export function sampleLabelFromFile(file) {
  if (typeof file === "string" && file.startsWith("data:")) return "Embedded sample";
  return file.replace(AUDIO_EXT_RE, "").replace(/[-_]/g, " ");
}

/**
 * Decode a `data:` URI (base64 or percent-encoded) directly into an ArrayBuffer.
 * @param {string} dataUri
 * @returns {ArrayBuffer}
 */
export function decodeDataUri(dataUri) {
  if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) {
    throw new Error("Invalid data URI");
  }
  const commaIdx = dataUri.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Invalid data URI");
  }
  const header = dataUri.slice(0, commaIdx);
  const payload = dataUri.slice(commaIdx + 1);
  if (/;base64(?:$|;)/i.test(header)) {
    const bin = atob(payload.replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  return new TextEncoder().encode(decodeURIComponent(payload)).buffer;
}

/**
 * Fetch (or decode an embedded `data:` URI) and decode audio into an AudioBuffer.
 * Caches decoded promises per AudioContext to avoid redundant decode spikes across
 * song switches and tracks using the same sample.
 * @param {AudioContext} ctx
 * @param {string} url
 * @returns {Promise<AudioBuffer>}
 */
export async function loadSample(ctx, url) {
  let cache = ctx ? sampleBufferCacheByCtx.get(ctx) : null;
  if (ctx && !cache) {
    cache = new Map();
    sampleBufferCacheByCtx.set(ctx, cache);
  }
  const key = sampleCacheKey(url);
  if (cache?.has(key)) return cache.get(key);

  const pending = (async () => {
    const arrayBuffer =
      typeof url === "string" && url.startsWith("data:")
        ? decodeDataUri(url)
        : await (async () => {
            const res = await fetch(url);
            if (res.ok === false) {
              throw new Error(`HTTP ${res.status} loading sample "${url}"`);
            }
            return res.arrayBuffer();
          })();
    return ctx.decodeAudioData(arrayBuffer);
  })().catch((err) => {
    cache?.delete(key);
    throw err;
  });

  if (cache) {
    if (cache.size >= MAX_SAMPLE_CACHE_PER_CTX) {
      cache.delete(cache.keys().next().value);
    }
    cache.set(key, pending);
  }
  return pending;
}

/**
 * Create (or return a cached) reversed copy of an AudioBuffer.
 * @param {AudioContext} ctx
 * @param {AudioBuffer} buffer
 * @returns {AudioBuffer}
 */
export function buildReverseBuffer(ctx, buffer) {
  if (buffer && reverseBufferCache.has(buffer)) {
    const cached = reverseBufferCache.get(buffer);
    if (cached && cached.sampleRate === buffer.sampleRate) return cached;
  }
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;
  const reversed = ctx.createBuffer(numChannels, length, buffer.sampleRate);
  for (let ch = 0; ch < numChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = reversed.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      dst[i] = src[length - 1 - i];
    }
  }
  if (buffer) reverseBufferCache.set(buffer, reversed);
  return reversed;
}

/**
 * Convert globbed paths into [{ label, file }] entries for control dropdowns.
 * @param {string[]} paths
 * @param {string} servedAt
 * @returns {{label: string, file: string}[]}
 */
export function globSamples(paths, servedAt) {
  return paths
    .map((path) => path.split("/").pop())
    .filter(Boolean)
    .map((file) => ({
      label: sampleLabelFromFile(file),
      file: servedAt + file,
    }));
}

/**
 * Build committed fallback sample entries for non-glob environments.
 * @param {string} dir
 * @param {string[]} files
 * @returns {{label: string, file: string}[]}
 */
export function buildFallbackSamples(dir, files) {
  return files.map((file) => ({
    label: sampleLabelFromFile(file),
    file: `${dir}${file}`,
  }));
}

/**
 * Safe wrapper for import.meta.glob lookups (returns [] outside compatible envs).
 * @param {() => Record<string, unknown>} fn
 * @returns {string[]}
 */
export function tryGlobKeys(fn) {
  try {
    return Object.keys(fn());
  } catch (e) {
    return [];
  }
}

/**
 * Like tryGlobKeys but returns the full module map (keys + values).
 * Used for eager JSON globs where content is needed, not just paths.
 * @param {() => Record<string, unknown>} fn
 * @returns {Record<string, unknown>}
 */
export function tryGlobModules(fn) {
  try {
    return fn();
  } catch (e) {
    return {};
  }
}

/**
 * Resolve a list of `{ slug, name, state, load }` song entries from a glob map
 * (eager JSON objects or lazy `() => Promise<mod>` loaders) or a hard-coded fallback.
 * @param {Record<string, object | (() => Promise<object>)>} globModules - result of tryGlobModules
 * @param {{name: string, state: object}[]} fallback - hard-coded fallback songs
 * @returns {{slug: string, name: string, state: object | null, load: () => Promise<object>}[]}
 */
export function resolveSongs(globModules, fallback) {
  const entries = Object.entries(globModules);
  if (!entries.length) {
    return (fallback || []).map((s) => ({
      ...s,
      slug: s.slug || s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
      load: s.load || (async () => s.state),
    }));
  }
  return entries.map(([path, mod]) => {
    const slug = path.split("/").pop().replace(/\.json$/i, "");
    const titleFromSlug = slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    if (typeof mod === "function") {
      const entry = {
        slug,
        name: titleFromSlug,
        state: null,
        async load() {
          if (entry.state) return entry.state;
          const loaded = await mod();
          const state = loaded?.default && typeof loaded.default === "object" ? loaded.default : loaded;
          entry.state = state;
          if (state?.songName) entry.name = state.songName;
          return state;
        },
      };
      return entry;
    }
    const state = mod?.default && typeof mod.default === "object" ? mod.default : mod;
    return {
      slug,
      name: (state.songName || slug.replace(/-/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase()),
      state,
      load: async () => state,
    };
  });
}

/**
 * Use glob result if non-empty, otherwise use the committed fallback list.
 * Supports either positional args or a config object:
 *   resolveSamples(globPaths, servedAt, fallback)
 *   resolveSamples({ glob, servedAt, fallbackDir, fallbackFiles })
 * @param {string[] | {glob: string[], servedAt: string, fallbackDir: string, fallbackFiles: string[]}} globPathsOrConfig
 * @param {string} [servedAt]
 * @param {{label: string, file: string}[]} [fallback]
 * @returns {{label: string, file: string}[]}
 */
export function resolveSamples(globPathsOrConfig, servedAt, fallback) {
  if (typeof globPathsOrConfig === "object" && globPathsOrConfig !== null && !Array.isArray(globPathsOrConfig)) {
    const config = globPathsOrConfig;
    const resolvedFallback = buildFallbackSamples(config.fallbackDir, config.fallbackFiles);
    return config.glob.length > 0 ? globSamples(config.glob, config.servedAt) : resolvedFallback;
  }

  const globPaths = globPathsOrConfig;
  return globPaths.length > 0 ? globSamples(globPaths, servedAt) : fallback;
}
