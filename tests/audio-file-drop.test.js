import { describe, it, expect, beforeEach, afterEach } from "vitest";
import "../src/app/playground.js";
import { isAudioFile, readFileAsDataUri } from "../src/web-audio/global/sample-utils.js";

describe("Page-level audio file drop to Sampler", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("identifies audio files and normalizes base64 data URIs", async () => {
    expect(isAudioFile({ name: "kick.wav", type: "" })).toBe(true);
    expect(isAudioFile({ name: "snare.mp3", type: "audio/mpeg" })).toBe(true);
    expect(isAudioFile({ name: "notes.txt", type: "text/plain" })).toBe(false);

    const genericWav = new File([new Uint8Array([82, 73, 70, 70])], "my-kick.wav", {
      type: "application/octet-stream",
    });
    const uri = await readFileAsDataUri(genericWav);
    expect(uri).toBe(`data:audio/wav;base64,${btoa("RIFF")}`);
  });

  it("ignores non-file DOM drags while creating an embedded base64 Sampler on audio drop", async () => {
    const app = document.createElement("playground-app");
    document.body.appendChild(app);

    // Non-file drags (e.g. arrangement list reorder) should not trigger the drop overlay
    const textDrag = new Event("dragenter", { bubbles: true, cancelable: true });
    Object.defineProperty(textDrag, "dataTransfer", {
      value: { types: ["text/plain"] },
    });
    window.dispatchEvent(textDrag);
    expect(app._dropOverlay.hidden).toBe(true);

    // File drag shows overlay and drop hides it and imports Sampler
    const fileDrag = new Event("dragenter", { bubbles: true, cancelable: true });
    Object.defineProperty(fileDrag, "dataTransfer", {
      value: { types: ["Files"] },
    });
    window.dispatchEvent(fileDrag);
    expect(app._dropOverlay.hidden).toBe(false);

    const wavFile = new File([new Uint8Array([82, 73, 70, 70])], "my-custom-kick.wav", {
      type: "audio/wav",
    });
    const dropEvt = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvt, "dataTransfer", {
      value: {
        types: ["Files"],
        files: [wavFile],
      },
    });
    window.dispatchEvent(dropEvt);
    expect(app._dropOverlay.hidden).toBe(true);

    // Wait for FileReader + AudioBuffer decode + autosave
    for (let i = 0; i < 20 && app._instruments.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 30));

    expect(app._instruments).toHaveLength(1);
    const entry = app._instruments[0];
    expect(entry.def.id).toBe("sampler");
    expect(entry.ctrl.trackName).toBe("my custom kick");
    expect(entry.instrument.loaded).toBe(true);

    const expectedUri = `data:audio/wav;base64,${btoa("RIFF")}`;
    const serialized = app._getState();
    expect(serialized.instruments).toHaveLength(1);
    expect(serialized.instruments[0].state.file).toBe("my-custom-kick.wav");
    expect(serialized.instruments[0].state.fileData).toBe(expectedUri);

    const saved = app._autosave.load();
    expect(saved?.state?.instruments?.[0]?.state?.file).toBe("my-custom-kick.wav");
    expect(saved?.state?.instruments?.[0]?.state?.fileData).toBe(expectedUri);
  });
});
