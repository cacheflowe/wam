import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { StoreKeys } from "../src/web-audio/global/store-keys.js";
import { VisualBus } from "../src/visuals/engine/visual-bus.js";
import { VisualSyncAdapter, VISUALS_SYNC_KEY } from "../src/visuals/engine/sync-adapter.js";
import { AppStoreBroadcast } from "../src/site/app-store-broadcast.js";
import { MockPerformanceSimulator } from "../src/visuals/engine/mock-simulator.js";
import { createInstrumentDoodad } from "../src/visuals/hud/instrument-doodads.js";
import { computeGridTemplate, LAYOUT_PRESETS } from "../src/visuals/hud/hud-layout.js";
import "../src/app/hud-visuals.js";
import "../src/app/playground.js";

function makeMockChannelHub() {
  const peers = new Map();
  return (name) => {
    if (!peers.has(name)) peers.set(name, new Set());
    const listeners = new Set();
    const port = {
      addEventListener(type, fn) {
        if (type === "message") listeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === "message") listeners.delete(fn);
      },
      postMessage(raw) {
        for (const other of peers.get(name)) {
          if (other === port) continue;
          for (const fn of other._listeners) fn({ data: raw });
        }
      },
      close() {
        peers.get(name)?.delete(port);
        listeners.clear();
      },
      _listeners: listeners,
    };
    peers.get(name).add(port);
    return port;
  };
}

