import { Clock } from "../web-audio/global/clock.js";
import { Conductor } from "../web-audio/global/evolver.js";

// Import all instrument modules (registers custom elements as a side-effect)
import "../web-audio/ui/transport.js";
import "../web-audio/ui/perf-monitor.js";
import { perfMonitor } from "../web-audio/global/perf-monitor.js";

import {
  tryGlobModules,
  buildFallbackSamples,
  resolveSongs,
  isAudioFile,
  readFileAsDataUri,
  sampleLabelFromFile,
} from "../web-audio/global/sample-utils.js";
import { INSTRUMENTS, createInstrument, controlsOptions, migrateInstrument } from "../web-audio/instruments/registry.js";
import { serializeInstrumentClip, parseInstrumentClip } from "../web-audio/global/instrument-clip.js";
import { afterPaint } from "../web-audio/ui/after-paint.js";
import { formatAge } from "../web-audio/ui/arrangement-library.js";
import { icon, iconLabel, setIcon } from "../web-audio/ui/icons.js";
import { flashPanel } from "../web-audio/ui/controls-factory.js";
import { focusManager } from "../web-audio/ui/focus-manager.js";
import { sequencerHardware } from "../web-audio/midi/sequencer-hardware.js";
import { ledFeedback } from "../web-audio/midi/led-feedback.js";
import { autoMap } from "../web-audio/midi/auto-map.js";
import { performanceSurface } from "../web-audio/midi/performance-surface.js";
import { performanceStream } from "../web-audio/global/performance-stream.js";
import "../site/sync-panel.js";
import { startSyncBridge } from "../site/sync-bridge.js";
import { syncManager } from "../site/sync-manager.js";
import { PlaygroundAutosave } from "./playground-autosave.js";
import { mediaStore, hasMediaRefs } from "../web-audio/global/storage/media-store.js";
import { getWamDB } from "../web-audio/global/storage/wam-db.js";
import { songLibrary } from "../web-audio/global/storage/song-library.js";
import { isVideoFile, dragCarries } from "../web-audio/ui/file-drop.js";
import "../web-audio/ui/hardware-map.js";
import "../web-audio/ui/sequencer-overview.js"; // also registers <wam-step-matrix> + <wam-jam-pads>
import "../web-audio/ui/launchkey-map.js";
import WamValueHud from "../web-audio/ui/value-hud.js";
import { startUndoRecording, recordAction } from "../web-audio/global/undo-recorder.js";
import { undoHistory } from "../web-audio/global/undo-history.js";
import "../web-audio/ui/mixer-panel.js";
import "../web-audio/ui/tracker-view.js";
import "../web-audio/ui/scene-grid.js";
import { SceneBank, cellKind, nextLaunchTick } from "../web-audio/global/scene-bank.js";
import { AutoArranger, AUTO_ARRANGE_BARS } from "../web-audio/global/auto-arrange.js";
import { getJamMode, setJamMode } from "../web-audio/global/jam-mode.js";
import { STEPS } from "../web-audio/global/pattern-track.js";
import { scaleTrackVolumes } from "../web-audio/ui/mixer-panel.js";
import { launchpadSequencer } from "../web-audio/midi/launchpad-sequencer.js";
import { launchkeyController } from "../web-audio/midi/launchkey-controller.js";
import {
  bindingFor,
  COMMANDS,
  DEFAULT_COMMAND_CONTROLS,
  DEFAULT_TEMPLATE,
} from "../web-audio/midi/launch-control-xl.js";
import { registerCommandBinding } from "../web-audio/input/input-bindings.js";
import { ensureMidiInputSource } from "../web-audio/input/midi-source.js";
import { ensureKeyboardInputSource } from "../web-audio/input/keyboard-source.js";
import { StoreKeys } from "../web-audio/global/store-keys.js";
import { Events } from "../web-audio/global/events.js";
import "../web-audio/ui/drawer.js";
import "../web-audio/ui/media-editor.js";
import "../web-audio/ui/mic-recorder.js";
import { injectUiKitCSS } from "../web-audio/ui/ui-kit-css.js";
import { confirmPopover, alertPopover, promptPopover } from "../web-audio/ui/confirm-popover.js";
import { songId, encodeState, encodeAuto, parseShareHash, shareLink, showPlayOverlay, mountPlayFab, toast } from "./playground-share.js";

const SHOW_PLAY_FAB = false;
import "../web-audio/ui/midi-monitor.js";
import "../web-audio/ui/midi-input-picker.js";
import "../web-audio/ui/loop-exporter-modal.js";
import "../web-audio/ui/stem-exporter-modal.js";
import "../web-audio/ui/slider.js";
import { MediaSessionBridge, backgroundAudioAvailable, getBackgroundAudio, setBackgroundAudio } from "../web-audio/global/media-session.js";
import { WAM_THEMES, applyTheme, getTheme, initTheme } from "../web-audio/ui/theme-css.js";
import { getUiSoundsEnabled, setUiSoundsEnabled, setUiSoundContext, playUiSound } from "../web-audio/ui/ui-sounds.js";

import electroBreakState from "../data/songs/electro-break.json" with { type: "json" };
import letsGoState from "../data/songs/lets-go.json" with { type: "json" };
import client04State from "../data/songs/client-04.json" with { type: "json" };
import SONG_META from "virtual:wam-song-meta";

/**
 * An instrument's saved state minus cross-instrument links (sidechain source,
 * 808 Follow, Granular's source, Vocoder modulator / carrier). Those hold instance ids, restored by
 * _restoreLinks() after every loaded instrument exists and the ids are remapped.
 */
function withoutLinks(state) {
  if (!state || typeof state !== "object") return state;
  const { followId: _follow, liveSourceId: _live, ...rest } = state;
  if (rest.fx && "compSourceId" in rest.fx) {
    const { compSourceId: _comp, ...fx } = rest.fx;
    rest.fx = fx;
  }
  if (rest.params && ("_modulatorInstanceId" in rest.params || "_carrierInstanceId" in rest.params)) {
    const { _modulatorInstanceId: _m, _carrierInstanceId: _c, ...params } = rest.params;
    rest.params = params;
  }
  return rest;
}
/** Loading a song: let the page draw after this much building. A track takes ~10 ms on a PC, far more on a phone. */
const BUILD_SLICE_MS = 12;
const SAMPLE_SONGS = resolveSongs(
  tryGlobModules(() => import.meta.glob("../data/songs/*.json")),
  [
    { name: "Electro Break", state: electroBreakState },
    { name: "Lets Go", state: letsGoState },
    { name: "Client 04", state: client04State },
  ],
);
// Modified date / bpm / track count per bundled song (vite-plugins/wam-song-meta.js), for the Songs panel.
for (const song of SAMPLE_SONGS) {
  const meta = SONG_META?.[song.slug];
  if (!meta) continue;
  song.meta = meta;
  if (meta.name && !song.state) song.name = meta.name;
}
/** Bundled song by share id ("electro-break"). */
const sampleSongById = (id) =>
  SAMPLE_SONGS.find(
    (s) => s.slug === id || songId(s.name) === id || (s.slug || "").replace(/-/g, "") === String(id ?? "").replace(/-/g, ""),
  ) ?? null;

/**
 * Committed fallback sample folders (static builds / no dev library). Folder ids
 * match the dev library's directory names so saved `folder`s resolve in both.
 */
const FALLBACK_FOLDERS = [
  ["01-kick", "Kick", "audio/samples/kicks/", ["B.DRUM_14.wav", "B.DRUM_17.wav", "B.DRUM_23.wav", "B.DRUM_27.wav"]],
  ["02-snare", "Snare", "audio/samples/snares/", ["CLAP_5.wav", "SNARE_5.wav", "SNARE_7.wav", "SNARE_14.wav"]],
  ["04-perc", "Perc", "audio/samples/hits/", [
    "AMINDDR11.wav", "BATA_HI.wav", "BLOCK_1.wav", "BONGO_1.wav", "BOTTLE_1.wav", "COWBELL_1.wav", "ZAP_4.wav",
  ]],
  ["09-breaks", "Breaks", "audio/samples/breaks/", [
    "funky-drummer-loop-8.wav", "shack-up-loop-16.wav", "think-bad-sister-loop-4.wav", "hot-pants-loop-4.wav",
  ]],
  ["10-perc-loops", "Perc Loops", "audio/samples/perc-loops/", ["FX_Loops_058_loop_4_.wav", "FX_Loops_068_loop_4_.wav"]],
  ["11-vocals", "Vocals", "audio/samples/vocals/", ["eek-a-mouse-loop-8.wav"]],
].map(([id, label, dir, files]) => ({ id, label, melodic: false, files: buildFallbackSamples(dir, files) }));
// Video Slicer clips (only the Video Slicer offers `video: true` folders).
FALLBACK_FOLDERS.push({ id: "video", label: "Video", melodic: false, video: true, files: [{ label: "Beat Pattern", file: "video/beat-pattern-loop-8.mp4" }] });

/** The sample folder library every sample instrument picks from; replaced by the dev manifest when available. */
let sampleFolders = FALLBACK_FOLDERS;

const stepSequenced = (ctrl, step, time, dur) => ctrl.step(step, time, dur);
const INSTRUMENT_TYPES = INSTRUMENTS.map((def) => ({
  id: def.id,
  label: def.label,
  color: def.color,
  hidden: !!def.hidden,
  samples: def.samples ?? null,
  guide: def.guide ?? null,
  make: (ctx) => createInstrument(def, ctx),
  tag: def.controlsTag,
  bindOpts: (bpm) =>
    controlsOptions(def, { bpm, folders: sampleFolders }),
  // Step-less types (loop players) own their timing: step(globalStep, bpm, time).
  step: def.sequenced ? stepSequenced : null,
}));

export default class PlaygroundApp extends HTMLElement {
  static STORAGE_KEY = "wam_playground_settings";

  connectedCallback() {
    globalThis.__wamPerformanceStream = performanceStream;
    initTheme();
    this._ctx = null;
    this._transport = null;
    this._seq = null; // the Clock (sequencer-compatible) — see _initAudio
    this._clock = null;

    // Live instrument entries: [{ def, ctrl, instrument, instanceId, row, tapNode? }]
    this._instruments = [];
    // Instruments waiting for the next bar boundary before joining the active list
    this._pendingInstruments = [];
    // Bus of tappable instrument outputs: instanceId → { label, tapNode }
    this._instrumentBus = new Map();

    this._instanceCounter = 0;
    // Scenes: one row across every track, launched on the bar grid (global/scene-bank.js).
    this._scenes = new SceneBank();
    this._scenes.onChange((reason) => {
      if ((reason === "edit" || reason === "restore") && !this._isLoadingState) this._debouncedSave();
      this._updateSceneStatus();
      performanceSurface.requestRefresh();
      launchpadSequencer.requestRefresh();
    });
    // Scene edits (add / delete / cells / recapture / rename / move) are undoable as whole-bank snapshots.
    this._scenes.onRecord = (before, after) => {
      if (this._isLoadingState || undoHistory.suspended) return;
      undoHistory.push({
        label: "Scene edit",
        undo: () => this._scenes.restore(before),
        redo: () => this._scenes.restore(after),
      });
    };
    // Auto-arrange: tracks come and go every phrase (global/auto-arrange.js). Screen-only.
    this._autoArr = new AutoArranger();
    this._autoPending = null;
    this._autoIntro = false; // shared Auto link: play the song through once before Auto changes anything
    this._autoArr.addEventListener("change", (e) => {
      if (!this._isLoadingState && e.detail.key !== "on") this._debouncedSave?.();
      this._syncAutoArrangeUI();
    });
    this._isLoadingState = false;
    this._loadEpoch = 0;
    this._activeDock = null; // null | "mix" | "grid" | "lcxl" | "pads" | "keys" | "steps"
    this._mixerOpen = false;
    this._dragEntry = null;

    // Evolve: schedules pattern variations across instruments (global/evolver.js).
    this._conductor = new Conductor({
      tracks: () =>
        this._slotEntries().map((e) => {
          const ev = e.ctrl.evolver;
          if (ev) ev.label = e.def.label;
          return ev;
        }),
    });
    this._conductor.addEventListener("change", () => this._debouncedSave?.());

    this._autosave = new PlaygroundAutosave({
      getState: () => this._getState(),
      onStatus: (status) => this._showSaveStatus(status),
      media: mediaStore,
      db: globalThis.indexedDB ? () => getWamDB() : null, // no IndexedDB: localStorage as before
      otherMediaRefs: () => songLibrary.referencedMedia(), // saved songs share the media store
    });

    this._addCSS();
    this._buildUI();
    WamValueHud.ensure();
    this._loadInitialState();
    this._loadSamplerLibrary();

    // Hardware control: track the focused instrument and let the Launch Control
    // XL's 16 buttons drive its sequencer. Guarantee a jam binding on focus.
    focusManager.start();
    sequencerHardware.start();
    autoMap.start();
    // Launch Control XL performance layer: fader mixer (slots in row order),
    // Steps/Mixer/Perform button modes, knob paging, LED state.
    performanceSurface.setInstrumentsProvider(() => [...this._instruments, ...this._pendingInstruments].map((e) => e.ctrl));
    performanceSurface.setConductor(this._conductor);

    performanceSurface.start();
    // Launchpad Mini MK3: every instrument's steps, 2 grid rows each, scrollable
    // (mirrored on screen by <wam-sequencer-overview>).
    launchpadSequencer.setInstrumentsProvider(() => this._slotEntries().map((e) => e.ctrl));
    launchpadSequencer.start();
    // Launchpad SCENES mode (Keys button): rows = scenes, columns = tracks.
    launchpadSequencer.setScenesProvider({
      count: () => this._scenes.scenes.length,
      state: (i) => {
        const s = this._scenes.scenes[i];
        return { current: this._scenes.currentId === s?.id, pending: this._scenes.pending?.id === s?.id };
      },
      kind: (i, ctrl) => {
        const entry = this._slotEntries().find((e) => e.ctrl === ctrl);
        return cellKind(this._scenes.scenes[i]?.cells[entry?.instanceId]);
      },
      launch: (i) => {
        const s = this._scenes.scenes[i];
        if (s) this.launchScene(s.id);
      },
      song: () => ({
        hasBlocks: this._scenes.scenes.length > 0,
        playing: !!(this._scenes.song && this._scenes.song.index >= 0),
        armed: !!(this._scenes.song && this._scenes.song.index < 0),
        holding: this._scenes.songHolding,
        advancing: this._scenes.songAdvancing,
      }),
      songAction: () => {
        if (this._scenes.song && this._scenes.song.index >= 0) this.nextSongBlock();
        else if (this._scenes.scenes.length) this.startSong(0);
      },
    });
    // Launchkey Mini MK3: 25 keys -> live/step notes, 8 knobs -> global bus, 16 DAW pads -> Jam (default, tracks Launchpad window) / Steps / Global.
    launchkeyController.setContext({
      instruments: () => this._slotEntries().map((e) => e.ctrl),
      transport: () => this._transportEl,
      conductor: () => this._conductor,
      getFocused: () => this._slotEntries().find((e) => e.ctrl?.focused)?.ctrl ?? this._slotEntries()[0]?.ctrl ?? null,
      getWindow: () => ({
        offset: launchpadSequencer.offset,
        size: launchpadSequencer.windowSize,
        tracks: launchpadSequencer.instruments,
      }),
      onCycleView: () => {
        const order = ["rack", "tracker", "split"];
        const next = order[(order.indexOf(this._viewMode) + 1) % order.length];
        this.setViewMode(next);
      },
    });
    launchkeyController.start();

    // Undo recorder; the value HUD singleton auto-mounts on module import.
    this._stopUndoRecording = startUndoRecording(document);
    // Make sure raw MIDI and keyboard are translated into normalized
    // control-input/command events even before learn mode is engaged, then
    // register the default command bindings (transport + instrument nav) for
    // both the Launch Control XL and the computer keyboard.
    ensureMidiInputSource();
    ensureKeyboardInputSource();
    for (const [controlId, command] of Object.entries(DEFAULT_COMMAND_CONTROLS)) {
      const binding = bindingFor(controlId, DEFAULT_TEMPLATE);
      if (binding) registerCommandBinding(binding, command);
    }
    // Keyboard mirrors the XL: ↑/↓ step instruments, space toggles transport.
    registerCommandBinding({ source: "keyboard", key: "arrowup" }, COMMANDS.PREV_INSTRUMENT);
    registerCommandBinding({ source: "keyboard", key: "arrowdown" }, COMMANDS.NEXT_INSTRUMENT);
    registerCommandBinding({ source: "keyboard", key: " " }, COMMANDS.PLAY_STOP);
    registerCommandBinding({ source: "keyboard", key: "arrowleft" }, COMMANDS.PAGE_PREV);
    registerCommandBinding({ source: "keyboard", key: "arrowright" }, COMMANDS.PAGE_NEXT);

    this._onInstrumentFocus = (e) => {
      const ctrl = e.detail?.controls;
      // keepCollapsed (set by e.g. the Launchpad focus path) makes the focused
      // instrument the hardware target without expanding it.
      // preserveLayout (set when opening a section tab or interacting inside an already-open
      // panel) moves hardware focus without collapsing other tracks' expanded sections.
      const keepCollapsed = !!e.detail?.keepCollapsed;
      const preserveLayout = !!e.detail?.preserveLayout;
      const idx = ctrl ? this._instruments.findIndex((en) => en.ctrl === ctrl) : -1;
      // Publish the focused instrument's serializable id (not the element).
      window._store?.set(StoreKeys.FOCUS_INSTRUMENT_ID, idx >= 0 ? this._instruments[idx].instanceId : null);

      if (!preserveLayout) {
        // Highlight the focused instrument: open the panels it had open last time
        // (Ctrl / Seq / Scope the first time), collapse every other instrument, then
        // scroll it near the top. openPanels / closePanels drive section visibility
        // and the channel-strip collapse together, so they never drift out of sync.
        for (const entry of this._instruments) {
          if (entry.ctrl === ctrl && !keepCollapsed) entry.ctrl.openPanels?.();
          else entry.ctrl.closePanels?.();
        }
        if (ctrl && !keepCollapsed && this._isLcxlActive() && autoMap.enabled && autoMap.focused === ctrl) {
          const mapped = Object.values(autoMap.assignments ?? {}).map((a) => a.param);
          ctrl.revealMappedControls?.(mapped, { scope: autoMap.pageKind });
        }
        if (idx >= 0 && !keepCollapsed) this._scrollInstrumentIntoView(this._instruments[idx].row);
      } else {
        // Keep the focused track's open sections as they are, but close every other
        // track: an open panel always means the focused (active) one.
        for (const entry of this._instruments) if (entry.ctrl !== ctrl) this._collapseEntry(entry);
      }
      this._syncFooterState?.();

      if (!ctrl?.ensureJamBinding) return;
      ctrl.ensureJamBinding(idx >= 0 && idx < 9 ? String(idx + 1) : null);
    };
    document.addEventListener(Events.INSTRUMENT_FOCUS_CHANGE, this._onInstrumentFocus);
    this._onAutoMapChange = (e) => {
      if (e.detail?.reason !== "page") return;
      const ctrl = e.detail?.controls;
      if (!ctrl?.revealMappedControls) return;
      const mapped = Object.values(e.detail.assignments ?? {}).map((a) => a.param);
      if (ctrl.revealMappedControls(mapped, { scope: e.detail?.pageKind ?? "auto" })) this._syncFooterState?.();
    };
    document.addEventListener(Events.AUTOMAP_CHANGE, this._onAutoMapChange);
    this._onCommand = (e) => this._handleCommand(e);
    document.addEventListener(Events.COMMAND, this._onCommand);
  }

  _isLcxlActive() {
    if (ledFeedback.connected) return true;
    const map = this._hardwareMap;
    if (!map?.isConnected || map.hidden) return false;
    if (map.parentNode === this._sideColumn) return true;
    if (!this._dockSheet?.hidden && map.closest(".wam-dock-sheet")) return true;
    if (this._drawer?.openId === "midi") return true;
    return false;
  }

  _handleCommand(e) {
    const { command } = e.detail;
    switch (command) {
      case "play-stop":
        if (!this._transportEl) break;
        this._transportEl.playing ? this._transportEl.stop() : this._transportEl.play();
        break;
      case "next-instrument":
        this._stepInstrument(1);
        break;
      case "prev-instrument":
        this._stepInstrument(-1);
        break;
    }
  }

  _stepInstrument(dir) {
    if (this._instruments.length === 0) return;
    const currentId = window._store?.get(StoreKeys.FOCUS_INSTRUMENT_ID);
    const idx = this._instruments.findIndex((inst) => inst.instanceId === currentId);
    let nextIdx = idx + dir;
    if (nextIdx < 0) nextIdx = this._instruments.length - 1;
    if (nextIdx >= this._instruments.length) nextIdx = 0;

    const nextInst = this._instruments[nextIdx];
    // Focus it
    const ctrl = nextInst.ctrl;
    ctrl.dispatchEvent(
      new CustomEvent("wam-instrument-focus", {
        bubbles: true,
        detail: { controls: ctrl },
      }),
    );
  }

  // ---- Performance stream (notes / beats / instrument table for external visualizers) ----

  /** Instruments in row order (active + pending) — the same slots the faders use. */
  _slotEntries() {
    return [...this._instruments, ...this._pendingInstruments];
  }

  _normalizeParam(entry, param, value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    const params = entry?.instrument?.constructor?.PARAMS;
    const spec = Array.isArray(params) ? params.find((p) => p.param === param) : null;
    if (!spec || typeof spec.min !== "number" || typeof spec.max !== "number" || spec.max <= spec.min) {
      return null;
    }
    let norm;
    if (spec.scale === "log" && spec.min > 0 && n > 0) {
      norm = (Math.log(n) - Math.log(spec.min)) / (Math.log(spec.max) - Math.log(spec.min));
    } else {
      norm = (n - spec.min) / (spec.max - spec.min);
    }
    return Math.round(Math.max(0, Math.min(1, norm)) * 1000) / 1000;
  }

  _expressiveParamSnapshot(entry, time = this._ctx?.currentTime ?? 0) {
    const inst = entry?.instrument;
    if (!inst) return null;
    const keys = ["cutoff", "resonance", "envMod", "decay", "filterFreq", "tone"];
    const snap = {};
    let hasAny = false;
    for (const k of keys) {
      // A track LFO on the param: report where it is now, not the knob.
      const v = Number(entry.ctrl?.mods?.valueAt(k, time) ?? inst[k]);
      if (!Number.isFinite(v)) continue;
      hasAny = true;
      snap[k] = Math.round(v * 1000) / 1000;
      const norm = this._normalizeParam(entry, k, v);
      if (norm != null) snap[`${k}Norm`] = norm;
    }
    return hasAny ? snap : null;
  }

  _streamParam(entry, param, value) {
    if (!entry || !param) return;
    const num = Number(value);
    if (!Number.isFinite(num)) return;
    const slot = this._slotEntries().indexOf(entry) + 1;
    const normalized = param.startsWith("fx:") ? null : this._normalizeParam(entry, param, num);
    performanceStream.param({
      id: entry.instanceId,
      slot,
      instrument: entry.def.id,
      param,
      value: Math.round(num * 1000) / 1000,
      ...(normalized != null ? { normalized } : {}),
    });
  }

  _streamNote(entry, note) {
    if (entry.ctrl?.audible === false) return;
    const slot = this._slotEntries().indexOf(entry) + 1;
    const params = this._expressiveParamSnapshot(entry, note.time ?? undefined);
    const payload = {
      id: entry.instanceId,
      slot,
      instrument: entry.def.id,
      name: entry.ctrl.trackTitle,
      ...(entry.ctrl.trackName ? { trackName: entry.ctrl.trackName, instrumentName: entry.def.label } : {}),
      color: entry.def.color,
      notes: note.notes,
      note: note.notes[0] ?? null,
      velocity: Math.round(note.velocity * 1000) / 1000,
      accent: note.accent,
      duration: note.duration == null ? null : Math.round(note.duration * 1000) / 1000,
      step: this._streamPos?.step ?? null,
      bar: this._streamPos?.bar ?? null,
      ...(params ? { params } : {}),
    };
    if ("open" in note) payload.open = note.open;
    performanceStream.note(payload, note.time, { guard: () => entry.ctrl?.audible !== false });
  }

  /** Publish slot → instrument (debounced by default; persisted so late-joining visualizers get it). */
  _publishInstrumentList(immediate = false) {
    const send = () => {
      performanceStream.instruments(
        this._slotEntries().map((e, i) => {
          const params = this._expressiveParamSnapshot(e);
          const audible = e.ctrl?.audible !== false;
          const hasPattern = e.ctrl?.hasActivePattern !== false;
          return {
            slot: i + 1,
            id: e.instanceId,
            instrument: e.def.id,
            name: e.ctrl.trackTitle,
            ...(e.ctrl.trackName ? { trackName: e.ctrl.trackName, instrumentName: e.def.label } : {}),
            color: e.def.color,
            audible,
            hasPattern,
            active: audible && hasPattern,
            ...(params ? { params } : {}),
          };
        }),
      );
    };
    clearTimeout(this._instrumentListTimer);
    if (immediate) send();
    else this._instrumentListTimer = setTimeout(send, 50);
  }

