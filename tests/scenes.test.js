import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import { PatternTrack } from "../src/web-audio/global/pattern-track.js";
import { SceneBank, nextLaunchTick, normalizeCell, cellKind } from "../src/web-audio/global/scene-bank.js";
import { cellLabel, cycleCell } from "../src/web-audio/ui/scene-grid.js";

const steps = (active, n = 16) => Array.from({ length: n }, (_, i) => ({ active: active.includes(i), probability: 1, conditions: "off" }));

describe("nextLaunchTick (global bar grid)", () => {
  it("snaps up to the next N-bar boundary; on a boundary it is that tick", () => {
    expect(nextLaunchTick(0, 4)).toBe(0);
    expect(nextLaunchTick(1, 4)).toBe(64);
    expect(nextLaunchTick(64, 4)).toBe(64);
    expect(nextLaunchTick(65, 1)).toBe(80);
    expect(nextLaunchTick(130, 2)).toBe(160);
  });
});

describe("PatternTrack scene cells", () => {
  const mk = () => new PatternTrack({ patterns: { A: { steps: steps([0]) }, B: { steps: steps([4]) } }, chain: [0] });

  it("a chain cell replaces the chain in place and counts from the scene start", () => {
    const t = mk();
    const shared = t.chain;
    for (let i = 0; i < 70; i++) t.tick(i, 0, 0.1);
    expect(t.applySceneCell({ chain: [1, 0] }, 70)).toBe(true);
    expect(shared).toEqual([1, 0]); // same array the UI holds
    expect(t.origin).toBe(70);
    // Tick 70 is local 0: first chain entry (B) from its top.
    const r = t.tick(70, 0, 0.1);
    expect(r.patternName).toBe("B");
    expect(r.position.cycleTick).toBe(0);
    expect(t.patternAt(70 + 16)).toBe("A");
  });

  it("silent stops new triggers but keeps the chain; hold leaves the track alone", () => {
    const t = mk();
    t.applySceneCell({ silent: true }, 0);
    expect(t.tick(0, 0, 0.1).slots[0].fires).toBe(false);
    expect(t.chain).toEqual([0]);
    expect(t.applySceneCell({ hold: true }, 16)).toBe(false);
    expect(t.silent).toBe(true);
    t.applySceneCell({ chain: [0] }, 16);
    expect(t.silent).toBe(false);
    expect(t.tick(16, 0, 0.1).slots[0].fires).toBe(true);
  });

  it("a hand-launched pattern un-silences; reset() returns origin to Play but keeps silence", () => {
    const t = mk();
    t.applySceneCell({ chain: [1] }, 32);
    t.reset();
    expect(t.origin).toBe(0);
    t.applySceneCell({ silent: true }, 0);
    t.reset();
    expect(t.silent).toBe(true);
    t.launch("A");
    expect(t.silent).toBe(false);
  });

  it("drops chain entries for patterns the track doesn't have", () => {
    const t = mk();
    expect(t.applySceneCell({ chain: [7] }, 0)).toBe(false);
    expect(t.chain).toEqual([0]);
    t.applySceneCell({ chain: [7, 1] }, 0);
    expect(t.chain).toEqual([1]);
  });
});

