import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynth808, { WebAudioSynth808Controls } from "../src/web-audio/instruments/synth-808.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";

function setup() {
  const ctx = new AudioContext();
  const lead = new WebAudioSynthMono(ctx);
  const leadCtrl = document.createElement("wam-synth-mono-controls");
  document.body.appendChild(leadCtrl);
  leadCtrl.bind(lead, ctx, {});

  const s808 = new WebAudioSynth808(ctx);
  const subCtrl = document.createElement("wam-synth-808-controls");
  document.body.appendChild(subCtrl);
  subCtrl.bind(s808, ctx, {});
  subCtrl.setSidechainHostId(2);

  const played = [];
  const orig = s808.trigger.bind(s808);
  s808.trigger = (...args) => {
    played.push(args);
    return orig(...args);
  };

  const bus = new Map([
    [1, { label: "Lead", tapNode: null, ctrl: leadCtrl }],
    [2, { label: "808", tapNode: null, ctrl: subCtrl }],
  ]);
  document.dispatchEvent(new CustomEvent("instrument-bus-update", { detail: { bus } }));
  return { ctx, lead, leadCtrl, s808, subCtrl, played };
}

const pick = (ctrl, id) => {
  const sel = ctrl.querySelector(".wam-808-follow select");
  sel.value = id == null ? "" : String(id);
  sel.dispatchEvent(new Event("change"));
};

