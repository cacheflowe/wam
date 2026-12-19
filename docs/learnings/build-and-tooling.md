# Learnings — Build & Tooling (Vite)

## A lazily imported dependency reloads the page the first time it's used (dev)

**Symptom:** under `npm run dev`, the first time a feature does `await import("some-dep")` (the Video Slicer's `import("mediabunny")`), the page reloads mid-session. In Playwright it shows up as `Execution context was destroyed`. A second try works.

**Root cause:** Vite pre-bundles dependencies it finds when the server starts. A bare import it hasn't seen yet, reached only through a dynamic `import()`, makes Vite re-optimize dependencies and then force a full page reload.

**Fix:** list such dependencies in `optimizeDeps.include` in `vite.config.js`, so they're pre-bundled at startup:

```js
optimizeDeps: { include: ["mediabunny"] },
```

Production builds aren't affected: Rollup gives the dynamic import its own chunk.
