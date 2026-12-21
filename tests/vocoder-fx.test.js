import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioVocoder from "../src/web-audio/instruments/vocoder.js";
import WebAudioVocoderFx from "../src/web-audio/fx/fx-vocoder.js";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Vocoder track (WebAudioVocoderFx)", () => {
  it("band envelopes are linear above the gate and get makeup gain", () => {
    const v = new WebAudioVocoder(new AudioContext());
    v.gate = 0.2;
    const curve = v._makeAbsCurve(101);
    // x = |i/50 - 1|: below the gate → 0; above → (x - gate) / (1 - gate), not squared
    expect(curve[50]).toBe(0); // x = 0
    expect(curve[40]).toBe(0); // x = 0.2
    expect(curve[25]).toBeCloseTo((0.5 - 0.2) / 0.8, 5); // x = 0.5
    expect(curve[0]).toBeCloseTo(1, 5); // x = 1
    expect(WebAudioVocoder.ENV_MAKEUP).toBeGreaterThan(1);
    for (const b of v._bands) expect(b.envGain.gain.value).toBe(WebAudioVocoder.ENV_MAKEUP);
  });

  it("switching or clearing a source survives a tap that was already disconnected", () => {
    const ctx = new AudioContext();
    const fx = new WebAudioVocoderFx(ctx);
    const tap = ctx.createGain();
    fx.setModulatorSource(tap);
    fx.setCarrierSource(tap);
    // A removed track disconnects its tap from everything; a targeted disconnect then throws.
    tap.disconnect = () => {
      throw new DOMException("not connected", "InvalidAccessError");
    };
    expect(() => fx.setModulatorSource(null)).not.toThrow();
    expect(() => fx.setCarrierSource(ctx.createGain())).not.toThrow();
    expect(() => fx.destroy()).not.toThrow();
  });

  it("playground: modulator / carrier links survive a song load into a session that already has tracks (ids remapped)", async () => {
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    const song = {
      songName: "Vocoded",
      transport: { bpm: 120 },
      instruments: [
        { id: "loop", instanceId: 30, state: {} },
        { id: "pad", instanceId: 31, state: {} },
        { id: "vocoder", instanceId: 32, state: { params: { _modulatorInstanceId: 30, _carrierInstanceId: 31 } } },
      ],
    };
    await app._applyState(song, { save: false });
    await app._applyState(song, { save: false }); // second load: new instance ids
    const [loop, pad, voc] = app._instruments;
    expect(loop.instanceId).not.toBe(30);
    expect(voc.ctrl._modPicker.value).toBe(loop.instanceId);
    expect(voc.ctrl._carPicker.value).toBe(pad.instanceId);
    expect(voc.ctrl._instrument._modulatorTap).toBe(loop.tapNode);
    expect(voc.ctrl._instrument._carrierTap).toBe(pad.tapNode);
    const saved = app._getState().instruments[2].state.params;
    expect(saved._modulatorInstanceId).toBe(loop.instanceId);
    expect(saved._carrierInstanceId).toBe(pad.instanceId);
  });
});
