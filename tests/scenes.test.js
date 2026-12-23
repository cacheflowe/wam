import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import { PatternTrack } from "../src/web-audio/global/pattern-track.js";
import { SceneBank, DEFAULT_SCENE_BARS, nextLaunchTick, normalizeCell, cellKind } from "../src/web-audio/global/scene-bank.js";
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

  it("Mute and launchPattern bring a scene-silenced track back in", () => {
    const { ctrl } = mkCtrl();
    ctrl.applySceneCell({ silent: true }, 0);
    expect(ctrl.sceneSilent).toBe(true);
    expect(ctrl.hasAttribute("data-scene-silent")).toBe(true);

    // Strip Mute button clears sceneSilent instead of trapping the track muted + silent
    ctrl.querySelector(".wam-mute-btn").click();
    expect(ctrl.sceneSilent).toBe(false);
    expect(ctrl.muted).toBe(false);
    expect(ctrl.hasAttribute("data-scene-silent")).toBe(false);

    // toggleMute() also clears both sceneSilent and muted
    ctrl.toggleMute(); // mute
    ctrl.applySceneCell({ silent: true }, 16);
    expect(ctrl.sceneSilent).toBe(true);
    expect(ctrl.muted).toBe(true);
    ctrl.toggleMute();
    expect(ctrl.sceneSilent).toBe(false);
    expect(ctrl.muted).toBe(false);

    // Hand-launching a pattern clears data-scene-silent
    ctrl.applySceneCell({ silent: true }, 32);
    expect(ctrl.hasAttribute("data-scene-silent")).toBe(true);
    ctrl.launchPattern("A");
    expect(ctrl.sceneSilent).toBe(false);
    expect(ctrl.hasAttribute("data-scene-silent")).toBe(false);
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

  it("exitSceneMode returns to free jam and un-silences every track", async () => {
    const app = await mkApp();
    const kick = app._instruments[0];
    const silent = app._scenes.add({ name: "Out", cells: { [kick.instanceId]: { silent: true } } });
    app.launchScene(silent.id);
    expect(app._scenes.currentId).toBe(silent.id);
    expect(kick.ctrl.sceneSilent).toBe(true);

    app.exitSceneMode();
    expect(app._scenes.currentId).toBeNull();
    expect(app._scenes.pending).toBeNull();
    expect(app._scenes.song).toBeNull();
    expect(kick.ctrl.sceneSilent).toBe(false);
    expect(kick.ctrl.hasAttribute("data-scene-silent")).toBe(false);
  });

  it("updates Measure.Beat on transport and scene grid on every beat and resets on stop", async () => {
    const app = await mkApp();
    app.toggleScenes(true);
    const posEl = app._transportEl.querySelector(".wam-transport-pos");
    expect(posEl.textContent).toBe("1.1");

    app._clock.rewind();
    for (let i = 0; i <= 36; i++) app._clock.advance(i * 0.1); // tick 36 → bar 2, beat 1 (displayed 3.2)
    expect(posEl.textContent).toBe("3.2");
    expect(posEl.hasAttribute("data-playing")).toBe(true);
    expect(posEl.hasAttribute("data-downbeat")).toBe(false);
    expect(app._sceneGridEl.querySelector(".wam-scn-pos").textContent).toBe("3.2");

    for (let i = 37; i <= 48; i++) app._clock.advance(i * 0.1); // tick 48 → bar 3, beat 0 (displayed 4.1, downbeat)
    expect(app._transportEl.querySelector(".wam-transport-pos").hasAttribute("data-downbeat")).toBe(true);

    app._transportEl.stop();
    expect(posEl.textContent).toBe("1.1");
    expect(posEl.hasAttribute("data-playing")).toBe(false);
    expect(app._sceneGridEl.querySelector(".wam-scn-pos").textContent).toBe("1.1");
  });
});

