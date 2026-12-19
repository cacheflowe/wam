/**
 * The views <wam-instrument-scope> can show. Each is
 *   { id, label, title, applies(src) → bool, draw(g, src, w, h) }
 * where `src` is the scope's source (see instrument-scope.js `_source`):
 *   { instrument, ctx, color, fftSize, timeData(), freqData(), lastNote, notes, now(), memo }
 * Geometry comes from scope-math.js / instrument-shapes.js; draw() only strokes.
 */
import {
  binDbAt,
  findPeriod,
  fmtHz,
  logFreqGrid,
  logX,
  midiToHz,
  noteAges,
  peakAbs,
  risingZeroCrossing,
  RollingPeaks,
} from "./scope-math.js";
import { biquadResponseDb } from "../../fx/fx-eq.js";
import { levelAt } from "../../global/instrument-shapes.js";

const GRID = "rgba(255,255,255,0.07)";
const DIM = "rgba(255,255,255,0.35)";
const LABEL_FONT = "10px ui-monospace, monospace";

/** How long after a note its pitch still drives the scope lock. */
const PITCH_MEMORY_S = 2;
/**
 * Below this peak the scope holds the last wave it saw instead of drawing the
 * live one, so rests and the quiet end of a release don't replace a useful shape.
 */
const SILENT_PEAK = 0.02;

function label(g, text, x, y, align = "left", color = DIM) {
  g.font = LABEL_FONT;
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = "top";
  g.fillText(text, x, y);
}

function hline(g, y, w, color = GRID) {
  g.strokeStyle = color;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(0, y + 0.5);
  g.lineTo(w, y + 0.5);
  g.stroke();
}

// ---- Scope: the wave held still by locking to the played note ----

export const scopeView = {
  id: "scope",
  label: "Scope",
  title: "Wave shape, held still by locking to the played note",
  applies: () => true,
  draw(g, src, w, h) {
    const buf = src.timeData();
    const mid = h / 2;
    hline(g, mid, w);
    if (!buf) return;
    const sr = src.ctx.sampleRate;
    const n = src.lastNote;
    const recent = n && src.now() - n.time < PITCH_MEMORY_S;
    const midi = recent && n.notes?.length ? Math.min(...n.notes) : null;
    const period = midi != null ? findPeriod(buf, sr, midiToHz(midi)) : null;
    const span = period ? Math.min(period * 2, buf.length >> 1) : Math.min(1024, buf.length >> 1);
    const start = risingZeroCrossing(buf, 0, buf.length - span);
    const peak = peakAbs(buf, start, span);
    // Between notes, keep showing the last wave (dimmed) instead of a flat line.
    const memo = src.memo;
    let wave;
    let text;
    if (peak >= SILENT_PEAK) {
      wave = buf.slice(start, start + span);
      text = period ? `${fmtHz(sr / period)} Hz · locked` : "free-running";
      memo.lastWave = { wave, peak, text };
    } else if (memo.lastWave) {
      ({ wave, text } = memo.lastWave);
      text = `${text} · held`;
    } else {
      label(g, "silent", 6, 4);
      return;
    }
    const held = peak < SILENT_PEAK;
    const scale = (h * 0.45) / Math.max(held ? memo.lastWave.peak : peak, 0.05);
    g.globalAlpha = held ? 0.4 : 1;
    g.strokeStyle = src.color;
    g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i < wave.length; i++) {
      const x = (i / (wave.length - 1)) * w;
      const y = mid - wave[i] * scale;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.globalAlpha = 1;
    label(g, text, 6, 4);
  },
};

// ---- Wave: a scrolling min/max waveform, like looking at a recorded sample ----

/** One bar at the instrument's tempo, clamped to a readable range. */
const waveWindowS = (src) => Math.max(1, Math.min(6, 240 / (src.instrument?.bpm || 120)));

export const waveView = {
  id: "wave",
  label: "Wave",
  title: "Scrolling waveform over the last bar, like a sample view; ticks mark note starts",
  applies: () => true,
  draw(g, src, w, h) {
    const mid = h / 2;
    hline(g, mid, w);
    const buf = src.timeData();
    if (!buf) return;
    const sr = src.ctx.sampleRate;
    // The analyser holds the latest audio at ctx.currentTime (not latency-adjusted),
    // so the strip and the note ticks both use the raw clock.
    const now = src.ctx.currentTime;
    const windowS = waveWindowS(src);
    const cols = Math.max(1, Math.floor(w));
    const memo = src.memo;
    let roll = memo.roll;
    if (!roll || roll.cols !== cols || memo.rollWindow !== windowS) {
      roll = memo.roll = new RollingPeaks(cols, (windowS * sr) / cols);
      memo.rollWindow = windowS;
      memo.rollT = now;
    }
    const fresh = Math.max(0, Math.round((now - memo.rollT) * sr));
    memo.rollT = now;
    if (fresh > buf.length) roll.pushGap(fresh - buf.length); // a gap longer than the analyser window
    roll.push(buf, buf.length - Math.min(fresh, buf.length), buf.length);

    const scale = (h * 0.45) / Math.max(roll.peak(), 0.05);
    g.fillStyle = src.color;
    g.beginPath();
    for (let i = 0; i < cols; i++) {
      const [lo, hi] = roll.column(i);
      const top = mid - hi * scale;
      g.rect(i, top, 1, Math.max(1, mid - lo * scale - top));
    }
    g.fill();

    // Note starts inside the window, newest at the right edge.
    g.fillStyle = DIM;
    for (const n of src.notes) {
      const age = now - n.time;
      if (!(age >= 0 && age <= windowS)) continue;
      g.fillRect(Math.round(w - (age / windowS) * w), h - 6, 1, 6);
    }
    label(g, `1 bar · ${windowS.toFixed(2)} s`, 6, 4);
  },
};

