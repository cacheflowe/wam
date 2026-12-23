import { describe, it, expect } from "vitest";
import { VideoPlayhead, audibleTime, cuePiecePoints, sanitizeCues } from "../src/web-audio/global/video-playhead.js";
import { VideoFrameStore, checkClipLimits, assembleAudio, VIDEO_LIMITS } from "../src/web-audio/global/video-clip.js";

describe("VideoPlayhead", () => {
  it("shows nothing before the first piece starts", () => {
    const p = new VideoPlayhead();
    expect(p.positionAt(1)).toBeNull();
    p.push({ time: 2, offset: 1, rate: 1, duration: 0.5 });
    expect(p.positionAt(1.99)).toBeNull();
  });

  it("moves forward from the offset at the playback rate", () => {
    const p = new VideoPlayhead();
    p.push({ time: 10, offset: 1.5, rate: 1, duration: 1 });
    expect(p.positionAt(10)).toBeCloseTo(1.5);
    expect(p.positionAt(10.25)).toBeCloseTo(1.75);
  });

  it("follows pitch / tempo rate", () => {
    const p = new VideoPlayhead();
    p.push({ time: 0, offset: 2, rate: 1.5, duration: 1 });
    expect(p.positionAt(0.4)).toBeCloseTo(2.6);
    p.reset();
    p.push({ time: 0, offset: 2, rate: 0.5, duration: 1 });
    expect(p.positionAt(0.4)).toBeCloseTo(2.2);
  });

  it("runs backwards from the offset when reversed", () => {
    const p = new VideoPlayhead();
    p.push({ time: 5, offset: 3, rate: 2, duration: 1, reverse: true });
    expect(p.positionAt(5)).toBeCloseTo(3);
    expect(p.positionAt(5.25)).toBeCloseTo(2.5);
  });

  it("holds the last position after a piece ends", () => {
    const p = new VideoPlayhead();
    p.push({ time: 0, offset: 1, rate: 1, duration: 0.5 });
    expect(p.positionAt(0.5)).toBeCloseTo(1.5);
    expect(p.positionAt(3)).toBeCloseTo(1.5);
    p.reset();
    p.push({ time: 0, offset: 1, rate: 1, duration: 0.5, reverse: true });
    expect(p.positionAt(9)).toBeCloseTo(0.5);
  });

  it("newest started piece wins, including pieces scheduled ahead out of order", () => {
    const p = new VideoPlayhead();
    p.push({ time: 1, offset: 10, rate: 1, duration: 4 });
    p.push({ time: 3, offset: 20, rate: 1, duration: 4 });
    p.push({ time: 2, offset: 30, rate: 1, duration: 4 }); // pushed late, starts between
    expect(p.positionAt(1.5)).toBeCloseTo(10.5);
    expect(p.positionAt(2.5)).toBeCloseTo(30.5);
    expect(p.positionAt(3.5)).toBeCloseTo(20.5);
  });

  it("ratchets restart the picture on each hit", () => {
    const p = new VideoPlayhead();
    const hit = 0.0625;
    for (let i = 0; i < 4; i++) p.push({ time: i * hit, offset: 4, rate: 1, duration: hit * 0.9 });
    expect(p.positionAt(0.03)).toBeCloseTo(4.03);
    expect(p.positionAt(hit + 0.01)).toBeCloseTo(4.01);
    expect(p.positionAt(3 * hit + 0.02)).toBeCloseTo(4.02);
  });

  it("drops pieces that can no longer show", () => {
    const p = new VideoPlayhead();
    for (let i = 0; i < 100; i++) p.push({ time: i, offset: i, duration: 1 });
    p.positionAt(99.5);
    expect(p._pieces.length).toBe(1);
  });

  it("ignores events without a time or offset", () => {
    const p = new VideoPlayhead();
    p.push({ time: 1 });
    p.push({ offset: 1 });
    expect(p._pieces.length).toBe(0);
  });

  it("stateAt reports ended and linear alpha fade over release", () => {
    const p = new VideoPlayhead();
    p.push({ time: 1, offset: 0.5, rate: 1, duration: 2, release: 1 });
    expect(p.stateAt(1.5)).toEqual({ position: 1, ended: false, alpha: 1 });
    expect(p.stateAt(2.0)).toEqual({ position: 1.5, ended: false, alpha: 1 });
    const mid = p.stateAt(2.5);
    expect(mid.ended).toBe(false);
    expect(mid.position).toBeCloseTo(2);
    expect(mid.alpha).toBeCloseTo(0.5);
    const end = p.stateAt(3.0);
    expect(end.ended).toBe(true);
    expect(end.position).toBeCloseTo(2.5);
    expect(end.alpha).toBe(0);
  });

  it("stopAt clamps the active piece immediately and drops future scheduled pieces", () => {
    const p = new VideoPlayhead();
    p.push({ time: 0, offset: 0, rate: 1, duration: 4, release: 1 });
    p.push({ time: 2, offset: 1, rate: 1, duration: 4, release: 1 });
    p.stopAt(1.5);
    const st = p.stateAt(1.5);
    expect(st.ended).toBe(true);
    expect(st.position).toBeCloseTo(1.5);
    expect(st.alpha).toBe(0);
    // Future piece at t=2 was dropped so playback stays stopped
    const later = p.stateAt(3);
    expect(later.ended).toBe(true);
    expect(later.position).toBeCloseTo(1.5);
  });
});