describe("SceneBank undo snapshots + previous", () => {
  it("records before/after on edits and restores them", () => {
    const bank = new SceneBank();
    const log = [];
    bank.onRecord = (b, a) => log.push([b, a]);
    const s = bank.add({ cells: { 1: { chain: [0] } } });
    expect(log).toHaveLength(1);
    expect(log[0][0].list).toHaveLength(0);
    bank.rename(s.id, "Verse");
    bank.rename(s.id, "Verse"); // no-op: not recorded
    expect(log).toHaveLength(2);
    bank.restore(log[1][0]);
    expect(bank.get(s.id).name).toBe("Scene 1");
    bank.restore(log[0][0]);
    expect(bank.scenes).toHaveLength(0);
    expect(log).toHaveLength(2); // restore doesn't record
  });
  it("replaceCells is one edit", () => {
    const bank = new SceneBank();
    const s = bank.add({ cells: { 1: { chain: [0] }, 2: { silent: true } } });
    let n = 0;
    bank.onRecord = () => n++;
    bank.replaceCells(s.id, { 3: { chain: [1] } });
    expect(n).toBe(1);
    expect(Object.keys(bank.get(s.id).cells)).toEqual(["3"]);
  });
  it("tracks the previous scene", () => {
    const bank = new SceneBank();
    const a = bank.add();
    const b = bank.add();
    bank.launchNow(a.id);
    bank.launchNow(b.id);
    expect(bank.previousId).toBe(a.id);
  });
});

