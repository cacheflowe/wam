import { describe, expect, it, vi, beforeEach } from "vitest";
import { TOP, SIDE, padNumber } from "../src/web-audio/midi/launchpad-mini-mk3.js";
import { LaunchpadSequencer, MODES } from "../src/web-audio/midi/launchpad-sequencer.js";

const ctrl = (color) => ({ color, sequencer: { steps: [] }, focused: false, soloed: false, muted: false });

function provider(scenes, song = null, songAction = vi.fn()) {
  return {
    count: () => scenes.length,
    state: (i) => scenes[i].state,
    kind: (i, c) => scenes[i].kinds.get(c) ?? "hold",
    launch: vi.fn(),
    song: typeof song === "function" ? song : () => song,
    songAction,
  };
}

describe("Launchpad SCENES mode", () => {
  let lp, a, b, scenes, p;
  beforeEach(() => {
    lp = new LaunchpadSequencer(document);
    a = ctrl("#ff0000");
    b = ctrl("#00ff00");
    lp.setInstrumentsProvider(() => [a, b]);
    scenes = [
      { state: { current: true, pending: false }, kinds: new Map([[a, "chain"], [b, "silent"]]) },
      { state: { current: false, pending: true }, kinds: new Map([[a, "hold"], [b, "chain"]]) },
    ];
    p = provider(scenes);
    lp.setScenesProvider(p);
  });

  it("Keys toggles in and out; needs scenes", () => {
    lp.toggleScenes();
    expect(lp.mode).toBe(MODES.SCENES);
    lp.toggleScenes();
    expect(lp.mode).toBe(MODES.STEPS);
    lp.setScenesProvider(provider([]));
    lp.toggleScenes();
    expect(lp.mode).toBe(MODES.STEPS);
  });

  it("side buttons and pads launch that row's scene", () => {
    lp.toggleScenes();
    lp._handleMessage([0xb0, SIDE[1], 127]);
    expect(p.launch).toHaveBeenLastCalledWith(1);
    lp._handleMessage([0x90, padNumber(0, 3), 127]);
    expect(p.launch).toHaveBeenLastCalledWith(0);
    lp._handleMessage([0xb0, SIDE[5], 127]); // no scene 5
    expect(p.launch).toHaveBeenCalledTimes(2);
    lp._handleMessage([0xb0, SIDE[0], 0]); // release ignored
    expect(p.launch).toHaveBeenCalledTimes(2);
    lp._handleMessage([0xb0, TOP.KEYS, 127]);
    expect(lp.mode).toBe(MODES.STEPS);
  });

  it("paints cells by kind and scene state on the side column", () => {
    lp.toggleScenes();
    const f = lp.frame();
    const chain = f.get(padNumber(0, 0));
    const hold = f.get(padNumber(1, 0));
    const silent = f.get(padNumber(0, 1));
    expect(chain[0]).toBeGreaterThan(hold[0]);
    expect(hold[0]).toBeGreaterThan(silent[0]);
    expect(f.get(padNumber(2, 0))).toEqual([0, 0, 0]); // no third scene
    expect(f.get(SIDE[0])).toEqual([0, 127, 20]); // current
    lp.stop();
  });

  it("User button in SCENES mode (and single STEPS while playing) triggers songAction and lights by state", () => {
    let st = { hasBlocks: true, playing: false, armed: false, holding: false, advancing: false };
    const songAction = vi.fn();
    lp.setScenesProvider(provider(scenes, () => st, songAction));
    lp.toggleScenes();
    expect(lp.frame().get(TOP.USER)).toEqual([0, 35, 10]); // ready
    lp._handleMessage([0xb0, TOP.USER, 127]);
    expect(songAction).toHaveBeenCalledTimes(1);

    st = { hasBlocks: true, playing: true, armed: false, holding: true, advancing: false };
    expect(lp.frame().get(TOP.USER)).toEqual([127, 100, 0]); // hold amber

    // Single Launchpad STEPS mode while song is playing also exposes Next on User
    lp.toggleScenes();
    expect(lp.mode).toBe(MODES.STEPS);
    expect(lp.frame().get(TOP.USER)).toEqual([127, 100, 0]);
    lp._handleMessage([0xb0, TOP.USER, 127]);
    expect(songAction).toHaveBeenCalledTimes(2);
    lp.stop();
  });

  it("shows scene-silent tracks on STEPS mute LEDs and dims their steps", () => {
    b.sceneSilent = true;
    expect(lp.isSilenced(b, false)).toBe(true);
    const f = lp.frame();
    expect(f.get(SIDE[1])).toEqual([8, 8, 8]); // a: not silent
    expect(f.get(SIDE[3])).toEqual([64, 30, 0]); // b: sceneSilent amber
    b.muted = true;
    expect(lp.frame().get(SIDE[3])).toEqual([127, 0, 0]); // real mute still wins
    lp.stop();
  });
});

describe("on-screen Launchpad mirror: scenes tab", () => {
  it("shows the Scenes tab only with scenes, mirrors the frame, and launches on click", async () => {
    await import("../src/web-audio/ui/sequencer-overview.js");
    const lp = new LaunchpadSequencer(document);
    const a = ctrl("#ff0000");
    lp.setInstrumentsProvider(() => [a]);
    const scenes = [{ state: { current: true, pending: false }, kinds: new Map([[a, "chain"]]) }];
    let songSt = { hasBlocks: true, playing: false, armed: false, holding: false, advancing: false };
    const songAction = vi.fn();
    const p = provider([]);
    lp.setScenesProvider(p);
    const el = document.createElement("wam-sequencer-overview");
    el.driver = lp;
    document.body.appendChild(el);
    const tab = el.querySelector("[data-scenes-tab]");
    const songBtn = el.querySelector("[data-lp-song]");
    expect(tab.hidden).toBe(true);
    expect(songBtn.hidden).toBe(true);
    const p2 = provider(scenes, () => songSt, songAction);
    lp.setScenesProvider(p2);
    el.render();
    expect(tab.hidden).toBe(false);
    tab.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(lp.mode).toBe(MODES.SCENES);
    el.render();
    expect(songBtn.hidden).toBe(false);
    expect(songBtn.querySelector("svg.wam-icon")).toBeTruthy();
    expect(songBtn.textContent.trim()).toBe("Song");
    songSt = { hasBlocks: true, playing: true, armed: false, holding: true, advancing: false };
    el.render();
    expect(songBtn.querySelector("svg.wam-icon")).toBeTruthy();
    expect(songBtn.textContent.trim()).toBe("Next (hold)");
    songBtn.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(songAction).toHaveBeenCalled();

    const pad = el.querySelector(".wam-so-scenes [data-scene-row='0']");
    expect(pad.style.background).toContain("rgb(");
    pad.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(p2.launch).toHaveBeenCalledWith(0);
    el.querySelector('[data-mode="steps"]').dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(lp.mode).toBe(MODES.STEPS);
    expect(songBtn.hidden).toBe(false); // stays visible in single STEPS mode while song plays
    lp.stop();
  });
});
