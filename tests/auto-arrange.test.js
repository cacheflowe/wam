import { describe, it, expect, afterEach } from "vitest";
import {
  AutoArranger,
  ROLE_WEIGHTS,
  MIN_DWELL,
  roleGroup,
  mulberry32,
} from "../src/web-audio/global/auto-arrange.js";
import { STEPS } from "../src/web-audio/global/pattern-track.js";

const ROLES = ["kick", "snare", "hat", "bass", "keys", "lead", "pad", "fx"];
const mkTracks = (roles = ROLES) => roles.map((role, i) => ({ id: `t${i}`, role, in: true }));

/** Run `n` phrases, feeding each plan back as the live state. Returns the plans. */
function run(aa, tracks, n) {
  const plans = [];
  let live = tracks.map((t) => ({ ...t }));
  for (let i = 0; i < n; i++) {
    const plan = aa.plan(live);
    plans.push(plan);
    live = live.map((t) => (plan.has(t.id) ? { ...t, in: plan.get(t.id) } : t));
  }
  return plans;
}

describe("auto-arrange helpers", () => {
  it("groups roles: kick anchors, snare / hat / slicer follow, the rest are independent", () => {
    expect(roleGroup("kick")).toBe("kick");
    for (const r of ["snare", "hat", "slicer"]) expect(roleGroup(r)).toBe("drum");
    for (const r of ["bass", "keys", "lead", "pad", "fx", null]) expect(roleGroup(r)).toBe("other");
  });

  it("drums are weighted to stay in more than melodic and texture tracks", () => {
    expect(ROLE_WEIGHTS.kick).toBeGreaterThan(ROLE_WEIGHTS.snare);
    expect(ROLE_WEIGHTS.snare).toBeGreaterThan(ROLE_WEIGHTS.keys);
    expect(ROLE_WEIGHTS.keys).toBeGreaterThan(ROLE_WEIGHTS.fx);
  });

  it("mulberry32 is deterministic per seed", () => {
    const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43);
    const sa = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(sa);
    expect([c(), c(), c()]).not.toEqual(sa);
  });
});

describe("AutoArranger boundaries", () => {
  it("boundary every N bars (not at tick 0); preview on the phrase's last bar", () => {
    const aa = new AutoArranger({ seed: 1 });
    aa.bars = 4;
    expect(aa.isBoundary(4 * STEPS)).toBe(false); // off
    aa.on = true;
    expect(aa.isBoundary(0)).toBe(false);
    expect(aa.isBoundary(4 * STEPS)).toBe(true);
    expect(aa.isBoundary(4 * STEPS + 1)).toBe(false);
    expect(aa.isPreview(3 * STEPS)).toBe(true);
    expect(aa.isPreview(7 * STEPS)).toBe(true);
    expect(aa.isPreview(4 * STEPS)).toBe(false);
  });

  it("introTicks holds the first change until a phrase boundary at or after it; reset keeps it", () => {
    const aa = new AutoArranger({ seed: 1 });
    aa.on = true;
    aa.introTicks = 22 * STEPS; // 22-bar song, 4-bar phrases → first change at bar 24
    aa.reset();
    const at = (fn) => Array.from({ length: 33 * STEPS }, (_, t) => t).filter((t) => fn.call(aa, t)).map((t) => t / STEPS);
    expect(at(aa.isBoundary)).toEqual([24, 28, 32]);
    expect(at(aa.isPreview)).toEqual([23, 27, 31]);
  });

  it("rejects unknown phrase lengths", () => {
    const aa = new AutoArranger();
    aa.bars = 3;
    expect(aa.bars).toBe(4);
    aa.bars = "8";
    expect(aa.bars).toBe(8);
  });
});

