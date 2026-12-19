import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite";
import wamMediaStore from "./vite-plugins/wam-media-store.js";
import wamPresetStore from "./vite-plugins/wam-preset-store.js";
import wamSampleLibrary from "./vite-plugins/wam-sample-library.js";
import wamSongStore from "./vite-plugins/wam-song-store.js";
import wamSongMeta from "./vite-plugins/wam-song-meta.js";
import wamSongSamples from "./vite-plugins/wam-song-samples.js";

// Shared by `npm run dev` and `npm run preview`.
const lanServer = {
  host: true,
  port: "8005",
  https: true,
  // Vite blocks unknown Host headers; LAN IPs are always allowed, mDNS names (e.g. cachefloweasus.local) need listing.
  allowedHosts: [".local"],
  // forward same-origin wss://<host>:8005/ws to the plain-ws Oversite relay (avoids mixed-content blocking over https).
  // The sync UI defaults to this URL (src/site/sync-url.js).
  proxy: {
    "/ws": { target: "ws://localhost:3003", ws: true },
  },
  headers: {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  },
};

export default {
  plugins: [
    basicSsl(),
    react(),
    wgslVitePlugin(),
    wamPresetStore(),
    wamSongStore(),
    wamMediaStore(),
    wamSongMeta(),
    wamSampleLibrary(),
    wamSongSamples(),
  ],
  server: lanServer,
  preview: lanServer,
  // Pre-bundle lazily imported deps so the first dynamic import() mid-session
  // doesn't make Vite re-optimize and reload the page (Video Slicer → mediabunny).
  optimizeDeps: { include: ["mediabunny"] },
};
