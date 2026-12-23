import { describe, it, expect, afterEach, vi } from "vitest";
import { installTouchButtonBlur } from "../src/web-audio/ui/touch-focus.js";
import { injectThemeCSS } from "../src/web-audio/ui/theme-css.js";
import { injectControlsCSS } from "../src/web-audio/ui/controls-css.js";

function makePointerEvent(type, { pointerType = "touch", pointerId = 1, bubbles = true } = {}) {
  const ev = new Event(type, { bubbles, cancelable: true });
  Object.defineProperty(ev, "pointerType", { value: pointerType });
  Object.defineProperty(ev, "pointerId", { value: pointerId });
  return ev;
}

describe("touch button blur & sticky focus/hover guards", () => {
  let teardown = null;

  afterEach(() => {
    teardown?.();
    teardown = null;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("blurs a toggle button after a touch tap (pointerdown -> pointerup -> click)", async () => {
    const container = document.createElement("div");
    const btn = document.createElement("button");
    btn.className = "wam-toggle-btn";
    btn.textContent = "Ctrl";
    container.appendChild(btn);
    document.body.appendChild(container);

    teardown = installTouchButtonBlur(container);
    btn.focus();
    expect(document.activeElement).toBe(btn);

    btn.dispatchEvent(makePointerEvent("pointerdown"));
    btn.dispatchEvent(makePointerEvent("pointerup"));
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    await Promise.resolve();
    expect(document.activeElement).not.toBe(btn);
  });

  it("blurs the originally pressed button on touch pointercancel", async () => {
    const container = document.createElement("div");
    const btn = document.createElement("button");
    btn.textContent = "FX";
    container.appendChild(btn);
    document.body.appendChild(container);

    teardown = installTouchButtonBlur(container);
    btn.focus();
    btn.dispatchEvent(makePointerEvent("pointerdown", { pointerId: 7 }));
    // Release dispatched on container (finger dragged off button)
    container.dispatchEvent(makePointerEvent("pointercancel", { pointerId: 7 }));
    await Promise.resolve();
    expect(document.activeElement).not.toBe(btn);
  });

  it("preserves focus for keyboard click activation (detail === 0)", async () => {
    const container = document.createElement("div");
    const btn = document.createElement("button");
    btn.textContent = "Seq";
    container.appendChild(btn);
    document.body.appendChild(container);

    teardown = installTouchButtonBlur(container);
    btn.focus();
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    await Promise.resolve();
    expect(document.activeElement).toBe(btn);
  });

  it("never blurs text <input> or <select> elements on touch release", async () => {
    const container = document.createElement("div");
    const input = document.createElement("input");
    input.type = "text";
    const select = document.createElement("select");
    select.appendChild(new Option("A", "a"));
    container.append(input, select);
    document.body.appendChild(container);

    teardown = installTouchButtonBlur(container);
    input.focus();
    input.dispatchEvent(makePointerEvent("pointerdown"));
    input.dispatchEvent(makePointerEvent("pointerup"));
    await Promise.resolve();
    expect(document.activeElement).toBe(input);

    select.focus();
    select.dispatchEvent(makePointerEvent("pointerdown"));
    select.dispatchEvent(makePointerEvent("pointerup"));
    await Promise.resolve();
    expect(document.activeElement).toBe(select);
  });

  it("is idempotent when called multiple times on the same root", () => {
    const container = document.createElement("div");
    const addSpy = vi.spyOn(container, "addEventListener");
    teardown = installTouchButtonBlur(container);
    const firstCount = addSpy.mock.calls.length;
    expect(firstCount).toBeGreaterThan(0);

    const secondTeardown = installTouchButtonBlur(container);
    expect(addSpy.mock.calls.length).toBe(firstCount);
    secondTeardown();
  });

  it("injects :focus:not(:focus-visible) / touch focus resets and gates .wam-toggle-btn:hover behind @media (hover: hover)", () => {
    injectThemeCSS();
    const themeCss = document.getElementById("wam-theme-tokens")?.textContent ?? "";
    expect(themeCss).toContain("button:focus:not(:focus-visible)");
    expect(themeCss).toContain("@media (hover: none), (pointer: coarse)");
    expect(themeCss).toContain("--pico-box-shadow: none");

    injectControlsCSS();
    const controlsStyle = [...document.head.querySelectorAll("style")].find((s) =>
      s.textContent.includes(".wam-toggle-btn:hover"),
    );
    expect(controlsStyle).toBeTruthy();
    expect(controlsStyle.textContent).toMatch(/@media\s*\(hover:\s*hover\)\s*\{[^}]*\.wam-toggle-btn:hover/);
  });
});