describe("audibleTime", () => {
  it("prefers getOutputTimestamp, advanced by wall time since it was taken", () => {
    const ctx = { currentTime: 5, getOutputTimestamp: () => ({ contextTime: 4.9, performanceTime: 1000 }) };
    expect(audibleTime(ctx, 1050)).toBeCloseTo(4.95);
  });

  it("falls back to currentTime minus output latency", () => {
    expect(audibleTime({ currentTime: 5, outputLatency: 0.04 })).toBeCloseTo(4.96);
    expect(audibleTime({ currentTime: 5, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) })).toBeCloseTo(5);
  });
});

describe("cue pieces", () => {
  it("each cue plays to the next, the last to the trim end", () => {
    expect(cuePiecePoints([0, 1, 2.5], 4, 1)).toEqual([0, 0.25, 0.625, 1]);
    expect(cuePiecePoints([1, 2], 4, 0.75)).toEqual([0.25, 0.5, 0.75]);
  });

  it("drops cues past the trim end and merges near-duplicates", () => {
    expect(cuePiecePoints([0, 3.5], 4, 0.75)).toEqual([0, 0.75]);
    expect(cuePiecePoints([1, 1.0001], 4, 1)).toEqual([0.25, 1]);
  });

  it("no cues (or no clip) is one piece", () => {
    expect(cuePiecePoints([], 4, 1)).toEqual([0, 1]);
    expect(cuePiecePoints([1, 2], 0, 1)).toEqual([0, 1]);
  });

  it("sanitizeCues sorts, rounds to ms, and drops bad values", () => {
    expect(sanitizeCues([2, "1", NaN, -1, 1.00004, 9], 5)).toEqual([1, 2]);
    expect(sanitizeCues(null)).toEqual([]);
  });
});

describe("VideoFrameStore", () => {
  const img = (n) => ({ n, close() { this.closed = true; } });

  it("frameAt returns the frame showing at a time, clamped at the edges", () => {
    const s = new VideoFrameStore();
    [0, 1 / 30, 2 / 30, 3 / 30].forEach((t, i) => s.add(t, img(i)));
    expect(s.frameAt(-1).n).toBe(0);
    expect(s.frameAt(0.02).n).toBe(0);
    expect(s.frameAt(1 / 30).n).toBe(1);
    expect(s.frameAt(0.09).n).toBe(2);
    expect(s.frameAt(10).n).toBe(3);
  });

  it("keeps frames sorted when one arrives out of order, and closes them all", () => {
    const s = new VideoFrameStore();
    const a = img("a");
    s.add(0, a);
    s.add(0.2, img("c"));
    s.add(0.1, img("b"));
    expect(s.images.map((i) => i.n)).toEqual(["a", "b", "c"]);
    s.width = 10;
    s.height = 5;
    expect(s.bytes).toBe(3 * 10 * 5 * 4);
    s.close();
    expect(a.closed).toBe(true);
    expect(s.count).toBe(0);
    expect(s.frameAt(0)).toBeNull();
  });
});

describe("clip limits", () => {
  it("ok / warn / refuse against VIDEO_LIMITS", () => {
    expect(checkClipLimits({ seconds: 8, bytes: 1e6 }).level).toBe("ok");
    expect(checkClipLimits({ seconds: VIDEO_LIMITS.softSeconds + 1, bytes: 1e6 }).level).toBe("warn");
    expect(checkClipLimits({ seconds: 5, bytes: VIDEO_LIMITS.softBytes + 1 }).level).toBe("warn");
    expect(checkClipLimits({ seconds: VIDEO_LIMITS.hardSeconds + 1 }).level).toBe("refuse");
    expect(checkClipLimits({ bytes: VIDEO_LIMITS.hardBytes + 1 }).message).toMatch(/too big/i);
  });
});

describe("assembleAudio", () => {
  const chunk = (timestamp, values, channels = 1, sampleRate = 10) => ({
    timestamp,
    buffer: {
      sampleRate,
      numberOfChannels: channels,
      length: values.length,
      getChannelData: () => Float32Array.from(values),
    },
  });
  const createBuffer = (ch, len, sr) => {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate: sr, getChannelData: (c) => data[c] };
  };

  it("places each chunk at its timestamp in one buffer", () => {
    const out = assembleAudio([chunk(0, [1, 1]), chunk(0.5, [2, 2])], createBuffer);
    expect(out.length).toBe(7);
    expect(Array.from(out.getChannelData(0))).toEqual([1, 1, 0, 0, 0, 2, 2]);
  });

  it("returns null for no audio and copies mono into every channel", () => {
    expect(assembleAudio([], createBuffer)).toBeNull();
    const out = assembleAudio([chunk(0, [3], 1), chunk(0.1, [4], 2)], createBuffer);
    expect(out.numberOfChannels).toBe(2);
    expect(Array.from(out.getChannelData(1))).toEqual([3, 4]);
  });
});
