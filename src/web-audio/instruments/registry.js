/**
 * Instrument registry — the library's catalog of playable instrument types
 * (architecture-refactor Phase 1). One entry per type the playground (and,
 * later, the headless song player and generative apps) can create.
 *
 *   id            stable type id stored in songs (`instruments[].id`)
 *   label, color  display name + UI/visual color (also sent with the performance stream)
 *   Instrument    instrument class
 *   controlsTag   companion Controls custom element
 *   options       constructor options (2nd arg) — omit for the class default
 *   fx            default FX settings for the controls' FX unit (bpm is added at bind)
 *   sequenced     true → driven by Controls.step() (pattern tracks); false → owns its timing
 *   samples       sample-based types: { folders: "all" | "loops" | "video", folder } — which library folders
 *                 the Folder dropdown offers, and the folder a new track starts in
 *   hidden        kept so old songs load, not shown in "+ Add Instrument"
 *   replacedBy    hidden legacy id → the type it loads as (`migrateInstrument`)
 *
 * Importing this module registers every instrument's Controls element.
 */
import WebAudioPercKick from "./perc-kick.js";
import WebAudioPercHihat from "./perc-hihat.js";
import WebAudioPercSnare from "./perc-snare.js";
import WebAudioSynthAcid from "./synth-acid.js";
import WebAudioSynth808 from "./synth-808.js";
import WebAudioSynthFM from "./synth-fm.js";
import WebAudioSynthMono from "./synth-mono.js";
import WebAudioSynthPad from "./synth-pad.js";
import WebAudioSynthPoly from "./synth-poly.js";
import WebAudioSynthModal from "./synth-modal.js";
import WebAudioSynthWestCoast from "./synth-westcoast.js";
import WebAudioSynthNeuro from "./synth-neuro.js";
import WebAudioSynthGranular from "./synth-granular.js";
import WebAudioSynthBlipFX from "./synth-blipfx.js";
import WebAudioLoopPlayer from "./sample-looper.js";
import WebAudioSamplePlayer from "./sample-player.js";
import WebAudioSampleSlicer from "./sample-slicer.js";
import WebAudioVideoSlicer from "./video-slicer.js";
import WebAudioVocoderFx from "../fx/fx-vocoder.js";
import { filterFolders } from "../global/sample-folders.js";
import { INSTRUMENT_GUIDES } from "./descriptions.js";

const LOOP_OPTIONS = Object.freeze({
  speedMultiplier: 1,
  subdivision: 4,
  returnSteps: 1,
  randomChance: 0.1,
  reverseChance: 0.04,
  volume: 0.8,
  useTimeStretch: true,
});

const LOOP_DEF = Object.freeze({
  id: "loop", label: "Loop Player", color: "#8fa", Instrument: WebAudioLoopPlayer, controlsTag: "wam-sample-looper-controls",
  sequenced: false, options: LOOP_OPTIONS, samples: { folders: "loops", folder: "09-breaks" },
});
const SAMPLER_DEF = Object.freeze({
  id: "sampler", label: "Sampler", color: "#f8a", Instrument: WebAudioSamplePlayer, controlsTag: "wam-sample-player-controls",
  sequenced: true, samples: { folders: "all", folder: "01-kick" },
});

