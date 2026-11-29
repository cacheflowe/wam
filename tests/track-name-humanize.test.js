import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import { PatternTrack } from "../src/web-audio/global/pattern-track.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";

describe("Custom trackName & per-track Humanization (swing, jitter, velVar)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("supports inline trackName rename, shows instrument type badge, and round-trips through JSON + SongPlayer", async () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Acid", color: "#8f0" });

    expect(ctrl.trackTitle).toBe("Acid");
    expect(ctrl.instrumentTitle).toBe("Acid");
    expect(ctrl.trackName).toBe("");
    expect(ctrl.querySelector(".wam-strip-type").hidden).toBe(true);

    // Inline rename via ✎ button
    const renameBtn = ctrl.querySelector(".wam-strip-rename-btn");
    expect(renameBtn).toBeTruthy();
    renameBtn.click();
    const input = ctrl.querySelector("input.wam-strip-name-input");
    expect(input).toBeTruthy();
    input.value = "Sub 303";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    expect(ctrl.trackName).toBe("Sub 303");
    expect(ctrl.trackTitle).toBe("Sub 303");
    expect(ctrl.querySelector(".wam-strip-name").textContent).toBe("Sub 303");
    expect(ctrl.querySelector(".wam-strip-type").hidden).toBe(false);
    expect(ctrl.querySelector(".wam-strip-type").textContent).toBe("Acid");

    const json = ctrl.toJSON();
    expect(json.trackName).toBe("Sub 303");

    const ctrl2 = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl2);
    ctrl2.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });
    ctrl2.fromJSON(json);
    expect(ctrl2.trackName).toBe("Sub 303");
    expect(ctrl2.trackTitle).toBe("Sub 303");

    // SongPlayer preserves trackName & title
    const player = new SongPlayer(ctx);
    const { tracks } = await player.load({
      transport: { bpm: 120 },
      instruments: [{ id: "acid", trackName: "Sub 303", state: json }],
    });
    expect(tracks[0].trackName).toBe("Sub 303");
    expect(tracks[0].title).toBe("Sub 303");
    player.dispose();
  });

  it("applies swing to off-beat 16th steps while leaving downbeats untouched, plus jitter & velVar", () => {
    const steps = Array.from({ length: 16 }, (_, i) => ({
      active: i === 0 || i === 1,
      note: 36,
      probability: 1,
    }));

    // 50% swing: step 0 stays at t=0.0, step 1 shifts by +0.5 * 0.125 = +0.0625s
    const track = new PatternTrack({
      patterns: { A: { steps } },
      chain: [0],
      params: { swing: 50, jitter: 0, velVar: 0 },
    });
    const t0 = track.tick(0, 1.0, 0.125);
    const t1 = track.tick(1, 1.125, 0.125);
    expect(t0.slots[0].time).toBeCloseTo(1.0, 6);
    expect(t1.slots[0].time).toBeCloseTo(1.125 + 0.0625, 6);
    expect(t0.slots[0].step._velScale).toBeUndefined();

    // Deterministic RNG = 1.0 -> max positive jitter (+10ms = +0.01s) & max velVar (+20% = 1.2x)
    const humanized = new PatternTrack({
      patterns: { A: { steps } },
      chain: [0],
      params: { swing: 0, jitter: 10, velVar: 20 },
    });
    let calls = 0;
    humanized.rng = () => {
      // First call inside stepFires (< probability 1 -> must be < 1), subsequent calls -> 1.0
      return calls++ === 0 ? 0.1 : 1.0;
    };
    const h0 = humanized.tick(0, 2.0, 0.125);
    expect(h0.slots[0].fires).toBe(true);
    expect(h0.slots[0].time).toBeCloseTo(2.01, 5);
    expect(h0.slots[0].step._velScale).toBeCloseTo(1.2, 5);
  });

  it("serializes and restores Swing%, Jitter, and Vel±% in Controls patternParams", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });

    ctrl._seqPanel.swingInput.value = "33";
    ctrl._seqPanel.swingInput.dispatchEvent(new Event("change"));
    ctrl._seqPanel.jitterInput.value = "8";
    ctrl._seqPanel.jitterInput.dispatchEvent(new Event("change"));
    ctrl._seqPanel.velVarInput.value = "15";
    ctrl._seqPanel.velVarInput.dispatchEvent(new Event("change"));

    const saved = ctrl.toJSON();
    expect(saved.patternParams).toMatchObject({ swing: 33, jitter: 8, velVar: 15 });

    const ctrl2 = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl2);
    ctrl2.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });
    ctrl2.fromJSON(saved);
    expect(ctrl2._seqPanel.swingInput.value).toBe("33");
    expect(ctrl2._seqPanel.jitterInput.value).toBe("8");
    expect(ctrl2._seqPanel.velVarInput.value).toBe("15");
  });
});
