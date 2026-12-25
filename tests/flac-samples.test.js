// @vitest-environment node
import { execFileSync } from "node:child_process";
import { describe, it, expect } from "vitest";
import { compressSongSamples, flacDataUri, isLosslessWav } from "../vite-plugins/flac-samples.js";

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** A mono sine WAV; `format` 1 = integer PCM, 3 = float. */
function wav({ frames = 12345, bits = 16, format = 1 } = {}) {
  const bytes = bits / 8;
  const b = Buffer.alloc(44 + frames * bytes);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8, "latin1");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24);
  b.writeUInt32LE(44100 * bytes, 28);
  b.writeUInt16LE(bytes, 32);
  b.writeUInt16LE(bits, 34);
  b.write("data", 36, "latin1");
  b.writeUInt32LE(frames * bytes, 40);
  for (let i = 0; i < frames; i++) {
    const v = Math.sin(i / 20) * 0.8;
    if (format === 3) b.writeFloatLE(v, 44 + i * 4);
    else b.writeIntLE(Math.round(v * (2 ** (bits - 1) - 1)), 44 + i * bytes, bytes);
  }
  return b;
}
const uriOf = (bytes, type = "wav") => `data:audio/${type};base64,${bytes.toString("base64")}`;

describe("flac-samples (smaller song files)", () => {
  it("only takes integer WAVs FLAC can store exactly", () => {
    expect(isLosslessWav(wav())).toBe(true);
    expect(isLosslessWav(wav({ bits: 24 }))).toBe(true);
    expect(isLosslessWav(wav({ bits: 32, format: 3 }))).toBe(false);
    expect(isLosslessWav(Buffer.from("RIFF-not-really-a-wav"))).toBe(false);
  });

  it("leaves other media, tiny samples and unreadable files alone", async () => {
    for (const uri of [undefined, uriOf(wav({ frames: 100 })), uriOf(wav(), "mpeg"), uriOf(Buffer.alloc(20000)), uriOf(wav({ bits: 32, format: 3 }))]) {
      expect(await flacDataUri(uri)).toBe(uri);
    }
    const song = { instruments: [{ id: "kick", state: {} }, { id: "sampler" }] };
    expect(await compressSongSamples(song)).toBe(song);
  });

  it.skipIf(!hasFfmpeg)("stores samples as smaller FLAC with the same audio, without changing the input", async () => {
    for (const bits of [16, 24]) {
      const uri = uriOf(wav({ bits }));
      const song = { songName: "X", instruments: [{ id: "sampler", state: { file: "a.wav", fileData: uri } }] };
      const out = await compressSongSamples(song);
      expect(song.instruments[0].state.fileData).toBe(uri);
      const { file, fileData } = out.instruments[0].state;
      expect(file).toBe("a.wav");
      expect(fileData).toMatch(/^data:audio\/flac;base64,/);
      expect(fileData.length).toBeLessThan(uri.length);
      const flac = Buffer.from(fileData.split(",")[1], "base64");
      const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", "pipe:0", "-f", `s${bits}le`, "-c:a", `pcm_s${bits}le`, "pipe:1"], { input: flac });
      expect(pcm.equals(wav({ bits }).subarray(44))).toBe(true);
    }
  });
});
