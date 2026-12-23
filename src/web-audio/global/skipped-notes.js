/**
 * Notes a resting (long-muted) track didn't play, so unmuting picks up what
 * would be sounding now (see "Resting" in channel.js):
 *
 * - a note scheduled just ahead of the unmute plays as planned;
 * - a held note (a pad chord, a drone) starts again for the time it has left,
 *   if the instrument holds its level (`sustain` role);
 * - anything else (drums, plucks) waits for its next hit: a late one would be
 *   off the beat.
 */
import { describeTrigger } from "./note-event.js";

/** Don't restart a held note with less than this left (s), or on a sound that has mostly decayed. */
const MIN_LEFT = 0.3;
const MIN_SUSTAIN = 0.2;

export class SkippedNotes {
  /** @param {object} instrument */
  constructor(instrument) {
    this._inst = instrument;
    this._list = [];
  }

  /** Note a skipped `method(...args)`; `play(args)` runs it for real later. */
  add(method, args, now, play) {
    const note = describeTrigger(this._inst.constructor, method, args);
    if (note?.time == null) return;
    this._list = this._list.filter((n) => n.end > now || n.time > now);
    this._list.push({ time: note.time, end: note.time + (note.duration ?? 0), layout: this._inst.constructor.TRIGGER_ARGS[method], args, play });
  }

  /** Play what should be sounding at `now`, or starts after it. */
  resume(now) {
    const list = this._list;
    this._list = [];
    for (const n of list) {
      if (n.time > now) n.play(n.args);
      else if (n.end - now > MIN_LEFT && this._holdsLevel()) {
        n.play(n.args.map((a, i) => (n.layout[i] === "duration" ? n.end - now : n.layout[i] === "time" ? now : a)));
      }
    }
  }

  _holdsLevel() {
    const def = this._inst.constructor.PARAMS?.find((d) => d.role === "sustain");
    return !!def && this._inst[def.param] >= MIN_SUSTAIN;
  }
}
