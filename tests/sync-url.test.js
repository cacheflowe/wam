import { describe, it, expect } from "vitest";
import { defaultSyncUrl, resolveSyncUrl, LEGACY_DEFAULT_SYNC_URL } from "../src/site/sync-url.js";

const loc = (href) => new URL(href);

describe("sync-url", () => {
  it("defaults to the same-origin /ws proxy on https pages", () => {
    expect(defaultSyncUrl(loc("https://192.168.1.236:8005/#playground-app"))).toBe("wss://192.168.1.236:8005/ws");
    expect(defaultSyncUrl(loc("https://cachefloweasus.local:8005/"))).toBe("wss://cachefloweasus.local:8005/ws");
    expect(defaultSyncUrl(loc("https://localhost:8005/"))).toBe("wss://localhost:8005/ws");
  });

  it("talks to the relay directly on http pages", () => {
    expect(defaultSyncUrl(loc("http://localhost:5173/"))).toBe(LEGACY_DEFAULT_SYNC_URL);
    expect(defaultSyncUrl(loc("http://studio.local:8080/"))).toBe("ws://studio.local:3003/ws");
  });

  it("falls back to the legacy URL without a location", () => {
    expect(defaultSyncUrl(null)).toBe(LEGACY_DEFAULT_SYNC_URL);
  });

  it("replaces an empty or stale localhost URL off-host, keeps custom URLs", () => {
    const remote = loc("https://192.168.1.236:8005/");
    expect(resolveSyncUrl("", remote)).toBe("wss://192.168.1.236:8005/ws");
    expect(resolveSyncUrl(LEGACY_DEFAULT_SYNC_URL, remote)).toBe("wss://192.168.1.236:8005/ws");
    expect(resolveSyncUrl("wss://example.com/ws", remote)).toBe("wss://example.com/ws");
    expect(resolveSyncUrl(LEGACY_DEFAULT_SYNC_URL, loc("https://localhost:8005/"))).toBe(LEGACY_DEFAULT_SYNC_URL);
  });
});
