/**
 * Shrink the WAV samples embedded in a song (`state.fileData`) by storing them as
 * FLAC, which is lossless: every sample value and the exact length stay the same,
 * so loops still line up. Runs when a song is saved to the repo (wam-song-store)
 * and in `npm run embed-song-samples`.
 *
 * Needs `ffmpeg` on the PATH. Without it, or when a sample can't be stored
 * exactly (32-bit / float WAV, a failed check), the WAV stays as it is.
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const WAV_URI = /^data:audio\/(?:wav|x-wav|wave);base64,/;
/** Below this many characters the saving isn't worth a conversion. */
const MIN_CHARS = 8 * 1024;

const cache = new Map(); // WAV data URI → Promise<URI to store>

function ffmpeg(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "ffmpeg",
      ["-v", "error", "-nostdin", ...args],
      { encoding: "buffer", maxBuffer: 1 << 29, timeout: 30000, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
    child.stdin.on("error", () => {}); // ffmpeg missing or stopped early: the callback reports it
    child.stdin.end(input);
  });
}

/** Integer PCM at 16 or 24 bits: what FLAC keeps exactly. */
export function isLosslessWav(bytes) {
  if (bytes.length < 44 || bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WAVE") return false;
  for (let p = 12; p + 24 <= bytes.length; ) {
    const size = bytes.readUInt32LE(p + 4);
    if (bytes.toString("latin1", p, p + 4) === "fmt ") {
      return bytes.readUInt16LE(p + 8) === 1 && [16, 24].includes(bytes.readUInt16LE(p + 22));
    }
    p += 8 + size + (size & 1);
  }
  return false;
}

async function convert(uri) {
  const wav = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
  if (!isLosslessWav(wav)) return uri;
  // A real file, not a pipe: ffmpeg goes back to write the length into the FLAC header.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wam-flac-"));
  try {
    const out = path.join(dir, "sample.flac");
    await ffmpeg(["-i", "pipe:0", "-map", "0:a", "-map_metadata", "-1", "-fflags", "+bitexact", "-compression_level", "12", out], wav);
    const flac = await fs.readFile(out);
    const pcm = ["-f", "s32le", "-c:a", "pcm_s32le", "pipe:1"];
    const [before, after] = await Promise.all([ffmpeg(["-i", "pipe:0", ...pcm], wav), ffmpeg(["-i", "pipe:0", ...pcm], flac)]);
    if (!before.length || !before.equals(after) || flac.length >= wav.length) return uri;
    return `data:audio/flac;base64,${flac.toString("base64")}`;
  } catch {
    return uri;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** A WAV data URI as FLAC, or the same URI when it can't be made smaller without loss. */
export function flacDataUri(uri) {
  if (typeof uri !== "string" || uri.length < MIN_CHARS || !WAV_URI.test(uri)) return Promise.resolve(uri);
  if (!cache.has(uri)) cache.set(uri, convert(uri));
  return cache.get(uri);
}

/** The song with its embedded WAV samples stored as FLAC (doesn't change `song`). */
export async function compressSongSamples(song) {
  if (!Array.isArray(song?.instruments)) return song;
  let changed = false;
  const instruments = [];
  for (const inst of song.instruments) {
    const uri = inst?.state?.fileData;
    const fileData = await flacDataUri(uri);
    if (fileData === uri) {
      instruments.push(inst);
      continue;
    }
    changed = true;
    instruments.push({ ...inst, state: { ...inst.state, fileData } });
  }
  cache.clear();
  return changed ? { ...song, instruments } : song;
}