  /** Push full current session metadata/slots when Oversite connects after a song is loaded. */
  _publishStreamSnapshot() {
    this._publishInstrumentList(true);
    performanceStream.songName(this._currentSongName ?? null);
    if (!syncManager.settings.syncTransport) {
      performanceStream.transportState(
        {
          playing: !!this._transportEl?.playing,
          bpm: this._transportEl?.bpm,
        },
        { echoLocal: false },
      );
    }
  }

  /** Keep sidechain/vocoder routing bus labels synced when tracks are renamed. */
  _syncBusLabels() {
    let changed = false;
    for (const entry of this._slotEntries()) {
      const busItem = this._instrumentBus.get(entry.instanceId);
      if (!busItem) continue;
      const next = entry.ctrl.trackName
        ? `${entry.ctrl.trackName} · ${entry.def.label}`
        : `${entry.def.label} (${entry.instanceId + 1})`;
      if (busItem.label !== next) {
        busItem.label = next;
        changed = true;
      }
    }
    if (changed) this._dispatchBusUpdate();
  }

  /** Scroll an instrument row into view. */
  _scrollInstrumentIntoView(row) {
    if (!row) return;
    const y = row.getBoundingClientRect().top + window.scrollY - 12;
    window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  }

  disconnectedCallback() {
    if (globalThis.__wamPerformanceStream === performanceStream) {
      delete globalThis.__wamPerformanceStream;
    }
    this._teardownAudioFileDrop?.();
    this._closeAddMenu?.();
    this._media?.destroy();
    this._media = null;
    this.removeEventListener("controls-change", this._onControlsChange);
    document.removeEventListener(Events.INSTRUMENT_FOCUS_CHANGE, this._onInstrumentFocus);
    document.removeEventListener(Events.AUTOMAP_CHANGE, this._onAutoMapChange);
    document.removeEventListener(Events.COMMAND, this._onCommand);
    if (this._onSyncChange) syncManager.removeEventListener("change", this._onSyncChange);
    this._syncFooterState?.();
    performanceSurface.stop();
    this._stopSyncBridge?.();
    sequencerHardware.stop();
    launchpadSequencer.stop();
    launchkeyController.stop();
    this._stopUndoRecording?.();
    this._teardownUndoUi?.();
    autoMap.stop();
    focusManager.stop();
    this._teardownHardwareMap?.();
    this._teardownLaunchkeyUi?.();
    this._teardownThemeSync?.();
    this._teardownUiSoundsSync?.();
    this._teardownJamModeSync?.();
    this._loopExporter?.remove?.();
    this._loopExporter = null;
    this._stemExporter?.remove?.();
    this._stemExporter = null;
    this._unmountPlayFab?.();
    this._floatTip?.remove();
  }

  // ---- UI ----

  _addCSS() {
    const style = document.createElement("style");
    style.textContent = /* css */ `
      playground-app {
        display: flex; flex-direction: row; height: 100vh; overflow: hidden; box-sizing: border-box; padding-top: 30px;
        --wam-footer-offset: 0px;
        background: var(--wam-bg-app, #0d0d14); color: var(--wam-text-primary, #cfcff0);
        font-family: "IBM Plex Mono", var(--wam-font-mono, monospace); font-size: 0.9rem; line-height: 1.4rem;
      }
      body {
        background: var(--wam-bg-app, #0d0d14);
        color: var(--wam-text-primary, #cfcff0);
        font-family: "IBM Plex Mono", var(--wam-font-mono, monospace);
        font-size: 0.9rem;
        line-height: 1.4rem;
      }
      /* ---- App panes: <main> and the right-hand side column (wide screens) share
         one inset: --wam-pane-pad on the top and sides, --wam-pane-pad-end at the bottom. ---- */
      playground-app {
        --wam-pane-pad: 12px;
        --wam-pane-pad-end: 24px;
      }
      playground-app main,
      playground-app .wam-side-column {
        position: relative; z-index: 1; box-sizing: border-box; margin: 0; overflow-y: auto; scrollbar-gutter: stable;
        padding: var(--wam-pane-pad) var(--wam-pane-pad) var(--wam-pane-pad-end);
      }
      playground-app main { flex: 1 1 auto; min-width: 0; }
      /* Side column: transport + launchers, LCXL map, Launchpad overview, Launchkey.
         overflow-x hidden: invisible Pico tooltip boxes near the right edge
         (centered on their label) would otherwise add a horizontal scrollbar. */
      playground-app .wam-side-column {
        flex: 0 0 auto; height: 100%; width: var(--wam-side-column-width, 440px); overflow-x: hidden;
        background: var(--wam-bg-dock, rgba(13, 13, 20, 0.98)); border-left: 1px solid var(--wam-border-app, #2a2a3a);
      }
      playground-app.wam-footer-open {
        --wam-footer-offset: 34px;
      }
      playground-app.wam-footer-open main {
        padding-bottom: calc(var(--wam-pane-pad-end) + var(--wam-footer-offset));
      }
      playground-app.wam-dock-open main {
        padding-bottom: calc(var(--wam-dock-height, 260px) + var(--wam-footer-offset, 0px) + var(--wam-pane-pad-end));
      }
      @media (max-width: 600px) {
        playground-app { --wam-pane-pad: 8px; }
      }
      /* Drawer launchers (top bar). */
      .wam-topbar {
        position: relative; z-index: 50; background: var(--wam-bg-app, #0d0d14);
        padding: 0.4rem 0 0.5rem; margin-bottom: 0.75rem; border-bottom: 1px solid var(--wam-border-app, #24243a);
      }
      .wam-topbar[data-compact] { padding-top: 0; margin-bottom: 0.75rem; }
      /* Launchers in a balanced 3-column grid at every width. */
      .wam-topbar-tools {
        display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.4rem; margin-top: 0.5rem; align-items: center;
      }
      .wam-topbar-tools .wam-launcher {
        width: 100%; padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .wam-topbar-tools select.wam-launcher.wam-theme-select {
        width: 100%; max-width: none; padding: 0 18px 0 6px;
      }
      .wam-topbar-tools .wam-launcher-long { display: none; }
      /* Toolbar pop-up tooltip: one fixed element on <body>, so the side column can't clip it. */
      .wam-float-tip {
        position: fixed; z-index: 1000; pointer-events: none; max-width: 240px; width: max-content;
        padding: 4px 7px; font-family: var(--wam-font-mono, monospace); font-size: var(--wam-font-size-tooltip, 0.68rem);
        line-height: 1.3; color: var(--wam-text-primary, #dbe2f4); background: var(--wam-bg-overlay, rgba(22, 22, 36, 0.96));
        border: 1px solid var(--wam-border-ctrl-hover, #555); border-radius: var(--wam-radius-ctrl, 3px);
        box-shadow: var(--wam-shadow-overlay, 0 6px 24px rgba(0, 0, 0, 0.45));
      }
      .wam-float-tip[hidden] { display: none; }
      @media (hover: none) { .wam-float-tip { display: none; } }
      .wam-topbar-tools {
        display: grid; grid-template-columns: 1fr; gap: 0.5rem; margin-top: 0.4rem; align-items: center;
        padding: 6px 7px; border: 1px solid var(--wam-border-section, #2a2a3a);
        border-radius: var(--wam-radius-section, 5px); background: var(--wam-bg-section, rgba(255, 255, 255, 0.02));
      }
      .wam-topbar-tools[hidden] { display: none; }
      .wam-topbar-menu-bar {
        display: flex; align-items: center; gap: 6px; margin-top: 6px; min-width: 0;
      }
      .wam-topbar-menu-toggle {
        box-sizing: border-box; flex: 0 0 auto;
        height: var(--wam-btn-h-sm, 24px); min-height: var(--wam-btn-h-sm, 24px);
        display: inline-flex; align-items: center; gap: 4px; padding: 0 8px; margin: 0; width: auto;
        background: var(--wam-bg-pill, #14161e); color: var(--wam-text-pill, #8a92a8);
        border: 1px solid var(--wam-border-ctrl, #333); border-radius: var(--wam-radius-ctrl, 4px);
        font-size: .7rem; font-weight: 600; letter-spacing: .04em; text-transform: uppercase;
        line-height: 1; cursor: pointer;
      }
      @media (hover: hover) { .wam-topbar-menu-toggle:hover:not([data-active]) { border-color: var(--wam-border-ctrl-hover, #556); color: #fff; } }
      .wam-topbar-menu-toggle .wam-menu-chev { display: inline-flex; transition: transform .15s; }
      .wam-topbar-menu-toggle:not([data-active]) .wam-menu-chev { transform: rotate(-90deg); }
      .wam-topbar-menu-bar .wam-song-label { margin-left: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .wam-topbar-menu-bar .wam-save-status { margin-left: auto; }
      .wam-tool-group { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: inherit; align-items: center; }
      .wam-tool-group-label {
        grid-column: 1 / -1; font-size: .62rem; letter-spacing: .08em; text-transform: uppercase;
        color: var(--wam-text-muted, #8a8ab0); margin-bottom: -0.2rem;
      }
      .wam-topbar-tools > span { grid-column: 1 / -1; margin: 0; font-size: .72rem; }
      .wam-topbar-tools > span:empty { display: none; }
      .wam-launcher {
        box-sizing: border-box;
        height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px);
        display: inline-flex; align-items: center; justify-content: center; text-decoration: none; gap: .35em;
        background: var(--wam-bg-elevated, #1a1a2e); border: 1px solid var(--wam-border-ctrl, #3a3a5a); color: var(--wam-text-primary, #cfcff0);
        padding: 0 .7rem; border-radius: var(--wam-radius-ctrl, 4px); cursor: pointer; font-size: .8rem; line-height: 1; margin: 0; width: auto;
      }
      /* Mouse only: on touch, :hover sticks after a tap and would make "off" look like "on". */
      @media (hover: hover) {
        .wam-launcher:hover:not(:disabled, [data-active]) { border-color: var(--wam-border-ctrl-hover, #5b5b8f); color: #fff; }
      }
      .wam-launcher:disabled { opacity: 0.4; cursor: default; }
      /* "On" / "open" state shared by the menu launchers, view chips and footer buttons. */
      .wam-topbar-menu-toggle[data-active], .wam-launcher[data-active], .wam-view-chip[data-active], .wam-footer-btn[data-active] {
        background: color-mix(in srgb, var(--wam-ui-accent, #818cf8) 36%, var(--wam-bg-elevated, #1a1a2e));
        border-color: var(--wam-ui-accent, #818cf8); color: #fff;
        box-shadow: inset 0 -2px 0 var(--wam-ui-accent, #818cf8);
      }
      /* On/off settings (UI SFX, Background): an indicator light, hollow when off, lit when on. */
      .wam-launcher[data-led]::before {
        content: ""; box-sizing: border-box; flex: none; width: 8px; height: 8px; border-radius: 50%;
        border: 1.5px solid var(--wam-text-secondary, #9aa3c2);
      }
      .wam-launcher[data-led]:not([data-active]) { color: var(--wam-text-secondary, #9aa3c2); }
      .wam-launcher[data-led][data-active]::before {
        background: #fff; border-color: #fff; box-shadow: 0 0 6px 1px var(--wam-ui-accent, #818cf8);
      }
      select.wam-launcher.wam-theme-select {
        display: inline-block; max-width: 155px; min-width: 0; width: auto;
        padding: 0 20px 0 .55rem; background-color: var(--wam-bg-elevated, #1a1a2e);
        font-size: var(--wam-font-size-select, 0.72rem);
      }
      .wam-song-label { opacity: 0.85; margin-left: 0.5rem; font-size: 0.8rem; color: #4f8; }
      .wam-save-status { margin-left: 0.75rem; font-size: 0.78rem; color: #ff7a59; cursor: help; }
      /* Compact top bar in the right column: tighter, smaller launchers. */
      .wam-topbar[data-compact] .wam-topbar-tools { gap: 4px; margin-top: 6px; }
      .wam-topbar[data-compact] .wam-launcher {
        height: var(--wam-btn-h-sm, 24px); min-height: var(--wam-btn-h-sm, 24px); padding: 0 4px; font-size: .7rem;
      }
      .wam-topbar[data-compact] select.wam-launcher.wam-theme-select { padding: 0 18px 0 4px; }
      /* Drawer panels & instrument list */
      .wam-drawer-stack { display: flex; flex-direction: column; gap: 1rem; }
      .wam-drawer-stack-tight { display: flex; flex-direction: column; gap: 0.75rem; }
      .wam-palette { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
      .wam-palette-btn {
        background: color-mix(in srgb, var(--btn-color) 14%, transparent);
        border: 1px solid color-mix(in srgb, var(--btn-color) 40%, transparent);
        color: var(--btn-color); padding: .35rem .75rem; border-radius: var(--wam-radius-ctrl, 4px); cursor: pointer; font-size: .8rem;
      }
      .wam-palette-btn:hover { background: color-mix(in srgb, var(--btn-color) 28%, transparent); }
      .wam-midi-opt { display: flex; align-items: center; gap: 0.5rem; font-size: 0.8rem; color: #c8c8e0; }
      .wam-midi-opt .wam-select { margin: 0; width: auto; font-size: var(--wam-font-size-select, 0.72rem); padding: 0.15rem 0.4rem; }
      .wam-record-hint { margin: 0; opacity: 0.7; font-size: 0.85rem; }
      .wam-list-wrap { display: flex; flex-wrap: wrap; align-items: flex-start; }
      .wam-list-wrap > .wam-instrument-list { flex-basis: 100%; }
      .wam-instrument-list { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
      .wam-empty-msg { opacity: .4; font-style: italic; }
      .wam-instrument-row { position: relative; }
      .wam-instrument-row:has(:not([data-collapsed])) { margin: 2px 0; }
      .wam-instrument-row:has(.wam-focused) > .wam-panel {
        border-color: color-mix(in srgb, var(--slider-accent, #6366f1) 50%, #242436);
      }
      .wam-instrument-row.wam-row-dragging { opacity: 0.48; }
      .wam-instrument-row.wam-row-drop-before::before,
      .wam-instrument-row.wam-row-drop-after::after {
        content: ""; position: absolute; left: 0; right: 0; height: 2px;
        background: #818cf8; pointer-events: none; z-index: 25;
      }
      .wam-instrument-row.wam-row-drop-before::before { top: -3px; }
      .wam-instrument-row.wam-row-drop-after::after { bottom: -3px; }
      .wam-view-bar {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
        gap: 6px 10px; margin: 4px 0 8px;
      }
      .wam-view-bar { justify-content: flex-start; }
      .wam-view-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; }
      .wam-view-group + .wam-view-group { padding-left: 10px; border-left: 1px solid var(--wam-border-ctrl, #30304d); }
      .wam-view-group-label {
        font-size: .58rem; letter-spacing: .08em; text-transform: uppercase;
        color: var(--wam-text-muted, #8a8ab0); margin-right: 2px;
      }
      .wam-view-bar > .wam-auto-pop { flex-basis: 100%; }
      .wam-rack-add-wrap {
        flex: 0 0 100%; width: 100%; margin: 6px 0 0; box-sizing: border-box;
        border: 1px dashed var(--wam-border-ctrl, #30304d); border-radius: var(--wam-radius-panel, 6px);
      }
      .wam-rack-add-wrap:hover, .wam-rack-add-wrap[data-open] { border-color: var(--wam-border-ctrl-hover, #5b5b8f); }
      .wam-rack-add {
        display: flex; align-items: center; justify-content: center; gap: .4em; width: 100%;
        margin: 0; padding: 0 10px; height: 32px; min-height: 32px; cursor: pointer;
        font: inherit; font-size: .76rem; color: var(--wam-text-secondary, #bcbce0);
        background: transparent; border: 0; border-radius: inherit;
      }
      .wam-rack-add:hover, .wam-rack-add-wrap[data-open] .wam-rack-add { color: #fff; }
      .wam-rack-add-wrap .wam-rack-add:focus,
      .wam-rack-add-wrap .wam-rack-add:focus-visible {
        outline: none;
        box-shadow: none;
        border-color: transparent;
      }
      .wam-rack-add-menu { justify-content: center; padding: 2px 10px 10px; }
      .wam-rack-add-menu[hidden] { display: none; }
      .wam-view-chip {
        font-family: inherit; font-size: .72rem; line-height: 1; height: 24px; min-height: 24px;
        padding: 0 9px; margin: 0; width: auto; border-radius: var(--wam-radius-ctrl, 4px); cursor: pointer;
        background: var(--wam-bg-elevated, #171726); border: 1px solid var(--wam-border-ctrl, #30304d); color: var(--wam-text-secondary, #bcbce0); white-space: nowrap; display: inline-flex; align-items: center; gap: .35em;
      }
      @media (hover: hover) {
        .wam-view-chip:hover:not([data-active]) { border-color: var(--wam-border-ctrl-hover, #5b5b8f); color: #fff; }
      }
      .wam-auto-pop {
        grid-column: 1 / -1; margin: 2px 0; padding: 8px 10px;
        background: var(--wam-bg-panel, #15151f); color: var(--wam-text-primary, #cfcff0);
        border: 1px solid var(--wam-ui-accent-border, #9b8dff); border-radius: var(--wam-radius-section, 6px);
        font: .76rem/1.3 "IBM Plex Mono", var(--wam-font-mono, monospace);
        display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px;
      }
      .wam-auto-pop[hidden] { display: none; }
      .wam-auto-pop .wam-auto-row { margin-bottom: 0; }
      .wam-auto-pop .wam-auto-help { flex-basis: 100%; max-width: none; }
      .wam-auto-pop-title { font-weight: 600; margin-bottom: 8px; }
      .wam-auto-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
      .wam-auto-help { opacity: .6; font-size: .72rem; max-width: 24em; }
      /* Auto-arrange: a track about to come in (green) or drop out (amber) blinks on the phrase's last bar. */
      [data-auto-next] { animation: wam-auto-next .5s steps(2, start) infinite; }
      [data-auto-next="in"] { box-shadow: inset 3px 0 0 var(--wam-accent-default, #3c6); }
      [data-auto-next="out"] { box-shadow: inset 3px 0 0 #e8a040; }
      @keyframes wam-auto-next { to { box-shadow: none; } }
      .wam-view-chip[data-active] { font-weight: 600; }
      .wam-main-visuals-slot { margin-bottom: 8px; }
      .wam-vis-panel {
        border: 1px solid var(--wam-border-panel, #282840);
        border-radius: var(--wam-radius-panel, 6px);
        background: var(--wam-bg-panel, #090a0d);
        overflow: hidden;
      }
      .wam-vis-panel-head {
        display: flex; align-items: center; gap: 6px; padding: 4px 8px;
        background: var(--wam-bg-elevated, #141422);
        border-bottom: 1px solid var(--wam-border-panel, #242438);
        font-size: .72rem;
      }
      .wam-vis-panel-title { font-weight: 600; color: var(--wam-text-secondary, #bcbce0); margin-right: 4px; }
      .wam-vis-panel-actions { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; }
      .wam-vis-panel-body {
        height: 240px; min-height: 140px; max-height: 70vh;
        resize: vertical; overflow: hidden; background: #090a0d;
      }
      .wam-vis-iframe { width: 100%; height: 100%; border: 0; display: block; background: #090a0d; }
      .wam-main-tracker-slot { margin-bottom: 8px; }
      /* Slim bottom footer bar + docked hardware/sequencer sheet */
      .wam-footer-bar {
        position: fixed; left: 0; right: 0; bottom: 0; height: 34px; z-index: 60;
        margin: 0; box-sizing: border-box;
        display: flex; align-items: center; gap: 5px; padding: 0 8px;
        background: var(--wam-bg-dock, rgba(13, 13, 22, 0.97)); border-top: 1px solid var(--wam-border-app, #282840);
        backdrop-filter: blur(6px);
        /* More tool buttons than fit on a phone: scroll sideways (no visible scrollbar). */
        overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; scrollbar-width: none;
        -webkit-overflow-scrolling: touch;
      }
      .wam-footer-bar::-webkit-scrollbar { display: none; }
      /* Fade the edge that has more buttons past it. */
      .wam-footer-bar[data-more-right] { mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); }
      .wam-footer-bar[data-more-left] { mask-image: linear-gradient(to left, #000 calc(100% - 28px), transparent); -webkit-mask-image: linear-gradient(to left, #000 calc(100% - 28px), transparent); }
      .wam-footer-bar[data-more-left][data-more-right] {
        mask-image: linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent);
        -webkit-mask-image: linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent);
      }
      playground-app.wam-side-column-open .wam-footer-bar,
      playground-app.wam-side-column-open .wam-dock-sheet {
        right: var(--wam-side-column-width, 440px);
      }
      .wam-footer-btn {
        font-family: inherit; font-size: .72rem; line-height: 1; height: 24px; min-height: 24px;
        padding: 0 8px; margin: 0; width: auto; border-radius: var(--wam-radius-ctrl, 4px); cursor: pointer;
        background: var(--wam-bg-elevated, #19192b); border: 1px solid var(--wam-border-ctrl, #343454); color: var(--wam-text-primary, #cfcff0);
        display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; flex: 0 0 auto;
        touch-action: manipulation;
      }
      .wam-footer-play[data-playing] { background: #193824; border-color: #3cb54f; color: #8ef5a2; }
      .wam-footer-focus {
        flex: 1 0 auto; min-width: 72px; max-width: 40vw; overflow: hidden; justify-content: flex-start;
        background: transparent; border-color: transparent; color: var(--wam-text-secondary, #9a9ab8); padding: 0 4px;
      }
      .wam-footer-focus-dot {
        width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--c, #555);
      }
      .wam-footer-focus-label {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .7rem;
      }
      .wam-dock-sheet {
        position: fixed; left: 0; right: 0; bottom: var(--wam-footer-offset, 0px); z-index: 55;
        margin: 0; box-sizing: border-box;
        max-height: 45vh; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable;
        background: var(--wam-bg-dock, rgba(13, 13, 20, 0.98)); border-top: 1px solid var(--wam-border-app, #2e2e48);
        box-shadow: 0 -6px 20px rgba(0, 0, 0, 0.5); padding: 6px 10px 8px;
      }
      .wam-dock-sheet[hidden], .wam-footer-bar[hidden] { display: none !important; }
      .wam-dock-sheet wam-sequencer-overview { margin-top: 0; }
      .wam-dock-head {
        display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;
        font-size: .7rem; color: var(--wam-text-secondary, #9a9ab8);
      }
      .wam-dock-close {
        font-family: inherit; font-size: .72rem; line-height: 1; height: 20px; min-height: 20px;
        padding: 0 6px; margin: 0; width: auto; border-radius: var(--wam-radius-ctrl, 3px); cursor: pointer;
        background: transparent; border: 1px solid var(--wam-border-ctrl, #343454); color: var(--wam-text-secondary, #9a9ab8);
      }
      /* Full-viewport controller focus overlay (synced tablet / standalone controller UI) */
      .wam-ctrl-focus-overlay {
        position: fixed; inset: 0; z-index: 120;
        background: var(--wam-bg-app, #090910);
        display: flex; flex-direction: column;
        padding: 10px 14px 14px; gap: 10px;
        overflow: auto; box-sizing: border-box;
      }
      .wam-ctrl-focus-overlay[hidden] { display: none !important; }
      .wam-ctrl-focus-bar {
        display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
        max-width: 1280px; width: 100%; margin: 0 auto;
        padding-bottom: 6px; border-bottom: 1px solid var(--wam-border-divider, #1e1e2e);
      }
      .wam-ctrl-focus-play {
        display: inline-flex; align-items: center; justify-content: center; gap: .35em;
        height: 30px; min-height: 30px; padding: 0 12px; margin: 0; width: auto; cursor: pointer;
        font: inherit; font-size: .76rem; font-weight: 600;
        border-radius: var(--wam-radius-ctrl, 4px);
        background: var(--wam-bg-elevated, #1b1b28);
        border: 1px solid var(--wam-border-ctrl, #343454);
        color: var(--wam-text-primary, #e4e4f6);
        touch-action: manipulation;
      }
      .wam-ctrl-focus-play[data-playing] {
        background: #1f5f2a; border-color: #3c9a4b; color: #fff;
      }
      .wam-ctrl-focus-bpm {
        font-size: .74rem; font-variant-numeric: tabular-nums;
        color: var(--wam-text-secondary, #b8b8d4);
        padding: 0 4px; white-space: nowrap;
      }
      .wam-ctrl-focus-tabs {
        display: inline-flex; align-items: center; margin-left: auto;
      }
      .wam-ctrl-focus-close {
        display: inline-flex; align-items: center; justify-content: center; gap: .3em;
        height: 30px; min-height: 30px; padding: 0 10px; margin: 0; width: auto; cursor: pointer;
        font: inherit; font-size: .74rem; font-weight: 600;
        border-radius: var(--wam-radius-ctrl, 4px);
        background: transparent; border: 1px solid var(--wam-border-ctrl, #343454);
        color: var(--wam-text-secondary, #b8b8d4);
        touch-action: manipulation;
      }
      .wam-ctrl-focus-close:hover { border-color: #5c5c80; color: #fff; }
      .wam-ctrl-focus-body {
        flex: 1 1 auto; display: flex; align-items: center; justify-content: center;
        width: 100%; max-width: 1280px; margin: 0 auto; min-height: 0;
      }
      @media (pointer: coarse), (max-width: 640px) {
        playground-app.wam-footer-open { --wam-footer-offset: 42px; }
        .wam-footer-bar { height: 42px; padding: 0 6px; gap: 6px; }
        .wam-footer-btn { height: 32px; min-height: 32px; padding: 0 10px; font-size: .78rem; }
        .wam-dock-close { height: 28px; min-height: 28px; padding: 0 10px; }
        .wam-view-chip { height: 32px; min-height: 32px; padding: 0 11px; font-size: .76rem; }
        .wam-view-chip[data-view-toggle="scenes"] { max-width: 14em; overflow: hidden; text-overflow: ellipsis; }
      }
      /* Evolve & recover panels */
      .wam-evolve-panel {
        display: flex; flex-direction: column; gap: .8rem; font-size: .82rem; color: #c8c8e0;
        --pico-form-element-spacing-vertical: .25rem; --pico-form-element-spacing-horizontal: .5rem;
      }
      .wam-evolve-panel p { margin: 0; opacity: .75; font-size: .76rem; }
      .wam-evolve-panel label { margin: 0; }
      .wam-evolve-panel label.wam-ev-check { display: flex; gap: .5rem; align-items: center; }
      .wam-evolve-panel input, .wam-evolve-panel select { margin: 0; }
      .wam-evolve-panel select { width: auto; }
      .wam-evolve-panel small { opacity: .6; }
      .wam-evolve-panel fieldset { margin: 0; padding: .5rem .7rem; border: 1px solid #2a2a3a; border-radius: var(--wam-radius-section, 6px); }
      .wam-evolve-panel legend { font-size: .72rem; opacity: .7; }
      .wam-evolve-panel .ev-tracks { display: flex; flex-wrap: wrap; gap: .3rem .9rem; }
      .wam-evolve-panel .wam-ev-track { display: flex; gap: .3rem; align-items: center; margin: 0; font-size: .78rem; }
      .wam-evolve-panel .ev-log-title { font-size: .72rem; opacity: .7; margin-bottom: .25rem; }
      .wam-evolve-panel .ev-log { margin: 0; padding-left: 1.2rem; font-size: .75rem; opacity: .85; }
      .wam-evolve-panel .ev-empty { list-style: none; opacity: .6; }
      .wam-recover { margin: 0; }
      .wam-recover > summary { cursor: pointer; margin: 0; padding: 2px 0; list-style-position: inside; }
      .wam-recover > .wam-kit-hint { margin: 4px 0 6px; }
      .wam-recover > .wam-recover-tools { margin-top: 6px; }
      .wam-drop-overlay {
        position: fixed; inset: 0; z-index: 1500; pointer-events: none;
        display: flex; align-items: center; justify-content: center;
        background: rgba(13, 13, 24, 0.78);
        border: 3px dashed #f8a;
        box-sizing: border-box;
        backdrop-filter: blur(3px);
      }
      .wam-drop-overlay[hidden] { display: none; }
      .wam-drop-overlay-card {
        display: flex; flex-direction: column; align-items: center; gap: .35rem;
        padding: 1.25rem 2rem; border-radius: var(--wam-radius-panel, 10px);
        background: rgba(24, 20, 38, 0.96); border: 1px solid #f8a;
        color: #f8e8ff; text-align: center;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
      }
      .wam-drop-overlay-card strong { font-size: 1rem; color: #f8a; }
      .wam-drop-overlay-card span { font-size: .78rem; color: #b8b8d8; }
    `;
    this.appendChild(style);
  }

