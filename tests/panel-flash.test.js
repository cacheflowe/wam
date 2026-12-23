import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";

describe("panel toggle border flash (.wam-panel-flash)", () => {
  let ctx;
  let ctrl;

  beforeEach(() => {
    vi.useFakeTimers();
    ctx = new AudioContext();
    ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { color: "#8f0" });
  });

  afterEach(() => {
    ctrl?.remove();
    vi.useRealTimers();
  });

  const flashed = (el) => el?.classList.contains("wam-panel-flash") ?? false;

  it("flashes Seq, Ctrl, and FX strip panels on user open, never on close", () => {
    // Initially nothing flashes
    expect(ctrl.querySelectorAll(".wam-panel-flash")).toHaveLength(0);

    // Open Seq
    ctrl._seqBtn.click();
    expect(flashed(ctrl._seqSection)).toBe(true);
    vi.advanceTimersByTime(800);
    expect(flashed(ctrl._seqSection)).toBe(false);

    // Close Seq -> no flash
    ctrl._seqBtn.click();
    expect(flashed(ctrl._seqSection)).toBe(false);

    // Open Ctrl (no Ctrl stages open by default -> flashes Ctrl bar)
    ctrl._ctrlBtn.click();
    expect(flashed(ctrl._ctrlBar)).toBe(true);
    vi.advanceTimersByTime(800);

    // Open a Ctrl stage then close & reopen Ctrl -> flashes Ctrl bar + open stage
    const firstCtrlId = [...ctrl._ctrlStages.keys()][0];
    ctrl.setCtrlSectionOpen(firstCtrlId, true);
    ctrl._ctrlBtn.click(); // close
    expect(flashed(ctrl._ctrlBar)).toBe(false);
    ctrl._ctrlBtn.click(); // reopen
    expect(flashed(ctrl._ctrlBar)).toBe(true);
    expect(flashed(ctrl._ctrlStages.get(firstCtrlId).el)).toBe(true);
    vi.advanceTimersByTime(800);

    // Open FX -> flashes FX bar
    const fxBar = ctrl._fxUnit.querySelector("[data-fx-bar]");
    ctrl._fxBtn.click();
    expect(flashed(fxBar)).toBe(true);
    vi.advanceTimersByTime(800);
    expect(flashed(fxBar)).toBe(false);

    // Close FX -> no flash
    ctrl._fxBtn.click();
    expect(flashed(fxBar)).toBe(false);
  });

  it("flashes individual Ctrl, Seq, and FX sub-panels on pill open, never on close", () => {
    // Ctrl sub-panel pill
    const firstCtrl = [...ctrl._ctrlStages.values()][0];
    firstCtrl.btn.click();
    expect(flashed(firstCtrl.el)).toBe(true);
    vi.advanceTimersByTime(800);
    firstCtrl.btn.click(); // close
    expect(flashed(firstCtrl.el)).toBe(false);

    // Seq sub-panel pill (pick a closed one)
    const closedSeq = [...ctrl._seqStages.values()].find((s) => s.el.hidden);
    expect(closedSeq).toBeTruthy();
    closedSeq.btn.click();
    expect(flashed(closedSeq.el)).toBe(true);
    vi.advanceTimersByTime(800);
    closedSeq.btn.click(); // close
    expect(flashed(closedSeq.el)).toBe(false);

    // FX stage pill (pick a closed one)
    const closedFx = [...ctrl._fxUnit._stages.values()].find((s) => s.el.hidden);
    expect(closedFx).toBeTruthy();
    closedFx.btn.click();
    expect(flashed(closedFx.el)).toBe(true);
    vi.advanceTimersByTime(800);
    closedFx.btn.click(); // close
    expect(flashed(closedFx.el)).toBe(false);
  });

  it("All pills flash only newly opened sub-panels", () => {
    // Ctrl: open first stage programmatically, then click All
    const ctrlEntries = [...ctrl._ctrlStages.values()];
    ctrl.setCtrlSectionOpen([...ctrl._ctrlStages.keys()][0], true);
    ctrl._ctrlAllBtn.click();
    expect(flashed(ctrlEntries[0].el)).toBe(false);
    expect(ctrlEntries.slice(1).every((e) => flashed(e.el))).toBe(true);
    vi.advanceTimersByTime(800);

    // Seq: default has Steps (the last stage) open, click All
    const seqEntries = [...ctrl._seqStages.values()];
    ctrl._seqAllBtn.click();
    expect(flashed(seqEntries.at(-1).el)).toBe(false);
    expect(seqEntries.slice(0, -1).every((e) => flashed(e.el))).toBe(true);
    vi.advanceTimersByTime(800);

    // FX: open first stage programmatically, then click All
    const fxKeys = [...ctrl._fxUnit._stages.keys()];
    const fxEntries = [...ctrl._fxUnit._stages.values()];
    ctrl._fxUnit.setStageOpen(fxKeys[0], true);
    ctrl._fxUnit._fxAllBtn.click();
    expect(flashed(fxEntries[0].el)).toBe(false);
    expect(fxEntries.slice(1).every((e) => flashed(e.el))).toBe(true);
  });

  it("does not flash on programmatic open calls", () => {
    const firstCtrlId = [...ctrl._ctrlStages.keys()][0];
    const firstFxId = [...ctrl._fxUnit._stages.keys()][0];
    ctrl.setAllPanels(true);
    ctrl.setCtrlSectionOpen(firstCtrlId, true);
    ctrl._fxUnit.setStageOpen(firstFxId, true);
    expect(ctrl.querySelectorAll(".wam-panel-flash")).toHaveLength(0);
  });

  it("removes .wam-panel-flash after fallback timeout", () => {
    ctrl._seqBtn.click();
    expect(flashed(ctrl._seqSection)).toBe(true);
    vi.advanceTimersByTime(749);
    expect(flashed(ctrl._seqSection)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(flashed(ctrl._seqSection)).toBe(false);
  });
});
