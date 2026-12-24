import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { formatAge } from "../src/web-audio/ui/arrangement-library.js";
import { readSongMeta } from "../vite-plugins/wam-song-meta.js";
import { stampSongDates } from "../vite-plugins/wam-song-store.js";
import SONG_META from "virtual:wam-song-meta";

const DAY = 86400000;

function mkLib(songs) {
  const lib = document.createElement("wam-arrangement-library");
  lib.repoSaveEnabled = false;
  lib.setSampleSongs(songs);
  document.body.appendChild(lib);
  return lib;
}

const names = (lib, kind) =>
  [...lib.querySelectorAll(`[data-song-list="${kind}"] .wam-list-row .wam-list-name`)].map((n) => n.textContent);

describe("Songs panel (<wam-arrangement-library>)", () => {
  beforeEach(() => {
    document.body.replaceChildren();
    try {
      localStorage.removeItem("wam_songs_sort_bundled");
      localStorage.removeItem("wam_songs_sort_saved");
    } catch {}
  });

  const now = Date.now();
  const SONGS = [
    // Alpha was edited most recently but created first: Newest sorts by created.
    { slug: "bravo", name: "Bravo", meta: { created: now - 3 * DAY, modified: now - 3 * DAY, bpm: 120, instruments: 4 } },
    { slug: "alpha", name: "Alpha", meta: { created: now - 10 * DAY, modified: now - 60000, bpm: 128, instruments: 7 } },
    { slug: "charlie", name: "Charlie", meta: { created: now - 2 * 3600000, modified: now - 2 * 3600000, bpm: 140, instruments: 1 } },
  ];

  it("lists bundled songs A–Z by default, Newest sorts by created date, and remembers the choice", () => {
    const lib = mkLib(SONGS.map((s) => ({ ...s })));
    expect(names(lib, "bundled")).toEqual(["Alpha", "Bravo", "Charlie"]);
    lib.querySelector('[data-song-list="bundled"] [data-sort="recent"]').click();
    expect(names(lib, "bundled")).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(localStorage.getItem("wam_songs_sort_bundled")).toBe("recent");

    const lib2 = mkLib(SONGS.map((s) => ({ ...s })));
    expect(names(lib2, "bundled")).toEqual(["Charlie", "Bravo", "Alpha"]);
    expect(lib2.querySelector('[data-song-list="bundled"] [data-sort="recent"]').hasAttribute("data-active")).toBe(true);
  });

  it("shows bpm, track count and created age per row, and filters both lists", () => {
    const lib = mkLib(SONGS.map((s) => ({ ...s })));
    const charlie = lib.querySelector('[data-slug="charlie"]');
    expect(charlie.querySelector(".wam-list-sub").textContent).toBe("140 bpm · 1 track · charlie.json");
    expect(charlie.querySelector(".wam-list-meta").textContent).toBe("2h ago");

    lib._savedItems = [{ id: "x", name: "Brave New Jam", timestamp: now, state: { transport: { bpm: 100 }, instruments: [{}, {}] } }];
    lib._renderSaved();
    const filter = lib.querySelector('input[type="search"]');
    filter.value = "brav";
    filter.dispatchEvent(new Event("input"));
    expect(names(lib, "bundled")).toEqual(["Bravo"]);
    expect(names(lib, "saved")).toEqual(["Brave New Jam"]);
    expect(lib.querySelector('[data-song-list="bundled"] .wam-kit-count').textContent).toBe("1/3");
    expect(lib.querySelector('[data-song-list="saved"] .wam-list-sub').textContent).toBe("100 bpm · 2 tracks");
  });

  it("clicking a bundled row loads it and marks it active", async () => {
    const lib = mkLib(SONGS.map((s) => ({ ...s, state: { songName: s.name, instruments: [] } })));
    const loads = [];
    lib.addEventListener("arrangement-load", (e) => loads.push(e.detail));
    lib.querySelector('[data-slug="bravo"] .wam-list-name').click();
    await vi.waitFor(() => expect(loads.length).toBeGreaterThan(0));
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatchObject({ name: "Bravo", slug: "bravo" });
    expect(lib.querySelector('[data-slug="bravo"]').hasAttribute("data-active")).toBe(true);
    expect(lib.querySelectorAll(".wam-list-row[data-active]")).toHaveLength(1);
  });

  describe("tapping a song whose file still has to download", () => {
    const mkSlow = () => {
      const files = {};
      const songs = SONGS.map((s) => ({
        ...s,
        load: vi.fn(() => new Promise((resolve, reject) => (files[s.slug] = { resolve: () => resolve({ songName: s.name, instruments: [] }), reject }))),
      }));
      const lib = mkLib(songs);
      const loads = [];
      lib.addEventListener("arrangement-load", (e) => loads.push(e.detail.slug));
      const row = (slug) => lib.querySelector(`[data-slug="${slug}"]`);
      return { lib, songs, files, loads, row, tag: (slug) => row(slug).querySelector(".wam-al-pending")?.textContent };
    };

    it("marks the row at once, and tapping it again doesn't load it twice", async () => {
      const { songs, files, loads, row, tag } = mkSlow();
      row("bravo").click();
      expect(tag("bravo")).toBe("Loading…");
      row("bravo").click();
      expect(songs[0].load).toHaveBeenCalledTimes(1);
      files.bravo.resolve();
      await vi.waitFor(() => expect(loads).toEqual(["bravo"]));
      await vi.waitFor(() => expect(tag("bravo")).toBeUndefined());
    });

    it("loads only the last song tapped, even when an earlier file arrives later", async () => {
      const { files, loads, row, tag } = mkSlow();
      row("bravo").click();
      row("alpha").click();
      expect(tag("bravo")).toBeUndefined();
      expect(tag("alpha")).toBe("Loading…");
      files.alpha.resolve();
      await vi.waitFor(() => expect(loads).toEqual(["alpha"]));
      files.bravo.resolve();
      await new Promise((r) => setTimeout(r, 200));
      expect(loads).toEqual(["alpha"]);
    });

    it("shows Next while the app waits for a bar, until the song's name arrives", async () => {
      const { lib, files, row, tag } = mkSlow();
      lib.addEventListener("arrangement-load", (e) => (e.detail.queued = true));
      row("bravo").click();
      files.bravo.resolve();
      await vi.waitFor(() => expect(tag("bravo")).toBe("Next"));
      lib.syncSongName("Bravo");
      expect(tag("bravo")).toBeUndefined();
      expect(row("bravo").hasAttribute("data-active")).toBe(true);
    });

    it("says so when the download fails, and the song can be tapped again", async () => {
      const { lib, songs, files, row, tag } = mkSlow();
      vi.spyOn(console, "error").mockImplementation(() => {});
      row("bravo").click();
      files.bravo.reject(new Error("offline"));
      await vi.waitFor(() => expect(lib._statusEl.textContent).toContain("offline"));
      expect(tag("bravo")).toBeUndefined();
      row("bravo").click();
      expect(songs[0].load).toHaveBeenCalledTimes(2);
      console.error.mockRestore();
    });
  });

  it("saved list is always newest first, with no sort control or drag reordering", () => {
    const lib = mkLib([]);
    expect(lib.querySelector('[data-song-list="bundled"]').hidden).toBe(true);
    lib._savedItems = [
      { id: "a", name: "Zed", order: 0, timestamp: now - DAY, state: {} },
      { id: "b", name: "Amp", order: 1, timestamp: now, state: {} },
      { id: "c", name: "Mid", timestamp: now - 3600000, state: {} },
    ];
    lib._renderSaved();
    expect(names(lib, "saved")).toEqual(["Amp", "Mid", "Zed"]);
    const saved = lib.querySelector('[data-song-list="saved"]');
    expect(saved.querySelector("[data-sort]")).toBeNull();
    expect(saved.querySelector("[draggable='true']")).toBeNull();
  });

  it("puts the title label and field on one row, above the save buttons", () => {
    const lib = mkLib([]);
    const field = lib.querySelector("label.wam-al-field");
    expect(field.textContent).toContain("Song title");
    expect(field.querySelector("input.wam-input")).toBe(lib._nameInput);
    const saveRow = field.nextElementSibling;
    expect(saveRow.classList.contains("wam-grid-2")).toBe(true);
    const save = saveRow.querySelector(".wam-btn[data-tone='accent']");
    expect(save.textContent).toBe("Save to browser");
    expect(save.dataset.span).toBe("2"); // repo save off → full width
    const io = saveRow.nextElementSibling;
    expect(io.classList.contains("wam-grid-2")).toBe(true);
    expect([...io.children].map((b) => b.textContent)).toEqual(["Copy JSON", "Paste JSON", "Export .json", "Import .json"]);
  });

  it("drawer fit panels flag the drawer so the inline panel doesn't scroll as well", async () => {
    await import("../src/web-audio/ui/drawer.js");
    const drawer = document.createElement("wam-drawer");
    document.body.appendChild(drawer);
    drawer.addPanel("songs", document.createElement("div"), "Songs", { fit: true });
    drawer.addPanel("midi", document.createElement("div"), "MIDI");
    drawer.open("songs");
    expect(drawer.hasAttribute("data-fit")).toBe(true);
    drawer.open("midi");
    expect(drawer.hasAttribute("data-fit")).toBe(false);
  });

  it("formatAge: relative for a week, then a short date", () => {
    const t = Date.UTC(2026, 11, 8, 12);
    expect(formatAge(t - 20000, t)).toBe("just now");
    expect(formatAge(t - 5 * 60000, t)).toBe("5m ago");
    expect(formatAge(t - 3 * 3600000, t)).toBe("3h ago");
    expect(formatAge(t - 4 * DAY, t)).toBe("4d ago");
    expect(formatAge(t - 30 * DAY, t)).toMatch(/Nov/);
    expect(formatAge(0, t)).toBe("");
  });
});

