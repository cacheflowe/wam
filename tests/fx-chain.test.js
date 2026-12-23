import { describe, it, expect, vi, afterEach } from "vitest";
import { FxChain, FX_STAGE_IDS } from "../src/web-audio/fx/fx-chain.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";
import "../src/web-audio/fx/fx-unit.js";
import "../src/web-audio/ui/transport.js";

const SAMPLE_FX = {
  eqLowGain: 3.5, eqLowFreq: 140, eqMidGain: -4.5, eqMidFreq: 1200, eqMidQ: 1.8, eqHighGain: 2.5, eqHighFreq: 7500,
  wahWet: 0.45, wahBaseFreq: 420, wahSensitivity: 0.7, wahQ: 8, wahLfo: 0.25, wahRate: 2.2,
  phaserWet: 0.35, phaserRate: 0.8, phaserDepth: 0.65, phaserFeedback: 0.55, phaserCenter: 1100, phaserSpread: 0.8,
  tremoloDepth: 0.5, tremoloRate: 6, tremoloSync: 1, tremoloDiv: 2, tremoloShape: 2, tremoloSpread: 0.75,
  reverbWet: 0.3, reverbDecay: 4, reverbPreDelay: 20, reverbHpFreq: 120, reverbLpFreq: 6000, reverbDamping: 0.4, reverbWidth: 0.8,
  delayInterval: 0.5, delayFeedback: 0.5, delayMix: 0.25, delayFilterSweep: -0.3, delayModulation: 0.2, delayPingPong: 1,
  chorusVoices: 4, chorusRate: 1.5, chorusDepth: 0.6, chorusDelay: 12, chorusFeedback: 0.1, chorusWet: 0.4, chorusSpread: 0.7, chorusShape: 1,
  filterSweep: 0.2, filterQ: 2,
  punchMix: 0.4, punchThreshold: -20, punchRatio: 6, punchAttack: 12, punchRelease: 150, punchMakeup: 6,
  driveMix: 0.4, driveAmount: 0.6, driveTone: 5500, driveMode: 1,
  widthAmount: 1.5, widthHaas: 6, widthMonoBass: 1, widthMonoFreq: 140,
  compAmount: 0.5, compAttack: 20, compRelease: 300, compSync: 1, compReleaseBeats: 2, compThreshold: 0.3,
  limiterEnabled: 1, limiterThreshold: -9, limiterDrive: 4.5,
};

