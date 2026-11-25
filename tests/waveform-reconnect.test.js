import { describe, expect, it } from "vitest";
import "../src/web-audio/ui/waveform.js";

describe("<wam-waveform> survives being moved", () => {
  it("reuses its canvas and resumes drawing after disconnect / reconnect", () => {
    const a = document.createElement("div");
    const b = document.createElement("div");
    document.body.append(a, b);
    const wf = document.createElement("wam-waveform");
    a.appendChild(wf);
    const analyser = { fftSize: 0, frequencyBinCount: 16, getByteTimeDomainData() {}, getByteFrequencyData() {} };
    wf._draw = () => {}; // drawing itself isn't under test
    wf.init(analyser, "#0f0");
    expect(wf._raf).toBeTruthy();
    b.appendChild(wf); // move: disconnect → connect
    expect(wf.querySelectorAll("canvas")).toHaveLength(1);
    expect(wf._raf).toBeTruthy();
    document.body.innerHTML = "";
  });
});