describe("SceneBank", () => {
  it("queues on the quantize boundary and reports the scene when due", () => {
    const bank = new SceneBank();
    const s = bank.add({ name: "Drop", cells: { 0: { chain: [1] } } });
    expect(bank.queue(s.id, null)).toBe("now"); // stopped
    expect(bank.queue(s.id, 10)).toBe("queued");
    expect(bank.pending).toEqual({ id: s.id, tick: 64 });
    expect(bank.due(63)).toBeNull();
    expect(bank.due(64)).toBe(s);
    expect(bank.currentId).toBe(s.id);
    expect(bank.pending).toBeNull();
    bank.queue(s.id, 10, { bars: 1 });
    expect(bank.pending.tick).toBe(16);
    bank.stop();
    expect(bank.pending).toBeNull();
  });

  it("normalizes cells: empty → hold, keeps snapshots", () => {
    expect(normalizeCell(null)).toEqual({ hold: true });
    expect(normalizeCell({ chain: [] })).toEqual({ hold: true });
    expect(normalizeCell({ silent: true, chain: [1], params: { cutoff: 1 } })).toEqual({ silent: true, params: { cutoff: 1 } });
    expect(cellKind(undefined)).toBe("hold");
  });

  it("setCell with a bare hold removes the cell; forgetTrack drops a track everywhere", () => {
    const bank = new SceneBank();
    const s = bank.add({ cells: { 1: { chain: [0] }, 2: { silent: true } } });
    bank.setCell(s.id, 1, { hold: true });
    expect(s.cells[1]).toBeUndefined();
    bank.forgetTrack(2);
    expect(s.cells).toEqual({});
  });

  it("round-trips through song JSON and remaps instance ids", () => {
    const bank = new SceneBank({ quantizeBars: 2 });
    bank.add({ name: "Intro", cells: { 5: { chain: [0, 1], params: { cutoff: 0.3 } }, 6: { silent: true } } });
    const json = JSON.parse(JSON.stringify(bank.toJSON()));
    expect(json).toEqual({ quantizeBars: 2, list: [{ name: "Intro", cells: { 5: { chain: [0, 1], params: { cutoff: 0.3 } }, 6: { silent: true } } }] });

    const loaded = new SceneBank();
    loaded.fromJSON(json, (id) => ({ 5: 0, 6: null })[id]);
    expect(loaded.quantizeBars).toBe(2);
    expect(loaded.scenes[0].cells).toEqual({ 0: { chain: [0, 1], params: { cutoff: 0.3 } } });
  });

  it("no scenes → toJSON null (old songs unchanged); missing JSON clears", () => {
    const bank = new SceneBank();
    expect(bank.toJSON()).toBeNull();
    bank.add({});
    bank.fromJSON(undefined);
    expect(bank.scenes).toEqual([]);
  });
});

describe("scene grid cell helpers", () => {
  it("labels and cycles hold → patterns → silent, keeping snapshots", () => {
    expect(cellLabel({ chain: [0, 1, 0] })).toBe("A B A");
    expect(cellLabel({ silent: true })).toBe("—");
    expect(cellLabel(undefined)).toBe("=");
    const names = ["A", "B"];
    let c = cycleCell(undefined, names);
    expect(c).toEqual({ chain: [0] });
    c = cycleCell({ ...c, params: { x: 1 } }, names);
    expect(c).toEqual({ chain: [1], params: { x: 1 } });
    c = cycleCell(c, names);
    expect(c).toEqual({ silent: true, params: { x: 1 } });
    c = cycleCell(c, names);
    expect(c).toEqual({ hold: true, params: { x: 1 } });
    expect(cycleCell({ hold: true }, names, -1)).toEqual({ silent: true });
    expect(cycleCell({ chain: [1, 0] }, names)).toEqual({ chain: [1] });
  });
});

