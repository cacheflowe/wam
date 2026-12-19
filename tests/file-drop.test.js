import { describe, it, expect, vi, afterEach } from "vitest";
import { dragCarries, wirePanelFileDrop, isVideoFile } from "../src/web-audio/ui/file-drop.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioSampleSlicer from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioVideoSlicer from "../src/web-audio/instruments/video-slicer.js";
import "../src/app/playground.js";

const wav = (name = "kick.wav") => new File([new Uint8Array([82, 73, 70, 70])], name, { type: "audio/wav" });
const mp4 = (name = "clip.mp4") => new File([new Uint8Array(16)], name, { type: "video/mp4" });

/** A drag/drop event; `items` mimics mid-drag (types only), `files` the drop. */
function dragEvent(type, files, { itemsOnly = false } = {}) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.dataTransfer = {
    types: ["Files"],
    files: itemsOnly ? [] : files,
    items: files.map((f) => ({ kind: "file", type: f.type })),
    dropEffect: "none",
  };
  return e;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("ui/file-drop", () => {
  it("dragCarries reads item types mid-drag (no files yet)", () => {
    expect(dragCarries(dragEvent("dragover", [wav()], { itemsOnly: true }).dataTransfer, "audio")).toBe(true);
    expect(dragCarries(dragEvent("dragover", [wav()], { itemsOnly: true }).dataTransfer, "video")).toBe(false);
    expect(dragCarries(dragEvent("dragover", [mp4()], { itemsOnly: true }).dataTransfer, "video")).toBe(true);
    expect(dragCarries({ items: [{ kind: "string", type: "text/plain" }] }, "audio")).toBe(false);
    expect(dragCarries({ items: [{ kind: "file", type: "" }] }, "audio")).toBe(true); // unknown type: allowed
    expect(isVideoFile({ name: "x.MOV", type: "" })).toBe(true);
  });

  it("takes a matching file and lets anything else fall through to the page", () => {
    const panel = document.createElement("div");
    const child = document.createElement("span");
    panel.append(child);
    document.body.append(panel);
    const onFile = vi.fn();
    wirePanelFileDrop(panel, { kind: "audio", onFile });
    wirePanelFileDrop(panel, { kind: "audio", onFile }); // second wiring is a no-op
    expect(panel.getAttribute("data-file-drop")).toBe("audio");

    const pageDrop = vi.fn();
    window.addEventListener("drop", pageDrop);
    try {
      const over = dragEvent("dragover", [wav()], { itemsOnly: true });
      child.dispatchEvent(over);
      expect(over.defaultPrevented).toBe(true);
      expect(panel.hasAttribute("data-drop-hover")).toBe(true);

      child.dispatchEvent(dragEvent("drop", [mp4()]));
      expect(onFile).not.toHaveBeenCalled();
      expect(pageDrop).toHaveBeenCalledTimes(1); // video went on to the page

      const f = wav();
      child.dispatchEvent(dragEvent("drop", [f]));
      expect(onFile).toHaveBeenCalledTimes(1);
      expect(onFile).toHaveBeenCalledWith(f);
      expect(pageDrop).toHaveBeenCalledTimes(1); // taken by the panel
      expect(panel.hasAttribute("data-drop-hover")).toBe(false);
    } finally {
      window.removeEventListener("drop", pageDrop);
    }
  });
});

describe("sample instrument panels take a dropped file", () => {
  const cases = [
    ["Sampler", "wam-sample-player-controls", WebAudioSamplePlayer, "audio", wav],
    ["Loop Player", "wam-sample-looper-controls", WebAudioLoopPlayer, "audio", wav],
    ["Break Slicer", "wam-sample-slicer-controls", WebAudioSampleSlicer, "audio", wav],
    ["Video Slicer", "wam-video-slicer-controls", WebAudioVideoSlicer, "video", mp4],
  ];
  for (const [label, tag, Inst, kind, makeFile] of cases) {
    it(`${label}: a ${kind} file dropped anywhere on the panel loads there`, () => {
      const ctx = new AudioContext();
      const ctrl = document.createElement(tag);
      document.body.appendChild(ctrl);
      ctrl.bind(new Inst(ctx), ctx, {});
      expect(ctrl.getAttribute("data-file-drop")).toBe(kind);
      const load = vi.spyOn(ctrl, "loadDroppedFile").mockResolvedValue(true);
      const deep = ctrl.querySelector(".wam-section") ?? ctrl.firstElementChild;
      const f = makeFile();
      deep.dispatchEvent(dragEvent("drop", [f]));
      expect(load).toHaveBeenCalledWith(f);
    });
  }

  it("Loop Player embeds a dropped file in its saved state", async () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioLoopPlayer(ctx), ctx, {});
    expect(await ctrl.loadDroppedFile(wav("my-loop.wav"))).toBe(true);
    const saved = ctrl.toJSON();
    expect(saved.file).toBe("my-loop.wav");
    expect(saved.fileData).toBe(`data:audio/wav;base64,${btoa("RIFF")}`);
  });
});

describe("playground: overlay and paste follow the panel's file kind", () => {
  it("hides the overlay only over a panel that takes the dragged kind, and pastes into the focused track", async () => {
    localStorage.clear();
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    await app._applyState({ v: 1, instruments: [] }, { save: false, recordUndo: false });
    [...app.querySelectorAll(".wam-palette-btn")].find((b) => b.textContent === "+ Sampler").click();
    const sampler = app._instruments[0];
    expect(sampler.def.id).toBe("sampler");
    const overlay = app._dropOverlay;

    sampler.ctrl.dispatchEvent(dragEvent("dragenter", [wav()], { itemsOnly: true }));
    expect(overlay.hidden).toBe(true); // the Sampler takes audio itself
    window.dispatchEvent(new Event("dragend"));
    sampler.ctrl.dispatchEvent(dragEvent("dragenter", [mp4()], { itemsOnly: true }));
    expect(overlay.hidden).toBe(false); // video would add a Video Slicer
    window.dispatchEvent(new Event("dragend"));

    const load = vi.spyOn(sampler.ctrl, "loadDroppedFile").mockResolvedValue(true);
    sampler.ctrl.classList.add("wam-focused");
    const f = wav();
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    paste.clipboardData = { files: [f] };
    document.body.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(load).toHaveBeenCalledWith(f);
    expect(app._instruments).toHaveLength(1); // no new track

    const typing = new Event("paste", { bubbles: true, cancelable: true });
    typing.clipboardData = { files: [wav()] };
    const input = document.createElement("input");
    app.appendChild(input);
    input.dispatchEvent(typing);
    expect(load).toHaveBeenCalledTimes(1); // pasting into a text field is left alone
  });
});
