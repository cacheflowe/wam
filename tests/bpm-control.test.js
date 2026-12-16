import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../src/web-audio/ui/bpm.js";
import "../src/web-audio/ui/transport.js";
import "../src/app/preset-lab.js";
import "../src/visuals/ui/visual-hud.js";
import "../src/web-audio/ui/value-hud.js";
import { Events } from "../src/web-audio/global/events.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";
import { flushGestures, startUndoRecording } from "../src/web-audio/global/undo-recorder.js";

function pointerEv(type, { clientX = 0, clientY = 0, button = 0, pointerId = 1, shiftKey = false } = {}) {
  return new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button, pointerId, shiftKey });
}

describe("<wam-bpm> draggable + click-to-type BPM control", () => {
  beforeEach(() => {
    localStorage.clear();
    undoHistory.clear();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    undoHistory.clear();
    document.location.hash = "";
    vi.restoreAllMocks();
  });

  it("renders attributes, clamps/steps programmatic .value silently, formats values, and supports resetToDefault()", () => {
    const el = document.createElement("wam-bpm");
    el.setAttribute("label", "BPM");
    el.setAttribute("min", "60");
    el.setAttribute("max", "180");
    el.setAttribute("step", "1");
    el.setAttribute("default", "120");
    el.setAttribute("value", "128");
    document.body.appendChild(el);

    const events = [];
    el.addEventListener("slider-input", (e) => events.push(e.detail));

    expect(el.value).toBe(128);
    expect(el.querySelector(".wam-bpm-label").textContent).toBe("BPM");
    expect(el.querySelector(".wam-bpm-val").textContent).toBe("128");
    expect(el.formatValue(128.4)).toBe("128");

    el.value = 300;
    expect(el.value).toBe(180);
    expect(el.prevValue).toBe(128);
    el.value = 10;
    expect(el.value).toBe(60);
    expect(events).toHaveLength(0);

    expect(el.resetToDefault()).toBe(true);
    expect(el.value).toBe(120);
    expect(events).toEqual([{ param: "bpm", label: "BPM", value: 120 }]);
  });

  it("drags vertically/horizontally to change BPM, supports Shift fine precision, clamps, and does not enter edit mode", () => {
    const el = document.createElement("wam-bpm");
    el.setAttribute("min", "40");
    el.setAttribute("max", "200");
    el.setAttribute("step", "1");
    el.setAttribute("value", "120");
    document.body.appendChild(el);

    const events = [];
    el.addEventListener("slider-input", (e) => events.push(e.detail.value));

    el.dispatchEvent(pointerEv("pointerdown", { clientX: 50, clientY: 100 }));
    // Move past 4px threshold to engage drag without jumping
    window.dispatchEvent(pointerEv("pointermove", { clientX: 50, clientY: 94 }));
    expect(el.dragging).toBe(true);
    expect(el.value).toBe(120);

    // Drag up 60px -> +40 BPM (60 / 240 * 160 = 40)
    window.dispatchEvent(pointerEv("pointermove", { clientX: 50, clientY: 34 }));
    expect(el.value).toBe(160);

    // Shift fine drag: move up 30px -> +4 BPM instead of +20 BPM
    window.dispatchEvent(pointerEv("pointermove", { clientX: 50, clientY: 4, shiftKey: true }));
    expect(el.value).toBe(164);

    // Drag far upward -> clamped at max (200)
    window.dispatchEvent(pointerEv("pointermove", { clientX: 50, clientY: -400 }));
    expect(el.value).toBe(200);

    window.dispatchEvent(pointerEv("pointerup", { clientX: 50, clientY: -400 }));
    expect(el.dragging).toBe(false);
    expect(el.editing).toBe(false);
    expect(events.at(-1)).toBe(200);
  });

  it("opens inline text edit on click, commits typed BPM on Enter/blur, cancels on Escape, and stops key propagation", () => {
    const el = document.createElement("wam-bpm");
    el.setAttribute("min", "40");
    el.setAttribute("max", "200");
    el.setAttribute("step", "1");
    el.setAttribute("value", "128");
    document.body.appendChild(el);

    const events = [];
    const leakedKeys = [];
    el.addEventListener("slider-input", (e) => events.push(e.detail.value));
    document.addEventListener("keydown", (e) => leakedKeys.push(e.key));

    // Tap (<4px movement) -> enters edit mode
    el.dispatchEvent(pointerEv("pointerdown", { clientX: 50, clientY: 20 }));
    window.dispatchEvent(pointerEv("pointermove", { clientX: 51, clientY: 21 }));
    window.dispatchEvent(pointerEv("pointerup", { clientX: 51, clientY: 21 }));

    expect(el.editing).toBe(true);
    const input = el.querySelector("input.wam-bpm-input");
    expect(input.hidden).toBe(false);
    expect(input.value).toBe("128");

    // Typing + Enter commits & clamps; keystrokes do not bubble to document shortcuts
    input.value = "142";
    const keyEv = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(keyEv);
    expect(el.editing).toBe(false);
    expect(el.value).toBe(142);
    expect(events).toEqual([142]);
    expect(leakedKeys).toEqual([]);

    // Out-of-range typed value clamps to max
    el.beginEdit();
    input.value = "999";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(el.value).toBe(200);
    expect(events).toEqual([142, 200]);

    // Escape cancels without changing value
    el.beginEdit();
    input.value = "75";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(el.editing).toBe(false);
    expect(el.value).toBe(200);
    expect(events).toEqual([142, 200]);

    // Blur commits valid number, and ignores garbage input
    el.beginEdit();
    input.value = "96";
    input.dispatchEvent(new FocusEvent("blur"));
    expect(el.editing).toBe(false);
    expect(el.value).toBe(96);
    expect(events).toEqual([142, 200, 96]);

    el.beginEdit();
    input.value = "abc";
    input.dispatchEvent(new FocusEvent("blur"));
    expect(el.value).toBe(96);
    expect(events).toEqual([142, 200, 96]);
  });

  it("supports wheel and keyboard arrow nudging", () => {
    const el = document.createElement("wam-bpm");
    el.setAttribute("min", "40");
    el.setAttribute("max", "200");
    el.setAttribute("step", "1");
    el.setAttribute("value", "120");
    document.body.appendChild(el);

    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    expect(el.value).toBe(121);

    el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true, cancelable: true }));
    expect(el.value).toBe(131);

    el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(el.value).toBe(130);
  });

  it("replaces BPM controls across <wam-transport>, <preset-lab>, and <wam-visual-hud> with undo & HUD support", () => {
    startUndoRecording(document);

    // 1. <wam-transport> uses <wam-bpm> and records both drag and typed edits into undoHistory + Value HUD
    const ctx = new AudioContext();
    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 128, color: "#fff" });

    const bpmEl = transport._bpmSlider;
    expect(bpmEl.tagName.toLowerCase()).toBe("wam-bpm");
    expect(transport.bpm).toBe(128);

    const huds = [];
    const onHud = (e) => huds.push(e.detail);
    document.addEventListener(Events.VALUE_HUD, onHud);

    try {
      bpmEl.beginEdit();
      const input = bpmEl.querySelector("input.wam-bpm-input");
      input.value = "150";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

      expect(transport.bpm).toBe(150);
      expect(huds.at(-1)).toMatchObject({ label: "Master · BPM", display: "150", startDisplay: "128" });

      flushGestures();
      expect(undoHistory.canUndo).toBe(true);
      undoHistory.undo();
      expect(transport.bpm).toBe(128);
      undoHistory.redo();
      expect(transport.bpm).toBe(150);
    } finally {
      document.removeEventListener(Events.VALUE_HUD, onHud);
      transport.remove();
    }

    // 2. <preset-lab> uses <wam-bpm> for audition clock BPM
    document.location.hash = "#preset-lab&inst=acid";
    const lab = document.createElement("preset-lab");
    document.body.appendChild(lab);
    expect(lab._bpmInput.tagName.toLowerCase()).toBe("wam-bpm");
    lab._bpmInput.beginEdit();
    lab._bpmInput.querySelector("input.wam-bpm-input").value = "140";
    lab._bpmInput
      .querySelector("input.wam-bpm-input")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(lab._bpm).toBe(140);
    expect(lab._clock.bpm).toBe(140);
    lab.remove();

    // 3. <wam-visual-hud> simulator uses <wam-bpm> and preserves active typing during refresh()
    const sim = {
      bpm: 128,
      running: false,
      toggle: vi.fn(),
      triggerManual: vi.fn(),
      setBpm: vi.fn((v) => {
        sim.bpm = v;
      }),
    };
    const hud = document.createElement("wam-visual-hud");
    document.body.appendChild(hud);
    hud.configure({ sim, visible: true });
    const simBpm = hud.querySelector("[data-vhud-sim-bpm]");
    expect(simBpm.tagName.toLowerCase()).toBe("wam-bpm");

    simBpm.beginEdit();
    simBpm.querySelector("input.wam-bpm-input").value = "155";
    hud.refresh();
    expect(simBpm.editing).toBe(true);
    expect(simBpm.querySelector("input.wam-bpm-input").value).toBe("155");

    simBpm
      .querySelector("input.wam-bpm-input")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(sim.setBpm).toHaveBeenCalledWith(155);
    expect(sim.bpm).toBe(155);
    hud.remove();
  });

  it("<wam-slider> shares the compact draggable + click-to-type pill UI with log scale, hint, and dblclick reset", () => {
    const s = document.createElement("wam-slider");
    s.setAttribute("param", "cutoff");
    s.setAttribute("label", "Cutoff");
    s.setAttribute("min", "80");
    s.setAttribute("max", "18000");
    s.setAttribute("step", "1");
    s.setAttribute("scale", "log");
    s.setAttribute("hint", "Hz");
    s.setAttribute("default", "1200");
    s.setAttribute("value", "1200");
    document.body.appendChild(s);

    expect(s.querySelector(".wam-range")).toBeNull();
    expect(s.querySelector(".wam-hint").textContent).toBe("Hz");
    expect(s.querySelector(".wam-bpm-val").textContent).toBe("1200");

    // Click to type a replacement value
    s.dispatchEvent(pointerEv("pointerdown", { clientX: 20, clientY: 20 }));
    window.dispatchEvent(pointerEv("pointerup", { clientX: 20, clientY: 20 }));
    expect(s.editing).toBe(true);

    const input = s.querySelector("input.wam-bpm-input");
    input.value = "4400";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(s.value).toBe(4400);

    // Log-scale drag moves smoothly
    s.dispatchEvent(pointerEv("pointerdown", { clientX: 20, clientY: 100 }));
    window.dispatchEvent(pointerEv("pointermove", { clientX: 20, clientY: 94 }));
    window.dispatchEvent(pointerEv("pointermove", { clientX: 20, clientY: 50 }));
    window.dispatchEvent(pointerEv("pointerup", { clientX: 20, clientY: 50 }));
    expect(s.value).toBeGreaterThan(4400);

    // Double-click resets to default
    s.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(s.value).toBe(1200);
  });

  it("draws bipolar fill bars from zero center outward and reflects min/max/step properties", () => {
    const pan = document.createElement("wam-slider");
    pan.setAttribute("param", "pan");
    pan.setAttribute("label", "Pan");
    pan.setAttribute("min", "-1");
    pan.setAttribute("max", "1");
    pan.setAttribute("step", "0.01");
    pan.setAttribute("value", "0");
    document.body.appendChild(pan);

    const fill = pan.querySelector(".wam-bpm-fill");
    expect(parseFloat(fill.style.left)).toBe(50);
    expect(parseFloat(fill.style.width)).toBe(0);

    pan.value = 0.5;
    expect(parseFloat(fill.style.left)).toBe(50);
    expect(parseFloat(fill.style.width)).toBe(25);

    pan.value = -0.5;
    expect(parseFloat(fill.style.left)).toBe(25);
    expect(parseFloat(fill.style.width)).toBe(25);

    pan.max = "2";
    expect(pan.getAttribute("max")).toBe("2");
  });

  it("supports discrete option lists via values and value-labels attributes", () => {
    const grid = document.createElement("wam-slider");
    grid.setAttribute("param", "subdivision");
    grid.setAttribute("label", "Jump Grid");
    grid.setAttribute("values", "4,8,16");
    grid.setAttribute("value-labels", "÷4,÷8,÷16");
    grid.setAttribute("value", "8");
    document.body.appendChild(grid);

    expect(grid.values).toEqual([4, 8, 16]);
    expect(grid.querySelector(".wam-bpm-val").textContent).toBe("÷8");
    expect(parseFloat(grid.querySelector(".wam-bpm-fill").style.width)).toBe(50);

    // Non-matching value snaps to nearest discrete option
    grid.value = 14;
    expect(grid.value).toBe(16);
    expect(grid.querySelector(".wam-bpm-val").textContent).toBe("÷16");

    // Wheel steps by discrete index
    grid.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
    expect(grid.value).toBe(8);
    expect(grid.querySelector(".wam-bpm-val").textContent).toBe("÷8");

    // Click to type either number or option label
    grid.dispatchEvent(pointerEv("pointerdown", { clientX: 10, clientY: 10 }));
    window.dispatchEvent(pointerEv("pointerup", { clientX: 10, clientY: 10 }));
    const input = grid.querySelector("input.wam-bpm-input");
    input.value = "÷4";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(grid.value).toBe(4);
    expect(grid.querySelector(".wam-bpm-val").textContent).toBe("÷4");
  });
});