// ---- Filter: live spectrum + the filter's response curve ----

const FREQS = logFreqGrid(128);
const SPEC_DB = [-100, -10]; // analyser dB range shown
const FILT_DB = [-48, 24]; // filter response range shown

const yFor = (db, [lo, hi], h) => h - ((Math.max(lo, Math.min(hi, db)) - lo) / (hi - lo)) * h;

function strokeCurve(g, dbs, range, w, h) {
  g.beginPath();
  for (let i = 0; i < FREQS.length; i++) {
    const x = logX(FREQS[i]) * w;
    const y = yFor(dbs[i], range, h);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
}

const TYPE_LABEL = { lowpass: "LP", highpass: "HP", bandpass: "BP", notch: "Notch" };

export const filterView = {
  id: "filter",
  label: "Filter",
  title: "Live spectrum with the filter's response curve (dashed: where the envelope opens it)",
  applies: (src) => !!src.instrument?.describeFilter?.(),
  draw(g, src, w, h) {
    for (const hz of [100, 1000, 10000]) {
      const x = Math.round(logX(hz) * w) + 0.5;
      g.strokeStyle = GRID;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
    }
    const sr = src.ctx.sampleRate;
    const freq = src.freqData();
    if (freq) {
      g.fillStyle = src.color;
      g.globalAlpha = 0.25;
      g.beginPath();
      g.moveTo(0, h);
      for (let i = 0; i < FREQS.length; i++) {
        g.lineTo(logX(FREQS[i]) * w, yFor(binDbAt(freq, FREQS[i], sr, src.fftSize), SPEC_DB, h));
      }
      g.lineTo(w, h);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    }
    const f = src.instrument.describeFilter();
    if (!f) return;
    hline(g, yFor(0, FILT_DB, h), w, "rgba(255,255,255,0.12)"); // the filter's 0 dB
    if (f.peakFreq && Math.abs(f.peakFreq - f.freq) > 1) {
      g.setLineDash([3, 3]);
      g.strokeStyle = DIM;
      g.lineWidth = 1;
      strokeCurve(g, biquadResponseDb(f.type, f.peakFreq, f.q, FREQS, sr), FILT_DB, w, h);
      g.setLineDash([]);
    }
    g.strokeStyle = src.color;
    g.lineWidth = 1.75;
    strokeCurve(g, biquadResponseDb(f.type, f.freq, f.q, FREQS, sr), FILT_DB, w, h);
    label(g, `${TYPE_LABEL[f.type] ?? f.type} ${fmtHz(f.freq)} · Q ${Number(f.q).toFixed(1)}`, 6, 4);
  },
};

// ---- Env: the envelope, with a dot riding it per note ----

const ENV_PAD = 4;
const MIN_ENV_WINDOW_S = 0.25;

function envDuration(src) {
  const d = src.lastNote?.duration;
  if (Number.isFinite(d) && d > 0) return d;
  return 60 / (src.instrument?.bpm || 120) / 4; // one 16th
}

export const envelopeView = {
  id: "env",
  label: "Env",
  title: "Envelope from the current settings (dashed: filter envelope); dots follow each note as you hear it",
  applies: (src) => (src.instrument?.describeEnvelope?.()?.amp?.length ?? 0) > 1,
  draw(g, src, w, h) {
    const env = src.instrument.describeEnvelope({ duration: envDuration(src) });
    const span = Math.max(env.length, MIN_ENV_WINDOW_S) * 1.08;
    const X = (t) => (t / span) * (w - ENV_PAD * 2) + ENV_PAD;
    const Y = (v) => h - ENV_PAD - v * (h - ENV_PAD * 2 - 12);
    hline(g, Y(0), w);
    const line = (pts) => {
      g.beginPath();
      pts.forEach(([t, v], i) => (i === 0 ? g.moveTo(X(t), Y(v)) : g.lineTo(X(t), Y(v))));
      g.stroke();
    };
    if (env.filter?.points?.length) {
      g.setLineDash([3, 3]);
      g.strokeStyle = DIM;
      g.lineWidth = 1;
      line(env.filter.points);
      g.setLineDash([]);
    }
    g.strokeStyle = src.color;
    g.lineWidth = 1.75;
    line(env.amp);

    g.fillStyle = src.color;
    for (const { age } of noteAges(src.notes, src.now(), env.length)) {
      g.beginPath();
      g.arc(X(age), Y(levelAt(env.amp, age)), 3.5, 0, Math.PI * 2);
      g.fill();
    }
    const total = env.length >= 1 ? `${env.length.toFixed(2)} s` : `${Math.round(env.length * 1000)} ms`;
    const amt = env.filter ? ` · flt ${env.filter.amount > 0 ? "+" : ""}${Number(env.filter.amount).toFixed(1)} ${env.filter.unit}` : "";
    label(g, `${total}${amt}`, 6, 4);
  },
};

export const SCOPE_VIEWS = [scopeView, waveView, filterView, envelopeView];
