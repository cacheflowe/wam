import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import { createInstrument, instrumentDef, controlsOptions } from "../src/web-audio/instruments/registry.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";
import { createRecordingContext } from "./helpers/recording-context.js";
import wobblerSong from "../src/data/songs/wobbler.json" with { type: "json" };
import synthHouseSong from "../src/data/songs/synth-house.json" with { type: "json" };

describe("legacy song backward compatibility", () => {
  let randomSpy;

  beforeEach(() => {
    randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.5);
  });

  afterEach(() => {
    randomSpy.mockRestore();
  });

  it("Controls.fromJSON restores legacyDefault for missing upgraded params on existing songs", () => {
    const { ctx, log } = createRecordingContext();

    for (const entry of wobblerSong.instruments) {
      const def = instrumentDef(entry.id);
      const inst = createInstrument(def, ctx);
      const ctrl = document.createElement(def.controlsTag);
      document.body.appendChild(ctrl);
      ctrl.bind(inst, ctx, controlsOptions(def, { bpm: wobblerSong.transport.bpm }));
      ctrl.fromJSON(entry.state);

      if (entry.id === "kick") {
        expect(inst.punch).toBe(0);
        expect(inst.body).toBe(0);
        expect(inst.tone).toBe(16000);
      } else if (entry.id === "snare") {
        expect(inst.snap).toBe(0);
        expect(inst.drive).toBe(0);
      } else if (entry.id === "hihat") {
        expect(inst.attack).toBe(0);
        expect(inst.drive).toBe(0);
      } else if (entry.id === "bass808") {
        expect(inst.punch).toBe(0);
        expect(inst.glide).toBe(0);
      } else if (entry.id === "fm") {
        expect(inst.voicing).toBe("classic");
        expect(inst.carrierWaveform).toBe("sine");
        expect(inst.subLevel).toBe(0);
        expect(inst.drive).toBe(0);
        // Classic FM path: no stereo panners or sub osc inserted on legacy song
        log.length = 0;
        inst.trigger([48, 52, 55], 0.25, 1);
        expect(log.some((l) => l.includes("panner#"))).toBe(false);
        expect(log.some((l) => l.includes("shaper#"))).toBe(false);
      } else if (entry.id === "poly") {
        expect(inst.stereoWidth).toBe(0);
        expect(inst.filterSlope).toBe(12);
        expect(inst.drive).toBe(0);
        expect(inst.pitchEnvAmt).toBe(0);
        // Classic 12dB mono-unison path: single filter, no shaper, no panner
        log.length = 0;
        inst.trigger(48, 0.25, 0.8, 1);
        expect(log.filter((l) => l.includes(".connect(gain#")).length).toBeGreaterThan(0);
        expect(log.some((l) => l.includes("panner#"))).toBe(false);
        expect(log.some((l) => l.includes("shaper#"))).toBe(false);
      } else if (entry.id === "mono") {
        expect(inst.stereoWidth).toBe(0);
        expect(inst.drive).toBe(0);
      }

      ctrl.remove();
    }
  });

  it("SongPlayer.load applies the exact same legacyDefaults headlessly across synth-house and wobbler", async () => {
    const ctx = new AudioContext();
    const player = new SongPlayer(ctx);

    for (const song of [wobblerSong, synthHouseSong]) {
      const { tracks } = await player.load(song);
      for (const tr of tracks) {
        for (const def of tr.instrument.constructor.PARAMS ?? []) {
          if ("legacyDefault" in def && !(def.param in (song.instruments.find((i) => i.id === tr.id)?.state?.params ?? {}))) {
            expect(tr.instrument[def.param], `${tr.id}.${def.param}`).toBe(def.legacyDefault);
          }
        }
      }
    }
    player.dispose();
  });

  it("newly created instruments default to modern DSP and preserve modern params across toJSON -> fromJSON", () => {
    const ctx = new AudioContext();
    const fmDef = instrumentDef("fm");
    const fm = createInstrument(fmDef, ctx);
    expect(fm.voicing).toBe("modern");

    const ctrl = document.createElement(fmDef.controlsTag);
    document.body.appendChild(ctrl);
    ctrl.bind(fm, ctx, controlsOptions(fmDef, { bpm: 128 }));

    const saved = ctrl.toJSON();
    expect(saved.params.voicing).toBe("modern");

    // Reloading a modern saved song keeps voicing === "modern"
    const fm2 = createInstrument(fmDef, ctx);
    const ctrl2 = document.createElement(fmDef.controlsTag);
    document.body.appendChild(ctrl2);
    ctrl2.bind(fm2, ctx, controlsOptions(fmDef, { bpm: 128 }));
    ctrl2.fromJSON(saved);
    expect(fm2.voicing).toBe("modern");

    ctrl.remove();
    ctrl2.remove();
  });
});