describe("HTML Data HUD Visuals & Param Stream (#hud-visuals)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    delete globalThis._syncRole;
  });

  it("tracks live parameter values & normalized sweeps in VisualBus and VisualSyncAdapter", () => {
    const bus = new VisualBus();
    const sync = new VisualSyncAdapter(bus, { search: "" });
    bus.setInstruments([{ slot: 4, id: 104, instrument: "acid", name: "Acid", color: "#8f0" }]);

    sync.recordEvent(
      StoreKeys.PARAM_CHANGE,
      { id: 104, slot: 4, instrument: "acid", param: "cutoff", value: 320, normalized: 0.35 },
      "ws",
    );

    const env = bus.getSignalForSlot(104);
    expect(env.params.cutoff).toBe(320);
    expect(env.paramNorm.cutoff).toBeCloseTo(0.35, 3);
    expect(sync.messages[0].key).toBe(StoreKeys.PARAM_CHANGE);
    expect(sync.messages[0].summary).toContain("acid cutoff=320");
    sync.dispose();
  });

  it("MockPerformanceSimulator emits Acid filter sweeps on tick", () => {
    const bus = new VisualBus();
    let tickFn = null;
    const sim = new MockPerformanceSimulator(bus, null, {
      setTimer: (fn) => {
        tickFn = fn;
        return 1;
      },
      clearTimer: () => {
        tickFn = null;
      },
    });
    sim.start();
    const first = bus.getSignalForSlot(104).params.cutoff;
    expect(typeof first).toBe("number");
    for (let i = 0; i < 8; i++) tickFn();
    const later = bus.getSignalForSlot(104).params.cutoff;
    expect(later).not.toBe(first);
    sim.dispose();
  });

  it("Acid duck doodad quacks on triggers and crouches lower as filter cutoff drops", () => {
    const duck = createInstrumentDoodad("acid", "#8f0");
    expect(duck.kind).toBe("duck");

    const legs = duck.el.querySelector("[data-duck-legs]");
    const body = duck.el.querySelector("[data-duck-body]");
    const beakTop = duck.el.querySelector("[data-duck-beak-top]");
    const beakBot = duck.el.querySelector("[data-duck-beak-bot]");
    expect(legs && body && beakTop && beakBot).toBeTruthy();

    // High cutoff, idle -> tall upright stance, closed beak
    duck.update({ energy: 0, accentEnergy: 0, paramNorm: { cutoff: 0.9 } }, { beatPhase: 0 }, 1, 0);
    const highStance = Number(duck.el.dataset.stance);
    const idleQuack = Number(duck.el.dataset.quack);
    const highLegsTf = legs.getAttribute("transform");

    // Low cutoff + accented trigger -> crouched stance + open quacking beak
    duck.update({ energy: 1.0, accentEnergy: 0.9, paramNorm: { cutoff: 0.1 } }, { beatPhase: 0.25 }, 1, 0.2);
    const lowStance = Number(duck.el.dataset.stance);
    const hotQuack = Number(duck.el.dataset.quack);
    const lowLegsTf = legs.getAttribute("transform");

    expect(lowStance).toBeLessThan(highStance);
    expect(hotQuack).toBeGreaterThan(idleQuack);
    expect(lowLegsTf).not.toBe(highLegsTf);
    expect(beakTop.getAttribute("transform")).toContain("rotate(-");
    expect(beakBot.getAttribute("transform")).toContain("rotate(");
  });

  it("computeGridTemplate generates distinct architectural subdivisions across presets", () => {
    const seenNames = new Set();
    const seenCols = new Set();
    for (let i = 0; i < LAYOUT_PRESETS.length; i++) {
      const tpl = computeGridTemplate(6, i, 0.25, 0.4);
      seenNames.add(tpl.name);
      seenCols.add(tpl.columns);
      expect(tpl.spans).toHaveLength(6);
    }
    expect(seenNames.size).toBe(LAYOUT_PRESETS.length);
    expect(seenCols.size).toBeGreaterThan(2);
  });

  it("computeGridTemplate keeps single-column/single-row grids at 1fr and track sums >= 1fr across all presets and phases", () => {
    const phases = [0, 0.25, 0.5, 0.75];
    const energies = [0, 1];
    for (let count = 1; count <= 8; count++) {
      for (let preset = 0; preset < LAYOUT_PRESETS.length; preset++) {
        for (const phase of phases) {
          for (const energy of energies) {
            const tpl = computeGridTemplate(count, preset, phase, energy);
            const colTracks = tpl.columns.split(" ").map((s) => parseFloat(s));
            const rowTracks = tpl.rows.split(" ").map((s) => parseFloat(s));
            if (tpl.colCount === 1) expect(tpl.columns).toBe("1fr");
            if (tpl.rowCount === 1) expect(tpl.rows).toBe("1fr");
            const colSum = colTracks.reduce((a, b) => a + b, 0);
            const rowSum = rowTracks.reduce((a, b) => a + b, 0);
            expect(colSum).toBeGreaterThanOrEqual(tpl.colCount - 0.01);
            expect(rowSum).toBeGreaterThanOrEqual(tpl.rowCount - 0.01);
          }
        }
      }
    }
  });

  it("<hud-visuals-app> renders per-instrument HUD tiles, bounded stream logs, layout morphing, blend toggle, and cleans up", () => {
    const hud = document.createElement("hud-visuals-app");
    hud.autoSim = false;
    document.body.appendChild(hud);

    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 10, instrument: "kick", name: "Kick", color: "#f44" },
      { slot: 2, id: 20, instrument: "acid", name: "Acid", color: "#8f0" },
    ]);

    const tiles = hud.querySelectorAll(".hud-tile");
    expect(tiles.length).toBe(2);
    expect(tiles[1].querySelector(".hud-doodad-duck")).toBeTruthy();

    for (let i = 0; i < 45; i++) {
      hud.pushStreamEvent(StoreKeys.TRIGGER, {
        id: 20,
        slot: 2,
        instrument: "acid",
        note: 36 + (i % 5),
        velocity: 0.9,
        accent: i % 3 === 0,
        step: i % 16,
        bar: 0,
      });
    }
    hud.pushStreamEvent(StoreKeys.PARAM_CHANGE, {
      id: 20,
      slot: 2,
      instrument: "acid",
      param: "cutoff",
      value: 280,
      normalized: 0.2,
    });
    hud.tickFrame(1, performance.now());

    // Rolling stream fills tall tiles without squishing rows (flex: 0 0 auto; capped at 40 entries)
    expect(tiles[1].querySelectorAll(".hud-stream-line").length).toBe(40);
    const hudCss = document.getElementById("wam-hud-visuals-css")?.textContent || "";
    expect(hudCss).toMatch(/\.hud-stream-line\s*\{[^}]*flex:\s*0\s+0\s+auto/);
    expect(hudCss).toMatch(/\.hud-glog-row\s*\{[^}]*flex:\s*0\s+0\s+auto/);
    expect(tiles[1].querySelector(".hud-doodad-duck").dataset.stance).toBe("0.200");

    // Layout snapping & blend toggle work cleanly inside shared <wam-visual-hud> HUD tab
    expect(hud.querySelector(".hud-topbar")).toBeNull();
    expect(hud.querySelector("[data-hud-palette]").value).toBe("chroma");
    expect(hud.querySelector("[data-hud-morph]").value).toBe("2bar");

    const beforeTag = hud.querySelector(".hud-layout-tag").textContent;
    hud.querySelector("[data-hud-snap]").click();
    expect(hud.querySelector(".hud-layout-tag").textContent).not.toBe(beforeTag);

    const blendBtn = hud.querySelector("[data-hud-blend]");
    const blendLayer = hud.querySelector(".hud-blend-layer");
    expect(blendLayer.hidden).toBe(true);
    blendBtn.click();
    expect(blendLayer.hidden).toBe(false);
    blendBtn.click();
    expect(blendLayer.hidden).toBe(true);

    // Palette switch updates variables
    const palSelect = hud.querySelector("[data-hud-palette]");
    palSelect.value = "phosphor";
    palSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hud.style.getPropertyValue("--hud-bg")).toBe("#09110d");

    hud.remove();
    expect(hud._rafId).toBeNull();
  });

  it("<playground-app> replaces legacy <wam-visualizer> with toolbar links to #visuals-app and #hud-visuals-app", () => {
    const pg = document.createElement("playground-app");
    document.body.appendChild(pg);
    expect(pg.querySelector("wam-visualizer")).toBeNull();
    expect(pg.querySelector('[data-drawer-launcher="viz"]')).toBeNull();
    const recordBtn = pg.querySelector('.wam-topbar-tools [data-drawer-launcher="record"]');
    const viz3dLink = pg.querySelector('.wam-topbar-tools a.wam-launcher[href="#visuals-app"][target="_blank"]');
    const hudLink = pg.querySelector('.wam-topbar-tools a.wam-launcher[href="#hud-visuals-app"][target="_blank"]');
    expect(viz3dLink).toBeTruthy();
    expect(hudLink).toBeTruthy();
    expect(recordBtn?.closest("[data-tool-group]")?.dataset.toolGroup).toBe("song");
    expect(viz3dLink?.parentElement?.dataset.toolGroup).toBe("open");
    expect(viz3dLink?.nextElementSibling).toBe(hudLink);
    pg.remove();
  });

  it("paces morph presets on 2bar intervals by default and keeps continuous box sizing slow across rapid beats", () => {
    const hud = document.createElement("hud-visuals-app");
    hud.autoSim = false;
    document.body.appendChild(hud);
    expect(hud.querySelector("[data-hud-morph]").value).toBe("2bar");

    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick" },
      { slot: 2, id: 2, instrument: "snare", name: "Snare" },
      { slot: 3, id: 3, instrument: "hihat", name: "Hat" },
      { slot: 4, id: 4, instrument: "acid", name: "Acid" },
    ]);

    const t0 = performance.now();
    hud.pushStreamEvent(StoreKeys.TRANSPORT_BEAT, { step: 0, beat: 0, bar: 0, downbeat: true, bpm: 140 });
    hud.tickFrame(0.016, t0);
    const colsA = hud._grid.style.gridTemplateColumns.split(" ").map((s) => parseFloat(s));

    // Rapid beat phase / trigger burst one frame later only nudges tracks subtly
    hud.bus.clock.beatPhase = 0.75;
    hud.bus.pulses.any = 1;
    hud.tickFrame(0.016, t0 + 16);
    const colsB = hud._grid.style.gridTemplateColumns.split(" ").map((s) => parseFloat(s));
    const maxDelta = Math.max(...colsA.map((v, i) => Math.abs(v - colsB[i])));
    expect(maxDelta).toBeLessThan(0.03);

    // Morph preset jumps cleanly every 2 bars (bar 0 -> bar 1 stays ASYM-LEFT, bar 2 switches)
    expect(hud.querySelector(".hud-layout-tag").textContent).toBe(`[${LAYOUT_PRESETS[0]}]`);
    hud.pushStreamEvent(StoreKeys.TRANSPORT_BEAT, { step: 0, beat: 0, bar: 1, downbeat: true, bpm: 140 });
    hud.tickFrame(0.016, t0 + 500);
    expect(hud.querySelector(".hud-layout-tag").textContent).toBe(`[${LAYOUT_PRESETS[0]}]`);

    hud.pushStreamEvent(StoreKeys.TRANSPORT_BEAT, { step: 0, beat: 0, bar: 2, downbeat: true, bpm: 140 });
    hud.tickFrame(0.016, t0 + 1000);
    expect(hud.querySelector(".hud-layout-tag").textContent).toBe(`[${LAYOUT_PRESETS[1]}]`);

    hud.remove();
  });

  it("replaces stale SIM tiles with live BroadcastChannel triggers even before instruments.list and persists sync panel selection", () => {
    const hub = makeMockChannelHub();
    const hud = document.createElement("hud-visuals-app");
    hud.sync = new VisualSyncAdapter(hud.bus, { search: "", createChannel: hub });
    hud.sim = new MockPerformanceSimulator(hud.bus, hud.sync, { setTimer: () => 1, clearTimer: () => {} });
    document.body.appendChild(hud);

    // Sim starts automatically with default slots (101..106)
    expect(hud.sim.running).toBe(true);
    expect(hud.querySelector('.hud-tile[data-slot-key="101"]')).toBeTruthy();

    // Shared <wam-visual-hud> starts collapsed to floating status pill; click pill to open <aside>
    const vhud = hud.querySelector("wam-visual-hud");
    expect(vhud).toBeTruthy();
    expect(vhud.visible).toBe(false);
    expect(vhud.querySelector("[data-vhud-panel]").hidden).toBe(true);
    vhud.querySelector("[data-vhud-pill]").click();
    expect(vhud.visible).toBe(true);
    expect(vhud.querySelector("[data-vhud-panel]").hidden).toBe(false);
    expect(vhud.querySelector('[data-vhud-tab="hud"]')).toBeTruthy();
    expect(vhud.querySelector('[data-vhud-tab="sim"]')).toBeTruthy();

    const transportSel = hud.querySelector("wam-visual-sync-panel [data-sync-transport]");
    transportSel.value = "broadcast";
    transportSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(JSON.parse(localStorage.getItem(VISUALS_SYNC_KEY)).transport).toBe("broadcast");
    expect(hud.sync.status).toBe("connected");
    expect(vhud.querySelector("[data-vhud-pill-status]").textContent).toBe("BC");

    // Host tab emits transport.playing + trigger (without a prior instruments.list)
    const hostStore = new AppStoreBroadcast("wam", "pg_host", { createChannel: hub, setGlobal: false });
    hostStore.set(StoreKeys.TRANSPORT_PLAYING, true, true, null, true);
    hostStore.set(
      StoreKeys.TRIGGER,
      { id: 0, slot: 1, instrument: "acid", name: "Acid", color: "#8f0", note: 36, velocity: 1, accent: true, step: 0, bar: 0 },
      true,
      null,
      true,
    );

    expect(hud.sim.running).toBe(false);
    expect(hud.bus.clock.playing).toBe(true);
    // Stale SIM tiles (101) cleared and replaced by live Acid tile (0)
    expect(hud.querySelector('.hud-tile[data-slot-key="101"]')).toBeNull();
    const liveTile = hud.querySelector('.hud-tile[data-slot-key="0"]');
    expect(liveTile).toBeTruthy();
    expect(liveTile.querySelectorAll(".hud-stream-line").length).toBe(1);

    hud.tickFrame(0.016, performance.now());
    expect(liveTile.dataset.hit).toBe("true");
    expect(liveTile.querySelector(".hud-doodad-duck")).toBeTruthy();
    expect(hud.querySelectorAll("wam-visual-sync-panel .wvsp-msg").length).toBeGreaterThanOrEqual(2);

    hostStore.dispose();
    hud.remove();
  });

  it("latches each instrument's active sequencer step until its next trigger while tracking the playhead", () => {
    const hud = document.createElement("hud-visuals-app");
    hud.autoSim = false;
    document.body.appendChild(hud);

    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 7, instrument: "kick", name: "Kick", color: "#f44" },
    ]);
    const steps = hud.querySelectorAll('.hud-tile[data-slot-key="7"] .hud-step-cell');
    expect(steps).toHaveLength(16);
    expect(steps[0].textContent).toBe("01");
    expect(steps[0].dataset.beatStart).toBe("true");
    expect([...steps].some((s) => s.dataset.active === "true")).toBe(false);

    // Hit on step 2 latches step 2 with pulse=true while envelope is hot
    hud.pushStreamEvent(StoreKeys.TRANSPORT_BEAT, { step: 2, beat: 0, bar: 0, bpm: 128 });
    hud.pushStreamEvent(StoreKeys.TRIGGER, { id: 7, slot: 1, instrument: "kick", velocity: 1, step: 2, bar: 0 });
    hud.tickFrame(0.016, performance.now());
    expect(steps[2].dataset.active).toBe("true");
    expect(steps[2].dataset.pulse).toBe("true");
    expect(steps[2].dataset.playhead).toBe("true");

    // Advance playhead to step 5 and let envelope decay (bus.tick clamps dt <= 0.1s per frame) -> step 2 stays latched active!
    hud.pushStreamEvent(StoreKeys.TRANSPORT_BEAT, { step: 5, beat: 1, bar: 0, bpm: 128 });
    hud.tickFrame(0.1, performance.now() + 200);
    hud.tickFrame(0.1, performance.now() + 300);
    expect(steps[2].dataset.active).toBe("true");
    expect(steps[2].dataset.pulse).toBe("false");
    expect(steps[5].dataset.playhead).toBe("true");
    expect(steps[5].dataset.active).toBe("false");

    // Next trigger on step 6 transfers the active latch cleanly
    hud.pushStreamEvent(StoreKeys.TRANSPORT_BEAT, { step: 6, beat: 1, bar: 0, bpm: 128 });
    hud.pushStreamEvent(StoreKeys.TRIGGER, { id: 7, slot: 1, instrument: "kick", velocity: 0.9, step: 6, bar: 0 });
    hud.tickFrame(0.016, performance.now() + 550);
    expect(steps[2].dataset.active).toBe("false");
    expect(steps[6].dataset.active).toBe("true");
    expect(steps[6].dataset.pulse).toBe("true");

    hud.remove();
  });

  it("hides muted, solo-suppressed, and empty-pattern tracks so 1-2 active instruments fill the viewport with container-query styling", () => {
    const hud = document.createElement("hud-visuals-app");
    hud.autoSim = false;
    document.body.appendChild(hud);

    // Container query rules are injected for .hud-tile
    const styleText = Array.from(document.querySelectorAll("style"))
      .map((s) => s.textContent)
      .join("\n");
    expect(styleText).toContain("container-type: size");
    expect(styleText).toContain("@container hud-tile");

    // 4 instruments: only slot 1 (Kick) is audible + hasPattern; Acid muted, Snare empty, Hat solo-suppressed
    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", audible: true, hasPattern: true, active: true },
      { slot: 2, id: 2, instrument: "acid", name: "Acid", audible: false, hasPattern: true, active: false },
      { slot: 3, id: 3, instrument: "snare", name: "Snare", audible: true, hasPattern: false, active: false },
      { slot: 4, id: 4, instrument: "hihat", name: "Hat", audible: false, hasPattern: true, active: false },
    ]);

    expect(hud.querySelectorAll(".hud-tile")).toHaveLength(1);
    expect(hud.querySelector('.hud-tile[data-slot-key="1"]')).toBeTruthy();
    expect(hud._grid.style.gridTemplateColumns.split(" ")).toHaveLength(1);

    // Waking an audible empty-pattern instrument via manual trigger brings it onto the grid -> 2-up layout
    hud.sync.recordEvent(StoreKeys.TRIGGER, { id: 3, slot: 3, instrument: "snare", velocity: 0.9, step: 4 }, "bc");
    expect(hud.querySelectorAll(".hud-tile")).toHaveLength(2);
    expect(hud._grid.style.gridTemplateColumns.split(" ")).toHaveLength(2);

    // When all instruments are muted/empty -> STANDBY message instead of empty blank grid
    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", audible: false, hasPattern: true, active: false },
      { slot: 2, id: 2, instrument: "acid", name: "Acid", audible: true, hasPattern: false, active: false },
    ]);
    expect(hud.querySelectorAll('.hud-tile[data-slot-key]')).toHaveLength(0);
    expect(hud._grid.textContent).toContain("ALL TRACKS MUTED OR EMPTY");

    // Toggling Hide Muted / Empty OFF reveals all 2 tracks
    hud.querySelector("[data-hud-hide-inactive]").click();
    expect(hud.querySelectorAll('.hud-tile[data-slot-key]')).toHaveLength(2);

    hud.remove();
  });

  it("<playground-app> publishes audible, hasPattern, and active flags on instruments.list across pattern, mute, and solo changes", async () => {
    const published = [];
    const prevStore = window._store;
    globalThis._syncRole = "host";
    window._store = {
      set(k, v) {
        if (k === StoreKeys.INSTRUMENTS_LIST) published.push(v);
      },
      get() { return null; },
      addListener() {},
      removeListener() {},
    };
    const pg = document.createElement("playground-app");
    document.body.appendChild(pg);

    await pg._applyState(
      { instruments: [{ id: "kick", state: {} }, { id: "snare", state: {} }] },
      { save: false },
    );
    const kickEntry = pg._instruments[0];
    const snareEntry = pg._instruments[1];

    // Clear kick pattern so it has 0 active steps; keep snare active on step 0
    kickEntry.ctrl._seqPanel.clearActivePattern();
    snareEntry.ctrl._seqPanel.seq.updateStep(0, { active: true });
    pg._publishInstrumentList(true);
    let snap = published.at(-1);
    expect(snap[0]).toMatchObject({ instrument: "kick", audible: true, hasPattern: false, active: false });
    expect(snap[1]).toMatchObject({ instrument: "snare", audible: true, hasPattern: true, active: true });

    // Adding a step on kick marks it active; soloing kick marks snare inaudible & inactive
    kickEntry.ctrl._seqPanel.seq.updateStep(0, { active: true });
    kickEntry.ctrl.setSoloed(true);
    pg._publishInstrumentList(true);
    snap = published.at(-1);
    expect(snap[0]).toMatchObject({ instrument: "kick", audible: true, hasPattern: true, active: true });
    expect(snap[1]).toMatchObject({ instrument: "snare", audible: false, hasPattern: true, active: false });

    // Un-solo kick and mute kick -> kick inactive, snare active
    kickEntry.ctrl.setSoloed(false);
    kickEntry.ctrl.toggleMute();
    pg._publishInstrumentList(true);
    snap = published.at(-1);
    expect(snap[0]).toMatchObject({ instrument: "kick", audible: false, hasPattern: true, active: false });
    expect(snap[1]).toMatchObject({ instrument: "snare", audible: true, hasPattern: true, active: true });

    pg.remove();
    if (prevStore !== undefined) window._store = prevStore;
    else delete window._store;
  });

  it("fills trailing grid voids with a Global Sync Stream Log tile mirroring sync messages across odd counts and modes", () => {
    const hud = document.createElement("hud-visuals-app");
    hud.autoSim = false;
    document.body.appendChild(hud);

    // 3 active instruments on ASYM-LEFT -> 2x2 grid -> 4th cell filled by Global Sync Stream Log tile
    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", active: true, audible: true, hasPattern: true },
      { slot: 2, id: 2, instrument: "snare", name: "Snare", active: true, audible: true, hasPattern: true },
      { slot: 3, id: 3, instrument: "hihat", name: "Hat", active: true, audible: true, hasPattern: true },
    ]);
    let streamTile = hud.querySelector("[data-hud-stream-tile]");
    expect(streamTile).toBeTruthy();
    expect(hud._grid.style.gridTemplateColumns.split(" ")).toHaveLength(2);
    expect(streamTile.style.gridColumn).toBe("");

    // Incoming sync messages mirror into .hud-glog-row entries + header packet counter
    hud.sync.recordEvent(StoreKeys.TRIGGER, { id: 1, slot: 1, instrument: "kick", velocity: 0.95, step: 0 }, "bc");
    hud.sync.recordEvent(StoreKeys.TRANSPORT_BEAT, { step: 4, beat: 1, bar: 0, bpm: 130 }, "bc");
    expect(streamTile.querySelectorAll(".hud-glog-row").length).toBeGreaterThanOrEqual(2);
    expect(streamTile.textContent).toContain("trigger");
    expect(streamTile.textContent).toContain("transport.beat");

    // 4 active instruments on ASYM-LEFT -> 3x2 grid -> 2 empty cells -> Stream tile spans 2 columns
    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", active: true, audible: true, hasPattern: true },
      { slot: 2, id: 2, instrument: "snare", name: "Snare", active: true, audible: true, hasPattern: true },
      { slot: 3, id: 3, instrument: "hihat", name: "Hat", active: true, audible: true, hasPattern: true },
      { slot: 4, id: 4, instrument: "acid", name: "Acid", active: true, audible: true, hasPattern: true },
    ]);
    streamTile = hud.querySelector("[data-hud-stream-tile]");
    expect(streamTile).toBeTruthy();
    expect(streamTile.style.gridColumn).toBe("span 2");

    // 2 active instruments on ASYM-LEFT -> zero voids in AUTO mode -> Stream tile hides; ALWAYS mode forces it visible
    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", active: true, audible: true, hasPattern: true },
      { slot: 2, id: 2, instrument: "snare", name: "Snare", active: true, audible: true, hasPattern: true },
    ]);
    expect(hud.querySelector("[data-hud-stream-tile]")).toBeNull();

    const modeSelect = hud.querySelector("[data-hud-stream-mode]");
    modeSelect.value = "always";
    modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hud.querySelector("[data-hud-stream-tile]")).toBeTruthy();

    modeSelect.value = "off";
    modeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(hud.querySelector("[data-hud-stream-tile]")).toBeNull();

    // 3 instruments on ASYM-LEFT with streamTileMode = "off" -> 3rd tile expands (span 2) to eliminate trailing void
    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", active: true, audible: true, hasPattern: true },
      { slot: 2, id: 2, instrument: "snare", name: "Snare", active: true, audible: true, hasPattern: true },
      { slot: 3, id: 3, instrument: "hihat", name: "Hat", active: true, audible: true, hasPattern: true },
    ]);
    expect(hud.querySelector('.hud-tile[data-slot-key="3"]').style.gridColumn).toBe("span 2");

    hud.remove();
  });

  it("favors wide single-row columns on short/wide strips across all presets and compacts tall stats when embedded short", () => {
    for (let preset = 0; preset < LAYOUT_PRESETS.length; preset++) {
      const wide6 = computeGridTemplate(6, preset, 0.25, 0.5, { aspect: 6 });
      expect(wide6.colCount).toBe(6);
      expect(wide6.rowCount).toBe(1);
      expect(wide6.rows).toBe("1fr");

      const wide2 = computeGridTemplate(2, preset, 0.25, 0.5, { aspect: 4 });
      expect(wide2.colCount).toBe(2);
      expect(wide2.rowCount).toBe(1);
    }

    const narrow4 = computeGridTemplate(4, 0, 0, 0, { aspect: 0.6 });
    expect(narrow4.colCount).toBeLessThanOrEqual(2);

    const hud = document.createElement("hud-visuals-app");
    hud.autoSim = false;
    document.body.appendChild(hud);
    Object.defineProperty(hud._grid, "clientWidth", { value: 1440, configurable: true });
    Object.defineProperty(hud._grid, "clientHeight", { value: 240, configurable: true });

    hud.pushStreamEvent(StoreKeys.INSTRUMENTS_LIST, [
      { slot: 1, id: 1, instrument: "kick", name: "Kick", active: true, audible: true, hasPattern: true },
      { slot: 2, id: 2, instrument: "snare", name: "Snare", active: true, audible: true, hasPattern: true },
      { slot: 3, id: 3, instrument: "hihat", name: "Hat", active: true, audible: true, hasPattern: true },
      { slot: 4, id: 4, instrument: "acid", name: "Acid", active: true, audible: true, hasPattern: true },
      { slot: 5, id: 5, instrument: "fm", name: "FM", active: true, audible: true, hasPattern: true },
      { slot: 6, id: 6, instrument: "pad", name: "Pad", active: true, audible: true, hasPattern: true },
    ]);
    hud._applyGridTemplate(0, 0);
    expect(hud._grid.style.gridTemplateColumns.split(" ")).toHaveLength(6);
    expect(hud._grid.style.gridTemplateRows).toBe("1fr");

    hud.remove();
  });
});