const RAW_INSTRUMENTS = [
  { id: "kick", label: "Kick", color: "#f44", Instrument: WebAudioPercKick, controlsTag: "wam-perc-kick-controls", sequenced: true },
  { id: "hihat", label: "Hi-Hat", color: "#ff0", Instrument: WebAudioPercHihat, controlsTag: "wam-perc-hihat-controls", sequenced: true },
  { id: "snare", label: "Snare", color: "#f80", Instrument: WebAudioPercSnare, controlsTag: "wam-perc-snare-controls", sequenced: true },
  {
    id: "acid", label: "Acid", color: "#8f0", Instrument: WebAudioSynthAcid, controlsTag: "wam-synth-acid-controls", sequenced: true,
  },
  {
    id: "bass808", label: "808 Bass", color: "#f04", Instrument: WebAudioSynth808, controlsTag: "wam-synth-808-controls", sequenced: true,
  },
  {
    id: "fm", label: "FM Synth", color: "#4df", Instrument: WebAudioSynthFM, controlsTag: "wam-synth-fm-controls", sequenced: true,
  },
  { id: "mono", label: "Mono Synth", color: "#6df", Instrument: WebAudioSynthMono, controlsTag: "wam-synth-mono-controls", sequenced: true },
  {
    id: "pad", label: "Pad", color: "#a8f", Instrument: WebAudioSynthPad, controlsTag: "wam-synth-pad-controls", sequenced: true,
  },
  {
    id: "poly", label: "Poly Synth", color: "#7cf", Instrument: WebAudioSynthPoly, controlsTag: "wam-synth-poly-controls", sequenced: true,
  },
  {
    id: "modal", label: "Resonator", color: "#2ec", Instrument: WebAudioSynthModal, controlsTag: "wam-synth-modal-controls", sequenced: true,
  },
  {
    id: "westcoast", label: "Wavefolder", color: "#f92", Instrument: WebAudioSynthWestCoast, controlsTag: "wam-synth-westcoast-controls", sequenced: true,
  },
  {
    id: "neuro", label: "Neuro Bass", color: "#f3a", Instrument: WebAudioSynthNeuro, controlsTag: "wam-synth-neuro-controls", sequenced: true,
  },
  {
    id: "blipfx", label: "BlipFX", color: "#fa8", Instrument: WebAudioSynthBlipFX, controlsTag: "wam-synth-blipfx-controls", sequenced: true,
    options: { volume: 0.5 },
  },
  LOOP_DEF,
  {
    id: "slicer", label: "Break Slicer", color: "#4f8", Instrument: WebAudioSampleSlicer, controlsTag: "wam-sample-slicer-controls",
    sequenced: true, samples: { folders: "loops", folder: "09-breaks" },
  },
  {
    id: "video-slicer", label: "Video Slicer", color: "#f6c", Instrument: WebAudioVideoSlicer, controlsTag: "wam-video-slicer-controls",
    sequenced: true, samples: { folders: "video", folder: "video" },
  },
  SAMPLER_DEF,
  {
    id: "granular", label: "Granular", color: "#d6f", Instrument: WebAudioSynthGranular, controlsTag: "wam-synth-granular-controls",
    sequenced: true, samples: { folders: "all", folder: "11-vocals" },
  },
  // Legacy per-folder ids, kept so saved songs / sessions load (hidden from "+ Add Instrument").
  // `migrateInstrument` turns them into the unified type with the matching folder.
  ...[
    ["loop-breaks", "Loop Player (Breaks)", "#8fa", "loop", "09-breaks"],
    ["loop-perc", "Loop Player (Perc)", "#8df", "loop", "10-perc-loops"],
    ["loop-vocals", "Loop Player (Vocals)", "rgb(192, 157, 68)", "loop", "11-vocals"],
    ["sampler-kicks", "Sampler (Kicks)", "#f8a", "sampler", "01-kick"],
    ["sampler-snares", "Sampler (Snares)", "#fa8", "sampler", "02-snare"],
    ["sampler-hits", "Sampler (Hits)", "#8af", "sampler", "04-perc"],
  ].map(([id, label, color, replacedBy, folder]) => {
    const base = replacedBy === "loop" ? LOOP_DEF : SAMPLER_DEF;
    return { ...base, id, label, color, hidden: true, replacedBy, samples: { ...base.samples, folder } };
  }),
  {
    id: "vocoder", label: "Vocoder", color: "#4fd", Instrument: WebAudioVocoderFx, controlsTag: "wam-vocoder-fx-controls",
    sequenced: false, noFx: true,
  },
];

/** @type {ReadonlyArray<object>} in palette order */
export const INSTRUMENTS = Object.freeze(
  RAW_INSTRUMENTS.map((d) =>
    Object.freeze({ ...d, guide: INSTRUMENT_GUIDES[d.replacedBy ?? d.id] ?? null }),
  ),
);

const byId = new Map(INSTRUMENTS.map((d) => [d.id, d]));

/** Registry entry for a type id, or null. */
export function instrumentDef(id) {
  return byId.get(id) ?? null;
}

/** Create the audio instrument for a type. */
export function createInstrument(idOrDef, ctx) {
  const def = typeof idOrDef === "string" ? instrumentDef(idOrDef) : idOrDef;
  if (!def) throw new Error(`[WAM] Unknown instrument type "${idOrDef}"`);
  // Spread so instruments can't mutate the shared frozen options.
  return def.options ? new def.Instrument(ctx, { ...def.options }) : new def.Instrument(ctx);
}

/**
 * Options for `controls.bind(instrument, ctx, options)`.
 * @param {object} def
 * @param {{ bpm?: number, folders?: object[] }} [o]  folders: the app's sample folder library
 *   ([{ id, label, melodic?, files }]); filtered to what this type offers (`def.samples.folders`)
 */
export function controlsOptions(def, { bpm, folders } = {}) {
  const opts = { color: def.color };
  if (!def.noFx) opts.fx = { bpm, ...(def.fx ?? {}) };
  if (def.samples) {
    opts.folders = filterFolders(folders, def.samples.folders);
    opts.initialFolder = def.samples.folder ?? null;
  }
  return opts;
}

/**
 * Bring a saved instrument entry (`{ id, state, … }`) up to date: hidden legacy
 * ids load as the type that replaced them, with their folder filled in when the
 * save didn't name one. Returns a new object; the input is untouched.
 */
export function migrateInstrument(entry) {
  const def = instrumentDef(entry?.id);
  if (!def?.replacedBy) return entry;
  const state = entry.state ?? {};
  const hasFolder = state.folder != null || state.category != null || state.pool != null;
  return {
    ...entry,
    id: def.replacedBy,
    state: hasFolder ? state : { ...state, folder: def.samples?.folder ?? null },
  };
}
