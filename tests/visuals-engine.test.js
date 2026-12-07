import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { VisualBus } from "../src/visuals/engine/visual-bus.js";
import { ClusterPhysics, SNAP_STEP } from "../src/visuals/engine/cluster-physics.js";
import { VisualSyncAdapter, PLAYGROUND_SYNC_KEY, VISUALS_SYNC_KEY } from "../src/visuals/engine/sync-adapter.js";
import { MockPerformanceSimulator } from "../src/visuals/engine/mock-simulator.js";
import { VISUAL_MODULES, defaultModuleForInstrument } from "../src/visuals/modules/registry.js";
import { FX_DEFINITIONS, createDefaultFxConfig } from "../src/visuals/fx/registry.js";
import { MirrorGate, MIRROR_AXES } from "../src/visuals/fx/mirror-gate.js";
import { SCENE_PRESETS } from "../src/visuals/scenes/registry.js";
import { computeAdaptiveFraming } from "../src/visuals/camera/camera-framing.js";
import { createCameraState, packObsidianUniforms } from "../src/visuals/vgpu/obsidian-uniforms.js";
import { createObsidianGlassScene, PARTICLE_COUNT } from "../src/visuals/vgpu/scenes/obsidian-glass.js";
import * as mockVgpu from "vgpu/mock";
import { StoreKeys } from "../src/web-audio/global/store-keys.js";

