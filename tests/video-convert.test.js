import { describe, it, expect, vi, afterEach } from "vitest";
import { conversionAdvice, targetBitrates, estimateConvertedBytes, CONVERT } from "../src/web-audio/global/video-convert.js";
import WebAudioVideoSlicer from "../src/web-audio/instruments/video-slicer.js";

const MB = 1024 * 1024;
const probe = (o = {}) => ({ bytes: 2 * MB, seconds: 8, width: 640, height: 360, videoCodec: "avc", audioCodec: "aac", hasAudio: true, canDecode: true, ...o });
const codes = (p) => conversionAdvice(p).reasons.map((r) => r.code);

describe("conversion advice (when to offer converting a dropped clip)", () => {
  it("says nothing for a small, playable clip", () => {
    expect(codes(probe())).toEqual([]);
    expect(conversionAdvice(probe()).canKeep).toBe(true);
  });

  it("can't play: offers converting, and keeping isn't possible", () => {
    const a = conversionAdvice(probe({ canDecode: false, videoCodec: "hevc" }));
    expect(a.reasons.map((r) => r.code)).toEqual(["cant-play"]);
    expect(a.reasons[0].text).toContain("hevc");
    expect(a.canKeep).toBe(false);
  });

  it("too long or too big: offers converting with a trim", () => {
    expect(codes(probe({ seconds: 25, bytes: 3 * MB }))).toContain("too-long");
    expect(conversionAdvice(probe({ seconds: 25, bytes: 3 * MB })).trim).toBe(true);
    expect(codes(probe({ bytes: 9 * MB, seconds: 8 }))).toContain("too-long");
    expect(conversionAdvice(probe({ bytes: 9 * MB, seconds: 8 })).trim).toBe(false); // short: no trim fields
    expect(conversionAdvice(probe({ seconds: 40, bytes: 3 * MB })).canKeep).toBe(false); // over the hard limit
  });

  it("much bigger than needed: wide or high-rate clips, only when the copy would really be smaller", () => {
    expect(codes(probe({ width: 1920, height: 1080, bytes: 12 * MB }))).toContain("oversized");
    expect(codes(probe({ bytes: 4 * MB }))).toContain("oversized"); // 512 KB/s at 640 px
    expect(conversionAdvice(probe({ bytes: 4 * MB })).reasons.at(-1).text).toContain("512 KB per second");
    expect(conversionAdvice(probe({ width: 1920, height: 1080, bytes: 12 * MB })).reasons.at(-1).text).toContain("1920×1080");
    // A wide clip that's already tiny (synthetic test pattern): converting wouldn't shrink it.
    expect(codes(probe({ width: 1920, height: 1080, bytes: 0.3 * MB, seconds: 10 }))).toEqual([]);
  });

  it("never encodes above the source's own rate", () => {
    const tiny = probe({ bytes: 0.3 * MB, seconds: 10 }); // ~250 kbps
    const r = targetBitrates(tiny);
    expect(r.video).toBe(CONVERT.minVideoBitrate);
    expect(targetBitrates(probe({ bytes: 12 * MB })).video).toBe(CONVERT.videoBitrate);
    expect(targetBitrates(probe({ hasAudio: false })).audio).toBe(0);
    expect(estimateConvertedBytes(8, probe({ bytes: 12 * MB }))).toBe(Math.round((8 * (CONVERT.videoBitrate + CONVERT.audioBitrate)) / 8));
  });
});

describe("Video Slicer: asking before converting", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });
  function mount() {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-video-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioVideoSlicer(ctx), ctx, {});
    return ctrl;
  }
  const file = (name = "phone.mov", size = 12 * MB) => {
    const f = new File([new Uint8Array(8)], name, { type: "video/quicktime" });
    Object.defineProperty(f, "size", { value: size });
    return f;
  };

  it("loads as is when there's nothing to offer", async () => {
    const ctrl = mount();
    vi.spyOn(ctrl, "_probeDropped").mockResolvedValue(probe());
    const ask = vi.spyOn(ctrl, "_askConvert");
    const load = vi.spyOn(ctrl, "loadEmbeddedSample").mockResolvedValue(true);
    expect(await ctrl.loadDroppedClip(file("ok.mp4", 2 * MB))).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(load.mock.calls[0][0]).toBe("ok.mp4");
  });

  it("cancel loads nothing; keep loads the original; convert loads the converted copy", async () => {
    const ctrl = mount();
    vi.spyOn(ctrl, "_probeDropped").mockResolvedValue(probe({ width: 1920, height: 1080, bytes: 12 * MB }));
    const load = vi.spyOn(ctrl, "loadEmbeddedSample").mockResolvedValue(true);
    const ask = vi.spyOn(ctrl, "_askConvert");

    ask.mockResolvedValueOnce(null);
    expect(await ctrl.loadDroppedClip(file("phone.mov", 6 * MB))).toBe(false);
    expect(load).not.toHaveBeenCalled();

    ask.mockResolvedValueOnce({ convert: false });
    expect(await ctrl.loadDroppedClip(file("phone.mov", 6 * MB))).toBe(true);
    expect(load.mock.calls.at(-1)[0]).toBe("phone.mov");

    const converted = new File([new Uint8Array(4)], "phone.mp4", { type: "video/mp4" });
    const conv = vi.spyOn(ctrl, "_convertDropped").mockResolvedValue(converted);
    ask.mockResolvedValueOnce({ convert: true, start: 1, end: 9 });
    expect(await ctrl.loadDroppedClip(file("phone.mov", 60 * MB))).toBe(true); // over the hard size limit before converting
    expect(conv.mock.calls[0][1]).toEqual({ convert: true, start: 1, end: 9 });
    expect(load.mock.calls.at(-1)[0]).toBe("phone.mp4");
  });

  it("the dialog lists the reasons, offers trim fields for long clips, and returns the trim", async () => {
    const ctrl = mount();
    const p = probe({ seconds: 25, bytes: 9 * MB, width: 1920, height: 1080 });
    const pending = ctrl._askConvert(file(), p, conversionAdvice(p));
    const dlg = document.querySelector("[data-convert-dialog]");
    expect([...dlg.querySelectorAll("li")].map((li) => li.dataset.reason)).toEqual(["too-long", "oversized"]);
    const start = dlg.querySelector("[data-convert-start]");
    const len = dlg.querySelector("[data-convert-length]");
    expect(Number(len.value)).toBe(20);
    start.value = "2";
    len.value = "10";
    start.dispatchEvent(new Event("input"));
    expect(dlg.querySelector(".wam-convert-estimate").textContent).toContain("10.0 s");
    document.querySelector("[data-convert-ok]").click();
    expect(await pending).toEqual({ convert: true, start: 2, end: 12 });
  });

  it("Keep original is disabled when the clip can't play here", async () => {
    const ctrl = mount();
    const p = probe({ canDecode: false, videoCodec: "hevc" });
    const pending = ctrl._askConvert(file(), p, conversionAdvice(p));
    expect(document.querySelector("[data-convert-keep]").disabled).toBe(true);
    expect(document.querySelector("[data-convert-start]")).toBe(null);
    document.querySelector("[data-convert-cancel]").click();
    expect(await pending).toBe(null);
  });
});
