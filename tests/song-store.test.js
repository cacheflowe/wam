import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import wamSongStore from "../vite-plugins/wam-song-store.js";
import { songSlug } from "../src/web-audio/global/songs-store.js";
import "../src/web-audio/ui/arrangement-library.js";

describe("wam-song-store dev plugin & repo song overwrite UI", () => {
  let root;
  let handler;
  let plugin;
  const origFetch = globalThis.fetch;
  const origConfirm = window.confirm;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "wam-songs-"));
    fs.mkdirSync(path.join(root, "songs"));
    fs.writeFileSync(
      path.join(root, "songs", "synth-house.json"),
      JSON.stringify({ v: 1, songName: "Synth House", transport: { bpm: 124 }, instruments: [] }),
    );
    plugin = wamSongStore({ dir: "songs" });
    plugin.configResolved({ root });
    plugin.configureServer({ middlewares: { use: (fn) => (handler = fn) } });
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    window.confirm = origConfirm;
    fs.rmSync(root, { recursive: true, force: true });
    document.body.innerHTML = "";
  });

  function call(method, url, body) {
    return new Promise((resolve) => {
      const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
      req.method = method;
      req.url = url;
      const res = {
        statusCode: 200,
        setHeader() {},
        end(text) {
          resolve({ status: this.statusCode, body: JSON.parse(text) });
        },
      };
      handler(req, res, () => resolve({ status: "next" }));
    });
  }

  it("normalizes song slugs cleanly", () => {
    expect(songSlug("Synth House")).toBe("synth-house");
    expect(songSlug("Client 04.json")).toBe("client-04");
    expect(songSlug("  Wobbler!!  ")).toBe("wobbler");
  });

  it("POST creates a new song JSON and overwrites an existing song JSON while skipping HMR", async () => {
    const newState = { v: 1, songName: "Night Drive", transport: { bpm: 130 }, instruments: [{ id: "kick", state: {} }] };
    const created = await call("POST", "/__wam/songs/night-drive", { state: newState });
    expect(created).toEqual({
      status: 200,
      body: { ok: true, slug: "night-drive", replaced: false, path: "songs/night-drive.json" },
    });

    const targetFile = path.join(root, "songs", "night-drive.json");
    expect(JSON.parse(fs.readFileSync(targetFile, "utf8")).songName).toBe("Night Drive");
    expect(plugin.handleHotUpdate({ file: targetFile })).toEqual([]);

    // Overwrite existing synth-house.json
    const updatedState = { v: 1, songName: "Synth House", transport: { bpm: 128 }, instruments: [{ id: "acid", state: {} }] };
    const replaced = await call("POST", "/__wam/songs/synth-house", { state: updatedState });
    expect(replaced.body.replaced).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(root, "songs", "synth-house.json"), "utf8")).transport.bpm).toBe(128);

    // DELETE removes a song file
    const del = await call("DELETE", "/__wam/songs/night-drive");
    expect(del).toEqual({ status: 200, body: { ok: true, slug: "night-drive" } });
    expect(fs.existsSync(targetFile)).toBe(false);
  });

  it("auto-embeds local sample files as base64 fileData on POST", async () => {
    const samplesDir = path.join(root, "samples2");
    fs.mkdirSync(path.join(samplesDir, "05-fx"), { recursive: true });
    fs.writeFileSync(path.join(samplesDir, "05-fx", "Futura_fleep.wav"), Buffer.from("RIFF-store-fleep"));

    const customPlugin = wamSongStore({ dir: "songs", samplesDir });
    customPlugin.configResolved({ root });
    customPlugin.configureServer({ middlewares: { use: (fn) => (handler = fn) } });

    const res = await call("POST", "/__wam/songs/with-sample", {
      state: {
        v: 1,
        songName: "With Sample",
        instruments: [{ id: "sampler", state: { file: "/__wam/samples/05-fx/Futura_fleep.wav" } }],
      },
    });
    expect(res.status).toBe(200);
    const saved = JSON.parse(fs.readFileSync(path.join(root, "songs", "with-sample.json"), "utf8"));
    expect(saved.instruments[0].state.file).toBe("/__wam/samples/05-fx/Futura_fleep.wav");
    expect(saved.instruments[0].state.fileData).toBe(
      `data:audio/wav;base64,${Buffer.from("RIFF-store-fleep").toString("base64")}`,
    );
  });

  it("rejects path traversal slugs and malformed song bodies", async () => {
    expect((await call("POST", "/__wam/songs/..%2Fevil", { state: { instruments: [] } })).status).toBe(400);
    expect((await call("POST", "/__wam/songs/synth-house", { state: { nope: true } })).status).toBe(400);
  });

  it("overwrites the selected bundled song from <wam-arrangement-library>", async () => {
    const posted = [];
    globalThis.fetch = vi.fn(async (url, opts) => {
      posted.push({ url, method: opts?.method, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ ok: true, replaced: true }) };
    });
    window.confirm = vi.fn(() => true);

    const lib = document.createElement("wam-arrangement-library");
    lib.repoSaveEnabled = true;
    lib.setSampleSongs([{ slug: "synth-house", name: "Synth House", state: { v: 1, instruments: [] } }]);
    document.body.appendChild(lib);

    lib.addEventListener("arrangement-save", (e) => {
      e.detail.callback({ v: 1, transport: { bpm: 126 }, instruments: [{ id: "kick", state: {} }] });
    });

    lib.syncSongName("Synth House");
    const overwriteBtn = lib.querySelector(".wam-repo-overwrite-btn");
    expect(overwriteBtn.hidden).toBe(false);

    overwriteBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    expect(window.confirm).toHaveBeenCalled();
    expect(posted).toHaveLength(1);
    expect(posted[0].url).toBe("/__wam/songs/synth-house");
    expect(posted[0].body.state.songName).toBe("Synth House");
    expect(posted[0].body.state.transport.bpm).toBe(126);
  });
});