describe("808 Follow (sub layer under another track)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("lists other tracks but not itself", () => {
    const { subCtrl } = setup();
    const opts = [...subCtrl.querySelectorAll(".wam-808-follow option")].map((o) => o.textContent);
    expect(opts).toEqual(["Off", "Lead"]);
  });

  it("plays the source's lowest note, dropped into C1–B2, with its time and length", () => {
    const { lead, subCtrl, played } = setup();
    pick(subCtrl, 1);
    expect(subCtrl.hasAttribute("data-following")).toBe(true);
    lead.trigger(64, 0.5, 1, 2); // E4
    expect(played).toEqual([[40, 0.5, 2]]); // E2
    expect(WebAudioSynth808Controls.followNote(24)).toBe(24);
    expect(WebAudioSynth808Controls.followNote(12)).toBe(24);
    expect(WebAudioSynth808Controls.followNote(48)).toBe(36);
  });

  it("follows even when the source is muted, and mutes its own pattern", () => {
    const { lead, leadCtrl, subCtrl, played } = setup();
    pick(subCtrl, 1);
    leadCtrl.setMuted?.(true);
    lead.trigger(60, 0.25, 1, 3);
    expect(played).toHaveLength(1);
    const fired = subCtrl._runStepSlot({ fires: true, index: 0, step: { active: true, note: 29 }, time: 4, dur: 0.1 }, {});
    expect(fired).toBe(false);
    expect(played).toHaveLength(1);
  });

  it("stops following when set to Off, and saves/restores the link", () => {
    const { lead, subCtrl, played } = setup();
    pick(subCtrl, 1);
    expect(subCtrl.toJSON().followId).toBe(1);
    pick(subCtrl, null);
    lead.trigger(60, 0.25, 1, 3);
    expect(played).toHaveLength(0);
    expect("followId" in subCtrl.toJSON()).toBe(false);

    subCtrl.restoreLinks({ followId: 1 });
    lead.trigger(60, 0.25, 1, 4);
    expect(played).toHaveLength(1);
  });

  it("playground: links survive a song load into a session that already has tracks (ids remapped)", async () => {
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const song = {
      songName: "Linked",
      transport: { bpm: 120 },
      instruments: [
        { id: "poly", instanceId: 50, state: {} },
        { id: "bass808", instanceId: 51, state: { followId: 50, fx: { compSourceId: 50 } } },
      ],
    };
    await app._applyState(song, { save: false });
    await app._applyState(song, { save: false }); // second load: new instance ids
    const [poly, sub] = app._instruments;
    expect(poly.instanceId).not.toBe(50);
    expect(sub.ctrl.followId).toBe(poly.instanceId);
    expect(sub.ctrl._fxUnit?.toJSON().compSourceId).toBe(poly.instanceId);
    const saved = app._getState().instruments[1];
    expect(saved.state.followId).toBe(poly.instanceId);
  });

  it("two 808s following each other don't loop", () => {
    const { ctx, subCtrl } = setup();
    const s2 = new WebAudioSynth808(ctx);
    const sub2 = document.createElement("wam-synth-808-controls");
    document.body.appendChild(sub2);
    sub2.bind(s2, ctx, {});
    const bus = new Map([
      [2, { label: "808 a", tapNode: null, ctrl: subCtrl }],
      [3, { label: "808 b", tapNode: null, ctrl: sub2 }],
    ]);
    document.dispatchEvent(new CustomEvent("instrument-bus-update", { detail: { bus } }));
    pick(subCtrl, 3);
    pick(sub2, 2);
    let n = 0;
    const orig = s2.trigger.bind(s2);
    s2.trigger = (...a) => {
      n++;
      return orig(...a);
    };
    expect(() => subCtrl._instrument.trigger(36, 0.5, 1)).not.toThrow();
    expect(n).toBe(1);
  });

  it("follows when the source track is scene-silent (emitting NOTE_OUT without audio), and stays silent when the 808 is scene-silent", () => {
    const ctx = new AudioContext();
    const lead = new WebAudioSynthMono(ctx);
    let leadAudioCalls = 0;
    const origLeadTrigger = lead.trigger.bind(lead);
    lead.trigger = (...args) => {
      leadAudioCalls++;
      return origLeadTrigger(...args);
    };
    const leadCtrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(leadCtrl);
    leadCtrl.bind(lead, ctx, {});

    const s808 = new WebAudioSynth808(ctx);
    const played = [];
    const orig808 = s808.trigger.bind(s808);
    s808.trigger = (...args) => {
      played.push(args);
      return orig808(...args);
    };
    const subCtrl = document.createElement("wam-synth-808-controls");
    document.body.appendChild(subCtrl);
    subCtrl.bind(s808, ctx, {});
    subCtrl.setSidechainHostId(2);

    const bus = new Map([
      [1, { label: "Lead", tapNode: null, ctrl: leadCtrl }],
      [2, { label: "808", tapNode: null, ctrl: subCtrl }],
    ]);
    document.dispatchEvent(new CustomEvent("instrument-bus-update", { detail: { bus } }));
    pick(subCtrl, 1);

    // Put an active E4 (64) on step 0 of Lead's pattern A
    const steps = Array.from({ length: 16 }, (_, i) => ({
      active: i === 0,
      note: 64,
      probability: 1,
      conditions: "off",
    }));
    leadCtrl._seqPanel.setPatternSteps("A", steps);

    let triggerUiEvents = 0;
    leadCtrl.addEventListener("wam-trigger", () => triggerUiEvents++);

    // Scene silences Lead: no audio voice and no wam-trigger, yet 808 Follow still triggers E2 (40)
    leadCtrl.applySceneCell({ silent: true }, 0);
    leadCtrl.step(0, 5, 0.25);
    expect(leadAudioCalls).toBe(0);
    expect(triggerUiEvents).toBe(0);
    expect(played).toEqual([[40, 0.25, 5]]);

    // Scene silences the 808 itself: follow notes are suppressed
    subCtrl.applySceneCell({ silent: true }, 0);
    leadCtrl.resetSequencer();
    leadCtrl.step(0, 6, 0.25);
    expect(played).toHaveLength(1);
  });

  it("Sync Attack fades in with the followed synth, reading its attack per note, and saves with the song", () => {
    const { lead, s808, subCtrl } = setup();
    lead.attack = 0.8;
    s808.mode = "bass";
    pick(subCtrl, 1);
    const seen = [];
    const start = s808._startLevel.bind(s808);
    s808._startLevel = (...args) => {
      seen.push(args[3]);
      return start(...args);
    };
    lead.trigger(64, 1, 1, 1);
    expect(seen.at(-1)).toBe(0); // off: the 808's own attack

    const cb = subCtrl.querySelector(".wam-808-sync-attack");
    cb.checked = true;
    cb.dispatchEvent(new Event("change"));
    lead.trigger(64, 1, 1, 3);
    expect(seen.at(-1)).toBe(0.8);
    lead.attack = 1.5;
    lead.trigger(64, 1, 1, 5);
    expect(seen.at(-1)).toBe(1.5);
    expect(s808.attack).toBe(0);
    s808.trigger(36, 1, 7); // played directly: back to its own attack
    expect(seen.at(-1)).toBe(0);

    const saved = subCtrl.toJSON();
    expect(saved.followSyncAttack).toBe(true);
    subCtrl.fromJSON({ ...saved, followSyncAttack: false });
    expect(cb.checked).toBe(false);
    expect("followSyncAttack" in subCtrl.toJSON()).toBe(false);
  });

  it("scales 808 follow gain by source velocity and optionally syncs glide/portamento", () => {
    const { ctx, lead, leadCtrl, s808, subCtrl } = setup();
    lead.portamento = 0.095;
    s808.mode = "bass";
    s808.glide = 0.01;
    pick(subCtrl, 1);

    const syncCb = subCtrl.querySelector(".wam-808-sync-glide");
    expect(syncCb).toBeTruthy();
    expect(syncCb.checked).toBe(false);
    syncCb.checked = true;
    syncCb.dispatchEvent(new Event("change"));
    expect(subCtrl.toJSON().followSyncGlide).toBe(true);

    // Observe the pending glide/velocity read on trigger
    const seen = [];
    const origTrigger = s808.trigger.bind(s808);
    s808.trigger = (midi, dur, atTime) => {
      seen.push({ vel: s808._pendingVelocity, glide: s808._pendingGlide });
      return origTrigger(midi, dur, atTime);
    };

    lead.trigger(64, 0.25, 0.35, 1.0);
    expect(seen).toHaveLength(1);
    expect(seen[0].vel).toBeCloseTo(0.35, 5);
    expect(seen[0].glide).toBeCloseTo(0.095, 5);
    // Consumed & reset after trigger so manual hits don't reuse synced values
    expect(s808._pendingVelocity).toBeNull();
    expect(s808._pendingGlide).toBeNull();

    // Round-trip save/restore of followSyncGlide
    const saved = subCtrl.toJSON();
    subCtrl.fromJSON({ ...saved, followSyncGlide: false });
    expect(subCtrl.querySelector(".wam-808-sync-glide").checked).toBe(false);
    expect("followSyncGlide" in subCtrl.toJSON()).toBe(false);

    subCtrl.fromJSON(saved);
    expect(subCtrl.querySelector(".wam-808-sync-glide").checked).toBe(true);
    expect(leadCtrl).toBeTruthy();
    expect(ctx).toBeTruthy();
  });
});
