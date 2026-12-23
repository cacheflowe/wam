import { describe, expect, it, vi, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import Kick808 from "../src/web-audio/instruments/perc-kick.js";
import { LaunchpadSequencer } from "../src/web-audio/midi/launchpad-sequencer.js";
import "../src/web-audio/ui/sequencer-overview.js";
import "../src/app/playground.js";

describe("Compact UI, inline remove button, sequencer overview & mobile footer bar", () => {
  const origMatchMedia = window.matchMedia;

  afterEach(() => {
    document.body.innerHTML = "";
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
  });

  it("renders inline .wam-strip-remove-btn in the channel strip and invokes onRemove without toggling collapse", () => {
    const ctx = new AudioContext();
    const kick = new Kick808(ctx);
    const ctrl = document.createElement("wam-perc-kick-controls");
    document.body.appendChild(ctrl);

    const onRemove = vi.fn();
    ctrl.bind(kick, ctx, { title: "Kick", color: "#ff5500", onRemove });

    const strip = ctrl.querySelector(".wam-channel-strip");
    expect(strip?.hasAttribute("data-instrument-strip")).toBe(true);
    // Both Vol and Pan inline sliders live right in the channel strip level group
    expect(strip?.querySelector('wam-slider[param="volume"]')).toBeTruthy();
    expect(strip?.querySelector('wam-slider[param="pan"]')).toBeTruthy();
    expect(ctrl._panSlider).toBe(strip?.querySelector('wam-slider[param="pan"]'));
    const muteSoloGroup = strip?.querySelector(".wam-strip-mute-solo-group");
    expect(muteSoloGroup).toBeTruthy();
    expect(getComputedStyle(muteSoloGroup).flexDirection).toBe("row");

    const removeBtn = strip?.querySelector(".wam-strip-remove-btn");
    expect(removeBtn).toBeTruthy();
    expect(ctrl.hasAttribute("data-collapsed")).toBe(true);

    // Clicking Seq directly on a collapsed strip opens just Seq and clears data-collapsed
    ctrl._seqBtn.click();
    expect(ctrl.hasAttribute("data-collapsed")).toBe(false);
    ctrl._seqBtn.click();
    expect(ctrl.hasAttribute("data-collapsed")).toBe(true);

    let collapseToggled = false;
    ctrl.addEventListener("strip-collapse-toggle", () => {
      collapseToggled = true;
    });

    removeBtn.click();
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(collapseToggled).toBe(false);
    expect(ctrl.hasAttribute("data-collapsed")).toBe(true);
  });

  it("lists both sequenced and non-sequenced tracks in <wam-sequencer-overview> and expands on name click", () => {
    const target = new EventTarget();
    const lp = new LaunchpadSequencer(target);

    const seqTrack = Object.assign(new EventTarget(), {
      trackTitle: "Kick",
      color: "#f50",
      muted: false,
      soloed: false,
      focused: false,
      collapsed: true,
      sequencer: {
        steps: Array.from({ length: 16 }, (_, i) => ({ active: i % 4 === 0 })),
        toggleStep: vi.fn(),
      },
      toggleMute() {
        this.muted = !this.muted;
      },
    });

    const loopTrack = Object.assign(new EventTarget(), {
      trackTitle: "Loop Player",
      color: "#0af",
      muted: false,
      soloed: false,
      focused: false,
      collapsed: true,
      sequencer: null,
      toggleMute() {
        this.muted = !this.muted;
      },
    });

    lp.setInstrumentsProvider(() => [seqTrack, loopTrack]);
    expect(lp.instruments).toEqual([seqTrack]);
    expect(lp.allInstruments).toEqual([seqTrack, loopTrack]);

    const overview = document.createElement("wam-sequencer-overview");
    overview.driver = lp;
    document.body.appendChild(overview);

    const rows = overview.querySelectorAll(".wam-so-row");
    expect(rows.length).toBe(2);
    expect(rows[0].querySelectorAll(".wam-so-cell").length).toBe(16);
    expect(rows[1].querySelector(".wam-so-noseq")).toBeTruthy();

    let focusDetail = null;
    loopTrack.addEventListener("wam-instrument-focus", (e) => {
      focusDetail = e.detail;
    });
    rows[1].querySelector(".wam-so-name").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(focusDetail).toBeTruthy();
    expect(focusDetail.controls).toBe(loopTrack);
    expect(focusDetail.keepCollapsed).toBeUndefined();

    // Non-sequenced mute button toggles track mute directly
    rows[1].querySelector(".wam-so-mute").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(loopTrack.muted).toBe(true);
  });

  it("hides LCXL and Seq Grid by default on narrow/mobile screens and toggles them from the slim footer bar", async () => {
    const listeners = new Set();
    window.matchMedia = vi.fn((query) => ({
      matches: query.includes("max-width: 1100px"),
      media: query,
      addEventListener: (_ev, fn) => listeners.add(fn),
      removeEventListener: (_ev, fn) => listeners.delete(fn),
    }));

    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    // Minimap column is gone from playground
    expect(app.querySelector("wam-instrument-minimap")).toBeNull();

    // Slim footer bar is visible on narrow screens, while the docked sheet is hidden by default
    const footer = document.body.querySelector(".wam-footer-bar");
    const sheet = document.body.querySelector(".wam-dock-sheet");
    expect(footer).toBeTruthy();
    expect(footer.hidden).toBe(false);
    expect(sheet).toBeTruthy();
    expect(sheet.hidden).toBe(true);

    const gridBtn = footer.querySelector(".wam-footer-grid");
    const lcxlBtn = footer.querySelector(".wam-footer-lcxl");

    // Toggle Seq Grid open
    gridBtn.click();
    expect(sheet.hidden).toBe(false);
    expect(sheet.querySelector("wam-sequencer-overview")).toBeTruthy();
    expect(gridBtn.hasAttribute("data-active")).toBe(true);

    // Switch to LCXL view (mutually exclusive sheet)
    lcxlBtn.click();
    expect(sheet.hidden).toBe(false);
    expect(sheet.querySelector("wam-hardware-map")).toBeTruthy();
    expect(sheet.querySelector("wam-sequencer-overview")).toBeNull();
    expect(lcxlBtn.hasAttribute("data-active")).toBe(true);
    expect(gridBtn.hasAttribute("data-active")).toBe(false);

    // Toggle LCXL off so instruments reclaim full viewport height
    lcxlBtn.click();
    expect(sheet.hidden).toBe(true);

    // Add an instrument via the palette and verify inline remove button opens confirm popover
    const addKickBtn = app.querySelector(".wam-palette .wam-palette-btn");
    expect(addKickBtn).toBeTruthy();
    addKickBtn.click();

    const firstRow = app.querySelector(".wam-instrument-row");
    expect(firstRow).toBeTruthy();
    expect(firstRow.querySelector(".wam-remove-btn")).toBeNull();
    const inlineRemove = firstRow.querySelector(".wam-strip-remove-btn");
    expect(inlineRemove).toBeTruthy();

    const beforeCount = app.querySelectorAll(".wam-instrument-row").length;

    inlineRemove.click();
    expect(document.querySelector(".wam-confirm-popover")).toBeTruthy();
    document.querySelector("[data-confirm-cancel]").click();
    await Promise.resolve();
    expect(app.querySelectorAll(".wam-instrument-row").length).toBe(beforeCount);

    inlineRemove.click();
    expect(document.querySelector(".wam-confirm-popover")).toBeTruthy();
    document.querySelector("[data-confirm-ok]").click();
    await Promise.resolve();
    expect(app.querySelectorAll(".wam-instrument-row").length).toBe(beforeCount - 1);

    app.remove();
  });

  it("renders normalized header, mode tabs, status pill, info sub-bar, and frame across all three MIDI UIs", () => {
    window.matchMedia = vi.fn((query) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    const col = document.body.querySelector(".wam-side-column");
    const lcxl = app._hardwareMap;
    const lp = col.querySelector("wam-sequencer-overview");
    const lk = col.querySelector("wam-launchkey-map");
    if (!lcxl.isConnected) col.insertBefore(lcxl, lp);

    for (const panel of [lcxl, lp, lk]) {
      // Row 1: strictly Title + Status pill
      const head = panel.querySelector(".wam-midi-head");
      expect(head).toBeTruthy();
      expect([...head.children].map((el) => el.className)).toEqual(["wam-midi-head-title", "wam-midi-status"]);
      expect(head.querySelector(".wam-midi-status").textContent).toBe("Virtual");

      // Row 2: Mode toggle tabs first, then global/device state & nav chips
      const toolbar = panel.querySelector(".wam-midi-toolbar");
      expect(toolbar).toBeTruthy();
      expect(toolbar.firstElementChild.classList.contains("wam-midi-tabs")).toBe(true);
      expect(toolbar.querySelector(".wam-midi-tabs > .wam-midi-tab")).toBeTruthy();
      expect(toolbar.querySelector(".wam-midi-actions .wam-midi-chip")).toBeTruthy();

      // Row 3: Mode/focus info summary
      expect(panel.querySelector(".wam-midi-sub > .wam-midi-info")).toBeTruthy();

      // Row 4: Hardware chassis frame
      expect(panel.querySelector(".wam-midi-frame")).toBeTruthy();
    }

    // Clicking LCXL's normalized header mode tabs switches modes through the command pipeline
    const mixerTab = lcxl.querySelector('[data-lcxl-mode="mixer"]');
    expect(mixerTab).toBeTruthy();
    mixerTab.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(lcxl.querySelector('[data-lcxl-mode="mixer"]').hasAttribute("data-active")).toBe(true);
    expect(lcxl.querySelector(".wam-midi-info").textContent).toContain("Mixer");

    app.remove();
  });

  it("provides Launchpad show/hide toggle without column undo buttons, and switches drawer between inline (wide) and tabbed overlay (narrow)", () => {
    let isNarrow = false;
    const listeners = new Set();
    window.matchMedia = vi.fn((query) => ({
      get matches() {
        return query.includes("max-width: 1100px") ? isNarrow : false;
      },
      media: query,
      addEventListener: (_ev, fn) => listeners.add(fn),
      removeEventListener: (_ev, fn) => listeners.delete(fn),
    }));

    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    // Column toggles have LCXL, Launchpad, Launchkey — and no duplicate Undo/Redo buttons
    const colBar = app.querySelector(".wam-col-toggles");
    expect(colBar).toBeTruthy();
    expect(colBar.querySelectorAll(".wam-col-chip").length).toBe(3);
    const lpBtn = colBar.querySelector('[data-col-toggle="launchpad"]');
    expect(lpBtn).toBeTruthy();
    expect(lpBtn.hasAttribute("data-active")).toBe(true);
    expect(app.querySelector(".wam-side-column > wam-sequencer-overview")).toBeTruthy();

    // Toggling Launchpad hides overview from column (moving it into the MIDI panel) and restores it on second click
    lpBtn.click();
    expect(lpBtn.hasAttribute("data-active")).toBe(false);
    expect(app.querySelector(".wam-side-column > wam-sequencer-overview")).toBeNull();
    expect(app._midiPanelEl.contains(app._seqOverview)).toBe(true);
    lpBtn.click();
    expect(lpBtn.hasAttribute("data-active")).toBe(true);
    expect(app.querySelector(".wam-side-column > wam-sequencer-overview")).toBeTruthy();

    // Wide mode mounts <wam-drawer inline> inside .wam-topbar right below .wam-topbar-tools
    const topBar = app.querySelector(".wam-topbar");
    expect(app._drawer.parentElement).toBe(topBar);
    expect(app._drawer.hasAttribute("inline")).toBe(true);
    expect(app._drawer.hasAttribute("tabs")).toBe(false);

    // Narrow mode moves <wam-drawer tabs> back to playground-app overlay
    isNarrow = true;
    for (const fn of listeners) fn();
    expect(app._drawer.parentElement).toBe(app);
    expect(app._drawer.hasAttribute("inline")).toBe(false);
    expect(app._drawer.hasAttribute("tabs")).toBe(true);
    expect(app._drawer.querySelectorAll(".wam-drawer-tab-btn").length).toBe(5); // "+ Add" moved into the rack

    app.remove();
  });

  it("puts vol/pan, move, copy and remove in a second row that hides when collapsed; Mute/Solo stay in the header", () => {
    const ctx = new AudioContext();
    const kick = new Kick808(ctx);
    const ctrl = document.createElement("wam-perc-kick-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(kick, ctx, { title: "Kick", color: "#ff5500", onRemove: () => {} });

    const removeBtn = ctrl.querySelector(".wam-strip-remove-btn");
    const renameBtn = ctrl.querySelector(".wam-strip-rename-btn");
    const volKnob = ctrl.querySelector('.wam-strip-extra-group wam-slider[param="volume"]');
    const panKnob = ctrl.querySelector('.wam-strip-extra-group wam-slider[param="pan"]');
    const muteSoloGroup = ctrl.querySelector(".wam-strip-mute-solo-group");
    const navGroup = ctrl.querySelector(".wam-strip-nav-group");
    const vizGroup = ctrl.querySelector(".wam-strip-viz-group");
    const jamGroup = ctrl.querySelector(".wam-strip-jam-group");
    const mixGroup = ctrl.querySelector(".wam-strip-mix-group");
    const extraRow = ctrl.querySelector(".wam-strip-extra-group");
    // Vol / pan / ✕ live in the extra row under the header; nav hides when collapsed.
    for (const el of [removeBtn, volKnob, panKnob]) expect(el.closest(".wam-strip-extra-group")).toBe(extraRow);
    expect(muteSoloGroup.closest(".wam-strip-extra-group")).toBeNull();
    expect(ctrl.hasAttribute("data-collapsed")).toBe(true);
    expect(getComputedStyle(extraRow).display).toBe("none");
    expect(getComputedStyle(renameBtn).display).toBe("none");
    expect(getComputedStyle(navGroup).display).toBe("none");
    expect(getComputedStyle(muteSoloGroup).display).not.toBe("none");

    ctrl.removeAttribute("data-collapsed");
    expect(getComputedStyle(extraRow).display).not.toBe("none");
    expect(getComputedStyle(removeBtn).display).not.toBe("none");
    expect(getComputedStyle(renameBtn).display).not.toBe("none");
    expect(getComputedStyle(navGroup).display).not.toBe("none");
    expect(getComputedStyle(volKnob).display).not.toBe("none");
    expect(getComputedStyle(panKnob).display).not.toBe("none");
    expect(getComputedStyle(muteSoloGroup).display).not.toBe("none");

    // Open header puts nav before viz, jam (with trigger LED), and mute/solo so they align with collapsed strips.
    const orderOf = (el) => Number(getComputedStyle(el).order);
    expect(orderOf(navGroup)).toBeLessThan(orderOf(vizGroup));
    expect(orderOf(vizGroup)).toBeLessThan(orderOf(jamGroup));
    expect(orderOf(jamGroup)).toBeLessThan(orderOf(mixGroup));
    expect(orderOf(mixGroup)).toBeLessThan(orderOf(extraRow));
  });

  it("toggles the main menu toolbar (.wam-topbar-tools), persists state, keeps song label visible, and flashes on open", () => {
    localStorage.removeItem("wam_main_menu_open");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    const toggle = app.querySelector("[data-menu-toggle]");
    const toolbar = app.querySelector(".wam-topbar-tools");
    const menuBar = app.querySelector(".wam-topbar-menu-bar");
    expect(toggle).toBeTruthy();
    expect(toolbar).toBeTruthy();
    expect(menuBar.contains(app._currentSongLabel)).toBe(true);
    expect(toolbar.hidden).toBe(false);
    expect(toggle.hasAttribute("data-active")).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toolbar.classList.contains("wam-panel-flash")).toBe(false);

    // Collapse
    toggle.click();
    expect(toolbar.hidden).toBe(true);
    expect(toggle.hasAttribute("data-active")).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(localStorage.getItem("wam_main_menu_open")).toBe("0");
    expect(toolbar.classList.contains("wam-panel-flash")).toBe(false);

    // Reopen -> flashes
    toggle.click();
    expect(toolbar.hidden).toBe(false);
    expect(toggle.hasAttribute("data-active")).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(localStorage.getItem("wam_main_menu_open")).toBe("1");
    expect(toolbar.classList.contains("wam-panel-flash")).toBe(true);

    app.remove();
    localStorage.removeItem("wam_main_menu_open");
  });
});
