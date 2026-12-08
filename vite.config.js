import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite";
import wamPresetStore from "./vite-plugins/wam-preset-store.js";
import wamSampleLibrary from "./vite-plugins/wam-sample-library.js";
import wamSongStore from "./vite-plugins/wam-song-store.js";
import wamSongSamples from "./vite-plugins/wam-song-samples.js";

export default {
  plugins: [
    basicSsl(),
    react(),
    wgslVitePlugin(),
    wamPresetStore(),
    wamSongStore(),
    wamSampleLibrary(),
    wamSongSamples(),
  ],
  server: {
    host: true,
    port: "8005",
    https: true,
    // forward same-origin wss://<host>:8005/ws to the plain-ws Oversite relay (avoids mixed-content blocking over https)
    proxy: {
      "/ws": { target: "ws://localhost:3003", ws: true },
    },
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
};
