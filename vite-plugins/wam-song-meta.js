/**
 * Vite plugin: `virtual:wam-song-meta`, a small summary of each bundled song in
 * `src/data/songs/` so the Songs panel can sort and label them without loading
 * every (lazy) song JSON.
 *
 *   import SONG_META from "virtual:wam-song-meta";
 *   SONG_META["bounce-ducky"] // { modified: 1796742356000, created: 1796700000000, bpm: 118, instruments: 7, name: "Bounce Ducky" }
 *
 * `modified` / `created` come from the song's own JSON fields (ISO strings,
 * stamped by the dev repo save), so they survive deploys and fresh clones.
 * Songs without them fall back to the last git commit time, or the file's
 * mtime for uncommitted / untracked files.
 * Used by both vite.config.js and vitest.config.js.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const VIRTUAL_ID = "virtual:wam-song-meta";
const RESOLVED_ID = "\0" + VIRTUAL_ID;

function git(args, cwd) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
  } catch {
    return null;
  }
}

/** { "<file>.json": commitMs } (newest commit per file) and the set of dirty/untracked files. */
function gitInfo(root, relDir) {
  const commits = new Map();
  const log = git(["log", "--format=%x01%ct", "--name-only", "--", relDir], root);
  if (log) {
    let t = 0;
    for (const line of log.split(/\r?\n/)) {
      if (line.startsWith("\x01")) t = Number(line.slice(1)) * 1000;
      else if (line.trim()) {
        const base = path.basename(line.trim());
        if (!commits.has(base)) commits.set(base, t);
      }
    }
  }
  const dirty = new Set();
  const status = git(["status", "--porcelain", "--untracked-files=all", "--", relDir], root);
  if (status) {
    for (const line of status.split(/\r?\n/)) if (line.trim()) dirty.add(path.basename(line.slice(3).trim().replace(/"/g, "")));
  }
  return { commits, dirty, hasGit: log != null };
}

/** Build the meta map for every *.json in `dir` (absolute). */
export function readSongMeta(dir, root = process.cwd()) {
  const out = {};
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".json"));
  } catch {
    return out;
  }
  const { commits, dirty } = gitInfo(root, path.relative(root, dir).replace(/\\/g, "/") || ".");
  for (const f of files) {
    const file = path.join(dir, f);
    const slug = f.replace(/\.json$/i, "");
    let mtime = 0;
    try {
      mtime = fs.statSync(file).mtimeMs;
    } catch {}
    const committed = commits.get(f);
    const modified = Math.round(!dirty.has(f) && committed ? committed : mtime);
    const entry = { modified };
    try {
      const json = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Number.isFinite(json?.transport?.bpm)) entry.bpm = json.transport.bpm;
      if (Array.isArray(json?.instruments)) entry.instruments = json.instruments.length;
      if (typeof json?.songName === "string" && json.songName) entry.name = json.songName;
      const mod = Date.parse(json?.modified);
      if (Number.isFinite(mod)) entry.modified = mod;
      const created = Date.parse(json?.created);
      if (Number.isFinite(created)) entry.created = created;
    } catch {}
    out[slug] = entry;
  }
  return out;
}

export default function wamSongMeta({ dir = "src/data/songs" } = {}) {
  let root = process.cwd();
  let songsDir = path.resolve(root, dir);
  return {
    name: "wam-song-meta",
    configResolved(config) {
      root = config.root;
      songsDir = path.resolve(config.root, dir);
    },
    // The meta is built on first load and cached; rebuild it when a song file is
    // added, changed or removed, or new songs show with no dates (sorted last).
    configureServer(server) {
      // Lower-case compare: on Windows the watcher and config.root can differ in drive-letter case.
      const isSong = (file) => {
        const f = path.resolve(file).toLowerCase();
        return f.startsWith(songsDir.toLowerCase() + path.sep) && f.endsWith(".json");
      };
      const refresh = (reload) => (file) => {
        if (!isSong(file)) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        if (reload) server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", refresh(true));
      server.watcher.on("unlink", refresh(true));
      server.watcher.on("change", refresh(false));
    },
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },
    load(id) {
      if (id !== RESOLVED_ID) return;
      return `export default ${JSON.stringify(readSongMeta(songsDir, root))};`;
    },
  };
}
