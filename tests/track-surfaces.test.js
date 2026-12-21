import { describe, expect, it, vi, afterEach } from "vitest";
import { LaunchpadSequencer } from "../src/web-audio/midi/launchpad-sequencer.js";
import "../src/web-audio/ui/sequencer-overview.js";
import "../src/web-audio/instruments/registry.js";
import "../src/app/playground.js";
import { isDrumTrack } from "../src/web-audio/ui/track-surface.js";

const press = (el) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));

function track(title, { len = 16, role = null, slots = 1, seq = true } = {}) {
  const t = Object.assign(new EventTarget(), {
    trackTitle: title,
    color: "#f50",
    muted: false,
    soloed: false,
    focused: false,
    collapsed: true,
    _instrument: role ? { patternRole: role } : null,
    sequencer: seq
      ? { steps: Array.from({ length: len }, (_, i) => ({ active: i === len - 1 })), pageOffset: 0, toggleStep: vi.fn() }
      : null,
    jam: vi.fn(),
    toggleMute() {
      this.muted = !this.muted;
    },
  });
  if (slots > 1) {
    t.jamSlotCount = slots;
    t.jamSlotLabels = ["S1", "S5", "S9", "S13"];
    t.jamSlot = vi.fn();
  }
  return t;
}

function driverWith(tracks) {
  const lp = new LaunchpadSequencer(new EventTarget());
  lp.setInstrumentsProvider(() => tracks);
  return lp;
}

