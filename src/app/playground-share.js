/**
 * Playground share links + the "tap to play" experience for people opening one.
 *
 * Link formats (all on the playground route):
 *   #playground-app&song=<id>   a bundled song, unchanged   (short)
 *   #playground-app&z=<b64>     any session, deflate-compressed JSON
 *   #playground-app&s=<b64>     any session, plain JSON (legacy links + browsers without CompressionStream)
 * Any of them can add:
 *   &mode=song                  Play runs the scene list from the top (Song mode)
 *   &mode=auto&auto=<settings>  the song plays through once, then Auto-arrange takes over
 *
 * Opening a link shows a full-screen ▶ overlay (the browser needs a tap before
 * audio can play anyway). On small screens a floating play/stop button stays
 * available, since the transport's button is easy to miss on a phone.
 */

import { promptPopover } from "../web-audio/ui/confirm-popover.js";
import { icon, setIcon } from "../web-audio/ui/icons.js";

/** URL-safe id for a song name: "Electro Break" → "electro-break". */
export function songId(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ---- base64url over UTF-8 bytes ----

function bytesToB64url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const res = new Response(new Response(bytes).body.pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

const canCompress = () => typeof CompressionStream === "function" && typeof DecompressionStream === "function";

/** Encode a session state as a hash param: "z=…" (compressed) or "s=…". */
export async function encodeState(state) {
  const bytes = new TextEncoder().encode(JSON.stringify(state));
  if (canCompress()) return `z=${bytesToB64url(await pipe(bytes, new CompressionStream("deflate-raw")))}`;
  return `s=${bytesToB64url(bytes)}`;
}

/** Auto-arrange settings as a hash param: "auto=<bars>-<density %>-<energy curve 0|1>-<seed>". */
export function encodeAuto({ bars, density, energyCurve, seed }) {
  return `auto=${bars}-${Math.round(density * 100)}-${energyCurve ? 1 : 0}-${seed}`;
}

/** Settings from an `auto=` value (for AutoArranger.fromJSON). Missing / malformed → just on, with defaults. */
function decodeAuto(value) {
  const m = /^(\d+)-(\d+)-([01])-(\d+)$/.exec(value ?? "");
  return m ? { on: true, bars: +m[1], density: +m[2] / 100, energyCurve: m[3] === "1", seed: +m[4] } : { on: true };
}

/**
 * Read a share link from a location hash.
 * @returns {Promise<({ songId: string } | { state: object }) & { songMode?: true, auto?: object } | null>}
 */
export async function parseShareHash(hash) {
  const parts = String(hash ?? "").replace(/^#/, "").replace("%26", "&").split("&");
  const get = (k) => parts.find((p) => p.startsWith(`${k}=`))?.slice(k.length + 1);
  const m = get("mode");
  const mode = m === "song" ? { songMode: true } : m === "auto" ? { auto: decodeAuto(get("auto")) } : {};
  const id = get("song");
  if (id) return { songId: decodeURIComponent(id), ...mode };
  const z = get("z");
  if (z) {
    const bytes = await pipe(b64urlToBytes(z), new DecompressionStream("deflate-raw"));
    return { state: JSON.parse(new TextDecoder().decode(bytes)), ...mode };
  }
  const s = get("s");
  if (s) {
    const bytes = b64urlToBytes(s);
    let json;
    try {
      json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      json = String.fromCharCode(...bytes); // very old links: Latin-1 btoa
    }
    return { state: JSON.parse(json), ...mode };
  }
  return null;
}

/** Hash params that belong to a share link (stripped from the URL after loading). */
export const SHARE_KEYS = ["song", "z", "s", "mode", "auto"];

/**
 * Hand a link to the platform: native share sheet where there is one (phones),
 * otherwise the clipboard. Resolves to "shared" | "copied" | "cancelled" | "manual".
 */
export async function shareLink({ url, title }) {
  if (navigator.share && matchMedia?.("(pointer: coarse)").matches) {
    try {
      await navigator.share({ title, text: title, url });
      return "shared";
    } catch (e) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    await promptPopover("Copy this link:", url, { confirmLabel: "Done", readOnly: true });
    return "manual";
  }
}

let cssInjected = false;

/** Host for playground-scoped overlays: the app element when present, else body. */
function playgroundHost() {
  return document.querySelector("playground-app") ?? document.body;
}

function injectCSS() {
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement("style");
  style.textContent = /* css */ `
    .wam-play-overlay {
      position: fixed; inset: 0; z-index: 2000; display: grid; place-items: center; padding: 1rem;
      background: var(--wam-bg-app, #0d0d14); color: var(--wam-text-primary, #dbe2f4);
    }
    .wam-play-card {
      box-sizing: border-box; width: min(100%, 340px); overflow: hidden; text-align: left;
      background: var(--wam-bg-surface, #12131c); border: 1px solid var(--wam-border-app, #24243a);
      border-radius: var(--wam-radius-panel, 6px); box-shadow: var(--wam-shadow-overlay, 0 6px 24px rgba(0,0,0,.45));
    }
    .wam-play-overlay .wam-play-card-head {
      margin: 0; padding: 8px 12px; border-bottom: 1px solid var(--wam-border-app, #24243a);
      font-size: .62rem; line-height: 1.3; letter-spacing: .08em; text-transform: uppercase; color: var(--wam-text-secondary, #9aa3c2);
    }
    .wam-play-card-body { display: flex; flex-direction: column; gap: 8px; padding: 14px 12px 12px; }
    .wam-play-overlay h1 {
      margin: 0 0 6px; font-size: 1.25rem; line-height: 1.25; font-weight: 600; overflow-wrap: anywhere;
      color: var(--wam-text-primary, #dbe2f4);
    }
    .wam-play-overlay button {
      box-sizing: border-box; display: flex; align-items: center; justify-content: center; gap: .45em;
      width: 100%; margin: 0; padding: 0 12px; font: inherit; line-height: 1; cursor: pointer;
      border: 1px solid var(--wam-border-ctrl, #333); border-radius: var(--wam-radius-ctrl, 3px);
    }
    .wam-play-overlay .wam-big-play {
      height: 48px; font-size: .95rem; font-weight: 600; color: #fff;
      background: var(--wam-ui-accent-bg, #2a2060); border-color: var(--wam-ui-accent-border, #9b8dff);
    }
    .wam-play-overlay .wam-big-play:hover:not(:disabled) { filter: brightness(1.2); }
    .wam-play-overlay .wam-big-play:disabled { opacity: .5; cursor: progress; }
    .wam-play-overlay .wam-overlay-skip {
      height: 32px; font-size: .76rem; color: var(--wam-text-secondary, #9aa3c2); background: var(--wam-bg-elevated, #1a1b2a);
    }
    .wam-play-overlay .wam-overlay-skip:hover { border-color: var(--wam-border-ctrl-hover, #555); color: var(--wam-text-primary, #dbe2f4); }
    .wam-play-overlay button:focus-visible { outline: 2px solid var(--wam-ui-accent, #818cf8); outline-offset: 2px; }
    playground-app .wam-play-fab {
      all: unset; position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); z-index: 60;
      width: 64px; height: 64px; border-radius: 50%; display: none; place-items: center;
      background: #6366f1; color: #fff; font-size: 26px; box-shadow: 0 6px 24px rgba(0,0,0,.5); cursor: pointer;
    }
    playground-app .wam-play-fab[data-playing] { background: #e0435a; }
    @media (max-width: 760px) { playground-app .wam-play-fab { display: grid; } }
    playground-app .wam-toast {
      position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 2100;
      background: #222238; color: #fff; border: 1px solid #4a4a7a; border-radius: 8px;
      padding: .5rem .9rem; font-size: .85rem; box-shadow: 0 6px 24px rgba(0,0,0,.4);
    }
  `;
  document.head.appendChild(style);
}

/** Small confirmation message at the bottom of the screen. */
export function toast(text, ms = 2200) {
  injectCSS();
  const el = document.createElement("div");
  el.className = "wam-toast";
  el.setAttribute("role", "status");
  el.textContent = text;
  playgroundHost().appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/**
 * Full-screen "▶ Play <title>" overlay. The button stays disabled until
 * `ready()`; tapping it calls `onPlay` (inside the gesture, so audio can start).
 * @returns {{ ready(): void, remove(): void, el: HTMLElement }}
 */
export function showPlayOverlay({ title, onPlay }) {
  injectCSS();
  const el = document.createElement("div");
  el.className = "wam-play-overlay";
  el.innerHTML = `<div class="wam-play-card">
    <p class="wam-play-card-head">Someone shared a song with you</p>
    <div class="wam-play-card-body">
      <h1></h1>
      <button type="button" class="wam-big-play" disabled>${icon("play", { filled: true })}<span class="wam-overlay-status">Loading…</span></button>
      <button type="button" class="wam-overlay-skip">Just look around</button>
    </div>
  </div>`;
  el.querySelector("h1").textContent = title || "Shared song";
  const play = el.querySelector(".wam-big-play");
  const status = el.querySelector(".wam-overlay-status");
  const remove = () => el.remove();
  play.addEventListener("click", () => {
    onPlay?.();
    remove();
  });
  el.querySelector(".wam-overlay-skip").addEventListener("click", remove);
  document.body.appendChild(el);
  return {
    el,
    remove,
    ready() {
      play.disabled = false;
      status.textContent = "Play";
      play.focus?.();
    },
  };
}

/**
 * Floating play/stop button for small screens (hidden on wide screens by CSS).
 * @param {{ playing: boolean, play(): void, stop(): void } & EventTarget} transport
 * @param {() => void} [beforePlay]  e.g. resume the AudioContext (must run in the tap)
 */
export function mountPlayFab(transport, beforePlay) {
  injectCSS();
  const fab = document.createElement("button");
  fab.className = "wam-play-fab";
  const sync = () => {
    setIcon(fab, transport.playing ? "square" : "play", "", { filled: true });
    fab.toggleAttribute("data-playing", !!transport.playing);
    fab.setAttribute("aria-label", transport.playing ? "Stop" : "Play");
  };
  fab.addEventListener("click", () => {
    if (transport.playing) transport.stop();
    else {
      beforePlay?.();
      transport.play();
    }
  });
  transport.addEventListener("transport-play", sync);
  transport.addEventListener("transport-stop", sync);
  sync();
  playgroundHost().appendChild(fab);
  return () => {
    transport.removeEventListener("transport-play", sync);
    transport.removeEventListener("transport-stop", sync);
    fab.remove();
  };
}