describe("AutoArranger.plan", () => {
  it("same seed and tracks → same arrangement; reset replays it", () => {
    const a = new AutoArranger({ seed: 1234 });
    const b = new AutoArranger({ seed: 1234 });
    const pa = run(a, mkTracks(), 40).map((m) => [...m]);
    const pb = run(b, mkTracks(), 40).map((m) => [...m]);
    expect(pa).toEqual(pb);
    a.reset();
    expect(run(a, mkTracks(), 40).map((m) => [...m])).toEqual(pa);
  });

  it("parts actually come and go", () => {
    const aa = new AutoArranger({ seed: 7 });
    const plans = run(aa, mkTracks(), 60);
    const outs = plans.reduce((n, p) => n + [...p.values()].filter((v) => !v).length, 0);
    expect(outs).toBeGreaterThan(0);
  });

  it("over many seeds, drums play more than melodic tracks, and the kick almost always", () => {
    const share = Object.fromEntries(ROLES.map((r) => [r, 0]));
    let phrases = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const tracks = mkTracks();
      for (const p of run(new AutoArranger({ seed }), tracks, 32)) {
        phrases++;
        tracks.forEach((t) => p.get(t.id) && share[t.role]++);
      }
    }
    for (const r of ROLES) share[r] /= phrases;
    expect(share.kick).toBeGreaterThan(0.9);
    expect(share.snare).toBeGreaterThan(share.keys);
    expect(share.hat).toBeGreaterThan(share.pad);
    expect(share.keys).toBeGreaterThan(share.fx);
  });

  it("respects min dwell: flips sooner than MIN_DWELL phrases are rare (floor / ceiling corrections only)", () => {
    let flips = 0, early = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const tracks = mkTracks();
      const plans = run(new AutoArranger({ seed }), tracks, 48);
      for (const t of tracks.filter((x) => roleGroup(x.role) === "other")) {
        const seq = [true, ...plans.map((p) => p.get(t.id))];
        let last = -Infinity;
        for (let i = 1; i < seq.length; i++) {
          if (seq[i] === seq[i - 1]) continue;
          flips++;
          if (i - last < MIN_DWELL) early++;
          last = i;
        }
      }
    }
    expect(flips).toBeGreaterThan(100);
    expect(early / flips).toBeLessThan(0.1);
  });

  it("the kick drops rarely, briefly, and takes the drums with it", () => {
    let kickOut = 0, phrases = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const tracks = mkTracks();
      const plans = run(new AutoArranger({ seed }), tracks, 32);
      let run_ = 0;
      for (const p of plans) {
        phrases++;
        if (!p.get("t0")) {
          kickOut++;
          run_++;
          expect(run_).toBeLessThanOrEqual(2); // back within 1–2 phrases
          expect(p.get("t1")).toBe(false); // snare out with it
          expect(p.get("t2")).toBe(false); // hat out with it
        } else run_ = 0;
      }
    }
    expect(kickOut).toBeGreaterThan(0);
    expect(kickOut / phrases).toBeLessThan(0.1);
  });

  it("keeps at least 2 tracks in, and at least 1 out (except on the drop) with > 3 tracks", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const aa = new AutoArranger({ seed });
      aa.density = seed % 2 ? 0 : 1; // extremes push on both limits
      const tracks = mkTracks();
      let live = tracks.map((t) => ({ ...t }));
      for (let i = 0; i < 40; i++) {
        const wasBreakdown = !!aa._breakdown;
        const p = aa.plan(live);
        const n = [...p.values()].filter(Boolean).length;
        expect(n).toBeGreaterThanOrEqual(2);
        if (!wasBreakdown) expect(n).toBeLessThan(tracks.length);
        live = live.map((t) => ({ ...t, in: p.get(t.id) }));
      }
    }
  });

  it("muted tracks are left alone and not counted", () => {
    const aa = new AutoArranger({ seed: 3 });
    const tracks = mkTracks();
    tracks[4].muted = true;
    for (const p of run(aa, tracks, 20)) expect(p.has("t4")).toBe(false);
  });

  it("a hand change (track back in) resets its dwell; removed tracks are forgotten", () => {
    const aa = new AutoArranger({ seed: 5 });
    const tracks = mkTracks();
    aa.plan(tracks);
    aa.plan(tracks.map((t) => (t.id === "t5" ? { ...t, in: false } : t)));
    expect(aa._tracks.get("t5")).toMatchObject({ in: false });
    aa.plan(tracks.slice(0, 4));
    expect(aa._tracks.has("t5")).toBe(false);
  });

  it("tiny songs: a single track keeps playing", () => {
    const aa = new AutoArranger({ seed: 9 });
    for (const p of run(aa, [{ id: "a", role: "lead", in: true }], 20)) expect(p.get("a")).toBe(true);
  });
});

