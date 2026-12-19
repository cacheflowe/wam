/**
 * Drop a file on an instrument panel to replace its sample / clip.
 *
 * One rule for every sample instrument: a file of the right kind dropped anywhere
 * on the panel loads into that track. Other files fall through to the page's drop
 * (which adds a new track), so the panel stops their propagation only when it
 * takes the file. While dragging a matching file the panel gets `data-drop-hover`
 * (a dashed outline). The panel is marked `data-file-drop="<kind>"`, which the
 * playground's page overlay reads to stay hidden over panels that take the file.
 */
import { isAudioFile } from "../global/sample-utils.js";

const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm)$/i;

/** True when a File looks like a video clip (by MIME or extension). */
export function isVideoFile(file) {
  if (!file) return false;
  if (typeof file.type === "string" && file.type.toLowerCase().startsWith("video/")) return true;
  return VIDEO_EXT_RE.test(String(file.name ?? ""));
}

const KINDS = {
  audio: { prefix: "audio/", isFile: isAudioFile },
  video: { prefix: "video/", isFile: isVideoFile },
};

/**
 * Whether a drag carries a file of `kind`. Mid-drag only the items' MIME types are
 * readable (files are empty until the drop); an item with no type counts as a match.
 * @param {DataTransfer | null | undefined} dt
 * @param {"audio" | "video"} kind
 */
export function dragCarries(dt, kind) {
  const k = KINDS[kind];
  if (!k || !dt) return false;
  if ([...(dt.files ?? [])].some(k.isFile)) return true;
  return [...(dt.items ?? [])].some((it) => it.kind === "file" && (!it.type || it.type.startsWith(k.prefix)));
}

let cssInjected = false;
function injectCSS() {
  if (cssInjected || typeof document === "undefined") return;
  cssInjected = true;
  const style = document.createElement("style");
  style.id = "wam-file-drop-css";
  style.textContent = `
    [data-file-drop][data-drop-hover] {
      outline: 2px dashed var(--slider-accent, #4f8);
      outline-offset: -2px;
    }
  `;
  document.head.appendChild(style);
}

/**
 * Make `el` take dropped files of `kind`. Wiring the same element twice is a no-op.
 * @param {HTMLElement} el
 * @param {{ kind: "audio" | "video", onFile: (file: File) => any }} opts
 */
export function wirePanelFileDrop(el, { kind, onFile }) {
  if (!el || el._wamFileDrop) return;
  el._wamFileDrop = true;
  const k = KINDS[kind];
  el.setAttribute("data-file-drop", kind);
  injectCSS();
  el.addEventListener("dragover", (e) => {
    if (!dragCarries(e.dataTransfer, kind)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    el.setAttribute("data-drop-hover", "");
  });
  el.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget || !el.contains(e.relatedTarget)) el.removeAttribute("data-drop-hover");
  });
  el.addEventListener("drop", (e) => {
    el.removeAttribute("data-drop-hover");
    const file = [...(e.dataTransfer?.files ?? [])].find(k.isFile);
    if (!file) return; // not ours: let the page take it
    e.preventDefault();
    e.stopPropagation();
    onFile(file);
  });
}
