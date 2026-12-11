import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MediaSessionBridge } from "../src/web-audio/global/media-session.js";
import WebAudioSequencer from "../src/web-audio/global/sequencer.js";
import "../src/web-audio/ui/arrangement-library.js";

/** Minimal navigator.mediaSession + MediaMetadata stand-ins (jsdom has neither). */
function installMediaSession() {
  const handlers = {};
  const ms = { metadata: null, playbackState: "none", setActionHandler: (a, fn) => (handlers[a] = fn) };
  Object.defineProperty(navigator, "mediaSession", { value: ms, configurable: true });
  globalThis.MediaMetadata = class {
    constructor(init) {
      Object.assign(this, init);
    }
  };
  return { ms, handlers };
}

/** Make the gain's connect() record its targets. */
function trackConnections(bridge) {
  const targets = [];
  bridge.input.connect = (n) => (targets.push(n), n);
  bridge.input.disconnect = () => (targets.length = 0);
  return targets;
}

describe("MediaSessionBridge", () => {
  let ms, handlers;
  beforeEach(() => ({ ms, handlers } = installMediaSession()));
  afterEach(() => {
    delete navigator.mediaSession;
    delete globalThis.MediaMetadata;
  });

  it("sets Now Playing metadata, playback state and routes lock-screen actions", () => {
    const calls = [];
    const ctx = new AudioContext();
    const media = new MediaSessionBridge(ctx, {
      useElement: false,
      onPlay: () => calls.push("play"),
      onStop: () => calls.push("stop"),
      onNext: () => calls.push("next"),
      onPrev: () => calls.push("prev"),
      artwork: [{ src: "/images/icon.png", sizes: "128x128", type: "image/png" }],
    });
    media.setTitle("Silencio");
    expect(ms.metadata).toMatchObject({ title: "Silencio", artist: "WAM" });
    expect(ms.metadata.artwork[0].src).toBe("/images/icon.png");

    media.setPlaying(true);
    expect(ms.playbackState).toBe("playing");
    media.setPlaying(false);
    expect(ms.playbackState).toBe("paused");

    handlers.play();
    handlers.pause();
    handlers.stop();
    handlers.nexttrack();
    handlers.previoustrack();
    expect(calls).toEqual(["play", "stop", "stop", "next", "prev"]);
    expect(media.route).toBe("direct");
  });

  it("element route: plays direct until the <audio> starts, then switches to the stream", async () => {
    const ctx = new AudioContext();
    const media = new MediaSessionBridge(ctx, { useElement: true });
    const targets = trackConnections(media);
    media._route = null;
    media._setRoute("direct");
    expect(targets).toEqual([ctx.destination]);

    const play = vi.spyOn(media._audio, "play").mockResolvedValue();
    media.setPlaying(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(play).toHaveBeenCalledOnce();
    expect(media.route).toBe("element");
    expect(targets).toEqual([media._dest]);
    expect(media._audio.srcObject).toBe(media._dest.stream);

    // Stopping the transport keeps the element running (live jamming still sounds).
    const pause = vi.spyOn(media._audio, "pause");
    media.setPlaying(false);
    expect(pause).not.toHaveBeenCalled();
    expect(media.route).toBe("element");
  });

  it("element route: stays direct when play() is blocked, and retries on the next Play", async () => {
    const ctx = new AudioContext();
    const media = new MediaSessionBridge(ctx, { useElement: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const play = vi.spyOn(media._audio, "play").mockRejectedValueOnce(new Error("NotAllowedError")).mockResolvedValue();
    media.setPlaying(true);
    await new Promise((r) => setTimeout(r));
    expect(media.route).toBe("direct");
    media.setPlaying(true);
    await new Promise((r) => setTimeout(r));
    expect(play).toHaveBeenCalledTimes(2);
    expect(media.route).toBe("element");
    warn.mockRestore();
  });
});

describe("WebAudioSequencer hidden-page lookahead", () => {
  let state;
  beforeEach(() => {
    state = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => state, configurable: true });
  });
  afterEach(() => delete document.visibilityState);

  it("schedules ~0.1 s ahead when visible and ~1.5 s ahead when hidden", () => {
    const ctx = new AudioContext();
    const seq = new WebAudioSequencer(ctx, { bpm: 120 }); // 16th = 0.125 s
    const times = [];
    seq.onStep((_, t) => times.push(t));
    seq.start();
    seq.stop(); // drive _tick by hand
    seq._tick();
    expect(times.length).toBe(1); // 0.05 < 0.1; next at 0.175
    state = "hidden";
    seq._tick();
    expect(times.at(-1)).toBeLessThan(1.5);
    expect(times.length).toBe(12); // 0.05 + 11 × 0.125 = 1.425
  });
});

describe("Songs panel stepSampleSong (next / previous track)", () => {
  const mk = () => {
    const lib = document.createElement("wam-arrangement-library");
    lib.repoSaveEnabled = false;
    const loaded = [];
    lib.addEventListener("arrangement-load", (e) => loaded.push(e.detail.name));
    lib.setSampleSongs(
      ["Bravo", "Alpha", "Charlie"].map((name) => ({ slug: name.toLowerCase(), name, state: { songName: name, instruments: [] } })),
    );
    document.body.appendChild(lib);
    return { lib, loaded };
  };
  beforeEach(() => {
    document.body.replaceChildren();
    try {
      localStorage.removeItem("wam_songs_sort_bundled");
    } catch {}
  });

  it("steps through the list order (A–Z), wraps, and keeps advancing from the last request", async () => {
    const { lib, loaded } = mk();
    await lib.stepSampleSong(1); // nothing active → first
    await lib.stepSampleSong(1);
    await lib.stepSampleSong(1);
    await lib.stepSampleSong(1); // wraps
    await lib.stepSampleSong(-1); // wraps back
    expect(loaded).toEqual(["Alpha", "Bravo", "Charlie", "Alpha", "Charlie"]);
  });

  it("previous with nothing active starts at the last song", async () => {
    const { lib, loaded } = mk();
    await lib.stepSampleSong(-1);
    expect(loaded).toEqual(["Charlie"]);
  });
});
