/**
 * VoiceMod — one modulation input shared by every voice of an instrument.
 *
 * Instruments that build a new filter per note (Acid, Mono, Poly) can't move a
 * sounding note's cutoff from outside. A VoiceMod is a running ConstantSource
 * connected into a param of each voice (e.g. `filter.detune`, in cents) while
 * that voice lives, so a track LFO can sweep every sounding note at once:
 *
 *   this._cutoffMod = new VoiceMod(ctx);               // constructor
 *   nodes.push(this._cutoffMod.attach(filter.detune));  // per voice: the handle
 *                                                       // disconnects with the voice's nodes
 *   _liveParam("cutoff") → { target: this._cutoffMod.offset, map: hz → cents from the knob }
 *
 * At rest the offset is 0, so voices sound exactly as their knobs say.
 */
export class VoiceMod {
  constructor(ctx) {
    this.source = ctx.createConstantSource();
    this.source.offset.value = 0;
    this.source.start();
  }

  /** The AudioParam to schedule (the offset added to every attached param). */
  get offset() {
    return this.source.offset;
  }

  /**
   * Connect into `params` (null entries skipped). Returns a handle whose
   * `disconnect()` unhooks them: put it with the voice's other nodes so it goes
   * when the voice is cleaned up.
   */
  attach(...params) {
    const list = params.filter(Boolean);
    for (const p of list) this.source.connect(p);
    return {
      disconnect: () => {
        for (const p of list) {
          try {
            this.source.disconnect(p);
          } catch {}
        }
      },
    };
  }

  destroy() {
    try {
      this.source.stop();
    } catch {}
    try {
      this.source.disconnect();
    } catch {}
  }
}

/** Map for a cutoff mod input: hz → cents from the knob's cutoff. */
export const centsFrom = (getKnobHz) => (hz) => 1200 * Math.log2(Math.max(1, hz) / Math.max(1, getKnobHz()));
