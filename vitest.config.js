import { defineConfig } from "vitest/config";
import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite";
import wamSongMeta from "./vite-plugins/wam-song-meta.js";

export default defineConfig({
  plugins: [wgslVitePlugin(), wamSongMeta()],
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.js"],
    globals: true,
  },
});
