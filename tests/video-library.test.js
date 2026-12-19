import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanVideoLibrary, scanSampleLibrary } from "../vite-plugins/wam-sample-library.js";
import { mimeTypeForAudio } from "../vite-plugins/wam-song-samples.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "wam-video-"));
const touch = (rel) => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "x");
};
touch("_assets/video/B roll.mp4");
touch("_assets/video/a-clip.webm");
touch("_assets/video/notes.txt");
touch("_assets/video/02-street/cars_1.mov");
touch("_assets/samples/09-breaks/amen-loop-16.wav");

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("dev video library", () => {
  it("lists top-level clips as the Video folder and subfolders as their own, flagged video", async () => {
    const folders = await scanVideoLibrary(root);
    expect(folders.map((f) => f.id)).toEqual(["video", "video-02-street"]);
    expect(folders.every((f) => f.video === true)).toBe(true);
    expect(folders[0].files).toEqual([
      { label: "a clip", file: "_assets/video/a-clip.webm" },
      { label: "B roll", file: "_assets/video/B%20roll.mp4" },
    ]);
    expect(folders[1]).toMatchObject({ label: "Video: Street", files: [{ label: "cars 1", file: "_assets/video/02-street/cars_1.mov" }] });
  });

  it("is part of the sample library manifest, after the audio folders", async () => {
    const lib = await scanSampleLibrary(path.join(root, "no-samples2"), root);
    expect(lib.folders.map((f) => f.id)).toEqual(["09-breaks", "video", "video-02-street"]);
  });

  it("returns nothing without an _assets/video folder", async () => {
    expect(await scanVideoLibrary(path.join(root, "missing"))).toEqual([]);
  });

  it("embeds clips with a video MIME type", () => {
    expect(mimeTypeForAudio("_assets/video/x.mp4")).toBe("video/mp4");
    expect(mimeTypeForAudio("_assets/video/x.mov")).toBe("video/quicktime");
    expect(mimeTypeForAudio("D:\\wam\\_assets\\video\\x.webm")).toBe("video/webm");
    expect(mimeTypeForAudio("_assets/samples/09-breaks/x.webm")).toBe("audio/webm");
  });
});
