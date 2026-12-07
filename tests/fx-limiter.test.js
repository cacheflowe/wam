import { describe, it, expect } from "vitest";
import { MasterLimiter, makeCeilingCurve } from "../src/web-audio/fx/fx-limiter.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";
import "../src/web-audio/ui/transport.js";

describe("MasterLimiter", () => {
  it("ceiling curve: transparent below the knee, never above the ceiling, odd-symmetric", () => {
    const c = makeCeilingCurve(4097);
    const at = (x) => c[Math.round(((x + 1) / 2) * (c.length - 1))];
    expect(at(0.5)).toBeCloseTo(0.5, 3);
    expect(at(-0.8)).toBeCloseTo(-0.8, 3);
    expect(Math.max(...c)).toBeLessThan(1);
    expect(Math.min(...c)).toBeGreaterThan(-1);
    expect(at(1)).toBeCloseTo(-at(-1), 6);
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]); // monotonic
  });

  it("is on by default and can be bypassed", () => {
    const l = new MasterLimiter(new AudioContext());
    expect(l.enabled).toBe(true);
    expect(l.drive).toBe(0);
    expect(l.input.gain.value).toBeCloseTo(1, 5);

    l.drive = 6;
    expect(l.drive).toBe(6);
    expect(l.input.gain.value).toBeCloseTo(Math.pow(10, 6 / 20), 4);

    l.drive = 99; // clamped to 12
    expect(l.drive).toBe(12);
    l.drive = -5; // clamped to 0
    expect(l.drive).toBe(0);

    expect(l.threshold).toBe(-1.5);
    l.threshold = -12;
    expect(l.threshold).toBe(-12);
    l.threshold = -50; // clamped to -24
    expect(l.threshold).toBe(-24);
    l.threshold = 6; // clamped to 0
    expect(l.threshold).toBe(0);

    l.drive = 6;
    l.enabled = false;
    expect(l.enabled).toBe(false);
    expect(l.input.gain.value).toBeCloseTo(1, 5); // bypasses boost cleanly
    l.enabled = true;
    expect(l.enabled).toBe(true);
    expect(l.input.gain.value).toBeCloseTo(Math.pow(10, 6 / 20), 4);
  });

  it("the song player honors transport.limiter and transport.limiterDrive", async () => {
    const a = new SongPlayer(new AudioContext());
    await a.load({ transport: {}, instruments: [] });
    expect(a.limiter.enabled).toBe(true);
    expect(a.limiter.drive).toBe(0);

    const b = new SongPlayer(new AudioContext());
    await b.load({ transport: { limiter: false, limiterDrive: 9 }, instruments: [] });
    expect(b.limiter.enabled).toBe(false);
    expect(b.limiter.drive).toBe(9);

    const c = new SongPlayer(new AudioContext());
    await c.load({ transport: { limiter: true, limiterDrive: 7.5 }, instruments: [] });
    expect(c.limiter.drive).toBe(7.5);
    expect(c.limiter.input.gain.value).toBeCloseTo(Math.pow(10, 7.5 / 20), 4);
  });

  it("transport persists and restores limiterDrive (default 0 for legacy songs)", () => {
    const ctx = new AudioContext();
    const t = document.createElement("wam-transport");
    document.body.appendChild(t);
    t.init(ctx, { bpm: 120, color: "#0f0" });
    expect(t.limiterDrive).toBe(0);

    t.limiterDrive = 5.5;
    expect(t.toJSON().limiterDrive).toBe(5.5);

    t.fromJSON({ bpm: 128, limiter: true }); // legacy save without limiterDrive
    expect(t.limiterDrive).toBe(0);

    t.fromJSON({ bpm: 128, limiter: true, limiterDrive: 8 });
    expect(t.limiterDrive).toBe(8);
    expect(t._limiter.drive).toBe(8);
    t.remove();
  });

  it("moves Limit + Drive out of the transport strip into every <wam-fx-unit> FX rack", () => {
    const ctx = new AudioContext();
    const t = document.createElement("wam-transport");
    document.body.appendChild(t);
    t.init(ctx, { bpm: 120, color: "#0f0" });

    // Transport strip no longer renders standalone Limit toggle or Drive knob
    expect(t.querySelector(".wam-channel-strip .wam-limiter-btn")).toBeNull();
    expect(t.querySelector('.wam-channel-strip wam-knob[param="limiterDrive"]')).toBeNull();

    // Limit stage lives inside Master FX rack and starts enabled with 0 dB gain
    const masterStage = t._fxUnit.querySelector('[data-fx-stage="limiter"].wam-section');
    expect(masterStage).toBeTruthy();
    const masterToggle = masterStage.querySelector('[param="limiterEnabled"]');
    const masterThresh = masterStage.querySelector('wam-knob[param="limiterThreshold"]');
    const masterGain = masterStage.querySelector('wam-knob[param="limiterDrive"]');
    expect(masterToggle.value).toBe(1);
    expect(Number(masterThresh.value)).toBe(-1.5);
    expect(Number(masterGain.value)).toBe(0);

    masterThresh.value = -8.5;
    masterThresh.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "limiterThreshold", value: -8.5 } }));
    expect(t._limiter.threshold).toBe(-8.5);
    expect(t.toJSON().fx.limiterThreshold).toBe(-8.5);

    masterGain.value = 6.5;
    masterGain.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "limiterDrive", value: 6.5 } }));
    expect(t.limiterDrive).toBe(6.5);
    expect(t.toJSON().fx.limiterDrive).toBe(6.5);

    masterToggle.click();
    expect(t.limiterEnabled).toBe(false);
    expect(t.toJSON().fx.limiterEnabled).toBeUndefined();
    expect(t.toJSON().limiter).toBe(false);

    // Every channel <wam-fx-unit> includes Limit stage (off by default for zero-CPU bypass)
    const chFx = document.createElement("wam-fx-unit");
    document.body.appendChild(chFx);
    chFx.init(ctx, { bpm: 120 });
    expect(chFx.chain.limiter.enabled).toBe(false);
    const chStage = chFx.querySelector('[data-fx-stage="limiter"].wam-section');
    expect(chStage).toBeTruthy();
    const chThresh = chStage.querySelector('wam-knob[param="limiterThreshold"]');
    expect(Number(chThresh.value)).toBe(-1.5);
    chThresh.value = -10;
    chThresh.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "limiterThreshold", value: -10 } }));
    expect(chFx.chain.limiter.threshold).toBe(-10);
    expect(chFx.toJSON().limiterThreshold).toBe(-10);
    chStage.querySelector('[param="limiterEnabled"]').click();
    expect(chFx.chain.limiter.enabled).toBe(true);
    expect(chFx.toJSON().limiterEnabled).toBe(1);

    t.remove();
    chFx.remove();
  });
});