describe("SceneBank unified song mode", () => {
  const mk = () => {
    const bank = new SceneBank();
    const a = bank.add({ name: "A", bars: 2, cells: { 1: { chain: [0] } } });
    const b = bank.add({ name: "B", bars: 1, cells: { 1: { chain: [1] } } });
    return { bank, a, b };
  };

  it("edits scene bars/hold, duplicates/moves rows, computes totalBars, and fixes song.index", () => {
    const { bank, a, b } = mk();
    expect(bank.add({ name: "C" }).bars).toBe(DEFAULT_SCENE_BARS);
    bank.setSceneBars(b.id, 500);
    expect(b.bars).toBe(128);
    bank.setSceneBars(b.id, 1);

    const dup = bank.duplicate(a.id);
    expect(dup.name).toBe("A");
    expect(dup.cells).toEqual(a.cells);
    expect(bank.scenes.map((s) => s.id)).toEqual([a.id, dup.id, b.id, bank.scenes[3].id]);
    bank.moveTo(b.id, 0);
    expect(bank.scenes.map((s) => s.id)).toEqual([b.id, a.id, dup.id, bank.scenes[3].id]);
    expect(bank.totalBars).toBe(1 + 2 + 2 + DEFAULT_SCENE_BARS);

    // Track song.index when adding/removing before the playing row
    bank.armSong(null, 2); // playing dup
    bank.songTick(0);
    expect(bank.song.index).toBe(2);
    bank.add({ name: "Pre", bars: 1 }, 0);
    expect(bank.song.index).toBe(3);
    bank.remove(b.id);
    expect(bank.song.index).toBe(2);
    bank.remove(dup.id); // removing playing row disarms
    expect(bank.song).toBeNull();
  });

  it("plays scenes back to back by bar length, wraps when looping, stops when not", () => {
    const { bank, a, b } = mk();
    expect(bank.armSong(null)).toBe(true);
    expect(bank.songTick(0).id).toBe(a.id);
    expect(bank.songTick(1)).toBeNull();
    expect(bank.songBarsLeft(16)).toBe(1);
    expect(bank.songProgress(16)).toBe(0.5);
    expect(bank.songTick(32).id).toBe(b.id); // a = 2 bars = 32 ticks
    expect(bank.songTick(48).id).toBe(a.id); // wraps
    bank.setSongLoop(false);
    expect(bank.songTick(80).id).toBe(b.id);
    expect(bank.songTick(96)).toBeNull();
    expect(bank.song).toBeNull();
    expect(bank.currentId).toBe(b.id);
  });

  it("hold scenes wait until songNext advances on the quantize boundary (or Shift next bar)", () => {
    const { bank, a, b } = mk();
    bank.setSceneHold(a.id, true);
    expect(a.hold).toBe(true);
    bank.armSong(null);
    expect(bank.songTick(0).id).toBe(a.id);
    expect(bank.songHolding).toBe(true);
    expect(bank.songBarsLeft(16)).toBeNull();
    expect(bank.songProgress(16)).toBeNull();
    expect(bank.songTick(128)).toBeNull(); // still holding at bar 8

    // Next advances on quantize boundary (4 bars → next at 192)
    expect(bank.songNext(130)).toBe(true);
    expect(bank.songAdvancing).toBe(true);
    expect(bank.songBarsLeft(144)).toBe(3);
    expect(bank.songTick(160)).toBeNull();
    expect(bank.songTick(192).id).toBe(b.id);
    expect(bank.songHolding).toBe(false);
    expect(bank.songAdvancing).toBe(false);

    // Toggling hold off mid-scene schedules a clean end; Shift Next advances on next bar
    bank.setSceneHold(a.id, false);
    expect(a.hold).toBe(false);
    bank.armSong(null);
    bank.songTick(0);
    bank.setSceneHold(a.id, true);
    expect(bank.songHolding).toBe(true);
    bank.songNext(5, { bars: 1 });
    expect(bank.songTick(16).id).toBe(b.id);
  });

  it("starts on the next quantize boundary when armed while playing, from a chosen row", () => {
    const { bank, b } = mk();
    bank.armSong(5, 1);
    expect(bank.songTick(32)).toBeNull();
    expect(bank.songTick(64).id).toBe(b.id); // 4-bar quantize
    bank.armSong(65, 0, { bars: 1 }); // Shift/next-bar override
    expect(bank.songTick(80).name).toBe("A");
  });

  it("a hand launch takes over; Stop re-arms from the top", () => {
    const { bank, b } = mk();
    bank.armSong(null);
    bank.songTick(0);
    bank.queue(b.id, 3);
    bank.due(bank.pending.tick);
    expect(bank.song).toBeNull();
    bank.armSong(null);
    bank.songTick(0);
    bank.stop();
    expect(bank.song).toMatchObject({ index: -1, from: 0, startTick: 0, advancing: false });
  });

  it("ignoreHold plays hold scenes for their bars, also after Stop and a re-arm; Free mode forgets it", () => {
    const { bank, a } = mk();
    bank.setSceneHold(a.id, true);
    bank.armSong(null, 0, { ignoreHold: true });
    const bars = a.bars * 16;
    const check = () => {
      expect(bank.songTick(0).name).toBe("A");
      expect(bank.songHolding).toBe(false);
      expect(bank.songTick(bars - 1)).toBeNull();
      expect(bank.songTick(bars).name).toBe("B");
    };
    check();
    bank.stop();
    check();
    bank.armSong(null);
    check();
    bank.disarmSong();
    bank.armSong(null);
    bank.songTick(0);
    expect(bank.songHolding).toBe(true);
  });

  it("records live launches into cloned scene rows sized to held bars and is undoable", () => {
    const { bank, a, b } = mk();
    const log = [];
    bank.onRecord = (before, after) => log.push([before, after]);
    bank.launchNow(a.id);
    bank.startRecording(0);
    bank.launchNow(b.id, 64); // a ran 4 bars
    bank.launchNow(a.id, 80); // b ran 1 bar
    expect(bank.stopRecording(112)).toBe(3); // last a ran 2 bars
    expect(bank.scenes.map((s) => [s.name, s.bars])).toEqual([
      ["A", 4],
      ["B", 1],
      ["A", 2],
    ]);
    bank.restore(log.at(-1)[0]);
    expect(bank.scenes.map((s) => [s.name, s.bars])).toEqual([
      ["A", 2],
      ["B", 1],
    ]);
  });

  it("saves scene bars, hold, and songLoop as JSON without arrangement and reloads cleanly", () => {
    const { bank, a } = mk();
    bank.setSceneHold(a.id, true);
    bank.add({ name: "Default" }); // 4 bars, hold false (omitted from JSON)
    bank.setSongLoop(false);
    const json = JSON.parse(JSON.stringify(bank.toJSON()));
    expect(json.arrangement).toBeUndefined();
    expect(json.list[0].bars).toBe(2);
    expect(json.list[0].hold).toBe(true);
    expect(json.list[2].bars).toBeUndefined();
    expect(json.list[2].hold).toBeUndefined();
    expect(json.songLoop).toBe(false);
    const again = new SceneBank();
    again.fromJSON(json);
    expect(again.scenes.map((s) => [s.bars, s.hold])).toEqual([
      [2, true],
      [1, false],
      [DEFAULT_SCENE_BARS, false],
    ]);
    expect(again.songLoop).toBe(false);
  });
});