describe("wam-song-meta plugin", () => {
  it("summarizes every bundled song with a modified time, bpm and track count", () => {
    const meta = readSongMeta(path.resolve("src/data/songs"), path.resolve("."));
    const slugs = Object.keys(meta);
    expect(slugs.length).toBeGreaterThan(3);
    for (const slug of slugs) {
      expect(meta[slug].modified).toBeGreaterThan(Date.UTC(2020, 0, 1));
      expect(meta[slug].instruments).toBeGreaterThan(0);
    }
    expect(SONG_META["electro-break"]?.bpm).toBe(meta["electro-break"].bpm);
  });
});

describe("song created / modified dates", () => {
  const now = new Date("2026-12-09T12:00:00.000Z");

  it("every bundled song carries ISO created/modified, and song-meta uses them", () => {
    const dir = path.resolve("src/data/songs");
    const meta = readSongMeta(dir, path.resolve("."));
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".json"))) {
      const json = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      expect(Date.parse(json.created), f).toBeGreaterThan(0);
      expect(Date.parse(json.modified), f).toBeGreaterThanOrEqual(Date.parse(json.created));
      expect(meta[f.replace(/\.json$/, "")].modified).toBe(Date.parse(json.modified));
    }
  });

  it("repo save keeps the replaced file's created date and stamps modified now", () => {
    const song = { v: 1, songName: "X", created: "2020-01-01T00:00:00.000Z", transport: {}, instruments: [] };
    const over = stampSongDates(song, { existed: true, previous: { created: "2026-05-01T00:00:00.000Z" }, now });
    expect(over.created).toBe("2026-05-01T00:00:00.000Z");
    expect(over.modified).toBe(now.toISOString());
    expect(Object.keys(over).slice(0, 4)).toEqual(["v", "songName", "created", "modified"]);
    // Old file without dates → its mtime; brand-new file → now
    expect(stampSongDates(song, { existed: true, previous: { mtimeMs: Date.UTC(2026, 4, 9) }, now }).created).toBe("2026-05-09T00:00:00.000Z");
    expect(stampSongDates(song, { existed: false, now }).created).toBe(now.toISOString());
  });
});

