/**
 * Browser storage quota and persistence (plan: docs/exec-plans/completed/indexeddb-storage.md).
 *
 * - estimateStorage(): how much the site uses and may use, for a usage readout.
 * - requestPersistentStorage(): ask the browser not to evict wam's data under
 *   disk pressure. Called the first time the user saves a song or drops media
 *   (Chrome decides silently; Firefox shows a prompt, which reads better right
 *   after the user saved something). Asked at most once per page load.
 */

/**
 * @param {StorageManager} [storage] navigator.storage (injectable for tests)
 * @returns {Promise<{usage: number, quota: number} | null>} null where unsupported
 */
export async function estimateStorage(storage = globalThis.navigator?.storage) {
  if (typeof storage?.estimate !== "function") return null;
  try {
    const { usage = 0, quota = 0 } = await storage.estimate();
    return { usage, quota };
  } catch {
    return null;
  }
}

let asked = null;

/**
 * Ask once per page load for persistent storage.
 * @param {StorageManager} [storage]
 * @returns {Promise<boolean>} true when the data is (now) persistent
 */
export function requestPersistentStorage(storage = globalThis.navigator?.storage) {
  if (asked) return asked;
  asked = (async () => {
    if (typeof storage?.persist !== "function") return false;
    try {
      if (typeof storage.persisted === "function" && (await storage.persisted())) return true;
      return !!(await storage.persist());
    } catch {
      return false;
    }
  })();
  return asked;
}

/** Test helper: allow requestPersistentStorage() to ask again. */
export function resetPersistRequest() {
  asked = null;
}

/** "512 B", "3.4 KB", "42 MB", "1.2 GB" (1024-based, one decimal under 10). */
export function formatBytes(n) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = Math.max(0, Number(n) || 0);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = i === 0 || v >= 10 ? 0 : 1;
  return `${v.toFixed(digits)} ${units[i]}`;
}

/**
 * @param {StorageManager} [storage]
 * @returns {Promise<boolean | null>} whether the browser keeps this site's storage under disk pressure (null: unknown)
 */
export async function isStoragePersisted(storage = globalThis.navigator?.storage) {
  if (typeof storage?.persisted !== "function") return null;
  try {
    return !!(await storage.persisted());
  } catch {
    return null;
  }
}

/**
 * One line + tooltip for a storage readout (Songs panel), or null where the
 * browser can't estimate. Usage covers everything this site stores.
 * @returns {Promise<{ text: string, title: string } | null>}
 */
export async function describeStorage(storage = globalThis.navigator?.storage) {
  const est = await estimateStorage(storage);
  if (!est) return null;
  const persisted = await isStoragePersisted(storage);
  const lines = [];
  if (est.quota) lines.push(`About ${formatBytes(est.quota)} available to this site.`);
  if (persisted === true) lines.push("The browser keeps it even when the disk runs low.");
  else lines.push("The browser may clear it when the disk runs low: export songs you want to keep.");
  return { text: `Using ${formatBytes(est.usage)} of browser storage${persisted ? " (kept)" : ""}`, title: lines.join(" ") };
}