describe("scene grid unified Free / Song UI", () => {
  it("renders unified Free/Song controls, per-row bars/hold/duplicate, drag-reorder, progress, and clock meter", () => {
    const bank = new SceneBank();
    const a = bank.add({ name: "Verse", bars: 2, cells: { 10: { chain: [0] }, 20: { silent: true } } });
    const b = bank.add({ name: "Chorus", bars: 4, cells: { 10: { chain: [1] } } });
    const song = { start: vi.fn(), stop: vi.fn(), next: vi.fn(), record: vi.fn() };
    const tracks = [
      { id: 10, title: "Bass", color: "#38c996", patternNames: ["A", "B"] },
      { id: 20, title: "Lead", color: "#4da3ff", patternNames: ["A", "B"] },
    ];
    const el = document.createElement("wam-scene-grid");
    document.body.appendChild(el);
    el.configure({ bank, getTracks: () => tracks, launch: () => {}, capture: () => {}, captureTrack: () => null, song });
    el.render();

    expect(el.querySelector(".wam-scn-title").textContent).toContain("6 bars");
    const segBtns = [...el.querySelectorAll(".wam-seg button")];
    expect(segBtns.map((btn) => btn.textContent.trim())).toEqual(["Free", "Song"]);
    expect(segBtns[0].hasAttribute("data-active")).toBe(true);
    expect(el.querySelector(".wam-arr-next")).toBeNull();

    // Per-scene bar selector, Hold (∞), and Duplicate (⧉)
    const barSel = el.querySelector(".wam-scn-bars");
    barSel.value = "8";
    barSel.dispatchEvent(new Event("change"));
    expect(a.bars).toBe(8);
    el.render();
    expect(el.querySelector(".wam-scn-title").textContent).toContain("12 bars");

    el.querySelector("tbody tr .wam-scn-hold").click();
    expect(a.hold).toBe(true);
    const dupBtn = [...el.querySelectorAll("tbody tr .wam-scn-tools button")].find((btn) =>
      btn.title.includes("Duplicate scene row"),
    );
    dupBtn.click();
    el.render();
    expect(bank.scenes).toHaveLength(3);
    expect(bank.scenes[1].name).toBe("Verse");

    // Drag row 2 before row 0
    const rows = el.querySelectorAll("tbody tr");
    rows[2].dispatchEvent(new Event("dragstart"));
    rows[0].dispatchEvent(new Event("drop"));
    el.render();
    expect(bank.scenes.map((s) => s.id)).toEqual([b.id, a.id, bank.scenes[2].id]);

    // Mobile edit toggle (✎)
    const editBtn = el.querySelector(".wam-scn-edit-toggle");
    expect(el.hasAttribute("data-editing")).toBe(false);
    editBtn.click();
    expect(el.hasAttribute("data-editing")).toBe(true);

    // Free Jam exit button shows only when active in scene/song mode or a track is sceneSilent
    expect(el.querySelector(".wam-scn-exit")).toBeNull();
    const onExit = vi.fn();
    el.configure({ bank, getTracks: () => tracks, launch: () => {}, capture: () => {}, captureTrack: () => null, exit: onExit, song });
    bank.launchNow(a.id);
    el.render();
    const exitBtn = el.querySelector(".wam-scn-exit");
    expect(exitBtn).toBeTruthy();
    exitBtn.click();
    expect(onExit).toHaveBeenCalled();
    bank.exit();
    el.render();
    expect(el.querySelector(".wam-scn-exit")).toBeNull();

    // Clicking Song calls song.start(0); active Song mode exposes Next, Loop, progress, and HOLD state
    [...el.querySelectorAll(".wam-seg button")].find((btn) => btn.textContent.trim() === "Song").click();
    expect(song.start).toHaveBeenCalledWith(0);

    bank.armSong(null);
    bank.songTick(0);
    el.render();
    expect(el.querySelector(".wam-arr-next")).toBeTruthy();
    el.setStatus({ songLeft: 2, songProgress: 0.5, songHolding: false, songAdvancing: false });
    expect(el.querySelector("tr[data-playing] [data-song-left]").textContent).toBe("2b");
    expect(el.querySelector("tr[data-playing] .wam-scn-prog").style.width).toBe("50%");

    el.setStatus({ songLeft: null, songProgress: null, songHolding: true, songAdvancing: false });
    expect(el.querySelector("tr[data-playing] [data-song-left]").textContent).toBe("HOLD");
    expect(el.querySelector(".wam-arr-next").hasAttribute("data-holding")).toBe(true);
    el.querySelector(".wam-arr-next").click();
    expect(song.next).toHaveBeenCalled();

    [...el.querySelectorAll(".wam-seg button")].find((btn) => btn.textContent.trim() === "Free").click();
    expect(song.stop).toHaveBeenCalled();

    // Live Measure.Beat + quantize phrase pips
    el.setClock({ bar: 2, beat: 3 }); // 4-bar quantize → bar index 2 of 4 (3rd pip active)
    expect(el.querySelector(".wam-scn-pos").textContent).toBe("3.4");
    const pips4 = [...el.querySelectorAll(".wam-scn-pip")];
    expect(pips4).toHaveLength(4);
    expect(pips4[0].hasAttribute("data-past")).toBe(true);
    expect(pips4[1].hasAttribute("data-past")).toBe(true);
    expect(pips4[2].hasAttribute("data-now")).toBe(true);
    expect(pips4[2].hasAttribute("data-last")).toBe(false);
    expect(el.querySelector(".wam-scn-meter").hasAttribute("data-imminent")).toBe(false);

    // Final bar of phrase with a queued scene → [data-last] + [data-imminent]
    bank.queue(a.id, 49);
    el.render();
    el.setClock({ bar: 3, beat: 0 });
    expect(el.querySelectorAll(".wam-scn-pip")[3].hasAttribute("data-last")).toBe(true);
    expect(el.querySelector(".wam-scn-meter").hasAttribute("data-imminent")).toBe(true);

    // 1-bar quantize shows 4 beat pips
    bank.setQuantize(1);
    el.render();
    el.setClock({ bar: 4, beat: 3 });
    expect(el.querySelectorAll(".wam-scn-pip")[3].hasAttribute("data-last")).toBe(true);

    el.setClock(null);
    expect(el.querySelector(".wam-scn-pos").textContent).toBe("1.1");
    expect(el.querySelector(".wam-scn-meter").hasAttribute("data-playing")).toBe(false);

    // WAM UI kit classes, labeled controls, tooltips, and single symbol legend
    const headBtns = [...el.querySelectorAll(".wam-scn-head button")];
    expect(headBtns.length).toBeGreaterThan(4);
    expect(headBtns.every((btn) => btn.classList.contains("wam-btn"))).toBe(true);
    expect(headBtns.every((btn) => btn.hasAttribute("data-tooltip"))).toBe(true);
    expect([...el.querySelectorAll("select")].every((sel) => sel.classList.contains("wam-select"))).toBe(true);
    expect(el.querySelector(".wam-scn-title").hasAttribute("data-tooltip")).toBe(true);
    expect(el.querySelectorAll(".wam-scn-help")).toHaveLength(1);

    document.body.removeChild(el);
  });
});

