// The Preset Lab's source bench: something for Granular and the Vocoder to work on.
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../src/app/preset-lab.js";
import { FEEDS, BENCHES } from "../src/app/source-bench.js";
import { FALLBACK_SAMPLE_FOLDERS } from "../src/web-audio/global/sample-folders.js";

let app;
const open = (id) => {
  document.location.hash = `#preset-lab&inst=${id}`;
  app = document.createElement("preset-lab");
  document.body.appendChild(app);
  return app._bench;
};
const beat = (from = 0, n = 16) => { for (let s = from; s < from + n; s++) app._clock.advance(s * 0.125); };
const key = (type, k) => document.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true }));
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
});
afterEach(() => {
  app?.remove();
  document.location.hash = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Vocoder in the Preset Lab", () => {
  it("opens with a voice and a synth wired to it, and no preset tools", () => {
    const bench = open("vocoder");
    expect(app._ctrl.tagName.toLowerCase()).toBe("wam-vocoder-fx-controls");
    expect(app._workbench.hidden).toBe(true);
    expect(bench.hidden).toBe(false);
    expect(app._instrument._modulatorTap).toBe(bench.slot("voice").tap);
    expect(app._instrument._carrierTap).toBe(bench.slot("synth").tap);
    expect(app._ctrl._modPicker.value).toBe(bench.slot("voice").id);
    expect(app.querySelector(".plab-guide-desc").textContent).toContain("16 frequency bands");
  });

  it("Loop plays a chord per bar on the synth; with Keys on, you play it instead", async () => {
    const bench = open("vocoder");
    const synth = bench.slot("synth").feed.inst;
    const trigger = vi.spyOn(synth, "trigger");
    beat();
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(trigger.mock.calls[0][0]).toHaveLength(3);

    const on = vi.spyOn(synth, "noteOn");
    const off = vi.spyOn(synth, "noteOff");
    key("keydown", "d"); // Keys off: not a note
    expect(on).not.toHaveBeenCalled();
    bench.keys = true;
    off.mockClear();
    key("keydown", "l"); // a note now, not the Loop shortcut
    expect(on).toHaveBeenCalledWith(62, expect.any(Number), expect.any(Number));
    await flush();
    expect(app._looping).toBe(true); // a key starts the voice too
    beat(16);
    expect(trigger).toHaveBeenCalledTimes(1);
    key("keyup", "l");
    expect(off).toHaveBeenCalledWith(62, expect.any(Number));
  });

  it("changing a source keeps the link; Hear picks what you get; choices are remembered", () => {
    const bench = open("vocoder");
    const { tap } = bench.slot("synth");
    bench.setSource("synth", "noise");
    expect(app._instrument._carrierTap).toBe(tap);
    expect(app._ctrl._carPicker.querySelector("option:checked").textContent).toBe("Noise");
    bench.setSource("synth", "off");
    expect(app._instrument._carrierTap).toBe(null);
    bench.setSource("synth", "fm");
    bench.setLevel("voice", 1.5);

    const mute = vi.spyOn(app._resultOut.gain, "setTargetAtTime");
    bench.hear = "source";
    expect(mute.mock.calls.at(-1)[0]).toBe(0);
    app.selectInstrument("acid");
    expect(bench.hidden).toBe(true);
    expect(app._resultOut.gain.value).toBe(1); // other instruments are never left muted
    expect(app._workbench.hidden).toBe(false);

    app.selectInstrument("vocoder");
    expect(bench.slot("synth").kind).toBe("fm");
    expect(bench.slot("voice").level).toBe(1.5);
  });

  it("the mic is never sent to the speakers, says why it failed, closes when you leave, and isn't remembered", async () => {
    const bench = open("vocoder");
    const stop = vi.fn();
    const gum = vi.fn(async () => ({ getAudioTracks: () => [], getTracks: () => [{ stop }] }));
    vi.stubGlobal("navigator", { ...globalThis.navigator, mediaDevices: { getUserMedia: gum } });
    bench.setSource("voice", "mic");
    await flush();
    expect(bench.slot("voice").channel.muted).toBe(true);
    expect(bench.slot("voice").hintEl.textContent).toContain("Mic on");
    app.selectInstrument("acid");
    expect(stop).toHaveBeenCalled();

    app.selectInstrument("vocoder");
    expect(bench.slot("voice").kind).toBe("vocal");
    gum.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    bench.setSource("voice", "mic");
    await flush();
    expect(bench.slot("voice").hintEl.textContent).toContain("blocked");
    expect(bench.slot("voice").hintEl.hasAttribute("data-error")).toBe(true);
  });
});

describe("Granular in the Preset Lab", () => {
  it("starts on its own sample; picking a source plays grains on that source's notes", () => {
    const bench = open("granular");
    expect(app._instrument.isLive).toBe(false);
    expect(app._workbench.hidden).toBe(false);
    bench.setSource("source", "mono");
    expect(app._instrument.isLive).toBe(true);
    const trigger = vi.spyOn(app._instrument, "trigger");
    const phrase = vi.spyOn(app, "_triggerAuditionNote");
    beat();
    expect(phrase).not.toHaveBeenCalled();
    expect(trigger).toHaveBeenCalledTimes(9); // the line's notes
    expect(trigger.mock.calls[0][0]).toBe(app._instrument.rootMidi);

    bench.setSource("source", "break"); // no notes: a steady cloud
    const post = vi.spyOn(app._instrument._worklet, "post");
    beat(16);
    expect(post.mock.calls.filter(([m]) => m.drone)).toHaveLength(1);
    app.stopLoop();
    expect(post.mock.calls.at(-1)[0].type).toBe("droneOff");
  });

  it("setting Listen to back to Sample on the instrument shows on the bench", () => {
    const bench = open("granular");
    bench.setSource("source", "pad");
    const sel = app._ctrl.querySelector(".wam-gran-source select");
    sel.value = "";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(bench.slot("source").kind).toBe("off");
    expect(bench.slot("source").select.value).toBe("off");
  });
});

it("Lab phrases run preset LFOs, and the BPM reaches the instrument", () => {
  open("granular");
  const sel = app._ctrl._presetPanel.select;
  sel.value = "Slow_Drift";
  sel.dispatchEvent(new Event("change"));
  const tick = vi.spyOn(app._ctrl._mods, "tick");
  beat(0, 4);
  expect(tick).toHaveBeenCalledTimes(4);
  app._bpmInput.dispatchEvent(new CustomEvent("slider-input", { detail: { value: 90 } }));
  expect(app._instrument.bpm).toBe(90);
});

it("every audio file the bench and the fallback folders name is in the repo", () => {
  const files = [...Object.values(FEEDS).map((f) => f.file), ...FALLBACK_SAMPLE_FOLDERS.flatMap((f) => f.files.map((x) => x.file))].filter(Boolean);
  expect(files.filter((f) => !fs.existsSync(path.resolve(__dirname, "../public", f)))).toEqual([]);
  for (const b of Object.values(BENCHES)) for (const s of b.slots) for (const k of s.feeds) expect(FEEDS[k], k).toBeTruthy();
});
