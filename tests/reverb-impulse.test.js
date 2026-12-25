import { describe, it, expect, afterEach, vi } from "vitest";
import { synthesizeImpulse } from "../src/web-audio/fx/reverb-impulse.js";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("reverb impulse", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("has the asked length, peaks at 0.85, fades out, and is mono at width 0", () => {
    const [l, r] = synthesizeImpulse({ sampleRate: 8000, decay: 1.5, damping: 0.5, width: 0 });
    expect(l).toHaveLength(12000);
    expect(l).toEqual(r);
    const peak = (a, b) => l.subarray(a, b).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(0, 12000)).toBeCloseTo(0.85, 5);
    expect(peak(11000, 12000)).toBeLessThan(0.05);
  });

  /** Fresh modules with a fake Worker (the client keeps one worker per page). */
  async function withWorker() {
    const workers = [];
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          this.jobs = [];
          workers.push(this);
        }
        postMessage(m) {
          this.jobs.push(m);
        }
        terminate() {}
        reply(i = 0) {
          const { id, options } = this.jobs[i];
          this.onmessage({ data: { id, channels: synthesizeImpulse(options) } });
        }
      },
    );
    vi.resetModules();
    const { default: Reverb } = await import("../src/web-audio/fx/fx-reverb.js");
    const ctx = new AudioContext();
    ctx.startRendering = undefined; // a live context
    return { Reverb, ctx, workers };
  }

  it("asks the worker once for a burst of settings, and is dry until it answers", async () => {
    const { Reverb, ctx, workers } = await withWorker();
    const rev = new Reverb(ctx, { wet: 0 });
    rev.wet = 0.4;
    rev.decay = 1;
    rev.damping = 0.2;
    await flush();
    expect(workers).toHaveLength(1);
    expect(workers[0].jobs).toHaveLength(1);
    expect(workers[0].jobs[0].options).toMatchObject({ decay: 1, damping: 0.2 });
    expect(rev._convolver.buffer).toBeNull();
    workers[0].reply();
    await flush();
    expect(rev._convolver.buffer.length).toBe(Math.floor(ctx.sampleRate));
    // Same settings elsewhere: shared, no second job.
    const other = new Reverb(ctx, { wet: 0.3, decay: 1, damping: 0.2 });
    expect(other._convolver.buffer).toBe(rev._convolver.buffer);
    rev.destroy();
    other.destroy();
  });

  it("falls back to the main thread when the worker can't load", async () => {
    const { Reverb, ctx, workers } = await withWorker();
    const rev = new Reverb(ctx, { wet: 0.4, decay: 0.5 });
    await flush();
    workers[0].onerror(new Event("error"));
    await flush();
    expect(rev._convolver.buffer).toBeTruthy();
    const next = new Reverb(ctx, { wet: 0.4, decay: 0.7 });
    expect(next._convolver.buffer).toBeTruthy(); // at once from now on
    expect(workers).toHaveLength(1);
  });

  it("ignores an answer for settings that have changed since, and one after destroy", async () => {
    const { Reverb, ctx, workers } = await withWorker();
    const rev = new Reverb(ctx, { wet: 0.4, decay: 0.5 });
    const gone = new Reverb(ctx, { wet: 0.4, decay: 0.6 });
    await flush();
    rev.decay = 2;
    gone.destroy();
    workers[0].reply(0);
    workers[0].reply(1);
    await flush();
    expect(rev._convolver.buffer).toBeNull();
    expect(gone._convolver.buffer).toBeNull();
    rev.destroy();
  });
});