describe("FxChain (headless)", () => {
  it("round-trips every param through set()/toJSON()", () => {
    const fx = new FxChain(new AudioContext());
    fx.fromJSON(SAMPLE_FX);
    const out = fx.toJSON();
    for (const [k, v] of Object.entries(SAMPLE_FX)) expect(out[k], k).toBeCloseTo(v, 5);
  });

  it("constructor options seed the params; sparse toJSON emits non-defaults while toFullJSON includes all defaults", () => {
    const fx = new FxChain(new AudioContext(), { bpm: 128, reverbWet: 0.15, delayInterval: 0.75 });
    expect(fx.toJSON()).toEqual({ reverbWet: 0.15 });
    expect(fx.toFullJSON()).toMatchObject({ reverbWet: 0.15, delayInterval: 0.75, delayMix: 0, filterQ: 0.7, compReleaseBeats: 3, limiterEnabled: 0, limiterThreshold: -1.5, limiterDrive: 0 });
    expect(fx.limiter.enabled).toBe(false);
    expect(fx.bpm).toBe(128);
  });

  it("tempo-synced compressor release follows bpm", () => {
    const fx = new FxChain(new AudioContext(), { bpm: 120, compSync: 1, compReleaseBeats: 2 }); // 1/4 = 1 beat
    expect(fx.compressor.release).toBeCloseTo(0.5);
    fx.bpm = 60;
    expect(fx.compressor.release).toBeCloseTo(1);
    fx.set("compSync", 0);
    expect(fx.compressor.release).toBeCloseTo(0.2); // free release (200 ms default)
  });

  it("normalizes legacy saves (including string chorusShape & tremoloShape)", () => {
    const { params, legacy } = FxChain.normalize({
      chorusShape: "triangle",
      tremoloShape: "square",
      lpFreq: 3000,
      delayFilterFreq: 900,
      compSourceId: "x",
    });
    expect(params).toEqual({ chorusShape: 1, tremoloShape: 2 });
    expect(legacy).toEqual({ lpFreq: 3000, delayFilterFreq: 900 });
  });

  it("clamps EQ gains/frequencies and keeps transparent 0 dB defaults", () => {
    const fx = new FxChain(new AudioContext());
    expect(fx.eq.lowGain).toBe(0);
    expect(fx.eq.midGain).toBe(0);
    expect(fx.eq.highGain).toBe(0);

    fx.set("eqLowGain", 40);
    fx.set("eqMidGain", -40);
    expect(fx.eq.lowGain).toBe(15);
    expect(fx.eq.midGain).toBe(-15);
  });

  it("supports Ping-Pong delay panning and click-free BPM/interval updates", () => {
    const fx = new FxChain(new AudioContext(), { bpm: 120, delayInterval: 0.5, delayMix: 0.4 });
    expect(fx.delay.pingPong).toBe(0);
    expect(fx.delay._panL.pan.value).toBe(0);
    expect(fx.delay._panR.pan.value).toBe(0);

    fx.set("delayPingPong", 1);
    expect(fx.delay.pingPong).toBe(1);
    expect(fx.delay._panL.pan.value).toBe(-1);
    expect(fx.delay._panR.pan.value).toBe(1);

    const spyL = vi.spyOn(fx.delay._delay.delayTime, "setTargetAtTime");
    const spyR = vi.spyOn(fx.delay._delayR.delayTime, "setTargetAtTime");
    fx.bpm = 60;
    expect(spyL).toHaveBeenCalledWith(0.5, 0, 0.02);
    expect(spyR).toHaveBeenCalledWith(0.5, 0, 0.02);
    expect(fx.delay.delayTime).toBeCloseTo(0.5, 4);
  });

  it("keeps idle FX stages unallocated/bypassed until engaged, shares Reverb IR cache, and tears down cleanly", async () => {
    const ctx = new AudioContext();
    const fx = new FxChain(ctx, { bpm: 120, tremoloSync: 1, tremoloDiv: 2 }); // all stages dry/default

    // 1. Everything heavy stays unallocated/bypassed while dry
    expect(fx.reverb._convolver.buffer).toBeNull();
    expect(fx.chorus._voices).toHaveLength(0);
    expect(fx.delay._lfo).toBeNull();
    expect(fx.phaser._lfo).toBeNull();
    expect(fx.tremolo._lfo).toBeNull();
    expect(fx.wah._lfo).toBeNull();
    expect(fx.width._activeConnected).toBe(false);
    expect(fx.compressor._node).toBeNull();
    expect(fx.compressor._spliced).toBe(false);
    expect(fx.tremolo.effectiveRate).toBeCloseTo(2, 4);

    // 2. Engaging each stage spins up its DSP resources on demand & respects BPM sync
    fx.set("tremoloDepth", 0.5);
    expect(fx.tremolo._lfo).toBeTruthy();
    expect(fx.tremolo._lfo.frequency.value).toBeCloseTo(2, 4);
    fx.bpm = 60;
    expect(fx.tremolo._lfo.frequency.value).toBeCloseTo(1, 4);

    fx.set("phaserFeedback", 0.99);
    expect(fx.phaser.feedback).toBeCloseTo(0.85, 5);
    fx.set("phaserWet", 0.4);
    expect(fx.phaser._lfo).toBeTruthy();

    fx.set("wahWet", 0.6);
    expect(fx.wah._wetConnected).toBe(true);
    expect(fx.wah._lfo).toBeNull(); // still no LFO until wahLfo > 0
    fx.set("wahLfo", 0.5);
    expect(fx.wah._lfo).toBeTruthy();

    fx.set("delayMix", 0.3);
    fx.set("delayModulation", 0.4);
    expect(fx.delay._lfo).toBeTruthy();

    fx.set("chorusWet", 0.5);
    expect(fx.chorus._voices.length).toBeGreaterThan(0);

    fx.set("reverbWet", 0.25);
    expect(fx.reverb._convolver.buffer).toBeTruthy();
    // Second Reverb on same AudioContext & params shares the cached IR AudioBuffer
    const fx2 = new FxChain(ctx, { reverbWet: 0.2 });
    expect(fx2.reverb._convolver.buffer).toBe(fx.reverb._convolver.buffer);
    fx2.destroy();

    fx.set("widthAmount", 1.5);
    expect(fx.width._activeConnected).toBe(true);
    fx.set("widthAmount", 1);
    expect(fx.width._activeConnected).toBe(false);

    // 3. Lazy Sidechain AudioWorklet splices when source is chosen, and reverts to bypass on clear
    const tap = ctx.createGain();
    fx.setSidechainSource(tap);
    await fx.compressor.ready;
    expect(fx.compressor._node).toBeTruthy();
    expect(fx.compressor._spliced).toBe(true);
    fx.setSidechainSource(null);
    expect(fx.compressor._spliced).toBe(false);

    // 4. Turning stages back to 0 stops their LFOs; destroy() stops all remaining active oscillators
    fx.set("chorusWet", 0);
    expect(fx.chorus._voices).toHaveLength(0);
    const stopPhaser = vi.spyOn(fx.phaser._lfo, "stop");
    const stopTremolo = vi.spyOn(fx.tremolo._lfo, "stop");
    const stopWah = vi.spyOn(fx.wah._lfo, "stop");
    const stopDelay = vi.spyOn(fx.delay._lfo, "stop");
    fx.destroy();
    expect(stopPhaser).toHaveBeenCalledTimes(1);
    expect(stopTremolo).toHaveBeenCalledTimes(1);
    expect(stopWah).toHaveBeenCalledTimes(1);
    expect(stopDelay).toHaveBeenCalledTimes(1);
  });
});

