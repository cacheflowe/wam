import { describe, it, expect, vi, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/web-audio/fx/fx-unit.js";
import "../src/web-audio/ui/value-hud.js";
import "../src/app/playground.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynthPoly from "../src/web-audio/instruments/synth-poly.js";
import { Events } from "../src/web-audio/global/events.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";

describe("UI polish batch (FX stage toggles, footer Mix meters, reorder, button heights, HUD layout)", () => {
  const origMatchMedia = window.matchMedia;

  afterEach(() => {
    document.body.innerHTML = "";
    window.matchMedia = origMatchMedia;
    undoHistory.clear();
    vi.restoreAllMocks();
  });

  it("<wam-fx-unit> collapses idle stages by default, auto-opens engaged stages, and toggles via pills", () => {
    const ctx = new AudioContext();
    const fx = document.createElement("wam-fx-unit");
    document.body.appendChild(fx);
    fx.init(ctx, { bpm: 120, reverbWet: 0.25 });

    const stage = (id) => fx.querySelector(`.wam-section[data-fx-stage="${id}"]`);
    const pill = (id) => fx.querySelector(`.wam-fx-pill[data-fx-stage="${id}"]`);

    // Only engaged stage (reverb) starts open; idle stages stay hidden
    expect(stage("reverb").hidden).toBe(false);
    expect(pill("reverb").hasAttribute("data-engaged")).toBe(true);
    expect(pill("reverb").hasAttribute("data-open")).toBe(true);

    for (const idle of ["filter", "delay", "chorus", "sidechain"]) {
      expect(stage(idle).hidden, `${idle} starts hidden`).toBe(true);
      expect(pill(idle).hasAttribute("data-engaged")).toBe(false);
      expect(pill(idle).hasAttribute("data-open")).toBe(false);
    }

    // Clicking Delay pill opens Delay and dispatches fx-layout-change
    let layoutEvents = 0;
    fx.addEventListener("fx-layout-change", () => layoutEvents++);
    pill("delay").click();
    expect(stage("delay").hidden).toBe(false);
    expect(pill("delay").hasAttribute("data-open")).toBe(true);
    expect(layoutEvents).toBe(1);

    // Turning up delayMix marks Delay engaged even if closed afterward
    const mixKnob = stage("delay").querySelector('wam-knob[param="delayMix"]');
    mixKnob.value = 0.4;
    mixKnob.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "delayMix", value: 0.4 } }));
    expect(pill("delay").hasAttribute("data-engaged")).toBe(true);
    pill("delay").click();
    expect(stage("delay").hidden).toBe(true);
    expect(pill("delay").hasAttribute("data-engaged")).toBe(true);

    // All pill toggles every FX stage open/closed and stays synced with manual toggles
    const allBtn = fx.querySelector("[data-fx-all]");
    expect(allBtn).toBeTruthy();
    expect(allBtn.hasAttribute("data-open")).toBe(false);
    allBtn.click();
    expect(allBtn.hasAttribute("data-open")).toBe(true);
    expect([...fx.querySelectorAll(".wam-section[data-fx-stage]")].every((s) => !s.hidden)).toBe(true);
    pill("delay").click();
    expect(allBtn.hasAttribute("data-open")).toBe(false);
    pill("delay").click();
    expect(allBtn.hasAttribute("data-open")).toBe(true);
    allBtn.click();
    expect(allBtn.hasAttribute("data-open")).toBe(false);
    expect([...fx.querySelectorAll(".wam-section[data-fx-stage]")].every((s) => s.hidden)).toBe(true);

    // fromJSON restores engaged stage visibility cleanly
    const fresh = document.createElement("wam-fx-unit");
    document.body.appendChild(fresh);
    fresh.init(ctx, { bpm: 120 });
    fresh.fromJSON({ delayMix: 0.35, reverbWet: 0 });
    expect(fresh.querySelector('.wam-section[data-fx-stage="delay"]').hidden).toBe(false);
    expect(fresh.querySelector('.wam-section[data-fx-stage="reverb"]').hidden).toBe(true);
  });

  it("footer Mix button activates <wam-mixer> meter animation inside the dock sheet", () => {
    window.matchMedia = vi.fn((query) => ({
      matches: query.includes("max-width: 1100px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    // Add one instrument so the mixer renders at least one instrument meter + master meter
    app.querySelector(".wam-palette-btn[data-inst-id], .wam-palette-btn:not([data-open-loop-exporter])").click();
    expect(app._mixerEl._active).toBe(false);

    const mixBtn = document.body.querySelector(".wam-footer-mix");
    expect(mixBtn).toBeTruthy();
    mixBtn.click();

    const sheet = document.body.querySelector(".wam-dock-sheet");
    expect(sheet.hidden).toBe(false);
    expect(sheet.contains(app._mixerEl)).toBe(true);
    expect(app._mixerEl._active).toBe(true);
    expect(app._mixerEl._isMeterLoopActive()).toBe(true);
    expect(app._mixerEl.querySelectorAll("wam-level-meter").length).toBeGreaterThanOrEqual(2);

    // Closing footer Mix pauses the meter loop
    mixBtn.click();
    expect(sheet.hidden).toBe(true);
    expect(app._mixerEl._active).toBe(false);
    expect(app._mixerEl._isMeterLoopActive()).toBe(false);
  });

  it("docks <wam-mixer> at the bottom on desktop too and removes Pico section margin gap above footer", () => {
    window.matchMedia = vi.fn(() => ({
      matches: false,
      media: "",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    app.querySelector(".wam-palette-btn").click();

    expect(app._footerBar.hidden).toBe(true);
    expect(app._dockSheet.hidden).toBe(true);

    // Top view-bar Mixer & Trim button docks the mixer into the fixed bottom sheet even on wide desktop
    app._mixerToggleBtn.click();
    expect(app._dockSheet.hidden).toBe(false);
    expect(app._dockSheet.contains(app._mixerEl)).toBe(true);
    expect(app.classList.contains("wam-dock-open")).toBe(true);
    expect(app._mixerToggleBtn.hasAttribute("data-active")).toBe(true);
    expect(app._mixerEl._isMeterLoopActive()).toBe(true);

    // Clicking the dock close button hides the mixer, clears active state, and pauses meters
    app._dockSheet.querySelector(".wam-dock-close").click();
    expect(app._dockSheet.hidden).toBe(true);
    expect(app.classList.contains("wam-dock-open")).toBe(false);
    expect(app._mixerToggleBtn.hasAttribute("data-active")).toBe(false);
    expect(app._mixerEl._isMeterLoopActive()).toBe(false);

    // CSS resets section margin-bottom on .wam-dock-sheet and anchors bottom via --wam-footer-offset
    const css = app.querySelector("style")?.textContent ?? "";
    expect(css).toMatch(/\.wam-dock-sheet\s*\{[^}]*margin:\s*0/);
    expect(css).toMatch(/\.wam-dock-sheet\s*\{[^}]*bottom:\s*var\(--wam-footer-offset,\s*0px\)/);
    expect(css).toMatch(/\.wam-footer-bar\s*\{[^}]*margin:\s*0/);
    expect(css).toMatch(/playground-app\.wam-footer-open\s*\{\s*--wam-footer-offset:\s*42px;/);
  });

  it("enables ▲/▼ on a track added while playing, and the one above it, once it joins at the bar", () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const btns = [...app.querySelectorAll(".wam-palette-btn")].filter(
      (b) => !b.hasAttribute("data-open-loop-exporter") && !b.hasAttribute("data-paste-instrument"),
    );
    btns[0].click();
    app._transportEl._playing = true;
    btns[1].click();
    expect(app._pendingInstruments).toHaveLength(1);
    app._transportEl._playing = false;
    app._transportEl.dispatchEvent(new CustomEvent("transport-stop"));
    expect(app._instruments).toHaveLength(2);
    const [first, added] = app._instruments.map((e) => e.ctrl);
    expect([first._moveUpBtn.disabled, first._moveDownBtn.disabled]).toEqual([true, false]);
    expect([added._moveUpBtn.disabled, added._moveDownBtn.disabled]).toEqual([false, true]);
  });

  it("reorders instruments via ▲/▼ buttons and drag-and-drop, updates all views, and supports undo", () => {
    window.matchMedia = vi.fn(() => ({
      matches: false,
      media: "",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    const paletteBtns = [...app.querySelectorAll(".wam-palette-btn")].filter(
      (b) => !b.hasAttribute("data-open-loop-exporter") && !b.hasAttribute("data-paste-instrument"),
    );
    paletteBtns[0].click(); // Kick
    paletteBtns[1].click(); // Hi-Hat
    paletteBtns[2].click(); // Snare

    const labels = () => app._slotEntries().map((e) => e.def.id);
    const domIds = () => [...app._instrumentList.querySelectorAll(".wam-instrument-row")].map(
      (r) => app._slotEntries().find((e) => e.row === r)?.def.id,
    );
    expect(labels()).toEqual(["kick", "hihat", "snare"]);
    expect(domIds()).toEqual(["kick", "hihat", "snare"]);

    // Boundary disabled states
    expect(app._instruments[0].ctrl._moveUpBtn.disabled).toBe(true);
    expect(app._instruments[0].ctrl._moveDownBtn.disabled).toBe(false);
    expect(app._instruments[2].ctrl._moveDownBtn.disabled).toBe(true);

    // Click ▼ on Kick -> moves to slot 1
    undoHistory.clear();
    app._instruments[0].ctrl._moveDownBtn.click();
    expect(labels()).toEqual(["hihat", "kick", "snare"]);
    expect(domIds()).toEqual(["hihat", "kick", "snare"]);

    // Undo restores original order
    undoHistory.undo();
    expect(labels()).toEqual(["kick", "hihat", "snare"]);
    expect(domIds()).toEqual(["kick", "hihat", "snare"]);

    // Drag-and-drop Snare onto Kick (top half) moves Snare to index 0
    const kickRow = app._instruments[0].row;
    const snareRow = app._instruments[2].row;
    vi.spyOn(kickRow, "getBoundingClientRect").mockReturnValue({ top: 0, height: 40, bottom: 40, left: 0, right: 200, width: 200 });
    snareRow.draggable = true;
    snareRow.dispatchEvent(new Event("dragstart", { bubbles: true }));
    kickRow.dispatchEvent(Object.assign(new Event("dragover", { bubbles: true, cancelable: true }), { clientY: 5 }));
    expect(kickRow.classList.contains("wam-row-drop-before")).toBe(true);
    kickRow.dispatchEvent(Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { clientY: 5 }));
    snareRow.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(labels()).toEqual(["snare", "kick", "hihat"]);
    expect(domIds()).toEqual(["snare", "kick", "hihat"]);

    // Mixer and Tracker reflect the reordered list
    app._mixerEl.render();
    expect([...app._mixerEl.querySelectorAll(".wam-mix-name")].map((n) => n.textContent)).toEqual([
      "Snare",
      "Kick",
      "Hi-Hat",
      "Master",
    ]);
  });

  it("gives every button in Generate and Patterns & Chain sections uniform .wam-action-btn sizing", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#8f0" });

    const patternRow = ctrl.querySelector(".wam-pattern-row");
    const genBtns = [...patternRow.querySelectorAll(".wam-evolve-row button, .wam-section button")];
    expect(genBtns.length).toBeGreaterThanOrEqual(12);
    for (const btn of genBtns) {
      if (btn.classList.contains("wam-title-toggle")) continue; // section header Compact toggle
      expect(btn.classList.contains("wam-action-btn"), btn.textContent).toBe(true);
    }
  });

  it("<wam-value-hud> stacks label above value + was inside .wam-vh-info with Reset beside it", () => {
    const hud = document.createElement("wam-value-hud");
    document.body.appendChild(hud);
    hud.show({
      key: "cutoff",
      label: "Poly Synth · Filter Cutoff",
      display: "1.4 kHz",
      startDisplay: "800 Hz",
      reset: () => {},
    });

    const card = hud.querySelector(".wam-vh-card");
    const info = card.querySelector(".wam-vh-info");
    const nums = info?.querySelector(".wam-vh-nums");
    expect(info).toBeTruthy();
    expect(nums).toBeTruthy();
    expect(info.firstElementChild).toBe(hud._labelEl);
    expect(nums.children[0]).toBe(hud._valueEl);
    expect(nums.children[1]).toBe(hud._wasEl);
    expect(hud._wasEl.hidden).toBe(false);
    expect(hud._wasEl.textContent).toBe("was 800 Hz");
    expect(card.children[1]).toBe(hud._resetBtn);
  });

  it("hides main Ctrl sections behind .wam-ctrl-bar tabs by default, toggles individually/All, and keeps curationMode open", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-poly-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthPoly(ctx), ctx, { title: "Poly Synth", color: "#7cf" });

    const bar = ctrl.querySelector(".wam-ctrl-bar");
    expect(bar).toBeTruthy();
    const stages = [...ctrl.querySelectorAll(".wam-section[data-ctrl-stage]")];
    const pills = [...bar.querySelectorAll(".wam-ctrl-pill[data-ctrl-stage]")];
    const allBtn = bar.querySelector("[data-ctrl-all]");
    expect(stages.length).toBeGreaterThanOrEqual(4);
    expect(pills.length).toBe(stages.length);
    expect(allBtn).toBeTruthy();

    // Hidden by default in normal playground mode
    expect(stages.every((s) => s.hidden)).toBe(true);
    expect(pills.every((p) => !p.hasAttribute("data-open"))).toBe(true);
    expect(allBtn.hasAttribute("data-open")).toBe(false);

    // Click Voice pill -> opens only Voice section
    const voicePill = pills.find((p) => p.dataset.ctrlStage === "voice");
    expect(voicePill).toBeTruthy();
    voicePill.click();
    expect(ctrl.isCtrlSectionOpen("voice")).toBe(true);
    expect(ctrl.querySelector('.wam-section[data-ctrl-stage="voice"]').hidden).toBe(false);
    expect(voicePill.hasAttribute("data-open")).toBe(true);
    expect(stages.filter((s) => s.dataset.ctrlStage !== "voice").every((s) => s.hidden)).toBe(true);

    // Click All -> opens all Ctrl sections and marks All active
    allBtn.click();
    expect(stages.every((s) => !s.hidden)).toBe(true);
    expect(pills.every((p) => p.hasAttribute("data-open"))).toBe(true);
    expect(allBtn.hasAttribute("data-open")).toBe(true);

    // Click All again -> closes all Ctrl sections
    allBtn.click();
    expect(stages.every((s) => s.hidden)).toBe(true);
    expect(allBtn.hasAttribute("data-open")).toBe(false);

    // Curation mode (Preset Lab) keeps all Ctrl sections open by default
    const labCtrl = document.createElement("wam-synth-poly-controls");
    document.body.appendChild(labCtrl);
    labCtrl.bind(new WebAudioSynthPoly(ctx), ctx, { title: "Poly Lab", color: "#7cf", curationMode: true });
    const labStages = [...labCtrl.querySelectorAll(".wam-section[data-ctrl-stage]")];
    expect(labStages.length).toBeGreaterThanOrEqual(4);
    expect(labStages.every((s) => !s.hidden)).toBe(true);
    expect(labCtrl.querySelector("[data-ctrl-all]").hasAttribute("data-open")).toBe(true);

    // .wam-ctrl-bar styles sit after .wam-section-controls with matching specificity so alignment & margin match FX pills
    const ctrlCss = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    expect(ctrlCss).toMatch(/\.wam-ctrl-bar\s+\.wam-ctrl-bar-controls\s*\{\s*align-items:\s*center;/);
    expect(ctrlCss).toMatch(/\.wam-ctrl-bar\s+\.wam-ctrl-pill\s*\{[^}]*margin:\s*0;/);
    expect(ctrlCss.indexOf(".wam-ctrl-bar .wam-ctrl-bar-controls")).toBeGreaterThan(
      ctrlCss.indexOf(".wam-section-controls {"),
    );
  });

  it("renders size='md' stacked <wam-slider> controls for Humanize (Swing / Jitter / Vel±)", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-poly-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthPoly(ctx), ctx, { title: "Poly", color: "#7cf" });

    const expectedUnits = { swingKnob: "%", jitterKnob: "ms", velVarKnob: "%" };
    for (const [key, unit] of Object.entries(expectedUnits)) {
      const s = ctrl._seqPanel[key];
      expect(s.tagName).toBe("WAM-SLIDER");
      expect(s.getAttribute("size")).toBe("md");
      expect(s.classList.contains("wam-num-slider")).toBe(true);
      expect(s.getAttribute("unit")).toBe(unit);
      expect(s.closest(".wam-ctrl")).toBeTruthy();
    }
  });
});
