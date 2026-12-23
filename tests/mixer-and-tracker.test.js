import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/ui/hardware-map.js";
import "../src/web-audio/ui/mixer-panel.js";
import "../src/web-audio/ui/tracker-view.js";
import "../src/app/playground.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioPercKick from "../src/web-audio/instruments/perc-kick.js";
import { PerformanceSurface } from "../src/web-audio/midi/performance-surface.js";
import { AutoMap } from "../src/web-audio/midi/auto-map.js";
import { formatTrackerNote } from "../src/web-audio/ui/tracker-view.js";
import { scaleTrackVolumes } from "../src/web-audio/ui/mixer-panel.js";

describe("Draggable LCXL Hardware Map, Dedicated <wam-mixer> & Interactive <wam-tracker>", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("drags LCXL faders and knobs on <wam-hardware-map> to update track volume and mapped params", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Acid", color: "#8f0" });
    ctrl.setVolume(0.25);

    const am = new AutoMap(document);
    am.start();
    am.focus(ctrl);

    const surface = new PerformanceSurface({ output: null, autoMap: am, target: document });
    surface.setInstrumentsProvider(() => [ctrl]);
    surface.start();

    const map = document.createElement("wam-hardware-map");
    map.surface = surface;
    document.body.appendChild(map);
    map.render(surface.state);

    // Drag fader 0 directly on the hardware map
    const faderTrack = map.querySelector('[data-fader-track="0"]');
    expect(faderTrack).toBeTruthy();
    faderTrack.getBoundingClientRect = () => ({ top: 0, height: 100, left: 0, width: 14 });
    faderTrack.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientY: 20 }));
    expect(ctrl.volume).toBeCloseTo(0.8, 2);
    expect(surface.faderPicked(0)).toBe(true);
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));

    // Drag mapped knob A1 (cutoff) via surface.setKnob
    const beforeCutoff = synth.cutoff;
    surface.setKnob("knobA1", 0.9);
    expect(synth.cutoff).not.toBe(beforeCutoff);

    surface.stop();
    am.stop();
  });

  it("scales all track volumes proportionally in <wam-mixer> and updates pan/mute/solo", () => {
    const ctx = new AudioContext();
    const c1 = document.createElement("wam-synth-acid-controls");
    const c2 = document.createElement("wam-perc-kick-controls");
    document.body.append(c1, c2);
    c1.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });
    c2.bind(new WebAudioPercKick(ctx), ctx, { title: "Kick", color: "#f55" });
    c1.setTrackName("Lead 303");
    c1.setVolume(0.4);
    c2.setVolume(0.6);

    const mixer = document.createElement("wam-mixer");
    mixer.setInstrumentsProvider(() => [c1, c2]);
    document.body.appendChild(mixer);

    expect(mixer.querySelectorAll(".wam-mix-strip")).toHaveLength(2);
    expect(mixer.querySelector(".wam-mix-name").textContent).toBe("Lead 303");
    expect(mixer.querySelector(".wam-mix-sub").textContent).toBe("Acid");

    // Channels with and without custom names keep identical fixed text-row heights
    const [namedStrip, unnamedStrip] = mixer.querySelectorAll(".wam-mix-strip");
    for (const sel of [".wam-mix-name", ".wam-mix-sub", ".wam-mix-val"]) {
      const a = getComputedStyle(namedStrip.querySelector(sel));
      const b = getComputedStyle(unnamedStrip.querySelector(sel));
      expect(a.height, `${sel} height fixed`).not.toBe("auto");
      expect(a.height, `${sel} height match`).toBe(b.height);
      expect(a.lineHeight, `${sel} lineHeight match`).toBe(b.lineHeight);
    }

    // Click +15% All-Tracks Trim button
    const up15 = mixer.querySelector('[data-trim-factor="1.15"]');
    up15.click();
    expect(c1.volume).toBeCloseTo(0.46, 2);
    expect(c2.volume).toBeCloseTo(0.69, 2);

    // Scale down by 0.5x directly
    scaleTrackVolumes([c1, c2], 0.5);
    expect(c1.volume).toBeCloseTo(0.23, 2);
    expect(c2.volume).toBeCloseTo(0.35, 2);

    // Set pan via public Controls API
    c1.setPan(-0.5);
    expect(c1.pan).toBeCloseTo(-0.5, 2);

    // Directional touch guard on fader track: horizontal swipe must NOT change volume
    const volBefore = c1.volume;
    const faderTrack = mixer.querySelector('.wam-mix-strip[data-slot="0"] .wam-mix-fader-track');
    faderTrack.getBoundingClientRect = () => ({ top: 0, height: 100, left: 0, width: 26 });
    faderTrack.dispatchEvent(Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientX: 50, clientY: 50 }), { pointerType: "touch" }));
    window.dispatchEvent(Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: 70, clientY: 51 }), { pointerType: "touch" }));
    window.dispatchEvent(Object.assign(new MouseEvent("pointerup", { bubbles: true }), { pointerType: "touch" }));
    expect(c1.volume).toBeCloseTo(volBefore, 2);

    // Vertical touch drag beyond threshold adjusts volume relatively (40px / 300 = +0.13), no jump to the finger
    const volStart = c1.volume;
    faderTrack.dispatchEvent(Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientX: 50, clientY: 50 }), { pointerType: "touch" }));
    window.dispatchEvent(Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: 51, clientY: 10 }), { pointerType: "touch" }));
    window.dispatchEvent(Object.assign(new MouseEvent("pointerup", { bubbles: true }), { pointerType: "touch" }));
    expect(c1.volume).toBeCloseTo(volStart + 40 / 300, 2);
  });

  it("edits steps, notes, accents, ratchets, and patterns in <wam-tracker> synced with step-seq", () => {
    expect(formatTrackerNote(36)).toBe("C-2");
    expect(formatTrackerNote(61)).toBe("C#4");

    const ctx = new AudioContext();
    const acidCtrl = document.createElement("wam-synth-acid-controls");
    const kickCtrl = document.createElement("wam-perc-kick-controls");
    document.body.append(acidCtrl, kickCtrl);
    acidCtrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });
    kickCtrl.bind(new WebAudioPercKick(ctx), ctx, { title: "Kick", color: "#f55" });
    acidCtrl.setTrackName("Acid Bass");

    const tracker = document.createElement("wam-tracker");
    tracker.setInstrumentsProvider(() => [acidCtrl, kickCtrl]);
    document.body.appendChild(tracker);

    // 2 columns x 16 step cells = 32 cells
    expect(tracker.querySelectorAll(".wam-trk-colhead")).toHaveLength(2);
    expect(tracker.querySelectorAll(".wam-trk-cell")).toHaveLength(32);
    expect(tracker.querySelector(".wam-trk-name").textContent).toBe("Acid Bass");

    // Clear step 1 on Acid first, then click cell (0, 1) to toggle active
    acidCtrl.updateStep(1, { active: false });
    tracker.render();
    const cell01 = tracker.querySelector('.wam-trk-cell[data-col="0"][data-row="1"]');
    cell01.click();
    expect(acidCtrl.sequencer.steps[1].active).toBe(true);
    expect(acidCtrl._patterns.A.steps[1].active).toBe(true);

    // Keyboard editing on grid: cursor at (0, 2), press 'z' (QWERTY piano C), 'a' (accent), 'r' (ratchet 2x)
    const grid = tracker.querySelector(".wam-trk-grid");
    tracker.setCursor(0, 2);
    tracker.editStep = 0;
    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "z", bubbles: true }));
    expect(acidCtrl.sequencer.steps[2].active).toBe(true);

    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(acidCtrl.sequencer.steps[2].accent).toBe(true);

    grid.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
    expect(acidCtrl.sequencer.steps[2].ratchet).toBe(2);

    // Switch Acid column to pattern B from tracker header
    acidCtrl._seqPanel.addPattern({ select: false, recordUndo: false });
    tracker.render();
    const patB = tracker.querySelector('.wam-trk-colhead[data-col="0"] [data-pattern="B"]');
    patB.click();
    expect(acidCtrl.editedPattern).toBe("B");

    // Block selection (Shift+ArrowDown), transpose (Alt+ArrowUp), Copy/Paste (Ctrl+C / Ctrl+V), and Undo (Ctrl+Z)
    acidCtrl.selectPattern("A");
    tracker.render();
    const g2 = tracker.querySelector(".wam-trk-grid");
    tracker.setCursor(0, 1);
    g2.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }));
    expect(tracker.querySelector('.wam-trk-cell[data-col="0"][data-row="1"]').hasAttribute("data-selected")).toBe(true);
    expect(tracker.querySelector('.wam-trk-cell[data-col="0"][data-row="2"]').hasAttribute("data-selected")).toBe(true);

    const beforeNote = acidCtrl.sequencer.steps[1].note;
    g2.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
    expect(acidCtrl.sequencer.steps[1].note).not.toBe(beforeNote);

    // Undo restores transposed note
    g2.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    expect(acidCtrl.sequencer.steps[1].note).toBe(beforeNote);

    // Copy selected 2-row block (rows 1..2) and paste at row 6
    g2.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }));
    tracker.setCursor(0, 6);
    g2.dispatchEvent(new KeyboardEvent("keydown", { key: "v", ctrlKey: true, bubbles: true }));
    expect(acidCtrl.sequencer.steps[6].active).toBe(true);
    expect(acidCtrl.sequencer.steps[7].active).toBe(true);
    expect(acidCtrl.sequencer.steps[7].ratchet).toBe(2);
  });

  it("toggles Rack, Tracker, and Mixer independently from the left view bar (no Split button)", () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    const chipBtns = [...app._viewBar.querySelectorAll(".wam-view-chip")];
    expect(chipBtns.map((b) => b.textContent.trim())).toEqual(["Rack", "Tracker", "Scenes", "Auto", "Mixer", "Pads", "Keys", "Steps", "Visuals"]);
    expect(app._trackerToggleBtn.hidden).toBe(true); // parked for now
    expect(chipBtns.every((b) => !!b.querySelector("svg.wam-icon"))).toBe(true);
    expect([...app._viewBar.querySelectorAll(".wam-view-group-label")].map((l) => l.textContent)).toEqual(["Song", "Play"]);
    expect(app._viewBar.querySelectorAll(".wam-view-group")).toHaveLength(3);

    // Scenes launcher toggles into its own slot
    expect(app._mainScenesSlot.hidden).toBe(true);
    app._scenesToggleBtn.click();
    expect(app._mainScenesSlot.hidden).toBe(false);
    expect(app._mainScenesSlot.querySelector("wam-scene-grid")).toBeTruthy();
    app._scenesToggleBtn.click();
    expect(app._mainScenesSlot.hidden).toBe(true);

    expect(app._showRack).toBe(true);
    expect(app._showTracker).toBe(false);
    expect(app._mainTrackerSlot.hidden).toBe(true);
    expect(app._listWrap.hidden).toBe(false);

    // Turn Tracker on alongside Rack (independent toggles)
    app._trackerToggleBtn.click();
    expect(app._showRack).toBe(true);
    expect(app._showTracker).toBe(true);
    expect(app._mainTrackerSlot.hidden).toBe(false);
    expect(app._listWrap.hidden).toBe(false);
    expect(app._viewMode).toBe("split");

    // Hide Rack while keeping Tracker open
    app._rackToggleBtn.click();
    expect(app._showRack).toBe(false);
    expect(app._showTracker).toBe(true);
    expect(app._listWrap.hidden).toBe(true);
    expect(app._mainTrackerSlot.hidden).toBe(false);
    expect(app._viewMode).toBe("tracker");

    // Legacy setViewMode keeps working
    app.setViewMode("rack");
    expect(app._mainTrackerSlot.hidden).toBe(true);
    expect(app._listWrap.hidden).toBe(false);

    app.toggleMixer(true);
    expect(app._dockSheet.hidden).toBe(false);
    expect(app._dockSheet.contains(app._mixerEl)).toBe(true);
    expect(app._mixerToggleBtn.hasAttribute("data-active")).toBe(true);
    expect(app._mixerEl._meterRaf).not.toBeNull();
    expect(app._transportEl._meter).toBeNull();

    app.toggleMixer(false);
    expect(app._dockSheet.hidden).toBe(true);
    expect(app._mixerToggleBtn.hasAttribute("data-active")).toBe(false);
    expect(app._mixerEl._meterRaf).toBeNull();
  });

  it("moves track level meters to <wam-mixer> with a single shared loop, pooling, and gradient caching", () => {
    const ctx = new AudioContext();
    const acidCtrl = document.createElement("wam-synth-acid-controls");
    const kickCtrl = document.createElement("wam-perc-kick-controls");
    const transport = document.createElement("wam-transport");
    document.body.append(transport, acidCtrl, kickCtrl);
    transport.init(ctx);
    acidCtrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });
    kickCtrl.bind(new WebAudioPercKick(ctx), ctx, { title: "Kick", color: "#f55" });

    // Instrument channel strips and Transport strip omit <wam-level-meter> while keeping _meterAnalyser for Mixer
    expect(acidCtrl.querySelector("wam-level-meter")).toBeNull();
    expect(kickCtrl.querySelector("wam-level-meter")).toBeNull();
    expect(acidCtrl.meterAnalyser).toBeTruthy();
    expect(transport.querySelector("wam-level-meter")).toBeNull();
    expect(transport._meter).toBeNull();
    expect(transport.meterAnalyser).toBeTruthy();

    const mixer = document.createElement("wam-mixer");
    mixer.setInstrumentsProvider(() => [acidCtrl, kickCtrl]);
    mixer.setTransport(transport);
    document.body.appendChild(mixer);

    const meters = [...mixer.querySelectorAll("wam-level-meter")];
    expect(meters).toHaveLength(3); // 2 track meters + Master meter
    expect(meters.every((m) => m._rafId === null)).toBe(true); // manual mode — no per-meter rAF
    expect(mixer._meterRaf).not.toBeNull(); // driven by one shared mixer loop

    // Re-rendering pools and reuses the exact same meter elements (preserving peak-hold state)
    meters[0]._peak = 0.72;
    mixer.render();
    const metersAfter = [...mixer.querySelectorAll("wam-level-meter")];
    expect(metersAfter[0]).toBe(meters[0]);
    expect(metersAfter[0]._peak).toBeCloseTo(0.72, 2);

    // Deactivating mixer stops the shared loop
    mixer.setActive(false);
    expect(mixer._meterRaf).toBeNull();

    // Cached vertical gradient allocates at most once per canvas height across multiple draws
    const meter = metersAfter[0];
    meter._analyser.getFloatTimeDomainData = (buf) => buf.fill(0.5);
    const fakeGrad = { addColorStop: vi.fn() };
    const createGradSpy = vi.fn(() => fakeGrad);
    meter._ctx2d = {
      fillStyle: "",
      fillRect: vi.fn(),
      createLinearGradient: createGradSpy,
    };
    meter.draw();
    meter.draw();
    meter.draw();
    expect(createGradSpy).toHaveBeenCalledTimes(1);
    expect(fakeGrad.addColorStop).toHaveBeenCalledTimes(4);
  });
});