describe("AutoArranger JSON", () => {
  it("omits default settings; round-trips the rest", () => {
    const aa = new AutoArranger({ seed: 11 });
    expect(aa.toJSON()).toBeNull();
    aa.on = true;
    aa.bars = 8;
    aa.density = 0.7;
    aa.energyCurve = true;
    const json = aa.toJSON();
    expect(json).toEqual({ on: true, bars: 8, density: 0.7, energyCurve: true, seed: 11 });
    const b = new AutoArranger();
    b.fromJSON(json);
    expect(b.toJSON()).toEqual(json);
    b.fromJSON(undefined);
    expect(b.on).toBe(false);
    expect(b.bars).toBe(4);
  });
});

describe("playground auto-arrange", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  const steps = (active, n = 16) => Array.from({ length: n }, (_, i) => ({ active: active.includes(i), probability: 1, conditions: "off" }));
  const ids = ["kick", "snare", "hihat", "acid", "pad", "mono"];

  const mkApp = async () => {
    await import("../src/web-audio/instruments/registry.js");
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await app._applyState(
      {
        songName: "Auto",
        transport: { bpm: 120 },
        instruments: ids.map((id, i) => ({ id, instanceId: i + 1, state: { patterns: { A: { steps: steps([0, 8]) } }, chain: [0] } })),
      },
      { save: false },
    );
    Object.defineProperty(app._clock, "running", { get: () => true, configurable: true });
    app._clock.rewind();
    return app;
  };
  const playTicks = (app, from, to) => {
    for (let i = from; i < to; i++) app._clock.advance(i * 0.01);
  };

  it("brings tracks in and out on phrase boundaries, without marking the song edited", async () => {
    const app = await mkApp();
    expect(app._instruments.length).toBe(ids.length);
    app._autoArr.seed = 99;
    app._autoArr.bars = 2;
    app.setAutoArrange(true);
    app._songEdited = false;
    let changes = 0;
    let prev = app._instruments.map((e) => e.ctrl.sceneSilent).join();
    for (let phrase = 0; phrase < 16; phrase++) {
      const start = phrase * 2 * STEPS;
      playTicks(app, start, start + 2 * STEPS);
      const now = app._instruments.map((e) => e.ctrl.sceneSilent).join();
      if (now !== prev) changes++;
      prev = now;
    }
    expect(changes).toBeGreaterThan(2);
    expect(app._songEdited).toBe(false);
    expect(app._autoToggleBtn.querySelector("svg.wam-icon")).toBeTruthy();
    expect(app._autoToggleBtn.textContent.trim()).toMatch(/Auto · \d\/6/);
  }, 20000);

  it("flags the coming change on the phrase's last bar", async () => {
    const app = await mkApp();
    app._autoArr.seed = 99;
    app._autoArr.bars = 2;
    app.setAutoArrange(true);
    let flagged = false;
    for (let phrase = 0; phrase < 16 && !flagged; phrase++) {
      const start = phrase * 2 * STEPS;
      playTicks(app, start, start + STEPS + 1); // into the last bar
      flagged = app._instruments.some((e) => e.ctrl.hasAttribute("data-auto-next"));
      playTicks(app, start + STEPS + 1, start + 2 * STEPS);
    }
    expect(flagged).toBe(true);
  }, 20000);

  it("turning off brings every track back; launching a scene turns Auto off", async () => {
    const app = await mkApp();
    app._autoArr.seed = 99;
    app._autoArr.bars = 2;
    app.setAutoArrange(true);
    playTicks(app, 0, 8 * 2 * STEPS);
    app.setAutoArrange(false);
    expect(app._instruments.every((e) => !e.ctrl.sceneSilent)).toBe(true);

    app.setAutoArrange(true);
    const scene = app.captureScene();
    expect(app._autoArr.on).toBe(true);
    app.launchScene(scene.id);
    expect(app._autoArr.on).toBe(false);
  }, 20000);

  it("saves settings with the song; songs without them load with Auto off", async () => {
    const app = await mkApp();
    app.setAutoArrange(true);
    app._autoArr.bars = 8;
    const state = app._getState();
    expect(state.autoArrange).toMatchObject({ on: true, bars: 8 });
    await app._applyState({ ...state, autoArrange: undefined }, { save: false });
    expect(app._autoArr.on).toBe(false);
    await app._applyState(state, { save: false });
    expect(app._autoArr.on).toBe(true);
    expect(app._autoArr.bars).toBe(8);
  });
});
