/**
 * synthesizeImpulse() (reverb-impulse.js) off the main thread, in one shared
 * worker. Separate from the math because the worker imports that file.
 */
import { synthesizeImpulse } from "./reverb-impulse.js";

let worker = null;
let workerFailed = false;
let nextId = 0;
const waiting = new Map(); // id → { options, resolve }

/** The worker can't be used (blocked, failed to load, crashed): do what's waiting here instead. */
function giveUpOnWorker() {
  workerFailed = true;
  worker?.terminate();
  worker = null;
  const jobs = [...waiting.values()];
  waiting.clear();
  for (const { options, resolve } of jobs) resolve(synthesizeImpulse(options));
}

/** True when synthesizeImpulseAsync() can run off the main thread. */
export const canUseImpulseWorker = () => typeof Worker === "function" && !workerFailed;

/** synthesizeImpulse() in a shared worker; on the main thread if the worker doesn't work. */
export function synthesizeImpulseAsync(options) {
  if (!worker && canUseImpulseWorker()) {
    try {
      worker = new Worker(new URL("./reverb-impulse.worker.js", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => {
        waiting.get(data.id)?.resolve(data.channels);
        waiting.delete(data.id);
      };
      worker.onerror = giveUpOnWorker;
    } catch {
      giveUpOnWorker();
    }
  }
  if (!worker) return Promise.resolve(synthesizeImpulse(options));
  return new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, { options, resolve });
    worker.postMessage({ id, options });
  });
}
