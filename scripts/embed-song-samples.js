/**
 * Embeds local-only sample files referenced by `src/data/songs/*.json` directly
 * into each song JSON as inline base64 `state.fileData` data URIs, and stores
 * embedded WAVs as FLAC (lossless, needs ffmpeg; vite-plugins/flac-samples.js).
 *
 * Usage:
 *   npm run embed-song-samples
 *   node scripts/embed-song-samples.js
 */
import fs from "node:fs";
import path from "node:path";
import { flacDataUri } from "../vite-plugins/flac-samples.js";
import { embedLocalSongSamples } from "../vite-plugins/wam-song-samples.js";

const rootDir = process.cwd();
const songsDir = path.resolve(rootDir, "src/data/songs");
const samplesDir = path.resolve(process.env.WAM_SAMPLES_DIR || "D:/workspace/interphase/data/audio/samples2");

const files = fs.readdirSync(songsDir).filter((f) => f.endsWith(".json")).sort();
let updatedFiles = 0;
let missingCount = 0;

for (const file of files) {
  const fullPath = path.join(songsDir, file);
  const song = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  const result = embedLocalSongSamples(song, {
    rootDir,
    samplesDir,
    assetsDir: "_assets",
    onInvalid: (url) => {
      console.warn(`[embed-song-samples] Rejected unsafe sample path "${url}" in ${file}`);
    },
    onMissing: (srcPath, url) => {
      missingCount += 1;
      console.warn(`[embed-song-samples] Missing sample for ${file}: ${srcPath} (${url})`);
    },
  });

  if (result.changed) {
    fs.writeFileSync(fullPath, JSON.stringify(result.song, null, 2) + "\n", "utf8");
    const kb = (result.totalBytes / 1024).toFixed(1);
    console.log(`[embed-song-samples] Updated ${file}: embedded ${result.embeddedCount} sample(s) (${kb} kB raw)`);
    updatedFiles += 1;
  }

  // Swap the data URIs in the text, so the rest of the file stays byte for byte the same.
  const before = fs.readFileSync(fullPath, "utf8");
  let text = before;
  for (const inst of result.song.instruments ?? []) {
    const uri = inst?.state?.fileData;
    const flac = await flacDataUri(uri);
    if (flac !== uri) text = text.split(uri).join(flac);
  }
  if (text !== before) {
    fs.writeFileSync(fullPath, text, "utf8");
    console.log(`[embed-song-samples] Compressed ${file}: ${Math.round(before.length / 1024)} kB → ${Math.round(text.length / 1024)} kB`);
    if (!result.changed) updatedFiles += 1;
  }
}

if (updatedFiles === 0) {
  console.log("[embed-song-samples] All songs already up to date.");
}
if (missingCount > 0) {
  process.exitCode = 1;
}