  _buildUI() {
    const main = document.createElement("main");
    this._main = main;
    this.appendChild(main);

    // Shared tool drawer (panels registered below).
    this._drawer = document.createElement("wam-drawer");
    this.appendChild(this._drawer);

    // ---- Top bar: transport + tool launcher toolbar. On wide screens it moves
    // to the top of the right column (see applyPlace below). ----
    const topBar = document.createElement("section");
    topBar.className = "wam-topbar";
    this._topBar = topBar;

    this._transportEl = document.createElement("wam-transport");
    topBar.appendChild(this._transportEl);

    const toolbar = document.createElement("div");
    toolbar.className = "wam-topbar-tools";
    const mkLauncher = (id, label, tip) => {
      const b = document.createElement("button");
      b.innerHTML = label;
      if (tip) b.title = tip;
      b.className = "wam-launcher";
      b.dataset.drawerLauncher = id;
      b.addEventListener("click", () => this._drawer.toggle(id));
      toolbar.appendChild(b);
      return b;
    };
    const newSongBtn = document.createElement("button");
    newSongBtn.type = "button";
    newSongBtn.className = "wam-launcher";
    newSongBtn.dataset.newSong = "";
    newSongBtn.innerHTML = `${icon("sparkles")} New<span class="wam-launcher-long"> Song</span>`;
    newSongBtn.title = "Clear all instruments and start a new song (Ctrl/Cmd+Z to undo)";
    newSongBtn.addEventListener("click", () => this.newSong({ anchor: newSongBtn }));
    toolbar.appendChild(newSongBtn);
    this._newSongBtn = newSongBtn;
    mkLauncher("songs", iconLabel("music", "Songs"), "Load, save, import & export songs");
    const themeSel = document.createElement("select");
    themeSel.className = "wam-select wam-launcher wam-theme-select";
    themeSel.dataset.themeSelect = "";
    themeSel.setAttribute("aria-label", "Theme");
    themeSel.title = "Switch global UI theme (slide vertically on touch)";
    for (const t of WAM_THEMES) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.label;
      themeSel.appendChild(opt);
    }
    themeSel.value = getTheme();
    themeSel.addEventListener("change", () => applyTheme(themeSel.value));
    const onThemeSync = (e) => {
      const next = e.detail?.theme ?? getTheme();
      if (themeSel.value !== next) themeSel.value = next;
    };
    document.addEventListener(Events.THEME_CHANGE, onThemeSync);
    this._teardownThemeSync = () => document.removeEventListener(Events.THEME_CHANGE, onThemeSync);
    toolbar.appendChild(themeSel);
    const uiSoundsBtn = document.createElement("button");
    uiSoundsBtn.type = "button";
    uiSoundsBtn.className = "wam-launcher wam-ui-sounds-toggle";
    uiSoundsBtn.dataset.uiSoundsToggle = "";
    uiSoundsBtn.dataset.led = "";
    uiSoundsBtn.dataset.uiSound = "off";
    uiSoundsBtn.title = "Toggle subtle UI click & knob sounds";
    const syncUiSoundsBtn = (enabled = getUiSoundsEnabled()) => {
      const on = !!enabled;
      setIcon(uiSoundsBtn, on ? "volume-2" : "volume-x", "UI SFX");
      uiSoundsBtn.setAttribute("aria-pressed", String(on));
      uiSoundsBtn.toggleAttribute("data-active", on);
    };
    syncUiSoundsBtn();
    uiSoundsBtn.addEventListener("click", () => {
      const next = setUiSoundsEnabled(!getUiSoundsEnabled());
      if (next) playUiSound("success");
    });
    const onUiSoundsSync = (e) => syncUiSoundsBtn(e.detail?.enabled ?? getUiSoundsEnabled());
    document.addEventListener(Events.UI_SOUNDS_CHANGE, onUiSoundsSync);
    this._teardownUiSoundsSync = () => document.removeEventListener(Events.UI_SOUNDS_CHANGE, onUiSoundsSync);
    toolbar.appendChild(uiSoundsBtn);
    // Keep playing while the phone is locked (global/media-session.js). iPhone / iPad only.
    let backgroundBtn = null;
    if (backgroundAudioAvailable()) {
      backgroundBtn = document.createElement("button");
      backgroundBtn.type = "button";
      backgroundBtn.className = "wam-launcher wam-background-audio-toggle";
      backgroundBtn.dataset.backgroundAudioToggle = "";
      backgroundBtn.dataset.led = "";
      const syncBackgroundBtn = (on = getBackgroundAudio()) => {
        setIcon(backgroundBtn, "lock", "Background");
        backgroundBtn.title = on
          ? "Music keeps playing when the phone locks. Turn off if the sound starts to crackle."
          : "Music stops when the phone locks. Turn on to keep playing in the background.";
        backgroundBtn.setAttribute("aria-pressed", String(on));
        backgroundBtn.toggleAttribute("data-active", on);
      };
      syncBackgroundBtn();
      backgroundBtn.addEventListener("click", () => {
        const on = setBackgroundAudio(!getBackgroundAudio());
        this._media?.setBackground(on);
        syncBackgroundBtn(on);
      });
      toolbar.appendChild(backgroundBtn);
    }
    // Jam timing (global/jam-mode.js): on the next beat (default) or right away.
    const jamModeBtn = document.createElement("button");
    jamModeBtn.type = "button";
    jamModeBtn.className = "wam-launcher wam-jam-mode-toggle";
    jamModeBtn.dataset.jamModeToggle = "";
    const syncJamModeBtn = (mode = getJamMode()) => {
      const now = mode === "now";
      setIcon(jamModeBtn, now ? "zap" : "music-2", now ? "Jam: Now" : "Jam: Beat");
      jamModeBtn.title = now
        ? "Jams play the moment you press (you supply the timing). Click for: on the next beat"
        : "Jams snap to the next beat while playing (a short delay). Click for: right away";
      jamModeBtn.setAttribute("aria-pressed", String(now));
      jamModeBtn.toggleAttribute("data-active", now);
    };
    syncJamModeBtn();
    jamModeBtn.addEventListener("click", () => setJamMode(getJamMode() === "now" ? "beat" : "now"));
    const onJamModeSync = (e) => syncJamModeBtn(e.detail?.mode ?? getJamMode());
    document.addEventListener(Events.JAM_MODE_CHANGE, onJamModeSync);
    this._teardownJamModeSync = () => document.removeEventListener(Events.JAM_MODE_CHANGE, onJamModeSync);
    toolbar.appendChild(jamModeBtn);
    const shareBtn = document.createElement("button");
    setIcon(shareBtn, "upload", "Share");
    shareBtn.title = "Share a link to this song (opens with a big Play button)";
    shareBtn.className = "wam-launcher";
    shareBtn.addEventListener("click", () => this._share());
    toolbar.appendChild(shareBtn);
    mkLauncher("midi", iconLabel("sliders-vertical", "MIDI"), "MIDI devices, controller mapping & learn");
    mkLauncher("sync", iconLabel("arrow-left-right", "Sync"), "Sync with other devices / visualizers over the network");
    mkLauncher("evolve", iconLabel("activity", "Evolve"), "Let the song slowly mutate its patterns over time");
    mkLauncher("record", iconLabel("circle-dot", "Record"), "Record the master output to an audio file");
    const mkVisualsLink = (href, text, title, kind) => {
      const a = document.createElement("a");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "wam-launcher";
      a.dataset.vizLink = kind;
      a.innerHTML = text;
      a.title = title;
      toolbar.appendChild(a);
      return a;
    };
    mkVisualsLink("#visuals-app", iconLabel("box", "3D Viz") + " " + icon("arrow-up-right"), "Open 3D Visuals stage in a new tab", "3d");
    mkVisualsLink("#hud-visuals-app", iconLabel("grid-3x3", "Data HUD") + " " + icon("arrow-up-right"), "Open HTML Glitchy Data HUD visuals in a new tab", "hud");
    const presetLabLink = document.createElement("a");
    presetLabLink.href = "#preset-lab";
    presetLabLink.target = "_blank";
    presetLabLink.rel = "noopener";
    presetLabLink.className = "wam-launcher";
    presetLabLink.innerHTML = iconLabel("flask-conical", "Sounds") + " " + icon("arrow-up-right");
    presetLabLink.title = "Open Preset Lab in a new tab to generate, curate & save synth presets";
    toolbar.appendChild(presetLabLink);
    // App health (audio / scheduler / main thread / MIDI): a "● Health" launcher whose
    // dot shows the status; the expanded panel opens above the instruments (bodyHost below).
    this._perfEl = document.createElement("wam-perf-monitor");
    this._perfEl.setAttribute("compact", "");
    toolbar.appendChild(this._perfEl);

    const menuBar = document.createElement("div");
    menuBar.className = "wam-topbar-menu-bar";
    const menuToggleBtn = document.createElement("button");
    menuToggleBtn.type = "button";
    menuToggleBtn.className = "wam-topbar-menu-toggle";
    menuToggleBtn.dataset.menuToggle = "";
    menuToggleBtn.title = "Show or hide main menu";
    menuToggleBtn.innerHTML = `<span class="wam-menu-chev">${icon("chevron-down")}</span> Menu`;
    menuBar.appendChild(menuToggleBtn);

    this._currentSongLabel = document.createElement("span");
    this._currentSongLabel.className = "wam-song-label";
    menuBar.appendChild(this._currentSongLabel);

    // Autosave problems are shown here (hidden while saving works).
    this._saveStatusEl = document.createElement("span");
    this._saveStatusEl.className = "wam-save-status";
    this._saveStatusEl.hidden = true;
    menuBar.appendChild(this._saveStatusEl);

    // Group the launchers by purpose: song work, performance toggles, setup,
    // and other apps. Elements keep their data-* hooks; only their parent moves.
    const q = (sel) => toolbar.querySelector(sel);
    // Perform surfaces open in the dock sheet (bottom sheet on phones, docked panel on desktop).
    const mkDockLauncher = (id, label, tip, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-launcher";
      b.dataset.dockToggle = id;
      b.innerHTML = label;
      b.title = tip;
      b.addEventListener("click", onClick);
      return b;
    };
    this._padsDockBtn = mkDockLauncher("pads", iconLabel("layout-grid", "Pads"), "Tap pads to play every track, or big drum pads (All / Drums)", () =>
      this.toggleDock("pads"),
    );
    this._stepsDockBtn = mkDockLauncher("steps", iconLabel("grid-3x3", "Steps"), "Every track's steps at once (32/64-step patterns show all bars)", () =>
      this.toggleDock("steps"),
    );
    this._keysDockBtn = mkDockLauncher("keys", iconLabel("piano", "Keys"), "Piano keyboard: play the focused track (scale snap & octave follow the Launchkey)", () =>
      this.toggleDock("keys"),
    );
    const groups = [
      ["Song", "song", [newSongBtn, q('[data-drawer-launcher="songs"]'), shareBtn, q('[data-drawer-launcher="record"]')]],
      ["Perform", "perform", [jamModeBtn, q('[data-drawer-launcher="evolve"]')]],
      // MIDI: devices drawer + (wide screens) the LCXL / Launchpad / Launchkey side-column views, added below.
      ["MIDI", "midi", [q('[data-drawer-launcher="midi"]')]],
      ["Setup", "setup", [q('[data-drawer-launcher="sync"]'), themeSel, uiSoundsBtn, backgroundBtn, this._perfEl]],
      ["Open", "open", [q('[data-viz-link="3d"]'), q('[data-viz-link="hud"]'), presetLabLink]],
    ];
    for (const [label, key, items] of groups) {
      const g = document.createElement("div");
      g.className = "wam-tool-group";
      g.dataset.toolGroup = key;
      if (key === "perform") this._performGroup = g;
      if (key === "midi") this._midiGroup = g;
      const h = document.createElement("span");
      h.className = "wam-tool-group-label";
      h.textContent = label;
      g.append(h, ...items.filter(Boolean));
      toolbar.appendChild(g);
    }

