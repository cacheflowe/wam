import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import WebAudioSynthAcid, { WebAudioSynthAcidControls } from "../src/web-audio/instruments/synth-acid.js";
import { TrackLfos, lfoWave, modulatedValue, normalizeLfo } from "../src/web-audio/global/track-lfo.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";
import { mountTrack } from "./helpers/track-harness.js";

const CUTOFF = WebAudioSynthAcid.PARAMS.find((d) => d.param === "cutoff");
const old = (o = {}) => ({
  cutoff: 777, resonance: 9, filterLfoActive: true, filterLfoLow: 138, filterLfoHigh: 593, filterLfoInterval: 1, filterLfoOffset: 5, ...o,
});
const mountAcid = (state) => mountTrack(state, { Instrument: WebAudioSynthAcid, Controls: WebAudioSynthAcidControls });
/** The removed built-in LFO: cutoff at a 1/16 step of the bar. */
function oldCutoff(p, step) {
  const cycle = p.filterLfoInterval * 4;
  const t = (Math.sin((((step + p.filterLfoOffset) % cycle) / cycle) * Math.PI * 2) + 1) / 2;
  return Math.exp(Math.log(p.filterLfoLow) + t * (Math.log(p.filterLfoHigh) - Math.log(p.filterLfoLow)));
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("acid's old filter LFO becomes a track LFO on Cutoff", () => {
  it("gives the same cutoff at every step, for every rate and phase offset", () => {
    for (const beats of [1, 2, 4]) {
      for (const offset of [0, 3, 5, 15]) {
        for (const [low, high] of [[138, 593], [50, 10000], [900, 200]]) {
          const params = old({ filterLfoInterval: beats, filterLfoOffset: offset, filterLfoLow: low, filterLfoHigh: high });
          const s = WebAudioSynthAcid.migrateState({ params });
          const lfo = normalizeLfo(s.mods[0]); // survives the clean-up on load
          for (let tick = 0; tick < 40; tick++) {
            const v = modulatedValue(s.params.cutoff, [{ wave: lfoWave(lfo, tick / 4), depth: lfo.depth }], CUTOFF);
            expect(v / oldCutoff(params, tick % 16)).toBeCloseTo(1, 6);
          }
        }
      }
    }
  });

  it("drops the old params; off → no LFO and the knob stays; keeps LFOs already there", () => {
    const off = WebAudioSynthAcid.migrateState({ params: old({ filterLfoActive: false }), pan: 0.2 });
    expect(off).toEqual({ params: { cutoff: 777, resonance: 9 }, pan: 0.2 });
    const on = WebAudioSynthAcid.migrateState({ params: old(), mods: [{ id: "a", target: "pan" }] });
    expect(on.mods.map((m) => m.target)).toEqual(["pan", "cutoff"]);
    expect(Object.keys(on.params).some((k) => k.startsWith("filterLfo"))).toBe(false);
    expect(WebAudioSynthAcid.migrateState(on)).toBe(on); // once only
  });

  it("loads into a track, and saves back without the old params", () => {
    const { ctrl, inst } = mountAcid({ params: old() });
    expect(ctrl.mods.list).toHaveLength(1);
    expect(ctrl.mods.list[0]).toMatchObject({ target: "cutoff", rate: "1/4", on: true });
    expect(inst.cutoff).toBeCloseTo(Math.sqrt(138 * 593), 3);
    const saved = ctrl.toJSON();
    expect(JSON.stringify(saved)).not.toContain("filterLfo");
    expect(saved.mods).toHaveLength(1);
  });

  it("an old scene cell re-applies the swept range's middle, not the ignored knob value", () => {
    const { ctrl, inst } = mountAcid({ params: old() });
    ctrl.applySceneCell({ hold: true, params: old() }, 0);
    expect(inst.cutoff).toBeCloseTo(Math.sqrt(138 * 593), 3);
    expect("filterLfoActive" in inst).toBe(false);
  });
});

describe("SongPlayer plays track LFOs", () => {
  it("runs them on every tick (converted and saved ones) and releases them on stop", async () => {
    const song = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../src/data/songs/houz.json"), "utf8"));
    const p = new SongPlayer(new AudioContext());
    const { tracks } = await p.load(song);
    const acid = tracks.find((t) => t.id === "acid" && t.mods.list.length);
    expect(acid.mods.list[0].target).toBe("cutoff");
    const spy = vi.spyOn(acid.instrument, "scheduleParam");
    const release = vi.spyOn(TrackLfos.prototype, "release");
    p.rewind();
    for (let i = 0; i < 4; i++) p.tick(i, i * 0.12);
    const values = spy.mock.calls.filter(([param]) => param === "cutoff").map(([, v]) => v);
    expect(Math.min(...values)).toBeCloseTo(138, 0);
    expect(Math.max(...values)).toBeCloseTo(593, 0);
    release.mockClear();
    p.stop();
    expect(release).toHaveBeenCalled();
    expect(spy.mock.calls.at(-1)[1]).toBeCloseTo(acid.instrument.cutoff);
  });
});
