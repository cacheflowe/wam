import { describe, expect, it, vi } from "vitest";
import "../src/app/playground.js";
import { songId, encodeState, parseShareHash } from "../src/app/playground-share.js";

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
