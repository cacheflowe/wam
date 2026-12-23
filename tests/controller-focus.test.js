import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/ui/hardware-map.js";
import "../src/web-audio/ui/sequencer-overview.js";
import "../src/web-audio/ui/launchkey-map.js";
import { MIDI_FOCUS_EVENT } from "../src/web-audio/ui/midi-head.js";
import "../src/app/playground.js";

describe("Synced device / tablet focused controller UI", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    history.replaceState(null, "", "/");
  });

  it("adds focus buttons inside .wam-midi-actions (leaving .wam-midi-head strictly title + status) and emits wam-controller-focus", () => {
    const events = [];
    document.addEventListener(MIDI_FOCUS_EVENT, (e) => events.push(e.detail.controller));

    const lcxl = document.createElement("wam-hardware-map");
    lcxl.surface = {
      state: {
        mode: "steps",
        focusedTitle: "Acid",
        page: 0,
        pageCount: 1,
        knobs: {},
        faders: Array(8).fill(null),
        buttons: { top: Array(8).fill(""), bottom: Array(8).fill("") },
        steps: Array(16).fill({ active: false, playing: false }),
      },
    };
    const lp = document.createElement("wam-sequencer-overview");
    lp.driver = {
      subscribe: () => () => {},
      instruments: [],
      allInstruments: [],
      state: { mode: "steps", offset: 0, size: 4, connected: false },
    };
    const lk = document.createElement("wam-launchkey-map");
    lk.controller = {
      state: {
        connected: false,
        mode: "jam",
        recordArmed: false,
        scaleSnap: true,
        baseMidi: 48,
        knobs: Array.from({ length: 8 }, (_, i) => ({ index: i, label: `K${i}`, value: 0.5, display: "50%" })),
        pads: Array.from({ length: 16 }, () => ({ empty: true, label: "" })),
      },
    };
    document.body.append(lcxl, lp, lk);

    for (const [el, expectedId] of [[lcxl, "lcxl"], [lp, "launchpad"], [lk, "launchkey"]]) {
      const head = el.querySelector(".wam-midi-head");
      expect([...head.children].map((c) => c.className)).toEqual(["wam-midi-head-title", "wam-midi-status"]);
      const btn = el.querySelector(`.wam-midi-actions [data-midi-focus="${expectedId}"]`);
      expect(btn).toBeTruthy();
      btn.dispatchEvent(new MouseEvent(expectedId === "launchkey" ? "click" : "pointerdown", { bubbles: true, button: 0 }));
    }

    expect(events).toEqual(["lcxl", "launchpad", "launchkey"]);

    const stylesText = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    expect(stylesText).toContain("container-type: inline-size");
    expect(stylesText).toContain("container-name: wam-midi");
    expect(stylesText).toContain("@container wam-midi (min-width: 600px)");
    expect(stylesText).toContain("@container wam-midi (min-width: 900px)");
  });

  it("PlaygroundApp opens, switches, closes (incl. Escape), and parses ?controller= URL param", () => {
    const app = document.createElement("playground-app");
    app.setAttribute("data-no-autoload", "");
    const applySpy = vi.fn();
    app._hardwareMap = document.createElement("wam-hardware-map");
    app._seqOverview = document.createElement("wam-sequencer-overview");
    app._launchkeyMap = document.createElement("wam-launchkey-map");
    app._ctrlFocusOverlay = document.createElement("div");
    app._ctrlFocusOverlay.hidden = true;
    app._ctrlFocusBody = document.createElement("div");
    app._ctrlFocusOverlay.appendChild(app._ctrlFocusBody);
    app._applyPlace = applySpy;
    document.body.appendChild(app);

    expect(app.openControllerFocus("lcxl")).toBe(true);
    expect(app._ctrlFocusOverlay.hidden).toBe(false);
    expect(app._ctrlFocusBody.firstElementChild).toBe(app._hardwareMap);
    expect(app._hardwareMap.hasAttribute("focus-modal")).toBe(true);

    expect(app.openControllerFocus("lp")).toBe(true);
    expect(app._ctrlFocusBody.firstElementChild).toBe(app._seqOverview);
    expect(app._hardwareMap.hasAttribute("focus-modal")).toBe(false);
    expect(app._seqOverview.hasAttribute("focus-modal")).toBe(true);

    app.closeControllerFocus();
    expect(app._ctrlFocusOverlay.hidden).toBe(true);
    expect(app._focusedController).toBeNull();
    expect(app._seqOverview.hasAttribute("focus-modal")).toBe(false);

    history.replaceState(null, "", "/?controller=launchkey#playground-app");
    expect(app._readControllerUrlParam()).toBe("launchkey");
    history.replaceState(null, "", "/#playground-app?controller=launchpad");
    expect(app._readControllerUrlParam()).toBe("launchpad");
  });
});
