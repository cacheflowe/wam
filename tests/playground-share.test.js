import { describe, expect, it, vi } from "vitest";
import "../src/app/playground.js";
import { Events } from "../src/web-audio/global/events.js";
import { songId, encodeState, encodeAuto, parseShareHash } from "../src/app/playground-share.js";

const state = { v: 1, songName: "Wobbler ∿ 🎛", transport: { bpm: 128 }, instruments: [{ type: "acid", steps: Array(16).fill({ active: true }) }] };

describe("playground share links", () => {
  it("songId slugs song names", () => {
    expect(songId("Electro Break")).toBe("electro-break");
    expect(songId("  Client 04! ")).toBe("client-04");
  });

  it("parses a bundled-song link", async () => {
    expect(await parseShareHash("#playground-app&song=electro-break")).toEqual({ songId: "electro-break" });
  });

  it("round-trips a session (compressed when available), Unicode included", async () => {
    const param = await encodeState(state);
    if (typeof CompressionStream === "function") expect(param.startsWith("z=")).toBe(true);
    expect(await parseShareHash(`#playground-app&${param}`)).toEqual({ state });
  });

  it("falls back to plain s= links without CompressionStream", async () => {
    vi.stubGlobal("CompressionStream", undefined);
    try {
      const param = await encodeState(state);
      expect(param.startsWith("s=")).toBe(true);
      expect(await parseShareHash(`#playground-app&${param}`)).toEqual({ state });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("still opens old links (Latin-1 btoa, legacy #s= route)", async () => {
    const old = { songName: "Café", x: 1 };
    const b64 = btoa(JSON.stringify(old)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(await parseShareHash(`#s=${b64}`)).toEqual({ state: old });
  });

  it("&mode=song asks for Song mode, on every link type", async () => {
    expect(await parseShareHash("#playground-app&song=x&mode=song")).toEqual({ songId: "x", songMode: true });
    expect(await parseShareHash(`#playground-app&${await encodeState(state)}&mode=song`)).toEqual({ state, songMode: true });
    expect(await parseShareHash("#playground-app&mode=song")).toBeNull();
  });

  it("&mode=auto carries the Auto settings; bad ones fall back to defaults", async () => {
    const s = { bars: 8, density: 0.7, energyCurve: true, seed: 123 };
    expect(await parseShareHash(`#playground-app&song=x&mode=auto&${encodeAuto(s)}`)).toEqual({ songId: "x", auto: { on: true, ...s } });
    expect(await parseShareHash("#playground-app&song=x&mode=auto&auto=<b>")).toEqual({ songId: "x", auto: { on: true } });
  });

  it("no share params → null", async () => {
    expect(await parseShareHash("#playground-app")).toBeNull();
    expect(await parseShareHash("")).toBeNull();
  });

  it("compressed links are much shorter than plain ones for real songs", async () => {
    if (typeof CompressionStream !== "function") return;
    const song = (await import("../src/data/songs/electro-break.json", { with: { type: "json" } })).default;
    const z = await encodeState(song);
    const plain = btoa(unescape(encodeURIComponent(JSON.stringify(song))));
    expect(z.length).toBeLessThan(plain.length / 3);
  });
});

describe("shared song intro screen", () => {
  it("Play starts the song and collapses the main menu without saving that choice", async () => {
    localStorage.setItem("wam_main_menu_open", "1");
    history.replaceState(null, "", `#playground-app&${await encodeState({ v: 1, songName: "Hello", instruments: [] })}`);
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    try {
      const play = await vi.waitFor(() => {
        const btn = document.querySelector(".wam-play-overlay .wam-big-play");
        expect(btn?.disabled).toBe(false);
        return btn;
      });
      expect(document.querySelector(".wam-play-overlay h1").textContent).toBe("Hello");
      expect(app._menuToolbar.hidden).toBe(false);

      play.click();
      expect(document.querySelector(".wam-play-overlay")).toBeNull();
      expect(app._transportEl.playing).toBe(true);
      expect(app._menuToolbar.hidden).toBe(true);
      expect(localStorage.getItem("wam_main_menu_open")).toBe("1");
    } finally {
      app._transportEl?.stop();
      app.remove();
      localStorage.removeItem("wam_main_menu_open");
      history.replaceState(null, "", "#");
    }
  });

  const open = async (hash) => {
    history.replaceState(null, "", hash);
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const play = await vi.waitFor(() => {
      const btn = document.querySelector(".wam-play-overlay .wam-big-play");
      expect(btn?.disabled).toBe(false);
      return btn;
    });
    return { app, play };
  };
  const close = (app) => {
    app._transportEl?.stop();
    app.remove();
    document.querySelector(".wam-play-overlay")?.remove();
    history.replaceState(null, "", "#");
    vi.unstubAllGlobals();
  };
  const scenes = { list: [{ name: "One", bars: 1, hold: true, cells: {} }, { name: "Two", bars: 1, cells: {} }] };

  it("a Song mode link plays the scenes from the top, past Hold; sharing it again keeps the mode", async () => {
    const session = await encodeState({ v: 1, songName: "My Scenes", instruments: [], scenes });
    const { app, play } = await open(`#playground-app&${session}&mode=song`);
    try {
      expect(app._scenes.song).toMatchObject({ index: -1, from: 0, ignoreHold: true });
      play.click();
      expect(app._transportEl.playing).toBe(true);
      expect(app._scenes.songTick(0)?.name ?? app._scenes.scenes[app._scenes.song.index].name).toBe("One");
      expect(app._scenes.songHolding).toBe(false);

      const writeText = vi.fn(async () => {});
      vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText }, share: undefined }));
      await app._share();
      expect(writeText.mock.calls[0][0]).toMatch(/&mode=song$/);
      app._scenes.disarmSong();
      await app._share();
      expect(writeText.mock.calls[1][0]).not.toContain("mode=");
    } finally {
      close(app);
    }
  });

  it("an Auto link plays every unmuted track through the longest loop, then arranges; Play again repeats that", async () => {
    const steps = Array.from({ length: 16 }, (_, i) => ({ active: i % 8 === 0 }));
    const ids = ["kick", "snare", "hihat", "acid", "pad", "mono"];
    const instruments = ids.map((id, i) => ({
      id,
      instanceId: i + 1,
      state: { patterns: { A: { steps } }, chain: i === 3 ? [0, 0, 0, 0, 0] : [0], muted: i === 5 }, // longest loop: 5 bars
    }));
    const session = await encodeState({ v: 1, songName: "Auto Song", instruments });
    const auto = encodeAuto({ bars: 2, density: 0.3, energyCurve: false, seed: 99 });
    const { app } = await open(`#playground-app&${session}&mode=auto&${auto}`);
    try {
      expect(app._autoArr).toMatchObject({ on: true, bars: 2, density: 0.3, seed: 99 });
      const silent = () => app._instruments.filter((e) => e.ctrl.sceneSilent).length;
      for (let pass = 0; pass < 2; pass++) {
        app._transportEl.dispatchEvent(new CustomEvent(Events.TRANSPORT_PLAY));
        app._clock.rewind();
        expect(app._autoArr.introTicks).toBe(5 * 16);
        for (let t = 0; t < 6 * 16; t++) app._clock.advance(t * 0.01);
        expect(silent()).toBe(0); // the 5-bar pass, up to the next 2-bar boundary
        for (let t = 6 * 16; t < 14 * 16; t++) app._clock.advance(t * 0.01);
        expect(silent()).toBeGreaterThan(0);
      }
      expect(app._instruments[5].ctrl.muted).toBe(true);

      const writeText = vi.fn(async () => {});
      vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText }, share: undefined }));
      await app._share();
      expect(writeText.mock.calls[0][0].endsWith(`&mode=auto&${auto}`)).toBe(true);
      app.setAutoArrange(false);
      app.setAutoArrange(true);
      expect(app._autoIntro).toBe(false);
    } finally {
      close(app);
    }
  }, 20000);

  it("without the flag, or without scenes, a link opens in Free mode", async () => {
    for (const [s, flag] of [[scenes, ""], [undefined, "&mode=song"]]) {
      const { app } = await open(`#playground-app&${await encodeState({ v: 1, songName: "X", instruments: [], scenes: s })}${flag}`);
      try {
        expect(app._scenes.song).toBeNull();
      } finally {
        close(app);
      }
    }
  });
});
