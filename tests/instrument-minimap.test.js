import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { rowInView } from "../src/web-audio/ui/instrument-minimap.js";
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

  it("marks on-screen panels from their current position, and clears them when scrolled away", () => {
    const rects = { 0: { top: 0, bottom: 300, height: 300 }, 1: { top: 300, bottom: 700, height: 400 } };
    items.forEach((it, i) => (it.row.getBoundingClientRect = () => rects[i]));
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
    map.updateInView();
    expect(entries().map((e) => e.hasAttribute("data-in-view"))).toEqual([true, true]);
    // Scroll down: the first panel leaves the viewport — its mark must clear.
    rects[0] = { top: -400, bottom: -100, height: 300 };
    rects[1] = { top: -100, bottom: 300, height: 400 };
    map.updateInView();
    expect(entries().map((e) => e.hasAttribute("data-in-view"))).toEqual([false, true]);
  });

  it("survives disconnect / reconnect without stale marks", () => {
    items.forEach((it) => (it.row.getBoundingClientRect = () => ({ top: -500, bottom: -200, height: 300 })));
    map.remove();
    document.body.appendChild(map);
    expect(entries().some((e) => e.hasAttribute("data-in-view"))).toBe(false);
  });

  it("rowInView ignores slivers and empty rows", () => {
    expect(rowInView({ top: 590, bottom: 900, height: 310 }, 600)).toBe(false); // 10px peeking in
    expect(rowInView({ top: 500, bottom: 900, height: 400 }, 600)).toBe(true);
    expect(rowInView({ top: 580, bottom: 610, height: 30 }, 600)).toBe(true); // short row, mostly visible
    expect(rowInView({ top: 0, bottom: 0, height: 0 }, 600)).toBe(false);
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
