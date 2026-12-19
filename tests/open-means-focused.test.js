import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import "../src/app/playground.js";
import { focusManager } from "../src/web-audio/ui/focus-manager.js";
import { Events } from "../src/web-audio/global/events.js";

// An instrument panel that looks open must be the focused (active) one.
describe("open panel == focused instrument", () => {
  afterEach(() => {
    focusManager.focus(null);
    document.body.innerHTML = "";
  });

  const mkApp = async (sections) => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await app._applyState(
      {
        songName: "Open",
        transport: { bpm: 120 },
        instruments: ["kick", "acid", "pad"].map((id, i) => ({ id, instanceId: i + 1, state: { sections: sections[i] } })),
      },
      { save: false },
    );
    return app;
  };
  const OPEN = { ctrl: true, fx: false, seq: true };
  const CLOSED = { ctrl: false, fx: false, seq: false };
  const open = (app) => app._instruments.filter((e) => !e.ctrl.collapsed).map((e) => e.ctrl);

  it("after loading a song with several tracks saved open, only one stays open and it is focused", async () => {
    const app = await mkApp([CLOSED, OPEN, OPEN]);
    const opened = open(app);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toBe(app._instruments[1].ctrl);
    expect(opened[0].focused).toBe(true);
  });

  it("opening a section on another track closes the previously open one", async () => {
    const app = await mkApp([CLOSED, OPEN, CLOSED]);
    const kick = app._instruments[0].ctrl;
    kick._seqBtn.click(); // section tab → focus with preserveLayout
    expect(kick.focused).toBe(true);
    expect(open(app)).toEqual([kick]);
  });

  it("re-focusing the focused track after a keep-collapsed focus (Launchpad) expands it", async () => {
    const app = await mkApp([CLOSED, CLOSED, CLOSED]);
    const pad = app._instruments[2].ctrl;
    pad.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: pad, keepCollapsed: true } }));
    expect(pad.focused).toBe(true);
    expect(pad.collapsed).toBe(true);
    pad.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: pad } }));
    expect(pad.collapsed).toBe(false);
  });
});
