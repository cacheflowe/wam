import { afterEach, describe, expect, it } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/app/playground.js";
import { focusManager } from "../src/web-audio/ui/focus-manager.js";
import { Events } from "../src/web-audio/global/events.js";

// Opening a track shows Ctrl + Seq + Scope the first time, then whatever the user left open.
describe("remembered panels", () => {
  afterEach(() => {
    focusManager.focus(null);
    document.body.innerHTML = "";
  });

  const mkApp = async (states = [{}, {}]) => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await app._applyState(
      { songName: "P", transport: { bpm: 120 }, instruments: ["acid", "pad"].map((id, i) => ({ id, instanceId: i + 1, state: states[i] })) },
      { save: false },
    );
    return app._instruments.map((e) => e.ctrl);
  };
  const focus = (ctrl) => ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: ctrl } }));
  const FIRST = { ctrl: true, fx: false, seq: true, scope: true, mod: false };
  const NONE = { ctrl: false, fx: false, seq: false, scope: false, mod: false };

  it("first open shows Ctrl, Seq and Scope only", async () => {
    const [acid, pad] = await mkApp();
    focus(acid);
    expect(acid._panelState()).toEqual(FIRST);
    expect(acid.collapsed).toBe(false);
    expect(pad._panelState()).toEqual(NONE);
    expect("openPanels" in acid.toJSON()).toBe(false); // nothing chosen yet
  });

  it("returning to a track brings back the panels it had, per track", async () => {
    const [acid, pad] = await mkApp();
    focus(acid);
    acid._fxBtn.click();
    acid._scopeBtn.click();
    focus(pad);
    expect(acid._panelState()).toEqual(NONE);
    expect(pad._panelState()).toEqual(FIRST);
    focus(acid);
    expect(acid._panelState()).toEqual({ ctrl: true, fx: true, seq: true, scope: false, mod: false });
  });

  it("the choice is saved with the song, also while the track is closed", async () => {
    const [acid, pad] = await mkApp();
    focus(acid);
    acid._ctrlBtn.click();
    focus(pad);
    const saved = JSON.parse(JSON.stringify(acid.toJSON()));
    expect(saved.sections.seq).toBe(false);
    document.body.innerHTML = "";
    const [again] = await mkApp([saved, {}]);
    expect(again.collapsed).toBe(true);
    focus(again);
    expect(again._panelState()).toEqual({ ...FIRST, ctrl: false });
  });

  it("closing every panel by hand starts over from the defaults", async () => {
    const [acid, pad] = await mkApp();
    focus(acid);
    for (const b of [acid._ctrlBtn, acid._seqBtn, acid._scopeBtn]) b.click();
    expect(acid.collapsed).toBe(true);
    focus(pad);
    focus(acid);
    expect(acid._panelState()).toEqual(FIRST);
  });

  it("panels revealed by hardware are not remembered", async () => {
    const [acid, pad] = await mkApp();
    focus(acid);
    const fxParam = Object.keys(acid._fxUnit._learnRegistry)[0];
    acid.revealMappedControls([fxParam], { scope: "fx" });
    expect(acid._panelState().fx).toBe(true);
    focus(pad);
    focus(acid);
    expect(acid._panelState()).toEqual(FIRST);
  });

  it("a click on a closed strip opens it, a second click closes it", async () => {
    const [acid] = await mkApp();
    const click = () => acid.dispatchEvent(new CustomEvent(Events.STRIP_COLLAPSE_TOGGLE, { detail: {} }));
    click();
    expect(acid._panelState()).toEqual(FIRST);
    click();
    expect(acid._panelState()).toEqual(NONE);
    expect(acid.collapsed).toBe(true);
  });
});