describe("Controls capture / apply", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  const mkCtrl = () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Acid", color: "#8f0" });
    return { ctrl, synth };
  };

  it("captures the chain + sound (no volume) and resets tweaked params at launch", () => {
    const { ctrl, synth } = mkCtrl();
    ctrl.setVolume(0.4);
    const cell = ctrl.captureSceneCell();
    expect(cell.chain).toEqual([0]);
    expect(cell.params).toBeTruthy();
    expect("volume" in cell.params).toBe(false);
    expect(cell.fx?.compSourceId).toBeUndefined();

    const param = Object.keys(cell.params).find((k) => typeof cell.params[k] === "number" && ctrl._sliders?.[k]);
    const original = synth[param];
    synth[param] = original + 0.123; // a live tweak during the scene
    ctrl.setVolume(0.9); // a mixer move: not part of the scene
    ctrl.applySceneCell(cell, 0);
    expect(synth[param]).toBeCloseTo(original, 5);
    expect(ctrl.volume).toBeCloseTo(0.9, 5);
  });

  it("silent cells mark the panel and stop triggers; mute is left alone", () => {
    const { ctrl } = mkCtrl();
    const wasMuted = ctrl.muted;
    ctrl.applySceneCell({ silent: true }, 0);
    expect(ctrl.sceneSilent).toBe(true);
    expect(ctrl.hasAttribute("data-scene-silent")).toBe(true);
    expect(ctrl.muted).toBe(wasMuted);
    expect(ctrl.captureSceneCell().silent).toBe(true);
  });

  it("launching a cell that plays unmutes; silent and hold cells leave mute alone", () => {
    const { ctrl } = mkCtrl();
    ctrl.toggleMute();
    ctrl.applySceneCell({ silent: true }, 0);
    expect(ctrl.muted).toBe(true);
    ctrl.applySceneCell({ hold: true }, 0);
    expect(ctrl.muted).toBe(true);
    ctrl.applySceneCell({ chain: [0] }, 0);
    expect(ctrl.muted).toBe(false);
    expect(ctrl.sceneSilent).toBe(false);
    // An unmuted track stays unmuted on a silent cell (tails ring; triggers stop).
    ctrl.applySceneCell({ silent: true }, 16);
    expect(ctrl.muted).toBe(false);
    expect(ctrl.sceneSilent).toBe(true);
  });

  it("a muted track captures as silent (keeping its sound snapshot)", () => {
    const { ctrl } = mkCtrl();
    expect(ctrl.captureSceneCell().chain).toEqual([0]);
    ctrl.toggleMute();
    expect(ctrl.muted).toBe(true);
    const cell = ctrl.captureSceneCell();
    expect(cell.silent).toBe(true);
    expect(cell.chain).toBeUndefined();
    expect(cell.params).toBeTruthy();
  });
});

describe("playground scenes", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  const mkApp = async () => {
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await app._applyState(
      {
        songName: "Scenes",
        transport: { bpm: 120 },
        instruments: [
          { id: "kick", instanceId: 7, state: { patterns: { A: { steps: steps([0]) }, B: { steps: steps([4]) } }, chain: [0] } },
          { id: "hihat", instanceId: 9, state: {} },
        ],
      },
      { save: false },
    );
    return app;
  };

  it("captures, saves with instance ids, and reloads remapped", async () => {
    const app = await mkApp();
    const [kick, hat] = app._instruments;
    const scene = app.captureScene();
    expect(Object.keys(scene.cells).map(Number).sort()).toEqual([kick.instanceId, hat.instanceId].sort());
    expect(app._scenes.currentId).toBe(scene.id);

    const state = app._getState();
    expect(state.scenes.list).toHaveLength(1);
    await app._applyState(state, { save: false });
    const ids = app._instruments.map((e) => String(e.instanceId));
    expect(Object.keys(app._scenes.scenes[0].cells).sort()).toEqual(ids.sort());
  });

  it("launches immediately while stopped and on the quantize boundary while running", async () => {
    const app = await mkApp();
    const kick = app._instruments[0];
    const sceneB = app._scenes.add({ name: "B", cells: { [kick.instanceId]: { chain: [1] } } });
    const silent = app._scenes.add({ name: "Out", cells: { [kick.instanceId]: { silent: true } } });

    app.launchScene(sceneB.id); // stopped → now
    expect(kick.ctrl._seqPanel.chain).toEqual([1]);

    Object.defineProperty(app._clock, "running", { get: () => true, configurable: true });
    app._clock.rewind();
    for (let i = 0; i < 5; i++) app._clock.advance(i * 0.1);
    app.launchScene(silent.id);
    expect(app._scenes.pending.tick).toBe(64);
    for (let i = 5; i < 64; i++) app._clock.advance(i * 0.1);
    expect(kick.ctrl.sceneSilent).toBe(false);
    app._clock.advance(6.4);
    expect(kick.ctrl.sceneSilent).toBe(true);
    expect(app._scenes.currentId).toBe(silent.id);
  });

  it("removing a track drops its cells", async () => {
    const app = await mkApp();
    const hat = app._instruments[1];
    const scene = app.captureScene();
    app._removeInstrument(hat, hat.row, { recordUndo: false });
    expect(scene.cells[hat.instanceId]).toBeUndefined();
  });
});