describe("<wam-fx-unit> is the UI for an FxChain", () => {
  const mount = (opts = {}) => {
    const el = document.createElement("wam-fx-unit");
    document.body.appendChild(el);
    el.init(new AudioContext(), { bpm: 120, ...opts });
    return el;
  };

  it("fromJSON moves the knobs AND the chain; toJSON reports the chain (+ sidechain source)", () => {
    const el = mount();
    el.fromJSON(SAMPLE_FX);
    const out = el.toJSON();
    for (const [k, v] of Object.entries(SAMPLE_FX)) expect(out[k], k).toBeCloseTo(v, 5);
    expect("compSourceId" in out).toBe(false);
    expect(Number(el.querySelector('wam-knob[param="reverbWet"]').value)).toBeCloseTo(0.3);
  });

  it("knob input drives the chain", () => {
    const el = mount();
    const knob = el.querySelector('wam-knob[param="delayMix"]');
    knob.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "delayMix", value: 0.6 } }));
    expect(el.chain.toJSON().delayMix).toBeCloseTo(0.6);
  });

  it("legacy chorusShape string restores through the UI and Ping Pong toggle clicks cleanly", () => {
    const el = mount();
    el.fromJSON({ chorusShape: "triangle", delayPingPong: 1 });
    expect(el.toJSON().chorusShape).toBe(1);
    const ppBtn = el.querySelector('button[param="delayPingPong"]');
    expect(ppBtn).toBeTruthy();
    expect(ppBtn.hasAttribute("data-active")).toBe(true);
    expect(ppBtn.textContent).toBe("On");

    ppBtn.click();
    expect(ppBtn.hasAttribute("data-active")).toBe(false);
    expect(ppBtn.textContent).toBe("Off");
    expect(el.toJSON().delayPingPong).toBeUndefined();
    expect(el.chain.delay.pingPong).toBe(0);
  });

  it("renders Parametric EQ frequency-response graph lazily only when EQ is opened or updated", () => {
    const el = mount();
    const canvas = el.querySelector("[data-eq-graph]");
    expect(canvas).toBeTruthy();

    // Closed at init -> 0 draws (zero idle work)
    expect(el.isStageOpen("eq")).toBe(false);
    expect(el._eqDrawCount).toBe(0);

    // Moving a non-EQ knob while EQ is closed does not draw EQ
    const delKnob = el.querySelector('wam-knob[param="delayMix"]');
    delKnob.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "delayMix", value: 0.4 } }));
    expect(el._eqDrawCount).toBe(0);

    // Flat EQ response evaluates near 0 dB across bands
    const flat = el.chain.eq.getFrequencyResponseDb([80, 1000, 10000]);
    expect(Math.abs(flat[0])).toBeLessThan(0.01);
    expect(Math.abs(flat[1])).toBeLessThan(0.01);
    expect(Math.abs(flat[2])).toBeLessThan(0.01);

    // Opening EQ stage triggers initial draw
    el.setStageOpen("eq", true);
    expect(el._eqDrawCount).toBe(1);

    // Updating an EQ knob triggers redraw and updates combined dB response
    const midGainKnob = el.querySelector('wam-knob[param="eqMidGain"]');
    midGainKnob.value = 6;
    midGainKnob.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "eqMidGain", value: 6 } }));
    expect(el._eqDrawCount).toBe(2);

    const boosted = el.chain.eq.getFrequencyResponseDb([80, 1000, 10000]);
    expect(boosted[1]).toBeCloseTo(6, 1);

    // Moving non-EQ knob even while EQ is open skips unnecessary EQ redraw
    delKnob.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "delayMix", value: 0.2 } }));
    expect(el._eqDrawCount).toBe(2);
    document.body.innerHTML = "";
  });

  it("supports a stages allowlist (used by Transport Master FX) while preserving full FxChain serialization", () => {
    const el = mount({ stages: ["eq", "filter", "delay", "reverb", "limiter"] });
    const stageIds = [...el.querySelectorAll(".wam-section[data-fx-stage]")].map((s) => s.dataset.fxStage);
    const pillIds = [...el.querySelectorAll(".wam-fx-pill[data-fx-stage]")].map((p) => p.dataset.fxStage);
    expect(stageIds).toEqual(["eq", "filter", "delay", "reverb", "limiter"]);
    expect(pillIds).toEqual(["eq", "filter", "delay", "reverb", "limiter"]);

    // All pill toggles only the 5 allowed stages
    const allBtn = el.querySelector("[data-fx-all]");
    allBtn.click();
    expect(stageIds.every((id) => el.isStageOpen(id))).toBe(true);
    allBtn.click();
    expect(stageIds.every((id) => !el.isStageOpen(id))).toBe(true);

    // Hidden FxChain params still apply via fromJSON and round-trip cleanly via toJSON
    el.fromJSON({ chorusWet: 0.42, driveMix: 0.25, reverbWet: 0.3 });
    const out = el.toJSON();
    expect(out.chorusWet).toBeCloseTo(0.42, 4);
    expect(out.driveMix).toBeCloseTo(0.25, 4);
    expect(out.reverbWet).toBeCloseTo(0.3, 4);
    expect(el.isStageOpen("reverb")).toBe(true);

    // Default <wam-fx-unit> without stages mounts all 13 stages (including Limit)
    const full = mount();
    expect(full.querySelectorAll(".wam-section[data-fx-stage]").length).toBe(13);

    // <wam-transport> uses EQ, Filter, Delay, Reverb, Limit for Master FX (with Limit enabled by default)
    const ctx = new AudioContext();
    const transport = document.createElement("wam-transport");
    document.body.appendChild(transport);
    transport.init(ctx, { bpm: 120 });
    const masterStages = [...transport._fxUnit.querySelectorAll(".wam-section[data-fx-stage]")].map(
      (s) => s.dataset.fxStage,
    );
    expect(masterStages).toEqual(["eq", "filter", "delay", "reverb", "limiter"]);
    expect(transport._fxUnit.isStageEngaged("limiter")).toBe(true);
    expect(transport._fxUnit.isStageOpen("limiter")).toBe(true);
    document.body.innerHTML = "";
  });

  it("wires delay and reverb _wetGain as input sends so dub/reverb throw locks ring out", () => {
    const ctx = new AudioContext();
    const fx = new FxChain(ctx, { delayMix: 0, reverbWet: 0 });
    const delay = fx.delay;
    const reverb = fx.reverb;

    const connsOf = (node) => node?._connections ?? node?.connections ?? null;
    const connectSpyDelay = vi.spyOn(delay._in, "connect");
    const connectSpyReverb = vi.spyOn(reverb._in, "connect");

    // Scheduling wet > 0 connects _in → _wetGain (input send), never directly to _delay / _preDelay
    fx.applyStepLocks({ active: true, length: 1, locks: { "fx:delayMix": 0.8, "fx:reverbWet": 0.7 } }, 1.0, 0.125);
    expect(connectSpyDelay).toHaveBeenCalledWith(delay._wetGain);
    expect(connectSpyReverb).toHaveBeenCalledWith(reverb._wetGain);
    expect(delay._wetConnected).toBe(true);
    expect(reverb._wetConnected).toBe(true);

    // Turning wet back to 0 disconnects _in from _wetGain (keeping feedback/convolver tail connected to _out)
    const discDelay = vi.spyOn(delay._in, "disconnect");
    const discReverb = vi.spyOn(reverb._in, "disconnect");
    delay.wet = 0;
    reverb.wet = 0;
    expect(discDelay).toHaveBeenCalledWith(delay._wetGain);
    expect(discReverb).toHaveBeenCalledWith(reverb._wetGain);
    expect(connsOf).toBeTypeOf("function");
  });

  it("ramps reverb wet changes smoothly and cancels prior scheduled automation", () => {
    const ctx = new AudioContext();
    const fx = new FxChain(ctx, { reverbWet: 0 });
    const cancelSpy = vi.spyOn(fx.reverb._wetGain.gain, "cancelScheduledValues");
    const targetSpy = vi.spyOn(fx.reverb._wetGain.gain, "setTargetAtTime");

    fx.reverb.wet = 0.5;
    expect(cancelSpy).toHaveBeenCalledWith(ctx.currentTime);
    expect(targetSpy).toHaveBeenCalledWith(0.5, ctx.currentTime, 0.02);
  });

  it("exposes a per-stage Bypass toggle next to Reset with undo/redo and sparse serialization", () => {
    const el = mount();
    const master = mount({ stages: ["eq", "filter", "delay", "reverb", "limiter"] });
    const checkHeader = (unit, ids) => {
      for (const id of ids) {
        const titleRow = unit.querySelector(`[data-fx-stage="${id}"].wam-section .wam-title-row`);
        const bypassBtn = titleRow?.querySelector(`[data-fx-bypass="${id}"]`);
        const resetBtn = titleRow?.querySelector(`[data-fx-reset="${id}"]`);
        expect(bypassBtn, `${id} bypass btn`).toBeTruthy();
        expect(resetBtn, `${id} reset btn`).toBeTruthy();
        expect(bypassBtn.nextElementSibling, `${id} order`).toBe(resetBtn);
      }
    };
    checkHeader(el, FX_STAGE_IDS);
    checkHeader(master, ["eq", "filter", "delay", "reverb", "limiter"]);

    // Default state: no bypass flags serialized
    expect(el.toJSON()).toEqual({});

    // Engage reverb, then click Bypass
    el.fromJSON({ reverbWet: 0.45 });
    const revStage = el.querySelector('[data-fx-stage="reverb"].wam-section');
    const revPill = el.querySelector('.wam-fx-pill[data-fx-stage="reverb"]');
    const revBypass = revStage.querySelector('[data-fx-bypass="reverb"]');
    const revReset = revStage.querySelector('[data-fx-reset="reverb"]');
    const changes = vi.fn();
    el.addEventListener("controls-change", changes);
    undoHistory.clear();

    revBypass.click();
    expect(el.chain.isStageBypassed("reverb")).toBe(true);
    expect(el.chain.reverb.wet).toBeCloseTo(0.45, 5);
    expect(revBypass.hasAttribute("data-active")).toBe(true);
    expect(revBypass.getAttribute("aria-pressed")).toBe("true");
    expect(revStage.hasAttribute("data-bypassed")).toBe(true);
    expect(revPill.hasAttribute("data-bypassed")).toBe(true);
    expect(el.isStageEngaged("reverb")).toBe(false);
    expect(el.isStageOpen("reverb")).toBe(true);
    expect(revReset.disabled).toBe(false);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(el.toJSON()).toEqual({ reverbBypass: 1, reverbWet: 0.45 });

    // Undo / redo bypass
    undoHistory.undo();
    expect(el.chain.isStageBypassed("reverb")).toBe(false);
    expect(el.isStageEngaged("reverb")).toBe(true);
    expect(revBypass.getAttribute("aria-pressed")).toBe("false");
    expect(revStage.hasAttribute("data-bypassed")).toBe(false);
    expect(revPill.hasAttribute("data-bypassed")).toBe(false);

    undoHistory.redo();
    expect(el.chain.isStageBypassed("reverb")).toBe(true);
    expect(el.isStageEngaged("reverb")).toBe(false);

    // Reset stage clears bypass and params; undo restores both
    el.resetStage("reverb", { recordUndo: true });
    expect(el.chain.isStageBypassed("reverb")).toBe(false);
    expect(el.chain.reverb.wet).toBeCloseTo(0, 5);
    expect(el.toJSON()).toEqual({});

    undoHistory.undo();
    expect(el.chain.isStageBypassed("reverb")).toBe(true);
    expect(el.chain.reverb.wet).toBeCloseTo(0.45, 5);

    // Round-trip bypass flags through fromJSON (including unmounted stages in allowlist) and clear with {}
    master.fromJSON({ chorusBypass: 1, reverbBypass: 1, reverbWet: 0.3 });
    expect(master.chain.isStageBypassed("chorus")).toBe(true);
    expect(master.chain.isStageBypassed("reverb")).toBe(true);
    expect(master.toJSON()).toMatchObject({ chorusBypass: 1, reverbBypass: 1, reverbWet: 0.3 });
    master.fromJSON({});
    expect(master.chain.isStageBypassed("chorus")).toBe(false);
    expect(master.chain.isStageBypassed("reverb")).toBe(false);
    expect(master.toJSON()).toEqual({});

    document.body.innerHTML = "";
  });
});
