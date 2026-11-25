import { describe, expect, it, beforeEach, afterEach } from "vitest";
import "../src/web-audio/ui/instrument-minimap.js";
import { mountTrack, trackState } from "./helpers/track-harness.js";

function fakeCtrl(color, title) {
  const el = document.createElement("div");
  Object.assign(el, { color, trackTitle: title, muted: false, soloed: false });
  Object.defineProperty(el, "focused", { get: () => el.classList.contains("wam-focused") });
  return el;
}

describe("<wam-instrument-minimap>", () => {
  let map, items;

  beforeEach(() => {
    items = [
      { ctrl: fakeCtrl("#0f0", "Acid"), row: document.createElement("div") },
      { ctrl: fakeCtrl("#f00", "Kick"), row: document.createElement("div") },
    ];
    for (const it of items) {
      it.row.appendChild(it.ctrl);
      document.body.appendChild(it.row);
    }
    map = document.createElement("wam-instrument-minimap");
    map.items = () => items;
    document.body.appendChild(map);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  const entries = () => [...map.querySelectorAll(".wam-mm-item")];

  it("lists instruments in order with their names and colors", () => {
    expect(entries().map((e) => e.textContent.trim())).toEqual(["Acid", "Kick"]);
    expect(entries()[1].style.getPropertyValue("--c")).toBe("#f00");
  });

  it("highlights the focused instrument and shows mute / solo badges", () => {
    items[1].ctrl.classList.add("wam-focused");
    items[0].ctrl.muted = true;
    map.refresh();
    expect(entries()[1].hasAttribute("data-focused")).toBe(true);
    expect(entries()[0].hasAttribute("data-focused")).toBe(false);
    const badge = entries()[0].querySelector(".wam-mm-badge");
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("M");
    items[0].ctrl.soloed = true;
    map.refresh();
    expect(badge.textContent).toBe("S");
  });

  it("click focuses the instrument (the app expands + scrolls to it)", () => {
    let got = null;
    document.addEventListener("wam-instrument-focus", (e) => (got = e.detail.controls), { once: true });
    entries()[1].click();
    expect(got).toBe(items[1].ctrl);
  });

  it("rebuilds when the list changes", () => {
    items.pop();
    map.refresh();
    expect(entries()).toHaveLength(1);
  });

  it("blinks the activity dot when the instrument plays", () => {
    items[0].ctrl.dispatchEvent(new CustomEvent("wam-trigger", { bubbles: true, detail: { velocity: 1 } }));
    expect(entries()[0].hasAttribute("data-hit")).toBe(true);
  });
});

describe("Controls solo API", () => {
  it("setSoloed / toggleSolo go through the solo path (event + strip state)", () => {
    const t = mountTrack(trackState());
    let events = 0;
    t.ctrl.addEventListener("solo-change", () => events++);
    expect(t.ctrl.soloed).toBe(false);
    t.ctrl.setSoloed(true);
    expect(t.ctrl.soloed).toBe(true);
    t.ctrl.setSoloed(true); // no-op
    t.ctrl.toggleSolo();
    expect(t.ctrl.soloed).toBe(false);
    expect(events).toBe(2);
    t.unmount?.();
  });
});