    this._menuToggleBtn = menuToggleBtn;
    this._menuToolbar = toolbar;
    // Toolbar buttons get an instant pop-up tooltip instead of the slow browser `title` one.
    // It is a single fixed element on <body> (not Pico's in-button ::before), so the right-hand
    // side column (overflow-x: hidden) can't clip it. Titles set later (e.g. the Jam-mode and
    // Auto buttons update theirs) move over via the observer.
    const toPopupTip = (el) => {
      if (!el.hasAttribute?.("title") || el.matches("select, input, wam-perf-monitor")) return;
      el.setAttribute("data-tip", el.getAttribute("title"));
      el.removeAttribute("title");
    };
    const floatTip = document.createElement("div");
    floatTip.className = "wam-float-tip";
    floatTip.setAttribute("role", "tooltip");
    floatTip.hidden = true;
    this._floatTip = floatTip;
    const showTip = (el) => {
      const text = el?.getAttribute("data-tip");
      if (!text) return;
      if (!floatTip.isConnected) document.body.appendChild(floatTip);
      floatTip.textContent = text;
      floatTip.hidden = false;
      const r = el.getBoundingClientRect();
      const w = floatTip.offsetWidth;
      const h = floatTip.offsetHeight;
      const left = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 6));
      const below = r.bottom + 6;
      floatTip.style.left = `${left}px`;
      floatTip.style.top = `${below + h > window.innerHeight - 6 ? r.top - h - 6 : below}px`;
    };
    const hideTip = () => (floatTip.hidden = true);
    toolbar.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch") return;
      const el = e.target.closest?.("[data-tip]");
      if (el && toolbar.contains(el)) showTip(el);
      else hideTip();
    });
    toolbar.addEventListener("pointerleave", hideTip);
    toolbar.addEventListener("pointerdown", hideTip);
    toolbar.addEventListener("focusin", (e) => {
      if (e.target.matches?.(":focus-visible")) showTip(e.target.closest?.("[data-tip]"));
    });
    toolbar.addEventListener("focusout", hideTip);
    toolbar.querySelectorAll("[title]").forEach(toPopupTip);
    if (typeof MutationObserver === "function") {
      new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === "attributes") toPopupTip(m.target);
          for (const n of m.addedNodes ?? []) {
            if (n.nodeType !== 1) continue;
            toPopupTip(n);
            n.querySelectorAll("[title]").forEach(toPopupTip);
          }
        }
      }).observe(toolbar, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });
    }
    let initialMenuOpen = true;
    try {
      if (localStorage.getItem("wam_main_menu_open") === "0") initialMenuOpen = false;
    } catch {}
    this.setMainMenuOpen(initialMenuOpen);
    menuToggleBtn.addEventListener("click", () => this.setMainMenuOpen(this._menuToolbar.hidden, { flash: true }));

    topBar.append(menuBar, toolbar);
    main.appendChild(topBar);

    // Highlight the launcher whose panel is open.
    this._drawer.addEventListener(Events.DRAWER_TOGGLE, (e) => {
      toolbar.querySelectorAll("[data-drawer-launcher]").forEach((b) => {
        b.toggleAttribute("data-active", e.detail.open && b.dataset.drawerLauncher === e.detail.id);
      });
      window._store?.set(StoreKeys.DRAWER_OPEN_ID, e.detail.open ? e.detail.id : null);
    });

    // ---- Add-instrument palette (opens inside the rack's "+ Add Instrument" button) ----
    const palette = document.createElement("div");
    palette.className = "wam-palette wam-rack-add-menu";
    palette.id = "wam-rack-add-menu";
    palette.hidden = true;

    // ---- Arrangement library (drawer panel) ----
    this._libraryEl = document.createElement("wam-arrangement-library");
    this._libraryEl.addEventListener("arrangement-save", (e) => {
      this._setCurrentSongName(e.detail.name);
      this._autosave?.save?.();
      e.detail.callback(this._getState());
    });
    this._libraryEl.addEventListener("arrangement-load-start", () => this._dropQueuedSong());
    this._libraryEl.addEventListener("arrangement-load", (e) => {
      const nextName = e.detail.name || e.detail.state?.songName || null;
      if (this._transportEl.playing) {
        e.detail.queued = true;
        this._queuedState = e.detail.state;
        this._queuedSongName = nextName;
        const base = this._currentSongName?.replace(/ \(Next: .*\)$/, "") || "";
        this._setCurrentSongName(base ? `${base} (Next: ${nextName})` : `(Next: ${nextName})`);
      } else {
        const load = this._applyState({ ...e.detail.state, songName: nextName });
        this._libraryLoad = load;
        e.detail.done = load.finally(() => {
          if (this._libraryLoad === load) this._libraryLoad = null;
        });
      }
    });
    this._libraryEl.addEventListener("arrangement-export", (e) => {
      e.detail.callback(this._getState());
    });
    this._libraryEl.setSampleSongs(SAMPLE_SONGS);
    const songsPanel = document.createElement("div");
    songsPanel.className = "wam-drawer-stack";
    const newSongDrawerBtn = document.createElement("button");
    newSongDrawerBtn.type = "button";
    newSongDrawerBtn.className = "wam-btn";
    newSongDrawerBtn.dataset.newSongDrawer = "";
    setIcon(newSongDrawerBtn, "sparkles", "New Song (Clear Instruments)");
    newSongDrawerBtn.title = "Clear all instruments and start a new blank song (Ctrl/Cmd+Z to undo)";
    newSongDrawerBtn.addEventListener("click", async () => {
      if (await this.newSong({ anchor: newSongDrawerBtn })) this._drawer.close();
    });
    this._newSongDrawerBtn = newSongDrawerBtn;
    songsPanel.append(newSongDrawerBtn, this._libraryEl, this._buildRecoverPanel());
    // fit: the song lists scroll themselves, so the panel shouldn't scroll too.
    this._drawer.addPanel("songs", songsPanel, "Songs & Saves", { tabIcon: "music", tabLabel: "Songs", fit: true });

    // ---- MIDI panel (drawer): input picker + debug monitor ----
    this._midiPanelEl = document.createElement("div");
    this._midiPanelEl.className = "wam-drawer-stack";

    this._midiPicker = document.createElement("wam-midi-input-picker");
    this._midiPicker.setAttribute("sysex", ""); // sysex access enables LED feedback output
    // Share the single MIDIAccess with the LED-feedback sink (auto-selects the
    // Launch Control output, lights mapped controls + sequencer buttons).
    this._midiPicker.addEventListener(Events.MIDI_ACCESS_READY, (e) => {
      ledFeedback.adoptAccess(e.detail.access);
      launchpadSequencer.adoptAccess(e.detail.access);
      launchkeyController.adoptAccess(e.detail.access);
      perfMonitor.attachMidiAccess(e.detail.access);
    });
    // Publish device selection to the shared store (device follows the app, not
    // a song — not part of arrangement state).
    this._midiPicker.addEventListener(Events.MIDI_INPUT_CHANGE, () =>
      window._store?.set(StoreKeys.MIDI_INPUT_ID, this._midiPicker.value),
    );
    this._midiPanelEl.appendChild(this._midiPicker);

    // Auto-map ("device follows focus") opt-out.
    const autoMapLabel = document.createElement("label");
    autoMapLabel.className = "wam-midi-opt wam-check";
    const autoMapToggle = document.createElement("input");
    autoMapToggle.type = "checkbox";
    autoMapToggle.checked = autoMap.enabled;
    autoMapToggle.addEventListener("change", () => autoMap.setEnabled(autoMapToggle.checked));
    autoMapLabel.append(autoMapToggle, "Auto-map knobs to focused instrument");
    this._midiPanelEl.appendChild(autoMapLabel);

    // Launchkey Mini MK3 status + Note Entry toggles (shared knobs + 25 keys)
    const lkBox = document.createElement("div");
    lkBox.className = "wam-midi-opt";
    lkBox.style.cssText = "display:flex;flex-direction:column;gap:4px;align-items:flex-start;padding:6px 8px;border:1px solid var(--wam-border-section, #26293d);border-radius:var(--wam-radius-section, 5px);background:var(--wam-bg-surface, #131522);";
    const lkStatus = document.createElement("small");
    lkStatus.className = "wam-lk-status";
    const lkRecLbl = document.createElement("label");
    lkRecLbl.className = "wam-midi-opt wam-check";
    const lkRecChk = document.createElement("input");
    lkRecChk.type = "checkbox";
    lkRecChk.checked = launchkeyController.recordArmed;
    lkRecChk.addEventListener("change", () => launchkeyController.setRecordArmed(lkRecChk.checked));
    lkRecLbl.append(lkRecChk, "Launchkey Rec Arm (write played notes while playing)");

    const lkSnapLbl = document.createElement("label");
    lkSnapLbl.className = "wam-midi-opt wam-check";
    const lkSnapChk = document.createElement("input");
    lkSnapChk.type = "checkbox";
    lkSnapChk.checked = launchkeyController.scaleSnap;
    lkSnapChk.addEventListener("change", () => launchkeyController.setScaleSnap(lkSnapChk.checked));
    lkSnapLbl.append(lkSnapChk, "Launchkey Scale Snap (quantize keys to Transport scale)");

    const syncLkUi = () => {
      const st = launchkeyController.state;
      lkStatus.textContent = st.connected
        ? `Launchkey Mini MK3: connected${st.dawOutName ? " (DAW + Keys)" : " (Keys)"}`
        : "Launchkey Mini MK3: not detected (connect via USB & open MIDI picker)";
      lkRecChk.checked = st.recordArmed;
      lkSnapChk.checked = st.scaleSnap;
    };
    document.addEventListener(Events.LAUNCHKEY_STATE, syncLkUi);
    syncLkUi();
    this._teardownLaunchkeyUi = () => document.removeEventListener(Events.LAUNCHKEY_STATE, syncLkUi);
    lkBox.append(lkStatus, lkRecLbl, lkSnapLbl);
    this._midiPanelEl.appendChild(lkBox);

    // Right column (wide screens, always open): transport + launchers on top,
    // then the LCXL map (per the placement setting), then the sequencer
    // overview. Narrow screens: transport back on top of the page, overview in
    // this drawer.
    // LCXL map placement:
    //   auto    — right column while an LCXL is connected, else in this drawer
    //   column  — always the right column     bottom — docked to the bottom
    //   drawer  — only in this drawer
    // A column falls back to the bottom dock on narrow screens.
    this._hardwareMap = document.createElement("wam-hardware-map");
    this._hardwareMap.surface = performanceSurface;
    // Dedicated multi-track Mixer (all tracks + proportional All-Tracks level trim).
    this._mixerEl = document.createElement("wam-mixer");
    this._mixerEl.setInstrumentsProvider(() => this._slotEntries().map((e) => e.ctrl));
    this._mixerEl.setTransport(this._transportEl);
    // Interactive vertical Tracker view over the same SequencerPanel / PatternTrack data.
    this._trackerEl = document.createElement("wam-tracker");
    this._trackerEl.setInstrumentsProvider(() => this._slotEntries().map((e) => e.ctrl));
    // Scene launcher: rows = scenes, columns = tracks.
    this._sceneGridEl = document.createElement("wam-scene-grid");
    this._sceneGridEl.configure({
      bank: this._scenes,
      getTracks: () =>
        this._slotEntries().map((e) => ({
          id: e.instanceId,
          title: e.ctrl.trackTitle ?? e.def.label,
          color: e.ctrl.color ?? e.def.color,
          patternNames: e.ctrl.patternNames ?? [],
          sceneSilent: !!e.ctrl.sceneSilent,
        })),
      launch: (id, opts) => this.launchScene(id, opts),
      capture: () => this.captureScene(),
      captureTrack: (trackId) => this._slotEntries().find((e) => e.instanceId === trackId)?.ctrl.captureSceneCell?.() ?? null,
      recapture: (id) => this.captureScene({ replaceId: id }),
      exit: () => this.exitSceneMode(),
      song: {
        start: (i) => this.startSong(i),
        stop: () => this.stopSong(),
        next: (opts) => this.nextSongBlock(opts),
        record: () => this.toggleSongRecord(),
      },
    });
    // Every instrument's steps + jam grid (replaces the old vertical minimap).
    this._seqOverview = document.createElement("wam-sequencer-overview");
    this._seqOverview.driver = launchpadSequencer;
    // Standalone Pads / Steps surfaces (same components the Launchpad panel uses), shown in the dock sheet.
    this._jamPadsEl = document.createElement("wam-jam-pads");
    this._jamPadsEl.setAttribute("tabs", "");
    try {
      this._jamPadsEl.mode = localStorage.getItem("wam_jam_pads_mode") || "all";
    } catch {
      this._jamPadsEl.mode = "all";
    }
    this._jamPadsEl.addEventListener("pointerdown", (e) => {
      const t = e.target.closest?.("[data-jam-mode]");
      if (!t) return;
      try {
        localStorage.setItem("wam_jam_pads_mode", t.dataset.jamMode);
      } catch {}
    });
    this._jamPadsEl.driver = launchpadSequencer;
    this._pianoKeysEl = document.createElement("wam-piano-keys");
    this._pianoKeysEl.setAttribute("toolbar", "");
    this._pianoKeysEl.controller = launchkeyController;
    this._stepMatrixEl = document.createElement("wam-step-matrix");
    this._stepMatrixEl.driver = launchpadSequencer;
    // Launchkey Mini MK3 map: mirrors the 8 global knobs, 16 Jam/Steps/Global pads, and 25 mini-keys below Launchpad.
    this._launchkeyMap = document.createElement("wam-launchkey-map");
    this._launchkeyMap.controller = launchkeyController;

    // Full-viewport controller focus overlay (synced tablet / standalone controller UI)
    this._focusedController = null;
    this._ctrlFocusOverlay = document.createElement("div");
    this._ctrlFocusOverlay.className = "wam-ctrl-focus-overlay";
    this._ctrlFocusOverlay.hidden = true;
    const focusBar = document.createElement("div");
    focusBar.className = "wam-ctrl-focus-bar";
    this._ctrlFocusPlayBtn = document.createElement("button");
    this._ctrlFocusPlayBtn.type = "button";
    this._ctrlFocusPlayBtn.className = "wam-ctrl-focus-play";
    this._ctrlFocusPlayBtn.setAttribute("data-ctrl-focus-play", "");
    this._ctrlFocusPlayBtn.title = "Play / Stop transport";
    this._ctrlFocusPlayBtn.addEventListener("click", () => {
      if (!this._transportEl) return;
      this._transportEl.playing ? this._transportEl.stop() : this._transportEl.play();
      this._syncCtrlFocusBar();
    });
    this._ctrlFocusBpmEl = document.createElement("span");
    this._ctrlFocusBpmEl.className = "wam-ctrl-focus-bpm";
    this._ctrlFocusBpmEl.setAttribute("data-ctrl-focus-bpm", "");
    const focusTabs = document.createElement("div");
    focusTabs.className = "wam-ctrl-focus-tabs wam-midi-tabs";
    this._ctrlFocusTabs = [
      ["lcxl", "LCXL"],
      ["launchpad", "Launchpad"],
      ["launchkey", "Launchkey"],
    ].map(([id, label]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-midi-tab";
      b.dataset.ctrlFocusTab = id;
      b.textContent = label;
      b.addEventListener("click", () => this.openControllerFocus(id));
      focusTabs.appendChild(b);
      return b;
    });
    const focusCloseBtn = document.createElement("button");
    focusCloseBtn.type = "button";
    focusCloseBtn.className = "wam-ctrl-focus-close";
    focusCloseBtn.setAttribute("data-ctrl-focus-close", "");
    setIcon(focusCloseBtn, "x", "Close");
    focusCloseBtn.title = "Exit controller focus mode (Esc)";
    focusCloseBtn.addEventListener("click", () => this.closeControllerFocus());
    focusBar.append(this._ctrlFocusPlayBtn, this._ctrlFocusBpmEl, focusTabs, focusCloseBtn);
    this._ctrlFocusBody = document.createElement("div");
    this._ctrlFocusBody.className = "wam-ctrl-focus-body";
    this._ctrlFocusOverlay.append(focusBar, this._ctrlFocusBody);

    // Right-hand column on wide screens (styles in hardware-map.js).
    this._sideColumn = document.createElement("div");
    this._sideColumn.className = "wam-side-column";

    // Column toggle bar so desktop users can collapse hardware maps to give the sequencer grid full height.
    // Side-column hardware views, toggled from the toolbar's MIDI group (wide screens only).
    const colToggleBar = this._midiGroup ?? document.createElement("div");
    colToggleBar.classList.add("wam-col-toggles");
    const colLcxlBtn = document.createElement("button");
    colLcxlBtn.type = "button";
    colLcxlBtn.className = "wam-launcher wam-col-chip";
    colLcxlBtn.dataset.colToggle = "lcxl";
    setIcon(colLcxlBtn, "sliders-vertical", "LCXL");
    colLcxlBtn.title = "Show or hide the Launch Control XL view";
    const colLpBtn = document.createElement("button");
    colLpBtn.type = "button";
    colLpBtn.className = "wam-launcher wam-col-chip";
    colLpBtn.dataset.colToggle = "launchpad";
    setIcon(colLpBtn, "grid-3x3", "Launchpad");
    colLpBtn.title = "Show or hide the Launchpad Mini MK3 view";
    const colLkBtn = document.createElement("button");
    colLkBtn.type = "button";
    colLkBtn.className = "wam-launcher wam-col-chip";
    colLkBtn.dataset.colToggle = "launchkey";
    setIcon(colLkBtn, "piano", "Launchkey");
    colLkBtn.title = "Show or hide the Launchkey Mini MK3 view";
    colToggleBar.append(colLcxlBtn, colLpBtn, colLkBtn);

    // Undo / redo helper for mobile footer bar (global top-edge Undo/Redo nub lives in <wam-value-hud>).
    const mkUndoBtn = (cls, text, title, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.innerHTML = text;
      b.title = title;
      b.disabled = true;
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        fn();
      });
      b.addEventListener("click", (e) => {
        if (e.detail === 0) fn();
      });
      return b;
    };

    // Slim bottom footer bar + docked sheet for narrow/mobile screens (and bottom-dock mode):
    // keeps LCXL and Seq Grid hidden by default on mobile so instruments get full vertical room.
    this._dockSheet = document.createElement("section");
    this._dockSheet.className = "wam-dock-sheet";
    this._dockSheet.hidden = true;
    const dockHead = document.createElement("div");
    dockHead.className = "wam-dock-head";
    const dockTitle = document.createElement("span");
    const dockClose = document.createElement("button");
    dockClose.type = "button";
    dockClose.className = "wam-dock-close";
    setIcon(dockClose, "x", "Hide");
    dockHead.append(dockTitle, dockClose);
    const dockBody = document.createElement("div");
    this._dockSheet.append(dockHead, dockBody);

    this._footerBar = document.createElement("nav");
    this._footerBar.className = "wam-footer-bar";
    this._footerBar.setAttribute("aria-label", "Quick controls");
    this._footerBar.hidden = true;

    const mkFooterBtn = (cls, label, title) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `wam-footer-btn ${cls}`.trim();
      b.innerHTML = label;
      b.title = title;
      this._footerBar.appendChild(b);
      return b;
    };
    this._footerPlayBtn = mkFooterBtn("wam-footer-play", icon("play", { filled: true }), "Play / Stop");
    // Footer scrolls sideways when its buttons don't fit; mark which edges have more.
    const syncFooterEdges = () => {
      const f = this._footerBar;
      const max = f.scrollWidth - f.clientWidth;
      f.toggleAttribute("data-more-left", max > 1 && f.scrollLeft > 1);
      f.toggleAttribute("data-more-right", max > 1 && f.scrollLeft < max - 1);
    };
    this._footerBar.addEventListener("scroll", syncFooterEdges, { passive: true });
    if (typeof ResizeObserver === "function") new ResizeObserver(syncFooterEdges).observe(this._footerBar);
    this._footerFocusBtn = mkFooterBtn("wam-footer-focus", `<span class="wam-footer-focus-dot"></span><span class="wam-footer-focus-label">Tracks</span>`, "Jump to focused instrument");
    // Hidden for now: it took most of the footer's width on phones. The Keys sheet shows the
    // target track, and a track's title opens it.
    this._footerFocusBtn.hidden = true;
    this._footerMixBtn = mkFooterBtn("wam-footer-mix", iconLabel("sliders-horizontal", "Mix"), "Show / hide Mixer & All-Tracks Level Trim");
    this._footerGridBtn = mkFooterBtn("wam-footer-grid", iconLabel("grid-3x3", "Grid"), "Show / hide Sequencer & Jam Grid");
    this._footerKeysBtn = mkFooterBtn("wam-footer-keys", iconLabel("piano", "Keys"), "Show / hide piano keys");
    this._footerPadsBtn = mkFooterBtn("wam-footer-pads", iconLabel("layout-grid", "Pads"), "Show / hide Jam Pads");
    this._footerLcxlBtn = mkFooterBtn("wam-footer-lcxl", iconLabel("sliders-vertical", "LCXL"), "Show / hide Launch Control XL");
    // Hidden for now: the LCXL map lives in the MIDI drawer (or the bottom sheet via its placement setting).
    this._footerLcxlBtn.hidden = true;
    this._footerUndoBtn = mkUndoBtn("wam-footer-btn wam-footer-undo", icon("undo-2"), "Undo last knob / step change", () => undoHistory.undo());
    this._footerBar.appendChild(this._footerUndoBtn);

    const syncUndoUi = () => {
      this._footerUndoBtn.disabled = !undoHistory.canUndo;
      this._footerUndoBtn.title = undoHistory.nextUndoLabel
        ? `Undo: ${undoHistory.nextUndoLabel} (Ctrl/Cmd+Z)`
        : "Undo (Ctrl/Cmd+Z)";
    };
    document.addEventListener(Events.UNDO_CHANGE, syncUndoUi);
    this._teardownUndoUi = () => document.removeEventListener(Events.UNDO_CHANGE, syncUndoUi);
    syncUndoUi();

    const placeLabel = document.createElement("label");
    placeLabel.className = "wam-midi-opt";
    const placeSelect = document.createElement("select");
    placeSelect.className = "wam-select";
    for (const [v, t] of [["auto", "Auto (right column when an LCXL is connected)"], ["column", "Right column"], ["bottom", "Bottom bar toggle"], ["drawer", "In this drawer only"]]) {
      placeSelect.add(new Option(t, v));
    }
    placeLabel.append("Hardware map:", placeSelect);
    this._midiPanelEl.appendChild(placeLabel);
    const placeKey = "wam_hardware_map_place";
    let place = "auto";
    let colLcxlOpen = true;
    let colLpOpen = true;
    let colLkOpen = true;
    try {
      place = localStorage.getItem(placeKey) ?? (localStorage.getItem("wam_hardware_map_docked") === "1" ? "bottom" : "auto");
      const savedCol = localStorage.getItem("wam_col_lcxl_open");
      if (savedCol === "0") colLcxlOpen = false;
      const savedLpCol = localStorage.getItem("wam_col_lp_open");
      if (savedLpCol === "0") colLpOpen = false;
      const savedLkCol = localStorage.getItem("wam_col_lk_open");
      if (savedLkCol === "0") colLkOpen = false;
    } catch {}
    placeSelect.value = place;
    const narrow = window.matchMedia?.("(max-width: 1100px)");
    const arrange = (parent, nodes) => {
      nodes.forEach((n, i) => {
        if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] ?? null);
      });
    };

    this._syncFooterState = () => {
      const playing = !!this._transportEl?.playing;
      setIcon(this._footerPlayBtn, playing ? "square" : "play", "", { filled: true });
      this._footerPlayBtn.toggleAttribute("data-playing", playing);
      const focusedEntry = this._slotEntries().find((en) => en.ctrl?.focused);
      const dot = this._footerFocusBtn.querySelector(".wam-footer-focus-dot");
      const lbl = this._footerFocusBtn.querySelector(".wam-footer-focus-label");
      if (dot) dot.style.setProperty("--c", focusedEntry?.def.color ?? "#555");
      if (lbl) lbl.textContent = focusedEntry ? (focusedEntry.ctrl.trackTitle ?? focusedEntry.def.label) : `${this._slotEntries().length} tracks`;
      this._footerMixBtn?.toggleAttribute("data-active", this._activeDock === "mix");
      this._mixerToggleBtn?.toggleAttribute("data-active", this._activeDock === "mix");
      this._footerGridBtn.toggleAttribute("data-active", this._activeDock === "grid");
      this._footerPadsBtn?.toggleAttribute("data-active", this._activeDock === "pads");
      this._padsDockBtn?.toggleAttribute("data-active", this._activeDock === "pads");
      this._stepsDockBtn?.toggleAttribute("data-active", this._activeDock === "steps");
      this._keysDockBtn?.toggleAttribute("data-active", this._activeDock === "keys");
      this._footerKeysBtn?.toggleAttribute("data-active", this._activeDock === "keys");
      this._footerLcxlBtn.toggleAttribute("data-active", this._activeDock === "lcxl");
      colLcxlBtn.toggleAttribute("data-active", colLcxlOpen);
      colLpBtn.toggleAttribute("data-active", colLpOpen);
      colLkBtn.toggleAttribute("data-active", colLkOpen);
      this._syncNewSongButtons?.();
    };

    const applyPlace = () => {
      const wide = !narrow?.matches;
      let mapWhere = place === "auto" ? (ledFeedback.connected ? "column" : "drawer") : place;
      if (mapWhere === "column" && !wide) mapWhere = "bottom";
      const map = this._hardwareMap;
      const overview = this._seqOverview;
      const lkMap = this._launchkeyMap;
      const focused = this._focusedController;
      const column = this._sideColumn;
      const topBar = this._topBar;
      const showFooter = !wide || mapWhere === "bottom";

      map.removeAttribute("docked");
      if (wide && mapWhere === "column" && focused !== "lcxl") map.setAttribute("layout", "column");
      else map.removeAttribute("layout");
      colLcxlBtn.hidden = !wide || mapWhere !== "column";
      colLpBtn.hidden = colLkBtn.hidden = !wide; // these only move views in/out of the wide side column

      if (wide) {
        this._drawer.setAttribute("inline", "");
        this._drawer.removeAttribute("tabs");
        if (this._drawer.parentNode !== topBar) topBar.appendChild(this._drawer);
        const colItems = [topBar];
        if (mapWhere === "column" && colLcxlOpen && focused !== "lcxl") colItems.push(map);
        else if (map.parentNode === column) map.remove();
        if (colLpOpen && focused !== "launchpad") colItems.push(overview);
        else if (overview.parentNode === column) overview.remove();
        if (colLkOpen && focused !== "launchkey") colItems.push(lkMap);
        else if (lkMap.parentNode === column) lkMap.remove();
        arrange(column, colItems);
        if (column.parentNode !== this) this.appendChild(column);
        if (this._activeDock === "grid") this._activeDock = null;
      } else {
        this._drawer.removeAttribute("inline");
        this._drawer.setAttribute("tabs", "");
        if (this._drawer.parentNode !== this) this.appendChild(this._drawer);
        column.remove();
        if (this._main.firstElementChild !== topBar) this._main.prepend(topBar);
      }

      topBar.toggleAttribute("data-compact", wide);
      this._transportEl.toggleAttribute("compact", wide);
      this._footerGridBtn.hidden = wide;

      if (this._footerBar.parentNode !== this) this.appendChild(this._footerBar);
      if (this._dockSheet.parentNode !== this) this.appendChild(this._dockSheet);
      if (this._ctrlFocusOverlay && this._ctrlFocusOverlay.parentNode !== this) this.appendChild(this._ctrlFocusOverlay);
      this._footerBar.hidden = !showFooter;
      this.classList.toggle("wam-footer-open", showFooter);

      const showMix = this._activeDock === "mix";
      const showLcxl = !!(showFooter && this._activeDock === "lcxl" && focused !== "lcxl");
      const showGrid = !!(!wide && this._activeDock === "grid" && focused !== "launchpad");
      this._mixerOpen = showMix;

      if (showLcxl) {
        dockTitle.textContent = "Launch Control XL";
        if (dockBody.firstElementChild !== map || dockBody.children.length !== 1) dockBody.replaceChildren(map);
        this._dockSheet.hidden = false;
      } else if (showMix) {
        dockTitle.textContent = "Mixer & All-Tracks Level Trim";
        this._dockSheet.hidden = false;
        if (dockBody.firstElementChild !== this._mixerEl || dockBody.children.length !== 1) {
          dockBody.replaceChildren(this._mixerEl);
        }
        this._mixerEl.render();
      } else if (this._activeDock === "pads" || this._activeDock === "steps" || this._activeDock === "keys") {
        const surfaces = { pads: [this._jamPadsEl, "Jam Pads"], steps: [this._stepMatrixEl, "All Steps"], keys: [this._pianoKeysEl, "Keys"] };
        const [el, title] = surfaces[this._activeDock];
        dockTitle.textContent = title;
        if (dockBody.firstElementChild !== el || dockBody.children.length !== 1) dockBody.replaceChildren(el);
        this._dockSheet.hidden = false;
      } else if (showGrid) {
        dockTitle.textContent = "Sequencer & Jam Grid";
        if (dockBody.firstElementChild !== overview || dockBody.children.length !== 1) dockBody.replaceChildren(overview);
        this._dockSheet.hidden = false;
      } else {
        this._dockSheet.hidden = true;
      }
      this._mixerEl?.setActive?.(showMix);
      const dockOpen = !this._dockSheet.hidden;
      this.classList.toggle("wam-dock-open", dockOpen);
      if (dockOpen && typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (!this._dockSheet || this._dockSheet.hidden) return;
          const h = this._dockSheet.offsetHeight;
          if (h > 0) this.style.setProperty("--wam-dock-height", `${h}px`);
        });
      }

      if (focused !== "lcxl") {
        if (mapWhere === "drawer" && !(showFooter && this._activeDock === "lcxl")) {
          if (placeLabel.nextSibling !== map) this._midiPanelEl.insertBefore(map, placeLabel.nextSibling);
        } else if (mapWhere === "bottom" && this._activeDock !== "lcxl" && map.parentNode) {
          map.remove();
        }
      }
      if (focused !== "launchpad" && ((!wide && this._activeDock !== "grid") || (wide && !colLpOpen))) {
        const after = map.parentNode === this._midiPanelEl ? map : placeLabel;
        if (after.nextSibling !== overview) this._midiPanelEl.insertBefore(overview, after.nextSibling);
      }
      if (focused !== "launchkey" && (!wide || !colLkOpen)) {
        const lkAfter = overview.parentNode === this._midiPanelEl ? overview : map.parentNode === this._midiPanelEl ? map : placeLabel;
        if (lkAfter.nextSibling !== lkMap) this._midiPanelEl.insertBefore(lkMap, lkAfter.nextSibling);
      }
      if (focused) {
        const elMap = { lcxl: map, launchpad: overview, launchkey: lkMap };
        const activeEl = elMap[focused];
        if (activeEl && this._ctrlFocusBody && activeEl.parentNode !== this._ctrlFocusBody) {
          this._ctrlFocusBody.replaceChildren(activeEl);
        }
      }
      this.classList.toggle("wam-side-column-open", wide);
      this._syncFooterState();
      this._syncCtrlFocusBar?.();
    };
    this._applyPlace = applyPlace;

    this._footerPlayBtn.addEventListener("click", () => {
      if (!this._transportEl) return;
      this._transportEl.playing ? this._transportEl.stop() : this._transportEl.play();
      this._syncFooterState();
    });
    this._footerFocusBtn.addEventListener("click", () => {
      const focusedEntry = this._slotEntries().find((en) => en.ctrl?.focused) ?? this._slotEntries()[0];
      if (!focusedEntry) return;
      focusedEntry.ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: focusedEntry.ctrl } }));
      this._scrollInstrumentIntoView(focusedEntry.row);
    });
    this._footerMixBtn.addEventListener("click", () => this.toggleMixer());
    this._footerGridBtn.addEventListener("click", () => {
      this._activeDock = this._activeDock === "grid" ? null : "grid";
      applyPlace();
    });
    this._footerPadsBtn.addEventListener("click", () => this.toggleDock("pads"));
    this._footerKeysBtn.addEventListener("click", () => this.toggleDock("keys"));
    this._footerLcxlBtn.addEventListener("click", () => {
      this._activeDock = this._activeDock === "lcxl" ? null : "lcxl";
      applyPlace();
    });
    dockClose.addEventListener("click", () => {
      this._activeDock = null;
      applyPlace();
    });
    colLcxlBtn.addEventListener("click", () => {
      colLcxlOpen = !colLcxlOpen;
      try { localStorage.setItem("wam_col_lcxl_open", colLcxlOpen ? "1" : "0"); } catch {}
      applyPlace();
    });
    colLpBtn.addEventListener("click", () => {
      colLpOpen = !colLpOpen;
      try { localStorage.setItem("wam_col_lp_open", colLpOpen ? "1" : "0"); } catch {}
      applyPlace();
    });
    colLkBtn.addEventListener("click", () => {
      colLkOpen = !colLkOpen;
      try { localStorage.setItem("wam_col_lk_open", colLkOpen ? "1" : "0"); } catch {}
      applyPlace();
    });
    this._transportEl.addEventListener("transport-play", this._syncFooterState);
    this._transportEl.addEventListener("transport-stop", this._syncFooterState);
    this._syncCtrlFocusBar = () => {
      if (!this._ctrlFocusPlayBtn || !this._ctrlFocusBpmEl) return;
      const playing = !!this._transportEl?.playing;
      setIcon(this._ctrlFocusPlayBtn, playing ? "square" : "play", playing ? "Stop" : "Play", { filled: true });
      this._ctrlFocusPlayBtn.toggleAttribute("data-playing", playing);
      const bpm = this._transportEl?.bpm;
      this._ctrlFocusBpmEl.textContent = Number.isFinite(bpm) ? `${Math.round(bpm)} BPM` : "";
      for (const b of this._ctrlFocusTabs ?? []) {
        b.toggleAttribute("data-active", b.dataset.ctrlFocusTab === this._focusedController);
      }
    };
    this._transportEl.addEventListener("transport-play", this._syncCtrlFocusBar);
    this._transportEl.addEventListener("transport-stop", this._syncCtrlFocusBar);
    this._transportEl.addEventListener("controls-change", this._syncCtrlFocusBar);

    const onCtrlFocusEvent = (e) => {
      const id = e.detail?.controller;
      if (!id) return;
      if (this._focusedController === id) this.closeControllerFocus();
      else this.openControllerFocus(id);
    };
    const onCtrlFocusKey = (e) => {
      if (e.key === "Escape" && this._focusedController) {
        e.preventDefault();
        this.closeControllerFocus();
      }
    };
    this.addEventListener("wam-controller-focus", onCtrlFocusEvent);
    document.addEventListener("keydown", onCtrlFocusKey);

    placeSelect.addEventListener("change", () => {
      place = placeSelect.value;
      try { localStorage.setItem(placeKey, place); } catch {}
      if (place === "bottom") this._activeDock = "lcxl";
      applyPlace();
    });
    document.addEventListener("wam-lcxl-connection", applyPlace);
    narrow?.addEventListener?.("change", applyPlace);
    applyPlace();
    const initialCtrl = this._readControllerUrlParam();
    if (initialCtrl) this.openControllerFocus(initialCtrl);
    this._teardownHardwareMap = () => {
      document.removeEventListener("wam-lcxl-connection", applyPlace);
      narrow?.removeEventListener?.("change", applyPlace);
      this.removeEventListener("wam-controller-focus", onCtrlFocusEvent);
      document.removeEventListener("keydown", onCtrlFocusKey);
      this._transportEl?.removeEventListener("transport-play", this._syncCtrlFocusBar);
      this._transportEl?.removeEventListener("transport-stop", this._syncCtrlFocusBar);
      this._transportEl?.removeEventListener("controls-change", this._syncCtrlFocusBar);
      this.closeControllerFocus?.();
      this.classList.remove("wam-side-column-open", "wam-footer-open", "wam-dock-open");
      if (this._hardwareMap.parentNode === this) this._hardwareMap.remove();
      this._footerBar?.remove();
      this._dockSheet?.remove();
      this._ctrlFocusOverlay?.remove();
      this._sideColumn.remove();
    };

    this._midiMonitor = document.createElement("wam-midi-monitor");
    this._midiMonitor.configure({
      picker: this._midiPicker,
      drivers: { ledFeedback, launchpadSequencer, launchkeyController },
    });
    this._midiPanelEl.appendChild(this._midiMonitor);
    this._drawer.addPanel("midi", this._midiPanelEl, "MIDI", { tabIcon: "sliders-vertical", tabLabel: "MIDI" });

    // ---- Evolve panel (drawer) ----
    this._drawer.addPanel("evolve", this._buildEvolvePanel(), "Evolve", { tabIcon: "activity", tabLabel: "Evolve" });

    // ---- Sync panel (drawer): Oversite server connection + what's shared ----
    this._drawer.addPanel("sync", document.createElement("wam-sync-panel"), "Sync", { tabIcon: "arrow-left-right", tabLabel: "Sync" });
    // Transport sync + performance-stream switches follow the Sync settings.
    this._stopSyncBridge = startSyncBridge(this._transportEl);
    this._lastSyncSig = `${syncManager.status}:${syncManager.transport}:${syncManager.settings.channel}`;
    this._onSyncChange = (e) => {
      const nextStatus = e?.detail?.status ?? syncManager.status;
      const nextSig = `${nextStatus}:${syncManager.transport}:${syncManager.settings.channel}`;
      if (nextStatus === "connected" && nextSig !== this._lastSyncSig) {
        this._publishStreamSnapshot();
      }
      this._lastSyncSig = nextSig;
    };
    syncManager.addEventListener("change", this._onSyncChange);
    if (syncManager.status === "connected") this._publishStreamSnapshot();

    // ---- Record panel (drawer): populated after transport init ----
    this._recordPanelEl = document.createElement("div");
    this._recordPanelEl.className = "wam-drawer-stack-tight";
    this._recordRecorderSlot = document.createElement("div");
    const recordHint = document.createElement("p");
    recordHint.className = "wam-record-hint";
    recordHint.textContent = "Recorder appears here once audio is initialized.";
    this._recordRecorderSlot.appendChild(recordHint);
    const exportLoopBtn = document.createElement("button");
    exportLoopBtn.type = "button";
    exportLoopBtn.className = "wam-palette-btn";
    exportLoopBtn.setAttribute("data-open-loop-exporter", "");
    exportLoopBtn.style.setProperty("--btn-color", "#9b8dff");
    setIcon(exportLoopBtn, "film", "Export A/V Loop (4-Bar)");
    exportLoopBtn.title = "Open aspect-locked seamless 2/4/8-bar Audio + Visuals exporter";
    exportLoopBtn.addEventListener("click", () => this._openLoopExporter());
    const exportStemsBtn = document.createElement("button");
    exportStemsBtn.type = "button";
    exportStemsBtn.className = "wam-palette-btn";
    exportStemsBtn.setAttribute("data-open-stem-exporter", "");
    exportStemsBtn.style.setProperty("--btn-color", "#38bdf8");
    setIcon(exportStemsBtn, "layout-list", "Export Stems (WAV)");
    exportStemsBtn.title = "Render separate 16/24/32-bit WAV stems for every track across your arrangement or loop";
    exportStemsBtn.addEventListener("click", () => this._openStemExporter());
    this._recordPanelEl.append(this._recordRecorderSlot, exportLoopBtn, exportStemsBtn);
    this._drawer.addPanel("record", this._recordPanelEl, "Record", { tabIcon: "circle-dot", tabLabel: "Record" });

    for (const def of INSTRUMENT_TYPES) {
      if (def.hidden) continue;
      const btn = document.createElement("button");
      btn.textContent = `+ ${def.label}`;
      btn.className = "wam-palette-btn";
      btn.style.setProperty("--btn-color", def.color);
      if (def.guide?.summary) btn.title = def.guide.summary;
      btn.addEventListener("click", () => {
        this._addInstrument(def);
        this._closeAddMenu();
      });
      palette.appendChild(btn);
    }
    const pasteInstBtn = document.createElement("button");
    setIcon(pasteInstBtn, "clipboard", "Paste Instrument JSON");
    pasteInstBtn.className = "wam-palette-btn";
    pasteInstBtn.setAttribute("data-paste-instrument", "");
    pasteInstBtn.style.setProperty("--btn-color", "#7cf");
    pasteInstBtn.title = "Add an instrument copied from another song";
    pasteInstBtn.addEventListener("click", async () => {
      let text = "";
      try {
        if (navigator.clipboard?.readText) text = await navigator.clipboard.readText();
      } catch { /* fall through to prompt */ }
      if (!text) text = (await promptPopover("Paste instrument JSON:", "", { confirmLabel: "Paste", multiline: true })) || "";
      if (!text.trim()) return;
      try {
        this.pasteInstrumentJSON(text);
        this._closeAddMenu();
      } catch (err) {
        await alertPopover(err?.message ?? String(err), { tone: "danger" });
      }
    });
    palette.appendChild(pasteInstBtn);
    this._addMenuEl = palette;

    // Workspace view bar: 4 independent toggles (Rack, Tracker, Mixer, Visuals) on the left
    this._showRack = true;
    this._showTracker = false;
    this._showScenes = false;
    this._showVisuals = false;
    this._visualsMode = "hud"; // "hud" | "3d"
    this._viewMode = "rack"; // derived ("rack" | "tracker" | "split") for legacy callers
    const viewBar = document.createElement("div");
    viewBar.className = "wam-view-bar";

    // Grouped by purpose: Song (Rack, Scenes, Auto) · Play (Mixer, Pads, Keys, Steps) · Visuals.
    const mkViewGroup = (label) => {
      const g = document.createElement("div");
      g.className = "wam-view-group";
      if (label) {
        const h = document.createElement("span");
        h.className = "wam-view-group-label";
        h.textContent = label;
        g.appendChild(h);
      }
      viewBar.appendChild(g);
      return g;
    };
    const songGroup = mkViewGroup("Song");
    const playGroup = mkViewGroup("Play");
    const visGroup = mkViewGroup("");
    let viewLeft = songGroup;
    const mkViewToggle = (id, label, tip, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-view-chip";
      b.dataset.viewToggle = id;
      b.innerHTML = label;
      b.title = tip;
      b.addEventListener("click", onClick);
      viewLeft.appendChild(b);
      return b;
    };
    this._rackToggleBtn = mkViewToggle("rack", iconLabel("server", "Rack"), "Show or hide Instrument Rack", () => this.toggleRack());
    this._trackerToggleBtn = mkViewToggle("tracker", iconLabel("table-2", "Tracker"), "Show or hide Tracker pattern editor", () =>
      this.toggleTracker(),
    );
    this._trackerToggleBtn.hidden = true; // Tracker is parked for now; the view still works via toggleTracker().
    this._scenesToggleBtn = mkViewToggle("scenes", iconLabel("layout-list", "Scenes"), "Show or hide the Scene launcher (capture & launch song sections)", () =>
      this.toggleScenes(),
    );
    this._autoToggleBtn = mkViewToggle(
      "auto",
      iconLabel("dice-5", "Auto"),
      "Auto-arrange: every few bars some tracks drop out and come back, like a song (drums mostly stay)",
      () => this.toggleAutoArrange(),
    );
    viewLeft = playGroup;
    this._mixerToggleBtn = mkViewToggle(
      "mixer",
      iconLabel("sliders-horizontal", "Mixer"),
      "Show or hide multi-track Mixer (Vol, Pan, Mute/Solo & Level Trim)",
      () => this.toggleMixer(),
    );
    for (const b of [this._padsDockBtn, this._keysDockBtn, this._stepsDockBtn]) {
      b.className = "wam-view-chip";
      playGroup.appendChild(b);
    }
    viewLeft = visGroup;
    this._visualsToggleBtn = mkViewToggle(
      "visuals",
      iconLabel("eye", "Visuals"),
      "Show or hide embedded Visuals panel (Data HUD / 3D Stage)",
      () => this.toggleVisuals(),
    );

    // Auto settings: a full-width panel under the bar while Auto is on (highlighted border).
    viewBar.appendChild(this._buildAutoSettings());
    this._viewBar = viewBar;
    // Expanded Health panel renders here (above the instruments), not inside the
    // transport's top bar / right column — it's too big for that space.
    this._perfBodySlot = document.createElement("div");
    main.appendChild(this._perfBodySlot);
    this._perfEl.bodyHost = this._perfBodySlot;
    main.appendChild(viewBar);

    this._mainVisualsSlot = document.createElement("div");
    this._mainVisualsSlot.className = "wam-main-visuals-slot";
    this._mainVisualsSlot.hidden = true;
    const visPanel = document.createElement("div");
    visPanel.className = "wam-vis-panel";
    const visHead = document.createElement("div");
    visHead.className = "wam-vis-panel-head";
    const visTitle = document.createElement("span");
    visTitle.className = "wam-vis-panel-title";
    visTitle.textContent = "Visuals";

    const mkVisKind = (kind, label, tip) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-view-chip";
      b.dataset.visKind = kind;
      b.textContent = label;
      b.title = tip;
      b.addEventListener("click", () => this.setVisualsMode(kind));
      return b;
    };
    this._visHudBtn = mkVisKind("hud", "Data HUD", "Embed lightweight HTML/SVG Data HUD");
    this._vis3dBtn = mkVisKind("3d", "3D Stage", "Embed React Three Fiber 3D Visuals");

    const visActions = document.createElement("span");
    visActions.className = "wam-vis-panel-actions";
    this._visPopoutLink = document.createElement("a");
    this._visPopoutLink.className = "wam-view-chip";
    this._visPopoutLink.target = "_blank";
    this._visPopoutLink.rel = "noopener";
    setIcon(this._visPopoutLink, "arrow-up-right");
    this._visPopoutLink.title = "Open in full tab";
    this._visPopoutLink.style.cssText = "display:inline-flex;align-items:center;text-decoration:none;";
    const visCloseBtn = document.createElement("button");
    visCloseBtn.type = "button";
    visCloseBtn.className = "wam-view-chip";
    visCloseBtn.dataset.visClose = "";
    setIcon(visCloseBtn, "x");
    visCloseBtn.title = "Close Visuals panel";
    visCloseBtn.addEventListener("click", () => this.toggleVisuals(false));
    visActions.append(this._visPopoutLink, visCloseBtn);

    visHead.append(visTitle, this._visHudBtn, this._vis3dBtn, visActions);
    this._visualsBody = document.createElement("div");
    this._visualsBody.className = "wam-vis-panel-body";
    visPanel.append(visHead, this._visualsBody);
    this._mainVisualsSlot.appendChild(visPanel);
    main.appendChild(this._mainVisualsSlot);

    this._mainScenesSlot = document.createElement("div");
    this._mainScenesSlot.className = "wam-main-scenes-slot";
    this._mainScenesSlot.hidden = true;
    main.appendChild(this._mainScenesSlot);

    this._mainTrackerSlot = document.createElement("div");
    this._mainTrackerSlot.className = "wam-main-tracker-slot";
    this._mainTrackerSlot.hidden = true;
    main.appendChild(this._mainTrackerSlot);

    // Instruments list (full width; track overview lives in <wam-sequencer-overview>).
    this._instrumentList = document.createElement("div");
    this._instrumentList.className = "wam-instrument-list";
    const listWrap = document.createElement("div");
    listWrap.className = "wam-list-wrap";
    const rackAddBtn = document.createElement("button");
    rackAddBtn.type = "button";
    rackAddBtn.className = "wam-rack-add";
    rackAddBtn.dataset.rackAdd = "";
    rackAddBtn.innerHTML = iconLabel("plus", "Add Instrument");
    rackAddBtn.title = "Add an instrument to this song";
    rackAddBtn.setAttribute("aria-expanded", "false");
    rackAddBtn.setAttribute("aria-controls", palette.id);
    rackAddBtn.addEventListener("click", () => this._toggleAddMenu());
    this._rackAddBtn = rackAddBtn;
    // The button and its menu share one dashed box; the menu opens under the button.
    const rackAdd = document.createElement("div");
    rackAdd.className = "wam-rack-add-wrap";
    rackAdd.append(rackAddBtn, palette);
    this._rackAddWrap = rackAdd;
    listWrap.append(this._instrumentList, rackAdd);
    this._listWrap = listWrap;
    main.appendChild(listWrap);
    this._syncWorkspaceViews();

    // Route instrument trigger events to the performance stream
    this._instrumentList.addEventListener(Events.TRIGGER, (e) => {
      const ctrl = e.target;
      const entry =
        this._instruments.find((ent) => ent.ctrl === ctrl) || this._pendingInstruments.find((ent) => ent.ctrl === ctrl);
      if (entry && e.detail.note) this._streamNote(entry, e.detail.note);
    });

    // Forward live parameter sweeps & FX adjustments to the throttled PerformanceStream
    this._instrumentList.addEventListener(Events.KNOB_INPUT, (e) => {
      const detail = e.detail;
      if (!detail?.param) return;
      const target = e.target;
      const entry = this._slotEntries().find((ent) => ent.ctrl?.contains?.(target));
      if (!entry) return;
      const isFx = !!target?.closest?.("wam-fx-unit");
      this._streamParam(entry, isFx ? `fx:${detail.param}` : detail.param, detail.value);
    });

    // Empty state
    this._emptyMsg = document.createElement("p");
    this._emptyMsg.textContent = "No instruments added yet. Click a button above to add one.";
    this._emptyMsg.className = "wam-empty-msg";
    this._instrumentList.appendChild(this._emptyMsg);

    // Save/load listeners
    this._lastPublishedBpm = null;
    this._onControlsChange = () => {
      this._syncBusLabels();
      this._publishInstrumentList();
      this._syncFooterState?.();
      launchpadSequencer.requestRefresh();
      const curBpm = this._transportEl?.bpm;
      if (!syncManager.settings.syncTransport && typeof curBpm === "number" && curBpm !== this._lastPublishedBpm) {
        this._lastPublishedBpm = curBpm;
        performanceStream.transportState({ bpm: curBpm }, { echoLocal: false });
      }
      if (!this._isLoadingState) {
        // Keep the song name through edits (so Save / Overwrite still target the
        // same song); just mark it edited in the toolbar label.
        if (this._currentSongName && !this._songEdited) {
          this._songEdited = true;
          this._syncSongLabel();
        }
        this._debouncedSave();
      }
    };
    this.addEventListener(Events.CONTROLS_CHANGE, this._onControlsChange);
    this.addEventListener(Events.SOLO_CHANGE, () => this._publishInstrumentList());
    this._transportEl.addEventListener(Events.TRANSPORT_CHANGE, this._onControlsChange);
    this._wireAudioFileDrop();
    // A dropped file saved into the dev library (TO LIBRARY, ui/library-save.js): re-read the library so it's listed.
    this._onMediaLibraryChanged ??= (e) => {
      const { file, reused } = e.detail ?? {};
      this._loadSamplerLibrary();
      if (file) {
        const where = decodeURIComponent(file);
        toast(reused ? `Already in the library: ${where}` : `Saved to the library: ${where}`);
      }
    };
    this._onMediaLibraryError ??= (e) => toast(`Couldn't save to the library: ${e.detail?.message ?? "unknown error"}`, 4000);
    this.addEventListener("wam-media-library-changed", this._onMediaLibraryChanged); // same function: added once
    this.addEventListener("wam-media-library-error", this._onMediaLibraryError);
    // EDIT on a sample track (ui/media-editor.js): open the media editor in the drawer, bound to that track.
    this._onEditMedia ??= (e) => this.openMediaEditor(e.detail?.ctrl);
    this.addEventListener("wam-edit-media", this._onEditMedia);
    // REC on a sample track (ui/mic-recorder.js): the same drawer, with the mic opened.
    this._onRecordMedia ??= (e) => this.openMediaEditor(e.detail?.ctrl, { record: true });
    this.addEventListener("wam-record-media", this._onRecordMedia);
  }

  /**
   * Open the sample drawer for a sample track's Controls: `<wam-mic-recorder>` above
   * `<wam-media-editor>`. `record`: open the mic too (REC). A take opens in the editor.
   */
  openMediaEditor(ctrl, { record = false } = {}) {
    if (!ctrl || !this._drawer) return null;
    if (!this._mediaEditor) {
      const panel = document.createElement("div");
      panel.className = "wam-media-panel";
      this._micRecorder = document.createElement("wam-mic-recorder");
      this._micRecorder.startTransport = () => {
        if (!this._transportEl.playing) this._transportEl.play();
      };
      this._mediaEditor = document.createElement("wam-media-editor");
      panel.append(this._micRecorder, this._mediaEditor);
      this._mediaPanel = panel;
      this._drawer.addPanel("edit", panel, "Edit Sample", { tab: false });
      this._drawer.addEventListener(Events.DRAWER_TOGGLE, (e) => {
        if (e.detail?.id === "edit" && !e.detail.open) {
          this._mediaEditor.bind(null);
          this._micRecorder.bind(null); // closes the mic
        }
      });
      this._micRecorder.addEventListener("wam-take-recorded", (e) => {
        if (e.detail?.ctrl === this._mediaEditor.ctrl) this._mediaEditor.editTake(e.detail);
      });
    }
    const name = ctrl.trackTitle || "track";
    this._drawer.setTitle("edit", `${record ? "Record" : "Edit Sample"}: ${name}`);
    this._drawer.open("edit");
    this._mediaEditor.bind(ctrl);
    this._micRecorder.bind(ctrl);
    if (record) this._micRecorder.arm();
    return this._mediaEditor;
  }

  _wireAudioFileDrop() {
    this._teardownAudioFileDrop?.();
    const overlay = document.createElement("div");
    overlay.className = "wam-drop-overlay";
    overlay.hidden = true;
    const card = document.createElement("div");
    card.className = "wam-drop-overlay-card";
    const heading = document.createElement("strong");
    heading.textContent = "Drop audio to add a Sampler, or video to add a Video Slicer";
    const sub = document.createElement("span");
    sub.textContent = ".wav, .mp3, .ogg, .flac / .mp4, .webm, .mov, embedded in the song. Drop on a Video Slicer to load it there.";
    card.append(heading, sub);
    overlay.appendChild(card);
    this.appendChild(overlay);
    this._dropOverlay = overlay;

    let dragDepth = 0;
    const hasFiles = (dt) => Array.from(dt?.types || []).includes("Files");
    const hideOverlay = () => {
      dragDepth = 0;
      overlay.hidden = true;
    };

    // Instrument panels that take a file themselves (`data-file-drop="audio|video"`, ui/file-drop.js)
    // show their own outline, so the overlay hides over them, but only for a file of that kind.
    const ownDropTarget = (el, dt) => {
      const kind = el?.closest?.("[data-file-drop]")?.getAttribute("data-file-drop");
      return !!kind && dragCarries(dt, kind);
    };
    const onDragEnter = (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      dragDepth += 1;
      overlay.hidden = ownDropTarget(e.target, e.dataTransfer);
    };
    const onDragOver = (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) overlay.hidden = true;
    };
    const onDrop = (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      hideOverlay();
      const files = Array.from(e.dataTransfer?.files || []);
      if (!this._importMediaFiles(files) && files.length > 0 && e.target?.tagName !== "INPUT") {
        toast("Drop an audio file (.wav, .mp3, .ogg, .flac) for a Sampler, or a video (.mp4, .webm, .mov) for a Video Slicer");
      }
    };
    // Paste a copied file (Ctrl+V): a video goes to the focused Video Slicer, else a new one; audio adds a Sampler.
    const onPaste = (e) => {
      const t = e.target;
      if (t?.closest?.("input, textarea, select, [contenteditable]")) return;
      const files = Array.from(e.clipboardData?.files || []);
      if (!files.length) return;
      // The focused track takes a file of its kind (Video Slicer: video; Sampler / Loop Player / Break Slicer: audio).
      const focused = this._slotEntries().find((en) => en.ctrl?.focused)?.ctrl;
      const kind = focused?.getAttribute?.("data-file-drop");
      const own = kind && focused.loadDroppedFile ? files.find(kind === "video" ? isVideoFile : isAudioFile) : null;
      if (own) {
        e.preventDefault();
        focused.loadDroppedFile(own).then((ok) => ok && toast(`Loaded "${own.name}" into ${focused.trackTitle ?? "the track"}`));
        return;
      }
      if (this._importMediaFiles(files)) e.preventDefault();
    };
    window.addEventListener("paste", onPaste);

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", hideOverlay);

    this._teardownAudioFileDrop = () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", hideOverlay);
      window.removeEventListener("paste", onPaste);
      overlay.remove();
      this._dropOverlay = null;
      this._teardownAudioFileDrop = null;
    };
  }

  /**
   * Files dropped or pasted on the page (not on a panel that took them): audio
   * adds a Sampler each, video adds a Video Slicer each.
   * @returns {boolean} true when any file was usable
   */
  _importMediaFiles(files) {
    const audio = files.filter(isAudioFile);
    const video = files.filter((f) => !isAudioFile(f) && isVideoFile(f));
    if (audio.length) this._importDroppedAudioFiles(audio);
    if (video.length) this._importDroppedVideoFiles(video);
    return audio.length + video.length > 0;
  }

  async _importDroppedVideoFiles(files) {
    const def = INSTRUMENT_TYPES.find((d) => d.id === "video-slicer");
    if (!def) return;
    for (const file of files) {
      const entry = this._addInstrument(def, true);
      const ok = await entry.ctrl.loadDroppedClip(file);
      if (!ok) {
        this._removeInstrument(entry, entry.row);
        toast(`Didn't add "${file.name}"`); // cancelled at the convert question, or it could not load
        continue;
      }
      const label = sampleLabelFromFile(file.name.replace(/\.[^.]+$/, ""));
      entry.ctrl.setTrackName?.(label);
      this._syncBusLabels();
      this._mixerEl?.requestRender?.();
      this._trackerEl?.requestRender?.();
      this._autosave?.save?.();
      toast(`Added Video Slicer: ${label}`);
    }
  }

  async _importDroppedAudioFiles(files) {
    const MAX_DROP_BYTES = 15 * 1024 * 1024;
    const samplerDef = INSTRUMENT_TYPES.find((d) => d.id === "sampler");
    if (!samplerDef) return;

    for (const file of files) {
      if (file.size > MAX_DROP_BYTES) {
        toast(`"${file.name}" exceeds 15 MB — use a shorter sample`);
        continue;
      }
      let dataUri;
      try {
        dataUri = await readFileAsDataUri(file);
      } catch (err) {
        console.warn("[playground] Failed to read dropped file:", err);
        toast(`Couldn't read "${file.name}"`);
        continue;
      }

      const entry = this._addInstrument(samplerDef, true);
      const ok = await entry.ctrl.loadEmbeddedSample(file.name, dataUri);
      if (!ok) {
        this._removeInstrument(entry, entry.row);
        toast(`Couldn't decode "${file.name}"`);
        continue;
      }

      const label = sampleLabelFromFile(file.name);
      entry.ctrl.setTrackName?.(label);
      this._syncBusLabels();
      this._mixerEl?.requestRender?.();
      this._trackerEl?.requestRender?.();
      this._autosave?.save?.();
      toast(`Added Sampler: ${label}`);
    }
  }

  /** Show or hide the main menu toolbar (.wam-topbar-tools); `persist: false` leaves the saved choice alone. */
  setMainMenuOpen(open, { flash = false, persist = true } = {}) {
    if (!this._menuToolbar || !this._menuToggleBtn) return;
    const next = !!open;
    const wasHidden = this._menuToolbar.hidden;
    this._menuToolbar.hidden = !next;
    this._menuToggleBtn.toggleAttribute("data-active", next);
    this._menuToggleBtn.setAttribute("aria-expanded", String(next));
    if (persist) {
      try {
        localStorage.setItem("wam_main_menu_open", next ? "1" : "0");
      } catch {}
    }
    if (flash && next && wasHidden) flashPanel(this._menuToolbar);
  }

  /** Toggle the Instrument Rack panel independently. */
  toggleRack(force) {
    this._showRack = typeof force === "boolean" ? force : !this._showRack;
    this._syncWorkspaceViews();
    return this._showRack;
  }

  /** Toggle the Tracker pattern editor independently. */
  toggleTracker(force) {
    this._showTracker = typeof force === "boolean" ? force : !this._showTracker;
    this._syncWorkspaceViews();
    return this._showTracker;
  }

  /** Toggle the Scene launcher independently. */
  toggleScenes(force) {
    this._showScenes = typeof force === "boolean" ? force : !this._showScenes;
    this._syncWorkspaceViews();
    return this._showScenes;
  }

  // ---- Scenes ----

  /**
   * Launch a scene on the quantize boundary (opts.bars overrides, e.g. 1 = next bar).
   * Stopped: applies immediately so the next Play starts in it.
   */
  launchScene(id, opts = {}) {
    if (this._autoArr.on) this.setAutoArrange(false, { restore: false, reason: "scene launched" });
    const running = !!this._clock?.running;
    const nextTick = running ? (this._clock.current?.tick ?? -1) + 1 : null;
    if (this._scenes.song && running) {
      const idx = this._scenes.indexOf(id);
      if (idx >= 0) this._scenes.armSong(nextTick, idx, opts);
      return;
    }
    const r = this._scenes.queue(id, nextTick, opts);
    if (r === "now") this._applyScene(this._scenes.launchNow(id), 0);
  }

  /** Apply a scene's cells at global `tick` (called from the clock handler, before that tick's steps). */
  _applyScene(scene, tick) {
    if (!scene) return;
    for (const entry of this._slotEntries()) {
      entry.ctrl.applySceneCell?.(scene.cells[entry.instanceId], tick);
    }
    this._trackerEl?.requestRender?.();
    this._mixerEl?.render?.();
    performanceSurface.requestRefresh();
    launchpadSequencer.requestRefresh();
  }

  /** Leave scene / song mode: disarm song, cancel pending launch, clear current scene, and un-silence every track. */
  exitSceneMode() {
    this._scenes.exit();
    for (const entry of this._slotEntries()) {
      entry.ctrl.clearSceneSilent?.();
    }
    this._trackerEl?.requestRender?.();
    this._mixerEl?.render?.();
    performanceSurface.requestRefresh();
    launchpadSequencer.requestRefresh();
    toast("Free jam — all tracks active");
  }

  /** New scene from what every track is doing now (or overwrite `replaceId`). It becomes the current scene. */
  captureScene({ replaceId = null } = {}) {
    const cells = {};
    for (const entry of this._slotEntries()) {
      const cell = entry.ctrl.captureSceneCell?.();
      if (cell) cells[entry.instanceId] = cell;
    }
    let scene = replaceId ? this._scenes.get(replaceId) : null;
    if (scene) {
      this._scenes.replaceCells(scene.id, cells);
    } else {
      scene = this._scenes.add({ cells });
    }
    this._scenes.currentId = scene.id;
    toast(`${replaceId ? "Updated" : "Captured"} ${scene.name}`);
    this._sceneGridEl?.requestRender?.();
    this._updateSceneStatus();
    return scene;
  }

  /** Launch the scene that was current before the last launch. */
  launchPreviousScene(opts = {}) {
    const id = this._scenes.previousId;
    if (id) this.launchScene(id, opts);
  }

  /**
   * Scene status for the view-bar chip and the grid header: current scene, and the queued one with a
   * bar countdown. Cheap; called on scene changes and once per bar.
   */
  _updateSceneStatus(tick = this._clock?.current?.tick ?? 0) {
    const bank = this._scenes;
    const cur = bank.get(bank.currentId);
    const pend = bank.pending ? bank.get(bank.pending.id) : null;
    const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    let text = iconLabel("layout-list", "Scenes");
    if (cur) text += ` · ${esc(cur.name)}`;
    let bars = null;
    if (pend) {
      bars = Math.max(1, Math.ceil((bank.pending.tick - tick) / STEPS));
      text += ` → ${esc(pend.name)} (${bars})`;
    }
    const songLeft = bank.songBarsLeft(tick);
    const songProgress = bank.songProgress(tick);
    const songHolding = bank.songHolding;
    const songAdvancing = bank.songAdvancing;
    if (bank.song) {
      const note = icon("music");
      if (bank.song.index < 0) text += ` · ${note} armed`;
      else if (songAdvancing) text += ` · ${note} ${bank.song.index + 1}/${bank.scenes.length} → (${songLeft ?? 1})`;
      else if (songHolding) text += ` · ${note} ${bank.song.index + 1}/${bank.scenes.length} ${icon("pause")}`;
      else text += ` · ${note} ${bank.song.index + 1}/${bank.scenes.length}`;
    }
    if (bank.recording) text += ` · ${icon("circle-dot")}`;
    if (this._scenesToggleBtn && this._scenesToggleHtml !== text) {
      this._scenesToggleHtml = text;
      this._scenesToggleBtn.innerHTML = text;
    }
    this._sceneGridEl?.setStatus?.({ bars, songLeft, songProgress, songHolding, songAdvancing });
  }

  // ---- Auto-arrange ----

  toggleAutoArrange(force) {
    return this.setAutoArrange(typeof force === "boolean" ? force : !this._autoArr.on);
  }

  /**
   * Auto-arrange on / off. On: leaves scene / song mode and starts from every track in.
   * Off: every track back in (`restore: false` when a scene is about to take over).
   */
  setAutoArrange(on, { restore = true, reason = null } = {}) {
    const aa = this._autoArr;
    if (!!on === aa.on) return aa.on;
    this._autoIntro = false;
    aa.introTicks = 0;
    if (on) {
      const bank = this._scenes;
      if (bank.currentId || bank.pending || bank.song) bank.exit();
      aa.on = true;
      aa.reset();
      this._setAllAutoIn();
      toast(`Auto-arrange on: tracks come and go every ${aa.bars} bars`);
    } else {
      aa.on = false;
      if (restore) this._setAllAutoIn();
      else this._clearAutoNext();
      toast(reason ? `Auto-arrange off (${reason})` : "Auto-arrange off: all tracks active");
    }
    this._autoPending = null;
    this._debouncedSave?.();
    return aa.on;
  }

  /** Tracks as the arranger sees them. */
  _autoTracks() {
    return this._slotEntries().map((e) => ({
      id: e.instanceId,
      role: e.instrument?.patternRole ?? e.instrument?.constructor?.PATTERN_ROLE ?? null,
      in: !e.ctrl.sceneSilent,
      muted: !!e.ctrl.muted,
    }));
  }

  /** Last bar of a phrase: plan the next one and flag tracks about to come in / drop out. */
  _autoPreview() {
    const plan = this._autoArr.plan(this._autoTracks());
    this._autoPending = plan;
    for (const e of this._slotEntries()) {
      const next = plan.get(e.instanceId);
      const now = !e.ctrl.sceneSilent;
      if (next === undefined || next === now) e.ctrl.removeAttribute?.("data-auto-next");
      else e.ctrl.setAttribute?.("data-auto-next", next ? "in" : "out");
    }
  }

  /** Phrase boundary: apply the planned in / out set. */
  _autoApply() {
    const plan = this._autoPending ?? this._autoArr.plan(this._autoTracks());
    this._autoPending = null;
    for (const e of this._slotEntries()) {
      const next = plan.get(e.instanceId);
      if (next !== undefined && next === !!e.ctrl.sceneSilent) e.ctrl.setSceneSilent?.(!next, { quiet: true });
    }
    this._clearAutoNext();
    this._refreshAfterAuto();
  }

  _setAllAutoIn() {
    for (const e of this._slotEntries()) {
      if (e.ctrl.sceneSilent) e.ctrl.setSceneSilent?.(false, { quiet: true });
    }
    this._clearAutoNext();
    this._refreshAfterAuto();
  }

  _clearAutoNext() {
    for (const e of this._slotEntries()) e.ctrl.removeAttribute?.("data-auto-next");
  }

  _refreshAfterAuto() {
    this._trackerEl?.requestRender?.();
    this._mixerEl?.render?.();
    performanceSurface.requestRefresh();
    launchpadSequencer.requestRefresh();
    this._publishInstrumentList();
    this._syncAutoArrangeUI();
  }

  /** Perform-group Auto launcher (on / tracks in) and the settings popover values. */
  _syncAutoArrangeUI() {
    const aa = this._autoArr;
    const btn = this._autoToggleBtn;
    if (btn) {
      let text = iconLabel("dice-5", "Auto");
      if (aa.on) {
        const tracks = this._slotEntries();
        const n = tracks.filter((e) => !e.ctrl.sceneSilent).length;
        text += ` · ${n}/${tracks.length}`;
      }
      if (this._autoToggleHtml !== text) {
        this._autoToggleHtml = text;
        btn.innerHTML = text;
      }
      btn.toggleAttribute("data-active", aa.on);
    }
    const pop = this._autoSettingsPop;
    if (pop) {
      if (pop.hidden === aa.on) {
        pop.hidden = !aa.on;
        if (aa.on) flashPanel(pop);
      }
      pop.querySelector("[data-auto-bars]").value = String(aa.bars);
      const dens = pop.querySelector("[data-auto-density]");
      if (dens && dens.value !== aa.density) dens.value = aa.density;
      pop.querySelector("[data-auto-energy]").checked = aa.energyCurve;
      pop.querySelector("[data-auto-seed]").textContent = `#${aa.seed}`;
    }
  }

  /** Inline Auto settings panel (shown while Auto is on): phrase length, density, energy curve, seed / reroll. */
  _buildAutoSettings() {
    {
      const aa = this._autoArr;
      const pop = document.createElement("div");
      pop.className = "wam-auto-pop";
      pop.hidden = true;
      pop.innerHTML = /* html */ `
        <div class="wam-auto-pop-title">${iconLabel("dice-5", "Auto-arrange")}</div>
        <label class="wam-auto-row">Every
          <select class="wam-select" data-auto-bars>${AUTO_ARRANGE_BARS.map((b) => `<option value="${b}">${b} bars</option>`).join("")}</select>
        </label>
        <div class="wam-auto-row"><wam-slider data-auto-density param="density" label="Density" min="0" max="1" step="0.01" default="0.5"
          hint="Fewer (left) or more (right) tracks playing"></wam-slider></div>
        <label class="wam-check wam-auto-row" data-tooltip="A slow drift that builds up, peaks and breaks down over many bars"><input type="checkbox" data-auto-energy> Energy curve</label>
        <div class="wam-auto-row">Seed <span data-auto-seed></span>
          <button type="button" class="wam-btn" data-auto-reroll title="New random arrangement">${iconLabel("dice-5", "Reroll")}</button></div>
        <div class="wam-auto-help">Drums mostly stay; other tracks come and go. Mute a track to keep it out.</div>`;
      pop.querySelector("[data-auto-bars]").addEventListener("change", (e) => {
        aa.bars = e.target.value;
        this._autoPending = null;
        this._clearAutoNext();
      });
      pop.querySelector("[data-auto-density]").addEventListener("slider-input", (e) => (aa.density = e.detail.value));
      pop.querySelector("[data-auto-energy]").addEventListener("change", (e) => (aa.energyCurve = e.target.checked));
      pop.querySelector("[data-auto-reroll]").addEventListener("click", () => {
        aa.reroll();
        this._autoPending = null;
        this._clearAutoNext();
        toast(`New arrangement #${aa.seed}`);
      });
      this._autoSettingsPop = pop;
      return pop;
    }
  }

  /** One pass of the longest unmuted track's pattern chain, in ticks. */
  _longestLoopTicks() {
    return Math.max(0, ...this._slotEntries().map((e) => (e.ctrl.muted ? 0 : (e.ctrl.loopTicks ?? 0))));
  }

  /** Song load: Auto settings come from the song (off when it has none). */
  _loadAutoArrange(json) {
    this._autoArr.fromJSON(json);
    this._autoIntro = false;
    this._autoArr.introTicks = 0;
    this._autoPending = null;
    this._clearAutoNext();
    this._syncAutoArrangeUI();
  }

  // ---- Song mode ----

  /** Play the scene list from row `from`: next quantize boundary while playing, else start the transport. */
  startSong(from = 0) {
    const bank = this._scenes;
    if (!bank.scenes.length) return toast("Capture a scene first");
    if (this._autoArr.on) this.setAutoArrange(false, { restore: false, reason: "song started" });
    const running = !!this._clock?.running;
    bank.armSong(running ? (this._clock.current?.tick ?? -1) + 1 : null, from);
    if (!running) this._transportEl.play();
  }

  /** Advance the playing song scene at the next quantize boundary (opts.bars overrides, e.g. 1 = next bar). */
  nextSongBlock(opts = {}) {
    const running = !!this._clock?.running;
    const nextTick = running ? (this._clock.current?.tick ?? -1) + 1 : null;
    return this._scenes.songNext(nextTick, opts);
  }

  stopSong() {
    this._scenes.disarmSong();
  }

  /** Start / stop recording scene launches into the song list. */
  toggleSongRecord() {
    const bank = this._scenes;
    const tick = this._clock?.running ? (this._clock.current?.tick ?? 0) + 1 : null;
    if (bank.recording) return this._finishSongRecord(tick ?? 0);
    bank.startRecording(tick == null ? null : nextLaunchTick(tick, 1));
    toast("Recording scene launches… press Record again (or Stop) to keep them");
  }

  _finishSongRecord(endTick) {
    const n = this._scenes.stopRecording(endTick);
    toast(n ? `Song recorded: ${n} scene${n === 1 ? "" : "s"}` : "Nothing recorded — launch a scene while recording");
  }

  /** Toggle the embedded Visuals iframe panel (`#hud-visuals-app` or `#visuals-app`). */
  toggleVisuals(force) {
    this._showVisuals = typeof force === "boolean" ? force : !this._showVisuals;
    this._syncWorkspaceViews();
    return this._showVisuals;
  }

  /** Switch embedded Visuals panel between `"hud"` (Data HUD) and `"3d"` (3D Stage). */
  setVisualsMode(kind) {
    if (kind !== "hud" && kind !== "3d") return;
    this._visualsMode = kind;
    this._syncWorkspaceViews();
  }

  _visualsUrl({ embed = true } = {}) {
    const hash = this._visualsMode === "3d" ? "#visuals-app" : "#hud-visuals-app";
    return embed ? `?embed=1${hash}` : hash;
  }

  /** Legacy helper: set preset view mode ("rack", "tracker", or "split"). */
  setViewMode(mode) {
    if (!["rack", "tracker", "split"].includes(mode)) return;
    this._showRack = mode === "rack" || mode === "split";
    this._showTracker = mode === "tracker" || mode === "split";
    this._syncWorkspaceViews();
  }

  /** Show or hide a dock-sheet surface: "pads" (jam pads), "keys" (piano keys), "steps" (all-tracks step matrix). */
  toggleDock(name, force) {
    const open = typeof force === "boolean" ? force : this._activeDock !== name;
    if (open) this._activeDock = name;
    else if (this._activeDock === name) this._activeDock = null;
    this._applyPlace?.();
    this._syncFooterState?.();
    return this._activeDock === name;
  }

  /** Show or hide the bottom-docked multi-track Mixer. */
  toggleMixer(force) {
    const next = typeof force === "boolean" ? force : !this._mixerOpen;
    this._activeDock = next ? "mix" : (this._activeDock === "mix" ? null : this._activeDock);
    this._applyPlace?.();
    return this._mixerOpen;
  }

  /** Proportionally scale every active/pending track's volume by `factor` (e.g. `0.85` or `1.15`). */
  scaleAllVolumes(factor) {
    scaleTrackVolumes(this._slotEntries().map((e) => e.ctrl), factor);
    this._mixerEl?.requestRender?.();
    performanceSurface.requestRefresh();
  }

  _syncWorkspaceViews() {
    const showRack = !!this._showRack;
    const showTracker = !!this._showTracker;
    this._viewMode = showRack && showTracker ? "split" : showTracker ? "tracker" : "rack";

    this._rackToggleBtn?.toggleAttribute("data-active", showRack);
    this._trackerToggleBtn?.toggleAttribute("data-active", showTracker);
    this._scenesToggleBtn?.toggleAttribute("data-active", !!this._showScenes);
    this._mixerToggleBtn?.toggleAttribute("data-active", !!this._mixerOpen);
    this._visualsToggleBtn?.toggleAttribute("data-active", !!this._showVisuals);
    this._visHudBtn?.toggleAttribute("data-active", this._visualsMode === "hud");
    this._vis3dBtn?.toggleAttribute("data-active", this._visualsMode === "3d");
    if (this._visPopoutLink) {
      this._visPopoutLink.href = this._visualsUrl({ embed: false });
    }

    if (this._mainVisualsSlot && this._visualsBody) {
      this._mainVisualsSlot.hidden = !this._showVisuals;
      if (this._showVisuals) {
        const targetSrc = this._visualsUrl({ embed: true });
        let iframe = this._visualsBody.querySelector("iframe.wam-vis-iframe");
        if (!iframe) {
          iframe = document.createElement("iframe");
          iframe.className = "wam-vis-iframe";
          iframe.title = "WAM Visuals";
          iframe.addEventListener("load", () => performanceStream.replaySnapshot());
          this._visualsBody.replaceChildren(iframe);
        }
        if (iframe.getAttribute("src") !== targetSrc) {
          iframe.setAttribute("src", targetSrc);
        }
        if (!performanceStream.getSnapshot().instruments) {
          this._publishStreamSnapshot();
        }
        performanceStream.replaySnapshot();
      } else if (this._visualsBody.childElementCount > 0) {
        // Tear down iframe when hidden so visuals consume zero CPU/GPU while closed.
        this._visualsBody.replaceChildren();
      }
    }

    if (this._mainScenesSlot) {
      this._mainScenesSlot.hidden = !this._showScenes;
      if (this._showScenes && this._sceneGridEl.parentNode !== this._mainScenesSlot) {
        this._mainScenesSlot.replaceChildren(this._sceneGridEl);
      }
    }

    if (this._mainTrackerSlot) {
      this._mainTrackerSlot.hidden = !showTracker;
      if (showTracker) {
        if (this._trackerEl.parentNode !== this._mainTrackerSlot) {
          this._mainTrackerSlot.replaceChildren(this._trackerEl);
        }
        this._trackerEl.render();
      }
    }

    if (this._listWrap) {
      this._listWrap.hidden = !showRack;
    }
  }

  _openLoopExporter() {
    this._initAudio();
    this._drawer?.close?.();
    if (!this._loopExporter) {
      this._loopExporter = document.createElement("wam-loop-exporter");
      this._loopExporter.configure({
        getContext: () => this._ctx,
        getClock: () => this._clock,
        getTransport: () => this._transportEl,
        getAudioNode: () => this._transportEl?.masterOutputNode ?? null,
        getAudioStream: () => this._transportEl?.recorder?.mediaStream ?? null,
        getSongName: () => this._currentSongName || "wam-loop",
        onSnapshotReplay: () => performanceStream.replaySnapshot(),
      });
      this.appendChild(this._loopExporter);
    }
    this._loopExporter.open({ source: this._visualsMode || "hud" });
  }

  _openStemExporter() {
    this._initAudio();
    this._drawer?.close?.();
    if (!this._stemExporter) {
      this._stemExporter = document.createElement("wam-stem-exporter");
      this._stemExporter.configure({
        getSong: () => this._getState(),
        getSources: () => this._instruments.concat(this._pendingInstruments).map((e) => e.instrument),
        getSongName: () => this._currentSongName || "wam-song",
        getContext: () => this._ctx,
      });
      this.appendChild(this._stemExporter);
    }
    this._stemExporter.open();
  }

  // ---- Audio ----

  _initAudio() {
    if (this._ctx) return;
    this._ctx = new AudioContext();
    performanceStream.setContext(this._ctx);

    // The one musical clock: every panel, loop player, and the performance
    // stream read their position from it (global/clock.js).
    this._clock = new Clock(this._ctx, { bpm: 128 });
    this._seq = this._clock; // transport/recorder use its sequencer-like surface

    this._transportEl.init(this._ctx, {
      bpm: 128,
      seq: this._seq,
      color: "#6366f1",
      showScales: true,
      showRecorder: false,
    });
    // Master → OS media session (Now Playing, lock-screen controls, iOS background
    // playback through a hidden <audio>); see global/media-session.js.
    this._media = new MediaSessionBridge(this._ctx, {
      onPlay: () => {
        if (this._ctx.state === "suspended") this._ctx.resume();
        if (!this._transportEl.playing) this._transportEl.play();
      },
      onStop: () => this._transportEl.playing && this._transportEl.stop(),
      onNext: () => this._libraryEl?.stepSampleSong(1),
      onPrev: () => this._libraryEl?.stepSampleSong(-1),
      artwork: [{ src: "/images/icon.png", sizes: "128x128", type: "image/png" }],
    });
    this._media.setTitle(this._currentSongName?.replace(/ \(Next: .*\)$/, ""));
    this._transportEl.connect(this._media.input);
    setUiSoundContext(this._ctx, this._media.input, {
      isPlaying: () => !!(this._transportEl?.playing || this._clock?.running),
    });

    // Health monitor: wraps this context's source factories to count live voices,
    // reads the scheduler's stats and the post-FX master analyser once a second.
    perfMonitor
      .attach({
        ctx: this._ctx,
        sequencer: this._clock.sequencer,
        getMasterAnalyser: () => this._transportEl?.masterAnalyser ?? null,
        isOutputExpected: () =>
          !!this._transportEl?.playing &&
          !this._transportEl._muteHandle?.isMuted?.() &&
          (this._transportEl.masterVolume ?? 1) > 0,
        getInstrumentCount: () => this._instruments.length,
        getOutputRoute: () => this._media?.route ?? null,
        resetOutput: () => this._media?.resetOutput(),
        getTracks: () => ({
          transport: () => this._transportEl.toJSON(),
          tracks: this._instruments.map((e) => ({ key: e.ctrl, title: e.ctrl.trackTitle, id: e.def.id, source: e.instrument, state: () => e.ctrl.toJSON() })),
        }),
      })
      .start();

    // Move recorder controls into the shared side drawer instead of the transport strip area.
    if (this._recordRecorderSlot && this._transportEl.recorder) {
      this._recordRecorderSlot.replaceChildren(this._transportEl.recorder);
    }

    // Floating phone play/stop button: hidden for now (too obtrusive on mobile; the footer has Play).
    // Flip SHOW_PLAY_FAB to bring it back.
    if (SHOW_PLAY_FAB) this._unmountPlayFab = mountPlayFab(this._transportEl, () => this._ctx.resume());

    this._transportEl.addEventListener(Events.TRANSPORT_PLAY, () => {
      if (this._ctx.state === "suspended") this._ctx.resume();
      this._media.setPlaying(true); // inside the play gesture, so iOS lets the <audio> start
      // Flush any pending instruments — everything resets on play anyway
      this._activatePendingInstruments();
      for (const entry of this._instruments) {
        entry.ctrl.resetSequencer?.();
        entry.instrument.reset?.();
      }
      // Auto-arrange restarts its phrase count (same seed → same arrangement) with every track in.
      if (this._autoArr.on) {
        this._autoArr.reset();
        this._autoArr.introTicks = this._autoIntro ? this._longestLoopTicks() : 0;
        this._autoPending = null;
        this._setAllAutoIn();
      }
      this._publishInstrumentList(true);
      if (!syncManager.settings.syncTransport) {
        performanceStream.transportState({ playing: true, bpm: this._transportEl.bpm }, { echoLocal: false });
      }
    });

    this._transportEl.addEventListener(Events.TRANSPORT_STOP, () => {
      this._media.setPlaying(false);
      if (!syncManager.settings.syncTransport) {
        performanceStream.transportState({ playing: false, bpm: this._transportEl.bpm }, { echoLocal: false });
      }
      this._scenes.stop(); // a queued scene launch doesn't survive Stop
      this._autoPending = null;
      this._clearAutoNext();
      this._sceneGridEl?.setClock?.(null);
      if (this._scenes.recording) this._finishSongRecord((this._clock?.current?.tick ?? 0) + 1);
      // Clear any queued song so we don't accidentally load it on next play
      if (this._queuedState) {
        this._queuedState = null;
        this._queuedSongName = null;
        const base = this._currentSongName?.replace(/ \(Next: .*\)$/, "") || null;
        this._setCurrentSongName(base);
      }
      // A song already built and waiting for its bar swaps in now: no more bars are coming.
      this._endBarWait?.();

      // Pending instruments never played; move them to active so stop/reset hits them too
      this._activatePendingInstruments();
      for (const entry of this._instruments) {
        entry.ctrl.setActiveStep?.(-1);
        entry.ctrl.resetSequencer?.();
        if (!entry.def.step) entry.instrument.stop?.();
      }
    });

    this._clock.onTick((pos) => {
      const { step, time, bar, dur } = pos;
      // Evolve runs at each bar start, before that bar's steps are scheduled.
      if (pos.downbeat) this._conductor.onBar(bar, pos.tick);
      // Scene launch lands on its quantize boundary, before this tick's steps are scheduled.
      const dueScene = this._scenes.due(pos.tick) ?? this._scenes.songTick(pos.tick);
      if (dueScene) this._applyScene(dueScene, pos.tick);
      // Auto-arrange: plan on a phrase's last bar (tracks show what's coming), apply on the boundary.
      if (this._autoArr.on) {
        if (this._autoArr.isBoundary(pos.tick)) this._autoApply();
        if (this._autoArr.isPreview(pos.tick)) this._autoPreview();
      }
      if (
        (pos.downbeat && (this._scenes.pending || this._scenes.song)) ||
        (pos.step % 4 === 0 && this._scenes.song && this._scenes.song.index >= 0)
      ) {
        this._updateSceneStatus(pos.tick);
      }
      if (pos.step % 4 === 0) {
        this._transportEl?.setPosition?.(pos);
        this._sceneGridEl?.setClock?.(pos);
      }
      // Process DJ style arrangement chaining over measure boundary
      if (step === 0 && this._queuedState) {
        const queuedState = this._queuedState;
        const queuedName = this._queuedSongName || queuedState?.songName || null;
        this._queuedState = null;
        this._queuedSongName = null;
        this._applyState({ ...queuedState, songName: queuedName });
      }

      // Activate pending instruments on bar boundary so they start in phase
      if (step === 0 && this._pendingInstruments.length > 0) {
        for (const entry of this._pendingInstruments) {
          entry.ctrl.resetSequencer?.();
          entry.instrument.reset?.();
        }
        this._activatePendingInstruments();
      }

      // Performance stream: remember where we are for note payloads, and tick the beat.
      this._streamPos = { step, bar };
      performanceStream.beat({ step, bar, beat: pos.beat, downbeat: pos.downbeat, bpm: pos.bpm }, time);
      for (const entry of this._instruments) {
        if (entry.def.step) {
          entry.def.step(entry.ctrl, step, time, dur);
        } else {
          // Loop player (and any other step-less instrument that implements step())
          entry.ctrl.step?.(pos.tick, this._transportEl.bpm, time);
        }
      }
      const uiDelay = Math.max(0, (time - this._ctx.currentTime) * 1000);
      setTimeout(() => {
        for (const entry of this._instruments) {
          entry.ctrl.setActiveStep?.(step);
        }
      }, uiDelay);
    });

    this._transportEl.broadcastScale();
  }

  // ---- Instrument Bus ----

  /** Read-only map of tappable instrument outputs: instanceId → { label, tapNode }. */
  get instrumentBus() {
    return this._instrumentBus;
  }

  _dispatchBusUpdate() {
    this.dispatchEvent(
      new CustomEvent("instrument-bus-update", {
        bubbles: true,
        detail: { bus: this._instrumentBus },
      }),
    );
  }

  // ---- Add / Remove ----

  _buildInstrumentEntry(def, { bpm = null, initialVolume = null, root = null, scale = null } = {}) {
    if (!this._ctx) this._initAudio();
    if (this._ctx.state === "suspended") this._ctx.resume();

    const resolvedBpm = bpm ?? this._transportEl.bpm ?? 128;
    const instrument = def.make(this._ctx);

    const ctrl = document.createElement(def.tag);
    const row = document.createElement("div");
    row.className = "wam-instrument-row";

    const instanceId = this._instanceCounter++;
    const entry = { def, ctrl, instrument, instanceId, row };

    ctrl.bind(instrument, this._ctx, {
      ...def.bindOpts(resolvedBpm),
      ...(initialVolume != null ? { initialVolume } : {}),
      onMove: (dir) => this._moveInstrument(entry, dir),
      onCopyJson: () => this.copyInstrumentJSON(entry),
      onRemove: async () => {
        if (!(await confirmPopover(`Remove ${ctrl.trackTitle}?`, { confirmLabel: "Remove", tone: "danger" }))) return;
        this._removeInstrument(entry, row);
      },
    });
    if (root != null || scale != null) {
      const resolvedRoot =
        root ?? (this._transportEl._rootSelect ? parseInt(this._transportEl._rootSelect.value, 10) : 29);
      const resolvedScale = scale ?? this._transportEl._scaleSelect?.value ?? "Minor";
      ctrl.setScale?.(resolvedRoot, resolvedScale);
    } else {
      this._transportEl.applyScaleTo(ctrl);
    }
    ctrl.setSidechainHostId?.(instanceId);
    row.appendChild(ctrl);
    this._wireRowDrag(entry, row);
    return entry;
  }

  _attachInstrumentEntry(entry, { triggerSave = true, pushLive = null } = {}) {
    const { def, ctrl, instanceId, row } = entry;
    ctrl.clock = this._clock; // pattern position comes from the global clock
    ctrl.connect(this._transportEl.masterGain);
    this._transportEl.registerInstrument(ctrl);

    // Tap node for cross-instrument routing (vocoder carrier, sidechain key, etc.)
    const isBusSource = def.id !== "vocoder";
    if (isBusSource) {
      const tapNode = ctrl.createTap(); // pre-fader tap: post-FX, bypasses mute/volume
      entry.tapNode = tapNode;
      this._instrumentBus.set(instanceId, { label: `${def.label} (${instanceId + 1})`, tapNode, ctrl });
      if (!this._isLoadingState) this._dispatchBusUpdate();
    }

    const deferToNextBar = pushLive ?? this._transportEl.playing;
    if (deferToNextBar) {
      this._pendingInstruments.push(entry);
    } else {
      this._instruments.push(entry);
    }

    if (!this._isLoadingState) {
      performanceSurface.requestRefresh();
      launchpadSequencer.requestRefresh();
      launchkeyController.requestRefresh();
      this._mixerEl?.requestRender?.();
      this._trackerEl?.requestRender?.();
      this._syncFooterState?.();
      this._publishInstrumentList();
    }

    (this._bulkFragment ?? this._instrumentList).appendChild(row);
    if (!this._isLoadingState) this._syncReorderButtons();

    if (triggerSave) {
      ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: ctrl } }));
    }

    this._emptyMsg.hidden = true;
    if (triggerSave && !this._isLoadingState) {
      this._debouncedSave();
    }
    return entry;
  }

  /** Open / close the instrument menu inside the rack's "+ Add Instrument" button. */
  _toggleAddMenu(open = this._addMenuEl?.hidden) {
    if (open) this._openAddMenu();
    else this._closeAddMenu();
  }

  _openAddMenu() {
    const menu = this._addMenuEl;
    if (!menu || !menu.hidden) return;
    menu.hidden = false;
    this._rackAddWrap.toggleAttribute("data-open", true);
    this._rackAddBtn.setAttribute("aria-expanded", "true");
    this._rackAddWrap.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    // Close on Esc or a press outside the box.
    const onDown = (e) => {
      if (!this._rackAddWrap.contains(e.target)) this._closeAddMenu();
    };
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      this._closeAddMenu();
      this._rackAddBtn.focus();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    this._addMenuTeardown = () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }

  _closeAddMenu() {
    const menu = this._addMenuEl;
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    this._rackAddWrap.removeAttribute("data-open");
    this._rackAddBtn.setAttribute("aria-expanded", "false");
    this._addMenuTeardown?.();
    this._addMenuTeardown = null;
  }

  _addInstrument(def, triggerSave = true, { recordUndo = true } = {}) {
    // Apply a sensible default volume to prevent a wall of max-gain sound when adding new instruments.
    // If we're loading state (triggerSave === false), the `ctrl.fromJSON()` later will overwrite this anyway.
    const entry = this._buildInstrumentEntry(def, { initialVolume: triggerSave ? 0.25 : null });
    this._attachInstrumentEntry(entry, { triggerSave });
    if (triggerSave && recordUndo && !this._isLoadingState && !undoHistory.suspended) {
      const index = Math.max(0, this._slotEntries().indexOf(entry));
      let liveEntry = entry;
      let liveSnap = null;
      const trackLabel = def.label ?? def.name ?? def.id;
      recordAction({
        label: `Add ${trackLabel}`,
        display: trackLabel,
        beforeDisplay: "None",
        undo: () => {
          if (!liveEntry) return;
          liveSnap = {
            id: def.id,
            trackName: liveEntry.ctrl.trackName,
            state: liveEntry.ctrl.toJSON(),
          };
          this._removeInstrument(liveEntry, liveEntry.row, { recordUndo: false });
        },
        redo: () => {
          if (!liveSnap) return;
          liveEntry = this._restoreTrackAt(liveSnap, index);
        },
      });
    }
    return entry;
  }

  _restoreTrackAt(savedSnapshot, index) {
    const snapshot = migrateInstrument(savedSnapshot);
    const def = INSTRUMENT_TYPES.find((t) => t.id === snapshot?.id);
    if (!def) return null;
    const prevSuspended = undoHistory.suspended;
    undoHistory.suspended = true;
    let entry;
    try {
      entry = this._addInstrument(def, false, { recordUndo: false });
      if (entry && snapshot.state) entry.ctrl.fromJSON(snapshot.state);
      if (entry && snapshot.trackName && !snapshot.state?.trackName) {
        entry.ctrl.setTrackName?.(snapshot.trackName, { silent: true });
      }
    } finally {
      undoHistory.suspended = prevSuspended;
    }
    if (!entry) return null;
    const list = this._instruments.includes(entry)
      ? this._instruments
      : this._pendingInstruments.includes(entry)
        ? this._pendingInstruments
        : null;
    if (list) {
      const target = Math.max(0, Math.min(list.length - 1, index));
      const cur = list.indexOf(entry);
      if (cur >= 0 && cur !== target) {
        list.splice(cur, 1);
        list.splice(target, 0, entry);
      }
      this._syncDomRowOrder();
      this._syncReorderButtons();
    }
    this._dispatchBusUpdate();
    this._mixerEl?.requestRender?.();
    this._trackerEl?.requestRender?.();
    this._syncFooterState?.();
    this._publishInstrumentList();
    this._syncBusLabels();
    this._debouncedSave();
    return entry;
  }

  /** Serialize a single instrument track as a portable clip JSON and copy it to clipboard. */
  async copyInstrumentJSON(entry) {
    if (!entry?.def || !entry?.ctrl) return null;
    const clip = serializeInstrumentClip({
      id: entry.def.id,
      trackName: entry.ctrl._trackName || "",
      state: entry.ctrl.toJSON(),
    });
    const json = JSON.stringify(clip, null, 2);
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      await promptPopover("Copy instrument JSON:", json, {
        confirmLabel: "Done",
        multiline: true,
        readOnly: true,
      });
    }
    document.dispatchEvent(
      new CustomEvent(Events.VALUE_HUD, {
        detail: {
          key: `clip-copy:${entry.instanceId}`,
          label: entry.ctrl.trackTitle,
          display: "Copied JSON",
          startDisplay: null,
          reset: null,
        },
      }),
    );
    return json;
  }

  /** Instantiate and restore a single instrument track from pasted JSON. */
  pasteInstrumentJSON(rawInput) {
    const clip = migrateInstrument(parseInstrumentClip(rawInput));
    const def = INSTRUMENT_TYPES.find((t) => t.id === clip.id);
    if (!def) throw new Error(`Unknown instrument type "${clip.id}".`);
    const prevSuspended = undoHistory.suspended;
    undoHistory.suspended = true;
    let entry;
    try {
      entry = this._addInstrument(def, false, { recordUndo: false });
      if (entry && clip.state) entry.ctrl.fromJSON(clip.state);
      if (entry && clip.trackName && !clip.state?.trackName) {
        entry.ctrl.setTrackName?.(clip.trackName, { silent: true });
      }
    } finally {
      undoHistory.suspended = prevSuspended;
    }
    if (entry && !this._isLoadingState && !undoHistory.suspended) {
      const index = Math.max(0, this._slotEntries().indexOf(entry));
      let liveEntry = entry;
      let liveSnap = {
        id: def.id,
        trackName: entry.ctrl.trackName,
        state: entry.ctrl.toJSON(),
      };
      const trackLabel = liveSnap.trackName || def.label || def.id;
      recordAction({
        label: `Paste ${trackLabel}`,
        display: trackLabel,
        beforeDisplay: "None",
        undo: () => {
          if (!liveEntry) return;
          liveSnap = {
            id: def.id,
            trackName: liveEntry.ctrl.trackName,
            state: liveEntry.ctrl.toJSON(),
          };
          this._removeInstrument(liveEntry, liveEntry.row, { recordUndo: false });
        },
        redo: () => {
          liveEntry = this._restoreTrackAt(liveSnap, index);
        },
      });
    }
    entry?.ctrl?.dispatchEvent(
      new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: entry.ctrl } }),
    );
    this._debouncedSave();
    document.dispatchEvent(
      new CustomEvent(Events.VALUE_HUD, {
        detail: {
          key: `clip-paste:${entry.instanceId}`,
          label: entry.ctrl.trackTitle,
          display: "Pasted instrument",
          startDisplay: null,
          reset: null,
        },
      }),
    );
    return entry;
  }

  _removeInstrument(entry, row, { recordUndo = true } = {}) {
    const index = this._slotEntries().indexOf(entry);
    const snapshot =
      recordUndo && !this._isLoadingState && !undoHistory.suspended && index >= 0
        ? {
            id: entry.def.id,
            trackName: entry.ctrl.trackName,
            state: entry.ctrl.toJSON(),
          }
        : null;
    this._transportEl.unregisterInstrument(entry.ctrl);
    if (this._mediaEditor?.ctrl === entry.ctrl) {
      if (this._drawer.openId === "edit") this._drawer.close(); // the editor and recorder unbind on close
      else {
        this._mediaEditor.bind(null);
        this._micRecorder?.bind(null);
      }
    }
    entry.ctrl.disconnect();
    if (entry.tapNode) {
      entry.tapNode.disconnect();
      this._instrumentBus.delete(entry.instanceId);
      this._dispatchBusUpdate();
    }
    if (row && row.parentNode === this._instrumentList) {
      this._instrumentList.removeChild(row);
    }
    this._instruments = this._instruments.filter((e) => e !== entry);
    this._pendingInstruments = this._pendingInstruments.filter((e) => e !== entry);
    if (!this._isLoadingState) this._scenes.forgetTrack(entry.instanceId);
    this._syncReorderButtons();
    performanceSurface.requestRefresh();
    launchpadSequencer.requestRefresh();
    launchkeyController.requestRefresh();
    this._mixerEl?.requestRender?.();
    this._trackerEl?.requestRender?.();
    this._syncFooterState?.();
    this._publishInstrumentList();
    if (this._instruments.length === 0 && this._pendingInstruments.length === 0) {
      this._emptyMsg.hidden = false;
    }
    if (!this._isLoadingState) {
      this._debouncedSave();
    }
    if (snapshot) {
      let liveEntry = entry;
      const trackLabel = snapshot.trackName || entry.def.label || entry.def.id;
      recordAction({
        label: `Remove ${trackLabel}`,
        display: "Removed",
        beforeDisplay: trackLabel,
        undo: () => {
          liveEntry = this._restoreTrackAt(snapshot, index);
        },
        redo: () => {
          if (liveEntry) this._removeInstrument(liveEntry, liveEntry.row, { recordUndo: false });
        },
      });
    }
  }

  _clearRowDropIndicators() {
    for (const e of this._slotEntries()) {
      e.row?.classList?.remove("wam-row-drop-before", "wam-row-drop-after");
    }
  }

  _wireRowDrag(entry, row) {
    const handle = entry.ctrl?._dragHandle;
    if (!handle || !row) return;
    handle.addEventListener("pointerdown", () => {
      row.draggable = true;
    });
    const resetDraggable = () => {
      if (this._dragEntry !== entry) row.draggable = false;
    };
    handle.addEventListener("pointerup", resetDraggable);
    handle.addEventListener("pointercancel", resetDraggable);

    row.addEventListener("dragstart", (e) => {
      if (!row.draggable) return;
      this._dragEntry = entry;
      row.classList.add("wam-row-dragging");
      try {
        e.dataTransfer?.setData("text/plain", String(entry.instanceId));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      } catch {
        // ignore in environments without dataTransfer
      }
    });
    row.addEventListener("dragend", () => {
      row.draggable = false;
      row.classList.remove("wam-row-dragging");
      this._clearRowDropIndicators();
      this._dragEntry = null;
    });
    row.addEventListener("dragover", (e) => {
      if (!this._dragEntry || this._dragEntry === entry) return;
      e.preventDefault();
      e.stopPropagation();
      this._clearRowDropIndicators();
      const rect = row.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      row.classList.add(after ? "wam-row-drop-after" : "wam-row-drop-before");
    });
    row.addEventListener("dragleave", () => {
      row.classList.remove("wam-row-drop-before", "wam-row-drop-after");
    });
    row.addEventListener("drop", (e) => {
      if (!this._dragEntry || this._dragEntry === entry) return;
      e.preventDefault();
      e.stopPropagation();
      const dragged = this._dragEntry;
      this._clearRowDropIndicators();
      const rect = row.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      const slots = this._slotEntries();
      const rawTarget = slots.indexOf(entry) + (after ? 1 : 0);
      const fromSlot = slots.indexOf(dragged);
      const targetIndex = fromSlot < rawTarget ? rawTarget - 1 : rawTarget;
      this._dragEntry = null;
      this._moveInstrumentTo(dragged, targetIndex);
    });
  }

  /** Tracks added while playing wait for the bar; move them in with the rest, so ▲/▼ cover the whole rack. */
  _activatePendingInstruments() {
    if (!this._pendingInstruments.length) return;
    this._instruments.push(...this._pendingInstruments);
    this._pendingInstruments = [];
    this._syncReorderButtons();
  }

  _syncReorderButtons() {
    for (const list of [this._instruments, this._pendingInstruments]) {
      list.forEach((entry, idx) => {
        entry.ctrl?.setMoveBounds?.({ canUp: idx > 0, canDown: idx < list.length - 1 });
      });
    }
  }

  _syncDomRowOrder() {
    if (!this._instrumentList) return;
    for (const e of this._slotEntries()) {
      if (!e.row) continue;
      if (typeof this._instrumentList.moveBefore === "function") {
        this._instrumentList.moveBefore(e.row, null);
      } else {
        e.ctrl._suppressDisconnect = true;
        try {
          this._instrumentList.appendChild(e.row);
        } finally {
          e.ctrl._suppressDisconnect = false;
        }
      }
    }
  }

  _moveInstrument(entry, delta) {
    const list = this._instruments.includes(entry)
      ? this._instruments
      : this._pendingInstruments.includes(entry)
        ? this._pendingInstruments
        : null;
    if (!list) return false;
    const fromIdx = list.indexOf(entry);
    const targetIdx = Math.max(0, Math.min(list.length - 1, fromIdx + (delta | 0)));
    if (targetIdx === fromIdx) return false;
    return this._moveEntryInList(list, entry, targetIdx, { recordUndo: true });
  }

  _moveInstrumentTo(entry, targetSlotIndex, { recordUndo = true } = {}) {
    const list = this._instruments.includes(entry)
      ? this._instruments
      : this._pendingInstruments.includes(entry)
        ? this._pendingInstruments
        : null;
    if (!list) return false;
    const offset = list === this._pendingInstruments ? this._instruments.length : 0;
    const targetIdx = Math.max(0, Math.min(list.length - 1, (targetSlotIndex | 0) - offset));
    return this._moveEntryInList(list, entry, targetIdx, { recordUndo });
  }

  _moveEntryInList(list, entry, targetIdx, { recordUndo = true } = {}) {
    const fromIdx = list.indexOf(entry);
    if (fromIdx < 0 || targetIdx === fromIdx || targetIdx < 0 || targetIdx >= list.length) return false;

    const applyMove = (to) => {
      const cur = list.indexOf(entry);
      if (cur < 0 || cur === to) return;
      list.splice(cur, 1);
      list.splice(to, 0, entry);
      this._syncDomRowOrder();
      this._syncReorderButtons();
      performanceSurface.requestRefresh();
      launchpadSequencer.requestRefresh();
      launchkeyController.requestRefresh();
      this._mixerEl?.requestRender?.();
      this._trackerEl?.requestRender?.();
      this._publishInstrumentList();
      this._syncBusLabels();
      this._syncFooterState?.();
      if (!this._isLoadingState) this._debouncedSave();
    };

    applyMove(targetIdx);
    if (recordUndo) {
      const label = entry.ctrl?.trackTitle ?? entry.def?.label ?? "Track";
      recordAction({
        label: `Move ${label}`,
        display: `#${targetIdx + 1}`,
        beforeDisplay: `#${fromIdx + 1}`,
        undo: () => applyMove(fromIdx),
        redo: () => applyMove(targetIdx),
        valid: () => list.includes(entry),
      });
    }
    return true;
  }

  // ---- State Serialization ----

  _setCurrentSongName(name) {
    this._currentSongName = name || null;
    if (performanceStream.enabled && (globalThis._syncRole ?? "host") === "host") {
      performanceStream.songName(this._currentSongName);
    } else {
      window._store?.set(StoreKeys.SONG_NAME, this._currentSongName);
    }
    this._songEdited = false;
    // Lock screen shows the playing song, not the "(Next: …)" queue label.
    const cleanName = this._currentSongName?.replace(/ \(Next: .*\)$/, "") || null;
    this._media?.setTitle(cleanName);
    if (cleanName) this._libraryEl?.syncSongName?.(cleanName);
    else this._libraryEl?.clearSongName?.();
    this._syncSongLabel();
    this._syncNewSongButtons?.();
  }

  _syncSongLabel() {
    if (!this._currentSongLabel) return;
    this._currentSongLabel.textContent = this._currentSongName
      ? `— Playing: ${this._currentSongName}${this._songEdited ? " (edited)" : ""}`
      : "";
  }

  _collapseEntry(entry) {
    const c = entry?.ctrl;
    if (!c || c.collapsed) return;
    c.closePanels?.();
  }

  /**
   * After a load, panels restore their saved open sections, which can leave tracks
   * open that aren't focused. Keep at most one open track, and make it the focused one.
   */
  _reconcileOpenPanels() {
    const focused = focusManager.focused;
    const open = this._instruments.filter((e) => e.ctrl && !e.ctrl.collapsed);
    const keep = open.find((e) => e.ctrl === focused) ?? open[0];
    for (const e of open) if (e !== keep) this._collapseEntry(e);
    if (keep && keep.ctrl !== focused) {
      keep.ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: keep.ctrl, preserveLayout: true } }));
    }
  }

  _clearAllInstruments() {
    focusManager.focus(null);
    for (const entry of [...this._instruments, ...this._pendingInstruments]) {
      this._transportEl.unregisterInstrument(entry.ctrl);
      entry.ctrl.disconnect();
      if (entry.tapNode) entry.tapNode.disconnect();
      if (entry.row && entry.row.parentNode === this._instrumentList) {
        this._instrumentList.removeChild(entry.row);
      }
    }
    this._instruments = [];
    this._pendingInstruments = [];
    launchpadSequencer.requestRefresh();
    this._syncFooterState?.();
    this._instrumentBus.clear();
    this._dispatchBusUpdate();
    this._syncNewSongButtons?.();
  }

  _syncNewSongButtons() {
    const hasContent =
      this._instruments.length > 0 ||
      this._pendingInstruments.length > 0 ||
      this._scenes.scenes.length > 0 ||
      !!this._currentSongName;
    if (this._newSongBtn) this._newSongBtn.disabled = !hasContent;
    if (this._newSongDrawerBtn) this._newSongDrawerBtn.disabled = !hasContent;
  }

  /** Clear all instruments, scenes, and song title to start a blank song (undoable via Ctrl+Z). */
  async newSong({ confirm = true, anchor = null } = {}) {
    const hadContent =
      this._instruments.length > 0 ||
      this._pendingInstruments.length > 0 ||
      this._scenes.scenes.length > 0 ||
      !!this._currentSongName;
    if (!hadContent) return false;
    if (confirm) {
      const count = this._instruments.length + this._pendingInstruments.length;
      const cleanName = this._currentSongName?.replace(/ \(Next: .*\)$/, "") || null;
      const label = cleanName ? `"${cleanName}"` : "the current song";
      const detail = count > 0 ? ` (${count} instrument${count === 1 ? "" : "s"})` : "";
      const ok = await confirmPopover(`Start a new blank song and clear ${label}${detail}?`, {
        confirmLabel: "New Song",
        tone: "danger",
        anchor,
      });
      if (!ok) return false;
    }
    this._libraryEl?.cancelPendingLoad?.();
    this._queuedState = null;
    this._queuedSongName = null;
    if (this._transportEl?.playing) this._transportEl.stop?.();
    const emptyState = {
      v: 1,
      songName: null,
      created: null,
      instruments: [],
      scenes: null,
    };
    await this._applyState(emptyState, {
      save: true,
      recordUndo: true,
      undoLabel: "New song",
      undoDisplay: "Cleared",
    });
    return true;
  }

  /** Another song was picked: the one queued, or being built for the next bar, must not swap in first. */
  _dropQueuedSong() {
    if (this._libraryLoad) this._loadEpoch++; // still being built while stopped
    if (!/\(Next: .*\)$/.test(this._currentSongName ?? "")) return;
    this._queuedState = null;
    this._queuedSongName = null;
    this._loadEpoch++;
    this._setCurrentSongName(this._currentSongName.replace(/ ?\(Next: .*\)$/, "") || null);
  }

  /** Resolves at the next bar, when `epoch` is superseded, or on Stop. */
  _waitForNextBarDownbeat(epoch) {
    if (!this._transportEl.playing || !this._clock) return Promise.resolve();
    return new Promise((resolve) => {
      let off = null;
      const done = () => {
        off?.();
        off = null;
        if (this._endBarWait === done) this._endBarWait = null;
        resolve();
      };
      this._endBarWait = done;
      off = this._clock.onTick((pos) => {
        if (epoch !== this._loadEpoch || !this._transportEl.playing || pos.downbeat) done();
      });
    });
  }

  /**
   * Replace the session with `state`. Builds the new tracks a few at a time, off
   * the page, so it stays responsive and the current song plays on; then swaps
   * them all in at once: on the next bar when playing, right away when stopped.
   * `sliced: false` does it all in one go when stopped (undo / redo, where the
   * next undo step may follow at once).
   */
  async _applyState(state, { save = true, recordUndo = true, undoLabel = "Load song", undoDisplay = null, sliced = true } = {}) {
    // States from the autosave hold `wam-media:` references to embedded media in IndexedDB.
    const epoch = ++this._loadEpoch;
    if (hasMediaRefs(state)) {
      const { state: inlined, missing } = await mediaStore.inline(state);
      if (epoch !== this._loadEpoch) return []; // a newer load started meanwhile
      state = inlined;
      if (missing.length) toast(`${missing.length} embedded sample${missing.length === 1 ? " was" : "s were"} missing from browser storage`, 4000);
    }
    const failures = [];
    const shouldRecordUndo =
      save &&
      recordUndo &&
      !undoHistory.suspended &&
      (this._instruments.length > 0 || this._pendingInstruments.length > 0 || this._scenes.scenes.length > 0 || !!this._currentSongName);
    const beforeState = shouldRecordUndo ? this._getState() : null;
    const staging =
      (!!this._transportEl?.playing || sliced) &&
      typeof requestAnimationFrame === "function" &&
      Array.isArray(state.instruments) &&
      state.instruments.length > 0;

    if (staging) {
      // Nothing loaded yet (startup): an edit now mustn't save an empty song over the one being restored.
      if (!this._instruments.length && !this._pendingInstruments.length) this._emptyUntilEpoch = epoch;
      let sliceStart = performance.now();
      const targetBpm = state.transport?.bpm ?? this._transportEl.bpm ?? 128;
      const staged = [];
      const frag = document.createDocumentFragment();

      const cleanupStaged = () => {
        for (const item of staged) {
          try { item.entry?.ctrl?.disconnect(); } catch {}
        }
      };

      const instDefs = state.instruments;
      for (let i = 0; i < instDefs.length; i++) {
        if (epoch !== this._loadEpoch) {
          cleanupStaged();
          return failures;
        }
        const instDef = migrateInstrument(instDefs[i]);
        const typeDef = INSTRUMENT_TYPES.find((t) => t.id === instDef.id);
        if (!typeDef) {
          failures.push(`${instDef.id}: unknown instrument type`);
        } else {
          const prevSuspended = undoHistory.suspended;
          undoHistory.suspended = true;
          try {
            const entry = this._buildInstrumentEntry(typeDef, {
              bpm: targetBpm,
              root: state.transport?.root ?? null,
              scale: state.transport?.scale ?? null,
            });
            if (instDef.state) entry.ctrl.fromJSON(withoutLinks(instDef.state));
            if (instDef.trackName && !instDef.state?.trackName) {
              entry.ctrl.setTrackName?.(instDef.trackName, { silent: true });
            }
            staged.push({ entry, oldId: instDef.instanceId, state: instDef.state });
          } catch (err) {
            console.error(`[playground] Failed to stage "${instDef.id}":`, err);
            failures.push(`${instDef.id}: ${err?.message ?? err}`);
          } finally {
            undoHistory.suspended = prevSuspended;
          }
        }
        if (i < instDefs.length - 1 && performance.now() - sliceStart > BUILD_SLICE_MS) {
          await afterPaint();
          sliceStart = performance.now();
        }
      }

      if (epoch !== this._loadEpoch) {
        cleanupStaged();
        return failures;
      }

      await this._waitForNextBarDownbeat(epoch);
      if (epoch !== this._loadEpoch) {
        cleanupStaged();
        return failures;
      }

      this._isLoadingState = true;
      this._autosave.suspended = true;
      const prevSuspended = undoHistory.suspended;
      undoHistory.suspended = true;
      try {
        if (state.songName !== undefined) this._setCurrentSongName(state.songName);
        this._songCreated = state.created ?? null;
        this._clearAllInstruments();
        if (state.transport) this._transportEl.fromJSON(state.transport);
        if (state.evolve) this._conductor.fromJSON(state.evolve);
        this._loadAutoArrange(state.autoArrange);

        this._bulkFragment = frag;
        for (const item of staged) {
          this._attachInstrumentEntry(item.entry, { triggerSave: false, pushLive: false });
        }
        this._bulkFragment = null;
        this._instrumentList.appendChild(frag);
        this._emptyMsg.hidden = this._instruments.length > 0;
        this._dispatchBusUpdate();
        this._restoreLinks(staged);
        this._scenes.fromJSON(state.scenes, this._instanceIdRemap(staged));
        performanceSurface.requestRefresh();
        launchpadSequencer.requestRefresh();
        launchkeyController.requestRefresh();
        this._syncFooterState?.();
        this._publishInstrumentList();
        this._syncReorderButtons();
        this._mixerEl?.requestRender?.();
        this._trackerEl?.requestRender?.();
      } finally {
        undoHistory.suspended = prevSuspended;
        this._bulkFragment = null;
        this._isLoadingState = false;
        this._autosave.suspended = false;
        this._emptyUntilEpoch = null;
      }
    } else {
      this._isLoadingState = true;
      this._autosave.suspended = true;
      const prevSuspended = undoHistory.suspended;
      undoHistory.suspended = true;
      try {
        if (state.songName !== undefined) {
          this._setCurrentSongName(state.songName);
        }
        this._songCreated = state.created ?? null;

        // 1. Clear existing
        this._clearAllInstruments();

        // 2. Load transport state
        if (state.transport) {
          this._transportEl.fromJSON(state.transport);
        }
        if (state.evolve) this._conductor.fromJSON(state.evolve);
        this._loadAutoArrange(state.autoArrange);

        // 3. Load instruments — batch DOM & bus/view notifications once across all loaded tracks.
        const loaded = [];
        if (state.instruments && Array.isArray(state.instruments)) {
          const frag = document.createDocumentFragment();
          this._bulkFragment = frag;
          for (const savedDef of state.instruments) {
            const instDef = migrateInstrument(savedDef);
            const typeDef = INSTRUMENT_TYPES.find((t) => t.id === instDef.id);
            if (!typeDef) {
              failures.push(`${instDef.id}: unknown instrument type`);
              continue;
            }
            try {
              const entry = this._addInstrument(typeDef, false, { recordUndo: false });
              if (entry && instDef.state) entry.ctrl.fromJSON(withoutLinks(instDef.state));
              if (entry && instDef.trackName && !instDef.state?.trackName) {
                entry.ctrl.setTrackName?.(instDef.trackName, { silent: true });
              }
              if (entry) loaded.push({ entry, oldId: instDef.instanceId, state: instDef.state });
            } catch (err) {
              console.error(`[playground] Failed to restore "${instDef.id}":`, err);
              failures.push(`${instDef.id}: ${err?.message ?? err}`);
            }
          }
          this._bulkFragment = null;
          this._instrumentList.appendChild(frag);
        }

        if (this._instruments.length === 0 && this._pendingInstruments.length === 0) {
          this._emptyMsg.hidden = false;
        }
        this._dispatchBusUpdate();
        this._restoreLinks(loaded);
        this._scenes.fromJSON(state.scenes, this._instanceIdRemap(loaded));
        performanceSurface.requestRefresh();
        launchpadSequencer.requestRefresh();
        launchkeyController.requestRefresh();
        this._syncFooterState?.();
        this._publishInstrumentList();
        this._syncReorderButtons();
        this._mixerEl?.requestRender?.();
        this._trackerEl?.requestRender?.();
      } finally {
        undoHistory.suspended = prevSuspended;
        this._bulkFragment = null;
        this._isLoadingState = false;
        this._autosave.suspended = false;
      }
    }

    this._reconcileOpenPanels();
    this._syncNewSongButtons?.();
    if (failures.length) {
      // Keep the original intact (backup) and tell the user; don't overwrite their save with a partial load.
      this._showSaveStatus({ ok: false, label: "Restore problem", error: `Some instruments couldn't be restored (${failures.join("; ")}). The full saved state is kept as a backup — see Songs → Recover.` });
      return failures;
    }
    if (beforeState) {
      recordAction({
        label: undoLabel,
        display: undoDisplay ?? (state.songName || "Song"),
        beforeDisplay: beforeState.songName || `${beforeState.instruments.length} tracks`,
        undo: () => this._applyState(beforeState, { save: true, recordUndo: false, sliced: false }),
        redo: () => this._applyState(state, { save: true, recordUndo: false, sliced: false }),
      });
    }
    if (save) this._debouncedSave();
    return failures;
  }

  /** Saved instanceId -> loaded instanceId (songs without ids keep the raw id). */
  _instanceIdRemap(items) {
    const idMap = new Map();
    for (const { entry, oldId } of items) if (oldId != null) idMap.set(Number(oldId), entry.instanceId);
    return (id) => {
      if (id == null || id === "") return null;
      return idMap.size ? (idMap.get(Number(id)) ?? null) : Number(id);
    };
  }

  /**
   * Restore cross-instrument links (sidechain, 808 Follow, Granular and Vocoder sources) once every
   * loaded instrument exists. Links are saved as instance ids, and loading
   * assigns new ones, so map each saved `instanceId` to its new id. Songs
   * saved without instance ids keep the raw id.
   * @param {{ entry, oldId: number|undefined, state: object }[]} items
   */
  _restoreLinks(items) {
    const remap = this._instanceIdRemap(items);
    for (const { entry, state } of items) {
      const comp = remap(state?.fx?.compSourceId);
      if (comp != null) entry.ctrl._fxUnit?.fromJSON({ compSourceId: comp });
      entry.ctrl.restoreLinks?.({
        followId: remap(state?.followId),
        liveSourceId: remap(state?.liveSourceId),
        modulatorId: remap(state?.params?._modulatorInstanceId),
        carrierId: remap(state?.params?._carrierInstanceId),
      });
    }
  }

  _getState() {
    const state = {
      v: 1,
      songName: this._currentSongName?.replace(/ \(Next: .*\)$/, "") || null,
      // ISO dates; the dev repo save keeps the file's own `created` (vite-plugins/wam-song-store.js).
      created: (this._songCreated ??= new Date().toISOString()),
      modified: new Date().toISOString(),
      transport: this._transportEl.toJSON(),
      evolve: this._conductor.toJSON(),
      instruments: [],
    };
    const scenes = this._scenes.toJSON();
    if (scenes) state.scenes = scenes;
    const autoArrange = this._autoArr.toJSON();
    if (autoArrange) state.autoArrange = autoArrange;
    // Save active and pending instruments
    for (const entry of this._instruments.concat(this._pendingInstruments)) {
      state.instruments.push({
        id: entry.def.id,
        instanceId: entry.instanceId,
        ...(entry.ctrl.trackName ? { trackName: entry.ctrl.trackName } : {}),
        state: entry.ctrl.toJSON(),
      });
    }
    this._syncBusLabels();
    return state;
  }

  /** Request an autosave (debounced; flushed on page hide/unload). See playground-autosave.js. */
  _debouncedSave() {
    if (this._emptyUntilEpoch != null && this._emptyUntilEpoch === this._loadEpoch) return;
    this._autosave?.schedule();
  }

  /**
   * Fetch the dev sample library (`/__wam/samples`: every folder under samples2/
   * and _assets/samples/) and hand it to every sample instrument; each keeps its
   * current / restored selection. Static builds keep the committed fallback folders.
   */
  async _loadSamplerLibrary() {
    if (typeof fetch !== "function") return;
    try {
      const res = await fetch("/__wam/samples", { headers: { Accept: "application/json" } });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.available || !Array.isArray(data.folders ?? data.categories)) return;
      const folders = data.folders ?? data.categories;
      if (folders.length === 0) return;
      sampleFolders = folders;
      for (const entry of [...this._instruments, ...this._pendingInstruments]) {
        if (!entry.def.samples || typeof entry.ctrl.setSampleFolders !== "function") continue;
        const opts = controlsOptions(INSTRUMENTS.find((d) => d.id === entry.def.id), { folders });
        entry.ctrl.setSampleFolders(opts.folders, opts.initialFolder);
      }
    } catch {
      // Static build or test environment without dev server — keep fallback folders.
    }
  }

  _showSaveStatus(status) {
    const el = this._saveStatusEl;
    if (!el) return;
    if (status.ok) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    setIcon(el, "triangle-alert", status.label ?? "Not saving");
    el.title = status.error ?? "Autosave failed — see the console";
  }

  /**
   * Evolve drawer panel: auto-variations, Energy, Drift, phrase length, which
   * instruments take part, and a log of what changed. Energy is also knob C8
   * on the Launch Control XL.
   */
  _buildEvolvePanel() {
    const c = this._conductor;
    const el = document.createElement("div");
    el.className = "wam-evolve-panel";
    el.innerHTML = `
      <p>Patterns vary around their <b>home</b> and snap back (gravity). <b>Drift</b> lets good variations stick, so the song keeps moving. Per instrument: Perform mode → Evolve / Keep / Return.</p>
      <label class="wam-ev-check wam-check"><input type="checkbox" name="auto"> Auto-vary on phrase boundaries</label>
      <wam-slider name="energy" param="energy" label="Energy" min="0" max="1" step="0.01" default="0.5" hint="knob C8" style="width:100%"></wam-slider>
      <wam-slider name="drift" param="drift" label="Drift" min="0" max="1" step="0.01" default="0" hint="0 = return home" style="width:100%"></wam-slider>
      <label>Phrase <select name="phrase"><option value="2">2 bars</option><option value="4">4 bars</option><option value="8">8 bars</option><option value="16">16 bars</option></select></label>
      <fieldset><legend>Taking part</legend><div class="ev-tracks"></div></fieldset>
      <div><div class="ev-log-title">Recent</div><ol class="ev-log"></ol></div>`;
    const f = (n) => el.querySelector(`[name="${n}"]`);
    const fmtPct = (v) => `${Math.round(v * 100)}%`;
    f("energy").formatDisplay = fmtPct;
    f("drift").formatDisplay = fmtPct;
    const sync = () => {
      f("auto").checked = c.auto;
      const energyEl = f("energy");
      const driftEl = f("drift");
      if (energyEl && !energyEl.editing && !energyEl.dragging) energyEl.value = c.energy;
      if (driftEl && !driftEl.editing && !driftEl.dragging) driftEl.value = c.drift;
      f("phrase").value = String(c.phrase);
    };
    const renderTracks = () => {
      const box = el.querySelector(".ev-tracks");
      box.replaceChildren();
      for (const e of this._slotEntries()) {
        const ev = e.ctrl.evolver;
        if (!ev) continue;
        const lab = document.createElement("label");
        lab.className = "wam-ev-track wam-check";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = ev.enabled;
        cb.addEventListener("change", () => {
          ev.enabled = cb.checked;
          this._debouncedSave();
        });
        lab.append(cb, e.def.label);
        box.appendChild(lab);
      }
      if (!box.children.length) box.textContent = "No pattern instruments yet.";
    };
    const renderLog = () => {
      el.querySelector(".ev-log").innerHTML = c.log.map((x) => `<li>bar ${x.bar + 1} · ${x.label}: ${x.what}</li>`).join("") || `<li class="ev-empty">Nothing yet.</li>`;
    };
    f("auto").addEventListener("change", () => (c.auto = f("auto").checked));
    f("energy").addEventListener("slider-input", (e) => (c.energy = e.detail.value));
    f("drift").addEventListener("slider-input", (e) => (c.drift = e.detail.value));
    f("phrase").addEventListener("change", () => (c.phrase = f("phrase").value));
    c.addEventListener("change", sync);
    c.addEventListener("event", renderLog);
    this._drawer.addEventListener(Events.DRAWER_TOGGLE, (e) => {
      if (e.detail.open && e.detail.id === "evolve") renderTracks();
    });
    sync();
    renderLog();
    return el;
  }

  /** "Recover" list: recent autosaves from any tab + the pre-load backup. */
  _buildRecoverPanel() {
    injectUiKitCSS();
    const wrap = document.createElement("details");
    wrap.className = "wam-recover";
    wrap.innerHTML = `<summary class="wam-kit-title">Recover an autosave</summary>
      <p class="wam-kit-hint">Each tab autosaves separately. Newest first. Loading one replaces the current song (backed up first). The delete button removes one you no longer need; this tab's own autosave can't be deleted.</p>
      <div class="wam-list wam-recover-list"></div>
      <div class="wam-row wam-recover-tools"><button type="button" class="wam-btn" data-tone="danger" data-act="clear-others">Delete all but this tab</button></div>`;
    const list = wrap.querySelector(".wam-recover-list");
    const clearOthers = wrap.querySelector('[data-act="clear-others"]');
    clearOthers.title = "Delete every other tab's autosave and the pre-load backup";
    clearOthers.addEventListener("click", async () => {
      if (
        !(await confirmPopover("Delete every other tab's autosave and the pre-load backup? This tab's autosave is kept.", {
          confirmLabel: "Delete",
          tone: "danger",
          anchor: clearOthers,
        }))
      ) {
        return;
      }
      this._autosave.removeOthers();
      this._autosave.clearBackup();
      render();
    });
    const render = () => {
      list.replaceChildren();
      const items = this._autosave.recent();
      const backup = this._autosave.loadBackup();
      if (backup?.state) items.push({ backup: true, savedAt: backup.savedAt, instruments: backup.state.instruments?.length ?? 0, songName: backup.state.songName, state: backup.state });
      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "wam-kit-empty";
        empty.textContent = "No autosaves yet.";
        list.appendChild(empty);
      }
      for (const it of items) {
        const when = new Date(it.savedAt).toLocaleString();
        const tag = it.backup ? "backup (before last load)" : it.thisTab ? "this tab" : "other tab";
        const row = document.createElement("div");
        row.className = "wam-list-row wam-recover-row";
        const main = document.createElement("div");
        main.className = "wam-list-main";
        const name = document.createElement("span");
        name.className = "wam-list-name";
        name.textContent = it.songName ?? "Untitled";
        const sub = document.createElement("span");
        sub.className = "wam-list-sub";
        sub.textContent = `${it.instruments} track${it.instruments === 1 ? "" : "s"} · ${tag}`;
        main.append(name, sub);
        const meta = document.createElement("span");
        meta.className = "wam-list-meta";
        meta.textContent = formatAge(it.savedAt);
        meta.title = when;
        const actions = document.createElement("span");
        actions.className = "wam-list-actions";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "Load";
        btn.className = "wam-btn wam-recover-load";
        btn.addEventListener("click", async () => {
          if (
            !(await confirmPopover(`Replace the current song with the autosave from ${when}?`, {
              confirmLabel: "Replace",
              tone: "accent",
              anchor: btn,
            }))
          ) {
            return;
          }
          this._autosave.backup(this._getState(), "before-recover");
          await this._applyState(it.state);
          render();
        });
        actions.appendChild(btn);
        if (!it.thisTab) {
          const del = document.createElement("button");
          del.type = "button";
          setIcon(del, "x");
          del.className = "wam-btn wam-recover-delete";
          del.dataset.tone = "danger";
          del.title = it.backup ? "Delete the pre-load backup" : `Delete this autosave (${when})`;
          del.setAttribute("aria-label", del.title);
          del.addEventListener("click", async () => {
            if (
              !(await confirmPopover(`Delete the ${it.backup ? "backup" : "autosave"} from ${when}?`, {
                confirmLabel: "Delete",
                tone: "danger",
                anchor: del,
              }))
            ) {
              return;
            }
            if (it.backup) this._autosave.clearBackup();
            else this._autosave.remove(it.tabId);
            render();
          });
          actions.appendChild(del);
        }
        row.append(main, meta, actions);
        list.appendChild(row);
      }
      clearOthers.hidden = !items.some((it) => !it.thisTab);
    };
    // Other tabs write autosaves too: re-read before listing.
    wrap.addEventListener("toggle", () => wrap.open && this._autosave.refresh().then(render));
    return wrap;
  }

  /**
   * Share this song: an unchanged bundled song gets a short "&song=<id>" link,
   * anything else the whole session (compressed). Phones get the native share
   * sheet; elsewhere the link is copied. With Song mode or Auto on, the link
   * opens that way too. See playground-share.js.
   */
  async _share() {
    const name = this._currentSongName?.replace(/ \(Next: .*\)$/, "") || null;
    const bundled = name && sampleSongById(songId(name));
    const param = bundled ? `song=${bundled.slug || songId(name)}` : await encodeState(this._getState());
    const mode = this._scenes.song ? "song" : this._autoArr.on ? "auto" : null;
    const modeParam = mode === "song" ? "&mode=song" : mode === "auto" ? `&mode=auto&${encodeAuto(this._autoArr)}` : "";
    const url = `${location.origin}${location.pathname}#playground-app&${param}${modeParam}`;
    const result = await shareLink({ url, title: name ? `${name} — WAM` : "A song made in WAM" });
    if (result === "copied") {
      const opens = { song: " (opens in Song mode)", auto: " (opens with Auto on)" }[mode] ?? "";
      toast((bundled ? `Link to "${name}" copied` : "Link copied — it contains the whole song") + opens);
    }
  }

  /** Read `?controller=lcxl|launchpad|launchkey` from search or hash query string. */
  _readControllerUrlParam() {
    if (typeof location === "undefined") return null;
    const raw =
      new URLSearchParams(location.search || "").get("controller") ||
      (() => {
        const q = (location.hash || "").split("?")[1];
        return q ? new URLSearchParams(q).get("controller") : null;
      })();
    return this._normalizeControllerId(raw);
  }

  _normalizeControllerId(id) {
    const v = String(id ?? "").trim().toLowerCase();
    if (v === "lcxl") return "lcxl";
    if (v === "launchpad" || v === "lp") return "launchpad";
    if (v === "launchkey" || v === "lk") return "launchkey";
    return null;
  }

  /** Expand one MIDI controller panel into the full-viewport focus overlay. */
  openControllerFocus(id) {
    const norm = this._normalizeControllerId(id);
    if (!norm || !this._ctrlFocusOverlay || !this._ctrlFocusBody) return false;
    const elMap = {
      lcxl: this._hardwareMap,
      launchpad: this._seqOverview,
      launchkey: this._launchkeyMap,
    };
    this._focusedController = norm;
    for (const [k, el] of Object.entries(elMap)) {
      el?.toggleAttribute("focus-modal", k === norm);
    }
    const target = elMap[norm];
    if (target) this._ctrlFocusBody.replaceChildren(target);
    this._ctrlFocusOverlay.hidden = false;
    this._applyPlace?.();
    this._syncCtrlFocusBar?.();
    return true;
  }

  /** Exit full-viewport controller focus mode and return the panel to its normal slot. */
  closeControllerFocus() {
    if (!this._focusedController && (!this._ctrlFocusOverlay || this._ctrlFocusOverlay.hidden)) return;
    this._focusedController = null;
    for (const el of [this._hardwareMap, this._seqOverview, this._launchkeyMap]) {
      el?.removeAttribute("focus-modal");
    }
    if (this._ctrlFocusOverlay) this._ctrlFocusOverlay.hidden = true;
    this._applyPlace?.();
  }

  async _loadInitialState() {
    this._initAudio(); // Ensure transport is created
    const epoch = this._loadEpoch;

    // A share link loads once; then drop it from the URL so a refresh restores
    // the autosave (your edits) instead of reloading the shared song.
    let shared = null;
    try {
      shared = await parseShareHash(location.hash);
    } catch (e) {
      console.warn("[playground] Couldn't read the share link:", e);
    }
    let pendingState = null;
    let sharedName = null;
    if (shared?.songId) {
      const song = sampleSongById(shared.songId);
      if (song) {
        pendingState = song.state ?? (await song.load?.());
        sharedName = pendingState?.songName || song.name;
      } else {
        console.warn(`[playground] No bundled song "${shared.songId}"`);
      }
    } else if (shared?.state) {
      pendingState = shared.state;
      sharedName = shared.state.songName ?? null;
    }
    const fromURL = !!pendingState;
    if (shared) history.replaceState(null, "", `${location.pathname}${location.search}#playground-app`);
    if (!pendingState) {
      await this._autosave.ready(); // autosaves live in IndexedDB; loads them (and folds in close-time localStorage copies)
      pendingState = this._autosave.load()?.state ?? null;
    }
    if (!pendingState) return;
    // A song was loaded (or New Song pressed) while this was being read: that one wins. The last session stays in Recover.
    if (epoch !== this._loadEpoch) {
      this._autosave.backup(pendingState, "startup");
      this._autosave.afterStartup();
      return;
    }

    // Someone opened a share link: big Play button (also the tap audio needs).
    const overlay = fromURL
      ? showPlayOverlay({
          title: sharedName,
          onPlay: () => {
            this._ctx.resume();
            // Lead with the song, not the menu; the visitor's own saved menu choice is kept.
            this.setMainMenuOpen(false, { persist: false });
            if (!this._transportEl.playing) this._transportEl.play();
          },
        })
      : null;

    this._autosave.backup(pendingState, "startup");
    try {
      await this._applyState(pendingState, { save: fromURL });
      if (sharedName) this._setCurrentSongName(sharedName);
      if (fromURL && shared.songMode && this._scenes.scenes.length) {
        // Any Play button now starts the scene list; a listener isn't asked to press Next.
        if (this._autoArr.on) this.setAutoArrange(false, { restore: false });
        this._scenes.armSong(null, 0, { ignoreHold: true });
      } else if (fromURL && shared.auto) {
        this._loadAutoArrange(shared.auto);
        this._autoIntro = true;
        this._setAllAutoIn();
      }
      overlay?.ready();
      this._autosave.afterStartup();
    } catch (e) {
      console.error("[playground] Failed to load saved configuration", e);
      overlay?.remove();
      this._showSaveStatus({ ok: false, label: "Restore problem", error: `Couldn't restore the saved song: ${e?.message ?? e}. It's kept as a backup — see Songs → Recover.` });
    }
  }
}

customElements.define("playground-app", PlaygroundApp);
