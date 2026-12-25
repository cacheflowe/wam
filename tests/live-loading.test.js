import { describe, it, expect, afterEach, vi } from "vitest";
import { loadSample, buildReverseBuffer, clearSampleCache } from "../src/web-audio/global/sample-utils.js";
import "../src/web-audio/ui/knob.js";
import "../src/app/playground.js";

describe("Zero-glitch live performance loading & caches", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("caches decoded AudioBuffers and reversed buffers per AudioContext and evicts failed loads", async () => {
    const ctx = new AudioContext();
    clearSampleCache(ctx);

    const decodeSpy = vi.spyOn(ctx, "decodeAudioData");
    const validUri = "data:audio/wav;base64,AAAA";

    const buf1 = await loadSample(ctx, validUri);
    const buf2 = await loadSample(ctx, validUri);
    expect(buf1).toBe(buf2);
    expect(decodeSpy).toHaveBeenCalledTimes(1);

    const rev1 = buildReverseBuffer(ctx, buf1);
    const rev2 = buildReverseBuffer(ctx, buf1);
    expect(rev1).toBe(rev2);

    // Rejection evicts cached promise so retries recover
    decodeSpy.mockRejectedValueOnce(new Error("decode error"));
    await expect(loadSample(ctx, "data:audio/wav;base64,BBBB")).rejects.toThrow("decode error");
    const recovered = await loadSample(ctx, "data:audio/wav;base64,BBBB");
    expect(recovered).toBeTruthy();
  });

  it("rejects non-OK HTTP responses in loadSample() and evicts failed cache entries", async () => {
    const ctx = new AudioContext();
    clearSampleCache(ctx);
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) })
      .mockResolvedValueOnce({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(64) });
    try {
      await expect(loadSample(ctx, "/missing.wav")).rejects.toThrow(/HTTP 404/);
      const recovered = await loadSample(ctx, "/missing.wav");
      expect(recovered).toBeTruthy();
      expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("clones a static SVG prototype across <wam-knob> instances cleanly", () => {
    const k1 = document.createElement("wam-knob");
    k1.setAttribute("label", "Cutoff");
    k1.setAttribute("min", "20");
    k1.setAttribute("max", "1000");
    k1.setAttribute("value", "500");

    const k2 = document.createElement("wam-knob");
    k2.setAttribute("label", "Reso");
    k2.setAttribute("min", "0");
    k2.setAttribute("max", "1");
    k2.setAttribute("value", "0.2");

    document.body.append(k1, k2);
    expect(k1.querySelector(".wam-knob-track")).toBeTruthy();
    expect(k2.querySelector(".wam-knob-track")).toBeTruthy();
    expect(k1.querySelector(".wam-knob-fill")).not.toBe(k2.querySelector(".wam-knob-fill"));
    expect(k2.value).toBeCloseTo(0.2, 2);
  });

  it("picking another song while playing drops the one waiting for its bar; Stop swaps a built one in", async () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const song = (songName, id) => ({ songName, transport: { bpm: 120 }, instruments: [{ id, state: {} }] });
    await app._applyState(song("Song A", "kick"), { save: false });
    app._transportEl._playing = true;

    // Queued for the next bar, then another song is picked (its file may still download).
    app._libraryEl._fireLoad(song("Song B", "mono"), "Song B");
    expect(app._currentSongName).toBe("Song A (Next: Song B)");
    app._libraryEl.dispatchEvent(new CustomEvent("arrangement-load-start"));
    expect(app._queuedState).toBeNull();
    expect(app._currentSongName).toBe("Song A");

    // Built and waiting for a bar that never comes: Stop finishes the load.
    const load = app._applyState(song("Song C", "acid"), { save: false });
    await vi.waitFor(() => expect(app._endBarWait).toBeTruthy());
    expect(app._currentSongName).toBe("Song A");
    app._transportEl._playing = false;
    app._endBarWait();
    await load;
    expect(app._currentSongName).toBe("Song C");
    expect(app._endBarWait).toBeNull();
  });

  it("a song picked while the last session is still being read isn't replaced by it", async () => {
    const app = document.createElement("playground-app");
    let ready;
    const song = (songName, id) => ({ songName, transport: { bpm: 120 }, instruments: [{ id, state: {} }] });
    document.body.appendChild(app);
    app._autosave.ready = () => new Promise((r) => (ready = r));
    app._autosave.load = () => ({ state: song("Last session", "kick") });
    const backup = vi.spyOn(app._autosave, "backup");
    const startup = app._loadInitialState();
    await vi.waitFor(() => expect(ready).toBeTruthy());
    const picked = app._applyState(song("Picked", "acid"), { save: false });
    ready();
    await Promise.all([startup, picked]);
    expect(app._currentSongName).toBe("Picked");
    expect(app._instruments.map((e) => e.def.id)).toEqual(["acid"]);
    expect(backup).toHaveBeenCalledWith(expect.objectContaining({ songName: "Last session" }), "startup");
  });

  it("builds a song in slices while stopped: the current one stays until all is ready, and nothing is saved half-loaded", async () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const song = (songName, ids) => ({ songName, transport: { bpm: 120 }, instruments: ids.map((id) => ({ id, state: {} })) });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 50)); // every track uses up its slice
    const schedule = vi.spyOn(app._autosave, "schedule");

    const first = app._applyState(song("A", ["kick", "snare"]), { save: false });
    expect(app._instruments).toHaveLength(0);
    app._debouncedSave(); // an edit during startup must not save the empty session
    expect(schedule).not.toHaveBeenCalled();
    await first;
    expect(app._instruments.map((e) => e.def.id)).toEqual(["kick", "snare"]);
    app._debouncedSave();
    expect(schedule).toHaveBeenCalled();

    // Picking another song while one is being built drops the first.
    app._libraryEl._fireLoad(song("B", ["mono", "acid", "poly"]), "B");
    expect(app._currentSongName).toBe("A");
    app._libraryEl.dispatchEvent(new CustomEvent("arrangement-load-start"));
    const { done } = app._libraryEl._fireLoad(song("C", ["hihat", "bass808"]), "C");
    await done;
    await new Promise((r) => setTimeout(r, 100));
    expect(app._currentSongName).toBe("C");
    expect(app._instruments.map((e) => e.def.id)).toEqual(["hihat", "bass808"]);
    expect(app._instrumentList.querySelectorAll(".wam-instrument-row")).toHaveLength(2);
  });

  it("stages incoming song tracks across frames while playing, swaps on bar downbeat, and cancels stale loads", async () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    // Start with 1 track and put transport into playing state
    await app._applyState({
      songName: "Song A",
      transport: { bpm: 120 },
      instruments: [{ id: "kick", state: {} }],
    }, { save: false });
    expect(app._instruments).toHaveLength(1);
    const originalKick = app._instruments[0].ctrl;

    app._transportEl._playing = true;
    app._clock.rewind();

    // Queue Song B while playing, then immediately supersede with Song C -> Song B must cancel cleanly
    const loadB = app._applyState({
      songName: "Song B",
      transport: { bpm: 124 },
      instruments: [{ id: "mono", state: {} }],
    }, { save: false });

    const listenersBefore = app._clock._listeners.size;
    const loadC = app._applyState({
      songName: "Song C",
      transport: { bpm: 132 },
      instruments: [
        { id: "acid", state: {} },
        { id: "snare", state: {} },
        { id: "hihat", state: {} },
      ],
    }, { save: false });

    // Existing track stays live during frame-sliced staging
    expect(app._instruments[0].ctrl).toBe(originalKick);

    // Wait until frame-sliced staging registers its downbeat waiter on _clock
    const deadline = Date.now() + 2000;
    while (app._clock._listeners.size <= listenersBefore && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(app._clock._listeners.size).toBeGreaterThan(listenersBefore);

    // Still playing Song A until bar downbeat!
    expect(app._instruments[0].ctrl).toBe(originalKick);

    // Next bar downbeat executes atomic swap to Song C (and Song B resolves as cancelled)
    app._clock.advance(0);
    await Promise.all([loadB, loadC]);

    expect(app._currentSongName).toBe("Song C");
    expect(app._instruments.map((e) => e.def.id)).toEqual(["acid", "snare", "hihat"]);
    expect(app._instruments.every((e) => e.ctrl.clock === app._clock)).toBe(true);
    app.remove();
  });
});