describe("playground keeps the song name through edits", () => {
  it("an edit marks the song edited but keeps its name, created date and library title", async () => {
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const song = { songName: "Houz", created: "2026-05-17T01:24:59.000Z", transport: { bpm: 120 }, instruments: [{ id: "poly", instanceId: 1, state: {} }] };
    await app._applyState(song, { save: false });
    app._instruments[0].ctrl.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
    expect(app._currentSongName).toBe("Houz");
    expect(app._currentSongLabel.textContent).toMatch(/Houz \(edited\)/);
    expect(app._libraryEl._nameInput.value).toBe("Houz");
    const state = app._getState();
    expect(state.songName).toBe("Houz");
    expect(state.created).toBe(song.created);
    expect(Date.parse(state.modified)).toBeGreaterThan(Date.parse(song.created));
    app.remove();
  });

  it("arrangement-save immediately persists the new songName in autosave", async () => {
    localStorage.clear();
    sessionStorage.clear();
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await Promise.resolve();

    await app._applyState({ songName: "Old Song", instruments: [] }, { save: true });
    app._autosave.save();
    expect(app._autosave.load().state.songName).toBe("Old Song");

    let capturedState = null;
    app._libraryEl.dispatchEvent(
      new CustomEvent("arrangement-save", {
        detail: { name: "Renamed Song", callback: (s) => (capturedState = s) },
      }),
    );

    expect(capturedState.songName).toBe("Renamed Song");
    expect(app._autosave.load().state.songName).toBe("Renamed Song");
    app.remove();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("arrangement-load keeps the row name even when state.songName is null", async () => {
    localStorage.clear();
    sessionStorage.clear();
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await Promise.resolve();

    app._libraryEl.dispatchEvent(
      new CustomEvent("arrangement-load", {
        detail: { name: "Wobbler", state: { songName: null, instruments: [] } },
      }),
    );
    await Promise.resolve();

    expect(app._currentSongName).toBe("Wobbler");
    expect(app._libraryEl._nameInput.value).toBe("Wobbler");
    expect(app._getState().songName).toBe("Wobbler");
    app.remove();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("queueing a song while playing keeps title input clean and Stop restores the playing song name", async () => {
    localStorage.clear();
    sessionStorage.clear();
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await Promise.resolve();

    await app._applyState({ songName: "Current Track", instruments: [] }, { save: false });
    app._transportEl.play();

    app._libraryEl.dispatchEvent(
      new CustomEvent("arrangement-load", {
        detail: { name: "Queued Track", state: { songName: "Queued Track", instruments: [] } },
      }),
    );

    expect(app._currentSongName).toBe("Current Track (Next: Queued Track)");
    expect(app._libraryEl._nameInput.value).toBe("Current Track");

    app._transportEl.stop();
    expect(app._currentSongName).toBe("Current Track");
    expect(app._libraryEl._nameInput.value).toBe("Current Track");
    app.remove();
    localStorage.clear();
    sessionStorage.clear();
  });
});
