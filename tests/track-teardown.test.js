import { describe, it, expect, vi, afterEach } from "vitest";
import { userPresets } from "../src/web-audio/global/storage/user-presets.js";
import { Channel } from "../src/web-audio/global/channel.js";
import { MediaSessionBridge, BACKGROUND_AUDIO_STORAGE_KEY, getBackgroundAudio, setBackgroundAudio } from "../src/web-audio/global/media-session.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioFxCompressor from "../src/web-audio/fx/fx-compressor.js";

afterEach(() => vi.restoreAllMocks());

describe("removed tracks let go of everything", () => {
  it("controls.disconnect() unsubscribes from the page-wide preset store and cuts the channel", () => {
    const added = [];
    const add = userPresets.addEventListener.bind(userPresets);
    vi.spyOn(userPresets, "addEventListener").mockImplementation((type, fn) => (added.push(fn), add(type, fn)));
    const remove = vi.spyOn(userPresets, "removeEventListener");

    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthMono(ctx), ctx, {});
    expect(added).toHaveLength(1);
    const cut = vi.spyOn(ctrl._channel, "destroy");

    ctrl.disconnect();
    ctrl.remove();
    expect(remove).toHaveBeenCalledWith("change", added[0]);
    expect(cut).toHaveBeenCalledOnce();
  });

  it("Channel.destroy() disconnects every node, so analysers and taps can't keep it rendering", () => {
    const ch = new Channel(new AudioContext());
    const spies = [ch.input, ch.preFader, ch.fader, ch.panner].map((n) => vi.spyOn(n, "disconnect"));
    ch.destroy();
    for (const s of spies) expect(s).toHaveBeenCalled();
  });

  it("Loop Player destroy() stops the endless loop source and ends the pitch shifter", () => {
    const lp = new WebAudioLoopPlayer(new AudioContext());
    const source = { stop: vi.fn() };
    const shifter = { destroy: vi.fn() };
    lp._source = source;
    lp._pitchShiftNode = shifter;
    lp.destroy();
    expect(source.stop).toHaveBeenCalledOnce();
    expect(shifter.destroy).toHaveBeenCalledOnce();
  });

  it("sidechain compressor destroy() tells its processor to end", () => {
    const fx = new WebAudioFxCompressor(new AudioContext());
    const postMessage = vi.fn();
    fx._node = { port: { postMessage, onmessage: null }, disconnect() {} };
    fx.destroy();
    expect(postMessage).toHaveBeenCalledWith({ type: "destroy" });
  });
});

describe("MediaSessionBridge.resetOutput()", () => {
  const flush = () => new Promise((r) => setTimeout(r));

  it("replaces the stream and <audio> element, and releases the old one", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const media = new MediaSessionBridge(new AudioContext(), { useElement: true });
    media.setPlaying(true);
    await flush();
    const [oldAudio, oldDest] = [media._audio, media._dest];
    const connect = vi.spyOn(media.input, "connect");

    expect(await media.resetOutput({ reopen: false })).toBe("element");
    expect(media._audio).not.toBe(oldAudio);
    expect(media._dest).not.toBe(oldDest);
    expect(connect).toHaveBeenLastCalledWith(media._dest);
    expect(pause.mock.instances).toContain(oldAudio);
    expect(oldAudio.srcObject).toBeNull();
    media.destroy();
  });

  it("falls back to direct output when the new element may not start", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const media = new MediaSessionBridge(new AudioContext(), { useElement: true });
    media.setPlaying(true);
    await flush();
    play.mockRejectedValueOnce(new Error("NotAllowedError"));
    expect(await media.resetOutput({ reopen: false })).toBe("direct");
    media.setPlaying(true); // the next Play gesture retries
    await flush();
    expect(media.route).toBe("element");
    media.destroy();
  });

  const start = async (playMock) => {
    const play = playMock ?? vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const media = new MediaSessionBridge(new AudioContext(), { useElement: true });
    media.setPlaying(true);
    await flush();
    return { media, play };
  };
  const setVisibility = (state) => {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("rebuilds after screen sleep; if blocked, plays direct and the next tap restores the element", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { media, play } = await start();
    try {
      const first = media._audio;
      setVisibility("hidden");
      expect(media._audio).toBe(first); // never touched while locked
      setVisibility("visible");
      await flush();
      expect(media._audio).not.toBe(first);
      expect(media.route).toBe("element");

      play.mockRejectedValueOnce(new Error("NotAllowedError"));
      setVisibility("hidden");
      setVisibility("visible");
      await flush();
      expect(media.route).toBe("direct");
      document.dispatchEvent(new Event("pointerup"));
      await flush();
      expect(media.route).toBe("element");
    } finally {
      delete document.visibilityState;
      media.destroy();
    }
  });

  it("setBackground() switches the route live, and a late play() can't bring it back", async () => {
    const { media, play } = await start();
    media.setBackground(false);
    expect(media.route).toBe("direct");
    expect(media._audio).toBeNull();

    let started;
    play.mockReturnValueOnce(new Promise((r) => (started = r)));
    media.setBackground(true);
    media.setBackground(false);
    started();
    await flush();
    expect(media.route).toBe("direct");

    media.setBackground(true); // still playing: starts right away
    await flush();
    expect(media.route).toBe("element");
    media.destroy();
  });

  it("the saved preference defaults to on", () => {
    localStorage.removeItem(BACKGROUND_AUDIO_STORAGE_KEY);
    expect(getBackgroundAudio()).toBe(true);
    setBackgroundAudio(false);
    expect(getBackgroundAudio()).toBe(false);
    localStorage.removeItem(BACKGROUND_AUDIO_STORAGE_KEY);
  });
});
