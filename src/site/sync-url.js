/**
 * Default Oversite sync URL, auto-detected from the page's origin.
 *
 * The dev server (vite.config.js) proxies same-origin `/ws` to the plain-ws Oversite
 * relay on localhost:3003, so an https page can always reach it at
 * `wss://<page host>/ws` — whether opened as localhost, a LAN IP (192.168.x.x),
 * or an mDNS name like `cachefloweasus.local`. Plain-http pages talk to the relay
 * directly on port 3003 of the same host.
 */
export const LEGACY_DEFAULT_SYNC_URL = "ws://localhost:3003/ws";

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])$/;

export function defaultSyncUrl(loc = typeof location !== "undefined" ? location : null) {
  if (!loc || !loc.host) return LEGACY_DEFAULT_SYNC_URL;
  if (loc.protocol === "https:") return `wss://${loc.host}/ws`;
  if (loc.protocol === "http:") return `ws://${loc.hostname}:3003/ws`;
  return LEGACY_DEFAULT_SYNC_URL;
}

/**
 * Resolve a stored URL: empty → auto default. A stored legacy localhost default is
 * swapped for the auto default when the page isn't on localhost (it can't work from
 * another machine). Any other custom URL is kept as-is.
 */
export function resolveSyncUrl(stored, loc = typeof location !== "undefined" ? location : null) {
  const url = (stored || "").trim();
  if (!url) return defaultSyncUrl(loc);
  if (url === LEGACY_DEFAULT_SYNC_URL && loc?.hostname && !LOCAL_HOST_RE.test(loc.hostname)) {
    return defaultSyncUrl(loc);
  }
  return url;
}