describe("Visuals Engine (VisualBus, SyncAdapter, Simulator & Registries)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    delete globalThis._syncRole;
  });

  it("tracks trigger envelopes, pitch normalization, musical counts, and smooth decay in VisualBus", () => {
    const bus = new VisualBus();
    bus.setInstruments([
      { slot: 1, id: 0, instrument: "kick", name: "Kick", color: "#f44" },
      { slot: 2, id: 1, instrument: "acid", name: "Acid", color: "#8f0" },
    ]);

    bus.pushBeat({ step: 0, beat: 0, bar: 4, downbeat: true, bpm: 130 }, 1000);
    expect(bus.clock.totalStep).toBe(64);
    expect(bus.clock.totalBeat).toBe(16);
    expect(bus.pulses.beat).toBe(1);
    expect(bus.pulses.downbeat).toBe(1);
    expect(bus.pulses.every4Bars).toBe(1);
    expect(bus.isEveryBars(4)).toBe(true);
    expect(bus.isEverySteps(16)).toBe(true);

    bus.pushTrigger(
      {
        id: 0,
        slot: 1,
        instrument: "kick",
        velocity: 1,
        note: null,
        accent: true,
        step: 0,
        bar: 4,
      },
      1000,
    );
    bus.pushTrigger(
      {
        id: 1,
        slot: 2,
        instrument: "acid",
        velocity: 0.9,
        note: 60,
        accent: false,
        step: 2,
        bar: 4,
      },
      1050,
    );

    expect(bus.getSignalForSlot(0).energy).toBeGreaterThan(1.0);
    expect(bus.getSignalForSlot(0).accentEnergy).toBe(1);
    expect(bus.evalRule("kick")).toBeGreaterThan(0.9);
    expect(bus.getSignalForSlot(1).normalizedPitch).toBeCloseTo((60 - 24) / 72, 3);
    expect(bus.evalRule("bass")).toBeGreaterThan(0.8);

    // Tick half a beat forward and verify continuous phase + smooth decay
    bus.tick(0.15, 1150);
    expect(bus.clock.beatPhase).toBeGreaterThan(0.2);
    expect(bus.getSignalForSlot(0).energy).toBeLessThan(1.0);
  });

  it("connects VisualSyncAdapter as Observer without overwriting Playground Host settings and logs messages", () => {
    localStorage.setItem(
      PLAYGROUND_SYNC_KEY,
      JSON.stringify({ enabled: true, url: "ws://localhost:3003/ws", channel: "wam", role: "host", name: "pg" }),
    );

    const bus = new VisualBus();
    const fakeListeners = [];
    const createdArgs = [];
    const fakeStore = {
      isConnected: () => false,
      get: () => null,
      addListener: (l) => fakeListeners.push(l),
      removeListener: () => {},
      solidSocket: { dispose: vi.fn() },
    };

    const adapter = new VisualSyncAdapter(bus, {
      search: "",
      createStore: (...args) => {
        createdArgs.push(args);
        return fakeStore;
      },
    });

    adapter.start();
    expect(createdArgs).toHaveLength(1);
    expect(createdArgs[0][0]).toBe("ws://localhost:3003/ws");
    expect(createdArgs[0][1]).toContain("_observer_");
    expect(createdArgs[0][2]).toBe("wam");
    expect(globalThis._syncRole).toBe("observer");

    // Playground's Host setting in localStorage must remain untouched
    const pgAfter = JSON.parse(localStorage.getItem(PLAYGROUND_SYNC_KEY));
    expect(pgAfter.role).toBe("host");

    // Inbound messages drive VisualBus and populate bounded message log
    fakeListeners[0].storeUpdated(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 7, instrument: "snare", name: "Snare", color: "#f80" },
    ]);
    fakeListeners[0].storeUpdated(StoreKeys.TRIGGER, {
      id: 7,
      slot: 1,
      instrument: "snare",
      velocity: 0.9,
      step: 4,
      bar: 0,
      color: "#f80",
    });

    expect(bus.slots).toHaveLength(1);
    expect(bus.evalRule("snare")).toBeGreaterThan(0.8);
    expect(adapter.messages).toHaveLength(2);
    expect(adapter.messages[0].key).toBe(StoreKeys.TRIGGER);

    // Disconnecting with save writes only to wam_visuals_sync
    adapter.disconnect({ save: true });
    expect(JSON.parse(localStorage.getItem(VISUALS_SYNC_KEY)).enabled).toBe(false);
    expect(JSON.parse(localStorage.getItem(PLAYGROUND_SYNC_KEY)).enabled).toBe(true);
    expect(fakeStore.solidSocket.dispose).toHaveBeenCalled();
  });

  it("drives offline groove + manual trigger pads via MockPerformanceSimulator", () => {
    const bus = new VisualBus();
    const sync = new VisualSyncAdapter(bus);
    let tickFn = null;
    const sim = new MockPerformanceSimulator(bus, sync, {
      setTimer: (fn) => {
        tickFn = fn;
        return 1;
      },
      clearTimer: () => {
        tickFn = null;
      },
    });

    sim.start();
    expect(sim.running).toBe(true);
    expect(bus.slots.length).toBe(6);
    expect(bus.evalRule("kick")).toBeGreaterThan(0.8);

    // Step through to step 4 (snare)
    for (let i = 0; i < 4; i++) tickFn();
    expect(bus.clock.step).toBe(4);
    expect(bus.evalRule("snare")).toBeGreaterThan(0.8);

    sim.stop();
    expect(sim.running).toBe(false);

    sim.triggerManual("sampler");
    expect(bus.evalRule("sampler")).toBeGreaterThan(0.8);
  });

  it("exposes modular Visual, FX, and Scene registries covering all wam instruments", () => {
    expect(VISUAL_MODULES.length).toBeGreaterThanOrEqual(7);
    expect(VISUAL_MODULES.some((m) => m.id === "angular-swarm")).toBe(true);
    expect(defaultModuleForInstrument("kick")).toBe("kick-monolith");
    expect(defaultModuleForInstrument("acid")).toBe("bass-ribbon");
    expect(defaultModuleForInstrument("pad")).toBe("harmonic-rings");
    expect(defaultModuleForInstrument("sampler-hits")).toBe("sampler-glyphs");

    const fxCfg = createDefaultFxConfig();
    expect(Object.keys(fxCfg)).toEqual(FX_DEFINITIONS.map((d) => d.id));
    expect(fxCfg.bloom.rule).toBe("kick");
    expect(fxCfg.chromatic.rule).toBe("snare");
    expect(fxCfg.exclusion.mode).toBe("exclusion");
    expect(fxCfg.exclusion.rule).toBe("snare");
    expect(fxCfg.mirror).toMatchObject({
      enabled: true,
      mode: "random",
      rule: "every2Bars",
      amount: 2,
      base: 0.55,
    });

    expect(SCENE_PRESETS.map((s) => s.id)).toEqual([
      "obsidian-core",
      "monolith-stage",
      "shadow-grid",
      "void-corridor",
      "obsidian-vgpu",
    ]);
    expect(SCENE_PRESETS.slice(0, 4).every((s) => s.engine === "r3f")).toBe(true);
    expect(SCENE_PRESETS[4]).toMatchObject({ id: "obsidian-vgpu", hotkey: "5", engine: "vgpu" });
  });

  it("simulates center gravity, outward impulses, thin cuboids, void symmetry, and restrained accents in ClusterPhysics", () => {
    const physics = new ClusterPhysics({ count: 18, center: [0, 2, 0] });
    expect(physics.bodies).toHaveLength(18);
    expect(physics.floorY).toBeNull();

    // Every body is a razor-thin architectural cuboid with 45°-quantized angles
    for (const b of physics.bodies) {
      expect(["blade", "plane", "bar", "plate"]).toContain(b.kind);
      expect(Math.min(...b.baseScale)).toBeLessThanOrEqual(0.1);
      expect(Math.abs((b.targetRot[1] / SNAP_STEP) - Math.round(b.targetRot[1] / SNAP_STEP))).toBeLessThan(1e-6);
    }

    const accentCount = physics.bodies.filter((b) => b.isAccent).length;
    expect(accentCount).toBeLessThanOrEqual(Math.ceil(physics.bodies.length * 0.25));

    // Displace body 0 far outward and verify central gravity pulls it back inward
    const b0 = physics.bodies[0];
    b0.pos = [8, 4, 0];
    b0.vel = [0, 0, 0];
    physics.step(0.03);
    expect(b0.pos[0]).toBeLessThan(8);
    expect(b0.vel[0]).toBeLessThan(0);

    // Kick blasts outward radially; restrained color accents fire only on accent subset
    const distBeforeKick = Math.hypot(b0.pos[0], b0.pos[1] - 2, b0.pos[2]);
    physics.applyImpulse("kick", { strength: 1.2, accent: true, color: "#ff4444", step: 0 });
    physics.step(0.04);
    const distAfterKick = Math.hypot(b0.pos[0], b0.pos[1] - 2, b0.pos[2]);
    expect(distAfterKick).toBeGreaterThan(distBeforeKick);
    expect(b0.popColor).toBe("#ff4444");
    expect(b0.colorFlash).toBeGreaterThan(0);

    const nonAccent = physics.bodies.find((b) => !b.isAccent);
    expect(nonAccent.colorFlash).toBe(0);
    expect(nonAccent.popColor).toBeNull();

    physics.applyImpulse("snare", { strength: 1, step: 4 });
    const snareBody = physics.bodies.find((b) => b.role === "snare");
    expect(snareBody.flash).toBeGreaterThan(0.8);
    expect(Math.abs((snareBody.targetRot[1] / SNAP_STEP) - Math.round(snareBody.targetRot[1] / SNAP_STEP))).toBeLessThan(1e-6);
  });

  it("gates MirrorGate randomly across horizontal/vertical/quad axes and turns off after holdBeats", () => {
    const bus = new VisualBus();
    bus.clock.playing = true;
    bus.clock.bpm = 128;
    const gate = new MirrorGate();

    // Rising edge of every2Bars on bar 2, beat 0 (totalBeat = 8)
    bus.pushBeat({ step: 0, beat: 0, bar: 2, downbeat: true, bpm: 128 }, 1000);

    // When rng() exceeds chance, stays off
    const skipped = gate.update(
      bus,
      { enabled: true, mode: "random", rule: "every2Bars", base: 0.5, amount: 2 },
      { now: 1000, rng: () => 0.9 },
    );
    expect(skipped).toEqual({ axis: MIRROR_AXES.off, flip: 0, active: false });

    // Next every2Bars pulse at bar 4, beat 0 (totalBeat = 16) with rng triggering quad (0.85 * 3 -> idx 2 = quad)
    gate.reset();
    bus.pushBeat({ step: 0, beat: 0, bar: 4, downbeat: true, bpm: 128 }, 2000);
    let seq = [0.2, 0.85, 0.7]; // pass chance, pick quad, flip=1
    const onHit = gate.update(
      bus,
      { enabled: true, mode: "random", rule: "every2Bars", base: 0.6, amount: 2 },
      { now: 2000, rng: () => seq.shift() },
    );
    expect(onHit).toEqual({ axis: MIRROR_AXES.quad, flip: 1, active: true });

    // Still active at beat 17.5 (before 16 + 2 = 18)
    bus.clock.totalBeat = 17;
    bus.clock.beatPhase = 0.5;
    expect(
      gate.update(bus, { enabled: true, mode: "random", rule: "every2Bars", base: 0.6, amount: 2 }, { now: 2700 })
        .active,
    ).toBe(true);

    // Turns back off once holdBeats (2) have elapsed at totalBeat = 18
    bus.clock.totalBeat = 18;
    bus.clock.beatPhase = 0;
    const afterHold = gate.update(
      bus,
      { enabled: true, mode: "random", rule: "every2Bars", base: 0.6, amount: 2 },
      { now: 2950 },
    );
    expect(afterHold.active).toBe(false);
    expect(afterHold.axis).toBe(MIRROR_AXES.off);

    // Instrument trigger rule ("snare") & forced axis mode ("vertical")
    bus.setInstruments([{ slot: 1, id: 1, instrument: "snare", name: "Snare" }]);
    bus.pushTrigger({ id: 1, slot: 1, instrument: "snare", velocity: 1, step: 4, bar: 4 }, 3000);
    const forced = gate.update(
      bus,
      { enabled: true, mode: "vertical", rule: "snare", base: 1, amount: 1 },
      { now: 3000, rng: () => 0.1 },
    );
    expect(forced.axis).toBe(MIRROR_AXES.vertical);
    expect(forced.active).toBe(true);
  });

  it("packs finite vgpu uniforms and renders Obsidian Glass compute + raymarch + composite passes on vgpu/mock", async () => {
    const bus = new VisualBus();
    bus.setInstruments([{ slot: 1, id: 1, instrument: "kick", name: "Kick", color: "#ff3355" }]);
    bus.pushBeat({ step: 0, beat: 0, bar: 4, downbeat: true, bpm: 132 }, 1000);
    bus.pushTrigger({ id: 1, slot: 1, instrument: "kick", velocity: 1, step: 0, bar: 4, accent: true }, 1000);

    const camState = createCameraState();
    const u = packObsidianUniforms(bus, {
      timeSec: 1.5,
      dt: 0.016,
      width: 320,
      height: 180,
      materialMode: "toon",
      cameraMode: "orbit",
      fxConfig: createDefaultFxConfig(),
      mirrorState: { axis: MIRROR_AXES.quad, flip: 1 },
      camState,
    });

    expect(u.camPos.every(Number.isFinite)).toBe(true);
    expect(u.resolution[3]).toBeGreaterThan(0); // toonMix shifts toward 1 in toon mode
    expect(u.drums[0]).toBeGreaterThan(0.8); // kick energy
    expect(u.postA[0]).toBe(MIRROR_AXES.quad);
    expect(u.postA[1]).toBe(1);

    const gpu = await mockVgpu.init();
    const outTarget = mockVgpu.target(gpu, { size: [128, 72], format: "rgba8unorm" });
    const scene = await createObsidianGlassScene(gpu, outTarget, { api: mockVgpu });
    expect(PARTICLE_COUNT).toBe(384);

    mockVgpu.frame(gpu, (f) => {
      scene.render(f, u, outTarget);
    });

    scene.resize(160, 90);
    outTarget.resize([160, 90]);
    mockVgpu.frame(gpu, (f) => {
      scene.render(f, u, outTarget);
    });

    scene.dispose();
    outTarget.destroy();
    gpu.dispose();
  });

  it("adapts 3D camera FOV and pull-in distance on wide embedded aspect ratios while preserving 16:9", () => {
    expect(computeAdaptiveFraming(16 / 9, 42)).toEqual({ fovDeg: 42, distanceScale: 1 });

    const wide = computeAdaptiveFraming(6, 42);
    expect(wide.fovDeg).toBeGreaterThanOrEqual(20);
    expect(wide.fovDeg).toBeLessThan(30);
    expect(wide.distanceScale).toBeGreaterThanOrEqual(0.68);
    expect(wide.distanceScale).toBeLessThan(0.8);

    const portrait = computeAdaptiveFraming(0.6, 42);
    expect(portrait.fovDeg).toBeGreaterThan(45);
    expect(portrait.fovDeg).toBeLessThanOrEqual(60);
    expect(portrait.distanceScale).toBe(1);

    const bus = new VisualBus();
    const uStd = packObsidianUniforms(bus, {
      timeSec: 0,
      dt: 0.016,
      width: 1280,
      height: 720,
      cameraMode: "locked",
      camState: createCameraState(),
    });
    const uWide = packObsidianUniforms(bus, {
      timeSec: 0,
      dt: 0.016,
      width: 1440,
      height: 240,
      cameraMode: "locked",
      camState: createCameraState(),
    });
    const dist = (u) =>
      Math.hypot(u.camPos[0] - u.camTarget[0], u.camPos[1] - u.camTarget[1], u.camPos[2] - u.camTarget[2]);
    expect(uWide.camPos[3]).toBeLessThan(uStd.camPos[3]);
    expect(dist(uWide)).toBeLessThan(dist(uStd));
  });
});