describe("Track surfaces: <wam-step-matrix> and <wam-jam-pads>", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("stacks every bar of a 64-step pattern and toggles absolute steps", () => {
    const long = track("Bass", { len: 64 });
    long.sequencer.pageOffset = 32; // its step grid shows bar 3
    const short = track("Kick", { len: 16, role: "kick" });
    const el = document.createElement("wam-step-matrix");
    el.driver = driverWith([long, short]);
    document.body.appendChild(el);

    const rows = el.querySelectorAll(".wam-so-row");
    const bars = rows[0].querySelectorAll(".wam-so-steps");
    expect(bars).toHaveLength(4);
    expect(rows[0].querySelectorAll(".wam-so-cell")).toHaveLength(64);
    expect(rows[1].querySelectorAll(".wam-so-steps")).toHaveLength(1);
    expect(bars[2].hasAttribute("data-page-bar")).toBe(true);
    expect(rows[0].querySelector('[data-step="63"]').hasAttribute("data-on")).toBe(true);

    press(rows[0].querySelector('[data-step="40"]'));
    expect(long.sequencer.toggleStep).toHaveBeenCalledWith(40);
  });

  it("rebuilds a row's bars when its pattern length changes", () => {
    const t = track("Bass", { len: 16 });
    const lp = driverWith([t]);
    const el = document.createElement("wam-step-matrix");
    el.driver = lp;
    document.body.appendChild(el);
    expect(el.querySelectorAll(".wam-so-steps")).toHaveLength(1);
    t.sequencer.steps = Array.from({ length: 32 }, () => ({ active: false }));
    el.render();
    expect(el.querySelectorAll(".wam-so-steps")).toHaveLength(2);
  });

  it("jam pads: All shows every track; Drums shows only drum tracks with slicer slots as full pads", () => {
    const kick = track("Kick", { role: "kick" });
    const bass = track("Bass", { role: "bass" });
    const slicer = track("Slicer", { role: "slicer", slots: 4 });
    const el = document.createElement("wam-jam-pads");
    el.setAttribute("tabs", "");
    el.driver = driverWith([kick, bass, slicer]);
    document.body.appendChild(el);

    expect(el.querySelectorAll(".wam-so-pad")).toHaveLength(3);
    expect(el.querySelectorAll(".wam-so-subpad")).toHaveLength(4);

    press(el.querySelector('[data-jam-mode="drums"]'));
    expect(el.mode).toBe("drums");
    const pads = el.querySelectorAll(".wam-so-pad");
    expect(pads).toHaveLength(5); // kick + 4 slicer slots
    expect([...pads].map((p) => p.textContent)).toEqual(["Kick", "Slicer · S1", "Slicer · S5", "Slicer · S9", "Slicer · S13"]);

    press(pads[3]);
    expect(slicer.jamSlot).toHaveBeenCalledWith(2);
    press(pads[0]);
    expect(kick.jam).toHaveBeenCalled();
  });

  it("classifies drum tracks by pattern role", () => {
    expect(isDrumTrack(track("K", { role: "kick" }))).toBe(true);
    expect(isDrumTrack(track("H", { role: "hat" }))).toBe(true);
    expect(isDrumTrack(track("B", { role: "bass" }))).toBe(false);
  });

  it("the Launchpad panel hosts both surfaces and swaps them by mode", () => {
    const lp = driverWith([track("Kick", { role: "kick", len: 32 })]);
    const el = document.createElement("wam-sequencer-overview");
    el.driver = lp;
    document.body.appendChild(el);
    const matrix = el.querySelector("wam-step-matrix");
    const pads = el.querySelector("wam-jam-pads");
    expect(matrix.hidden).toBe(false);
    expect(pads.hidden).toBe(true);
    expect(matrix.querySelectorAll(".wam-so-steps")).toHaveLength(2);

    press(el.querySelector('[data-mode="jam"]'));
    el.render(); // driver notifications are batched
    expect(matrix.hidden).toBe(true);
    expect(pads.hidden).toBe(false);
    expect(pads.querySelectorAll(".wam-so-pad")).toHaveLength(1);
  });

  it("playground: view-bar Pads / Steps / Keys open the shared surfaces in the dock sheet", () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const perform = app.querySelector('[data-tool-group="perform"]');
    const bar = app._viewBar;
    const padsBtn = bar.querySelector('[data-dock-toggle="pads"]');
    const stepsBtn = bar.querySelector('[data-dock-toggle="steps"]');
    expect(perform.querySelector("[data-dock-toggle]")).toBeNull(); // moved out of the menu
    // Menu buttons get the floating pop-up tooltip (outside the side column, so it isn't clipped).
    const evolveBtn = perform.querySelector('[data-drawer-launcher="evolve"]');
    expect(evolveBtn?.getAttribute("data-tip")).toBeTruthy();
    expect(evolveBtn.hasAttribute("title")).toBe(false);
    evolveBtn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    const tip = document.body.querySelector(":scope > .wam-float-tip");
    expect(tip?.hidden).toBe(false);
    expect(tip.textContent).toBe(evolveBtn.getAttribute("data-tip"));
    evolveBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(tip.hidden).toBe(true);

    padsBtn.click();
    expect(app._dockSheet.hidden).toBe(false);
    expect(app._dockSheet.querySelector("wam-jam-pads")).toBe(app._jamPadsEl);
    expect(padsBtn.hasAttribute("data-active")).toBe(true);

    stepsBtn.click();
    expect(app._dockSheet.querySelector("wam-step-matrix")).toBe(app._stepMatrixEl);
    expect(padsBtn.hasAttribute("data-active")).toBe(false);

    stepsBtn.click();
    expect(app._dockSheet.hidden).toBe(true);

    const keysBtn = bar.querySelector('[data-dock-toggle="keys"]');
    keysBtn.click();
    expect(app._dockSheet.querySelector("wam-piano-keys")).toBe(app._pianoKeysEl);
    expect(app._pianoKeysEl.querySelectorAll("[data-lk-key]")).toHaveLength(25);
    keysBtn.click();
    expect(app._dockSheet.hidden).toBe(true);

    // + Add Instrument sits at the bottom of the rack and is the only way in: no menu
    // launcher, no drawer panel, no footer button.
    expect(app._listWrap.lastElementChild).toBe(app._rackAddWrap);
    expect(app._rackAddWrap.firstElementChild).toBe(app._rackAddBtn);
    expect(app.querySelector('[data-drawer-launcher="add"]')).toBeNull();
    expect(app.querySelector(".wam-footer-add")).toBeNull();
    expect(app._drawer.contains(app._addMenuEl)).toBe(false);

    // The menu opens inside the button's box; picking a type adds it and closes the menu.
    const menu = app._addMenuEl;
    expect(menu.hidden).toBe(true);
    app._rackAddBtn.click();
    expect(menu.hidden).toBe(false);
    expect(app._rackAddBtn.getAttribute("aria-expanded")).toBe("true");
    app._rackAddBtn.click();
    expect(menu.hidden).toBe(true);
    app._rackAddBtn.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.hidden).toBe(true);
    app._rackAddBtn.click();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(menu.hidden).toBe(true);
    app._rackAddBtn.click();
    const before = app._instruments.length;
    menu.querySelector(".wam-palette-btn:not([data-paste-instrument])").click();
    expect(app._instruments.length).toBe(before + 1);
    expect(menu.hidden).toBe(true);

    // Auto: in the view bar's Song group; settings panel shows under the bar only while on.
    const pop = bar.querySelector(".wam-auto-pop");
    expect(bar.contains(app._autoToggleBtn)).toBe(true);
    expect(pop.hidden).toBe(true);
    app._autoToggleBtn.click();
    expect(pop.hidden).toBe(false);
    app._autoToggleBtn.click();
    expect(pop.hidden).toBe(true);
  });

  it("piano keys: each finger holds its own key (chords) and Oct buttons shift the range", async () => {
    await import("../src/web-audio/ui/piano-keys.js");
    let base = 48;
    const fake = {
      get baseMidi() {
        return base;
      },
      get state() {
        return { baseMidi: base, octaveOffset: (base - 48) / 12, focusedTitle: "Keys", focusedColor: "#0af" };
      },
      pressKey: vi.fn(),
      releaseKey: vi.fn(),
      shiftOctave: vi.fn((d) => (base += 12 * d)),
    };
    const el = document.createElement("wam-piano-keys");
    el.setAttribute("toolbar", "");
    el.controller = fake;
    document.body.appendChild(el);
    const key = (semi) => el.querySelector(`[data-lk-key="${semi}"]`);
    const down = (semi, pointerId) => key(semi).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId }));
    const up = (pointerId) => window.dispatchEvent(new PointerEvent("pointerup", { pointerId }));

    down(0, 1);
    down(4, 2);
    down(7, 3);
    expect(fake.pressKey.mock.calls.map((c) => c[0])).toEqual([48, 52, 55]);
    up(2); // lift only the E
    expect(fake.releaseKey.mock.calls.map((c) => c[0])).toEqual([52]);
    expect(key(0).hasAttribute("data-pressed")).toBe(true);
    expect(key(4).hasAttribute("data-pressed")).toBe(false);
    up(1);
    up(3);
    expect(fake.releaseKey).toHaveBeenCalledTimes(3);

    el.querySelector('[data-oct="1"]').click();
    expect(fake.shiftOctave).toHaveBeenCalledWith(1);
    el.render();
    down(0, 4);
    expect(fake.pressKey).toHaveBeenLastCalledWith(60, 0.85);
    expect(el.querySelector(".wam-pk-target").textContent).toContain("Keys");
  });

  it("piano keys: standalone keyboard fits more octaves on wide screens, centred on the Launchkey range", async () => {
    const { keyLayout } = await import("../src/web-audio/ui/piano-keys.js");
    expect(keyLayout(2).whites).toHaveLength(15);
    expect(keyLayout(4).blacks).toHaveLength(20);
    const fake = {
      baseMidi: 48,
      get state() {
        return { baseMidi: 48, octaveOffset: 0 };
      },
      pressKey: vi.fn(),
      releaseKey: vi.fn(),
    };
    const el = document.createElement("wam-piano-keys");
    el.setAttribute("toolbar", "");
    el.controller = fake;
    Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 1200 }); // 35 white keys fit → 4 octaves
    document.body.appendChild(el);
    expect(el.octaves).toBe(4);
    expect(el.querySelectorAll("[data-lk-key]")).toHaveLength(49);
    el.querySelector('[data-lk-key="0"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 9 }));
    expect(fake.pressKey).toHaveBeenLastCalledWith(36, 0.85); // one octave added below C3
    expect(el.querySelector(".wam-pk-range").textContent).toBe("C2–C6");

    // Without the toolbar (inside the Launchkey map) it stays at 2 octaves.
    const compact = document.createElement("wam-piano-keys");
    compact.controller = fake;
    Object.defineProperty(compact, "clientWidth", { configurable: true, get: () => 1200 });
    document.body.appendChild(compact);
    expect(compact.querySelectorAll("[data-lk-key]")).toHaveLength(25);
  });
});
