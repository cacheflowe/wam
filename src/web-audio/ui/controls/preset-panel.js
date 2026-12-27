/**
 * PresetPanel — self-contained presets + sound-design component (built-in and
 * user presets, ◀ ▶ stepping, save/delete/export, randomize, mutate, undo/redo,
 * and per-section randomize buttons).
 *
 * Composed by WebAudioControlsBase (as `this._presetPanel`).
 */
import { MUTATE_AMOUNTS, SoundHistory, captureValues, mutateValues, randomizeValues } from "../../global/sound-design.js";
import { refreshModifiedIn } from "../modified-state.js";
import {
  canWritePresets,
  deletePresetFromRepo,
  importUserPresetsBundle,
  presetParamDefs,
  presetMods,
  presetTags,
  removePreset,
  savePresetToRepo,
  serializeUserPresetsBundle,
  upsertPreset,
} from "../../global/presets.js";
import { quantize, scaleFromNormalized } from "../../global/param-schema.js";
import { createCtrl, createSection } from "../controls-factory.js";
import { Events } from "../../global/events.js";
import { recordAction } from "../../global/undo-recorder.js";
import { PresetCurator } from "./preset-curator.js";
import { confirmPopover, alertPopover, promptPopover } from "../confirm-popover.js";
import { setIcon, setLabel } from "../icons.js";
import { userPresets } from "../../global/storage/user-presets.js";

/** Key for a preset's LFOs inside a sound snapshot (a symbol, so it's never taken for a param). */
const MODS = Symbol("presetMods");

export class PresetPanel {
  constructor(host) {
    this._host = host;
    this.select = null;
    /** Name of the last preset the user loaded (built-in or user), or null. Knob reset targets its values. */
    this.loadedName = null;
    this.history = new SoundHistory();
    this.undoBtn = null;
    this.redoBtn = null;
    this.mutateAmountSelect = null;
    this.curator = new PresetCurator(this);
    this.curateBtn = null;
  }

  get hasPresets() {
    return !!this.select;
  }

  get hasSchema() {
    return !!this._host._instrument?.constructor.PARAMS;
  }

  get canUndo() {
    return this.history.canUndo;
  }

  get canRedo() {
    return this.history.canRedo;
  }

  /** User presets are stored per instrument class (global/storage/user-presets.js: IndexedDB, else localStorage). */
  get _presetClass() {
    return this._host._instrument?.constructor.name ?? "unknown";
  }

  loadUserPresets() {
    const map = userPresets.get(this._presetClass);
    // Older presets: same param conversion as songs (any LFOs it would add are dropped: only params apply).
    const migrate = this._host._instrument?.constructor.migrateState;
    if (migrate) for (const name of Object.keys(map)) map[name] = migrate({ params: map[name] }).params;
    return map;
  }

  saveUserPresets(presets) {
    userPresets.set(this._presetClass, presets);
  }

  /** Re-list user presets when they finish loading or change in another tab (or panel). */
  _watchUserPresets() {
    if (this._onUserPresets) return;
    this._onUserPresets = (e) => {
      if (!this._host.isConnected && this._seenConnected) {
        userPresets.removeEventListener("change", this._onUserPresets); // panel removed
        this._onUserPresets = null;
        return;
      }
      if (this._host.isConnected) this._seenConnected = true;
      const cls = e.detail?.cls;
      if (cls == null || cls === this._presetClass) this.refreshUserOptions();
    };
    userPresets.addEventListener("change", this._onUserPresets);
  }

  /** The track is gone: leave the page-wide preset store, or it keeps the whole track (panel + audio graph) alive. */
  destroy() {
    if (this._onUserPresets) userPresets.removeEventListener("change", this._onUserPresets);
    this._onUserPresets = null;
  }

  /**
   * Build the preset controls split into three independent collapsible sections:
   * - `Preset`: ◀ [Select] ▶
   * - `Randomize`: `⚄ Rand`, `≈ Mutate`, `↶`/`↷` (+ inline curator in curation mode)
   * - `Save / Load`: `💾 Save`, `⬇`, `⬆` (omitted when `options.externalCurator` owns save/load)
   */
  mount(controls, instrument, options = {}) {
    const PresetsObj = instrument.constructor.PRESETS;
    if (!PresetsObj || Object.keys(PresetsObj).length === 0) return null;
    const inlineCuration = !!options.curationMode && !options.externalCurator;
    const externalCuration = !!options.curationMode && !!options.externalCurator;

    const mkBtn = (text, title, onClick) => {
      const b = document.createElement("button");
      setLabel(b, text);
      b.className = "wam-action-btn";
      b.title = title;
      b.addEventListener("click", onClick);
      return b;
    };

    // ---- 1. Preset Selector Section ----
    const { el: selectorEl, controls: selectorCtrl } = createSection("Preset");
    selectorEl.classList.add("wam-preset-section", "wam-preset-selector-section");
    const wrap = createCtrl("Preset", { tooltip: "Load a sound preset. Use the prev/next buttons to step through them." });
    this.select = document.createElement("select");
    this.select.className = "wam-select";
    this.refreshOptions();
    this._watchUserPresets();

    const presetRow = document.createElement("div");
    presetRow.className = "wam-preset-row";
    presetRow.style.cssText = "display:flex;gap:.25rem;align-items:stretch;";
    const mkStep = (iconName, dir, title) => {
      const b = document.createElement("button");
      setIcon(b, iconName);
      b.className = "wam-action-btn wam-preset-step";
      b.title = title;
      b.style.cssText = "flex:0 0 auto;padding:0 .4rem;";
      b.addEventListener("click", () => this.stepPreset(dir));
      return b;
    };
    this.select.style.cssText = "flex:1 1 auto;min-width:0;";
    presetRow.append(mkStep("chevron-left", -1, "Previous preset"), this.select, mkStep("chevron-right", 1, "Next preset"));

    this.select.addEventListener("change", () => {
      this.recordSound();
      const name = this.select.value;
      const userPresets = this.loadUserPresets();
      this.loadedName = name;
      if (userPresets[name]) {
        for (const [key, val] of Object.entries(userPresets[name])) {
          if (key === "volume" || key === "mods") continue;
          const prop = `_${key}`;
          if (prop in this._host._instrument) this._host._instrument[prop] = val;
          else if (key in this._host._instrument) this._host._instrument[key] = val;
        }
        this._host._instrument._rebake?.();
        this.syncSliders();
        this._host._syncExtraControls();
        this._host._applyPresetMods?.(userPresets[name].mods);
      } else {
        this.applyPreset(name);
      }
      this.curator?.syncFromSelectedPreset();
      this._host._emitChange();
    });
    wrap.appendChild(presetRow);
    selectorCtrl.appendChild(wrap);
    controls.appendChild(selectorEl);

    // ---- 2. Randomize & Mutate Section ----
    const { el: randEl, controls: randCtrl } = createSection("Randomize");
    randEl.classList.add("wam-preset-section", "wam-preset-randomize-section");
    const actionWrap = createCtrl("Sound");
    const actionsRow = document.createElement("div");
    actionsRow.className = "wam-preset-actions";

    if (inlineCuration) {
      actionsRow.appendChild(
        mkBtn("icon:play Hit", "Trigger a preview note/hit to audition the current sound", () => this.audition()),
      );
    }
    actionsRow.appendChild(
      mkBtn("icon:dice-5 Rand", "Randomize the sound within musically useful ranges", () => {
        this.randomize();
        this.audition({ onlyIfRunning: true });
        this._host._emitChange();
      }),
    );

    if (this.hasSchema) {
      const mutateRow = document.createElement("div");
      mutateRow.className = "wam-mutate-row";
      mutateRow.style.cssText = "display:inline-flex;gap:.2rem;align-items:stretch;";
      const mutateBtn = mkBtn("icon:waves Mutate", "Nudge the current sound. Amount set by the selector.", () =>
        this.mutate(parseFloat(this.mutateAmountSelect.value)),
      );
      this.mutateAmountSelect = document.createElement("select");
      this.mutateAmountSelect.className = "wam-select";
      this.mutateAmountSelect.title = "Mutation amount";
      for (const [name, amt] of Object.entries(MUTATE_AMOUNTS)) {
        const opt = document.createElement("option");
        opt.value = amt;
        opt.textContent = name[0].toUpperCase() + name[1] + name.slice(2);
        if (name === "medium") opt.selected = true;
        this.mutateAmountSelect.appendChild(opt);
      }
      mutateRow.append(mutateBtn, this.mutateAmountSelect);
      actionsRow.appendChild(mutateRow);

      const histRow = document.createElement("div");
      histRow.style.cssText = "display:inline-flex;gap:.2rem;";
      this.undoBtn = mkBtn("icon:undo-2", "Undo the last randomize / mutate / preset load", () => this.undo());
      this.redoBtn = mkBtn("icon:redo-2", "Redo", () => this.redo());
      histRow.append(this.undoBtn, this.redoBtn);
      actionsRow.appendChild(histRow);
      this._updateHistoryButtons();
    }

    if (inlineCuration) {
      this.curateBtn = mkBtn("icon:sparkles Curate", "Open rapid preset curation workbench (Gen 8 / Breed 8, tag pills, 1-click Save & Toss)", () => {
        const open = this.curator.toggle();
        this.curateBtn.toggleAttribute("data-active", open);
        this._host._masonry?.schedule();
      });
      actionsRow.appendChild(this.curateBtn);
    } else {
      this.curateBtn = null;
    }

    actionWrap.appendChild(actionsRow);
    randCtrl.appendChild(actionWrap);
    if (inlineCuration) randCtrl.appendChild(this.curator.mount());
    controls.appendChild(randEl);

    // ---- 3. Save / Load Section ----
    if (!externalCuration) {
      const { el: ioEl, controls: ioCtrl } = createSection("Save / Load");
      ioEl.classList.add("wam-preset-section", "wam-preset-io-section");
      const ioWrap = createCtrl("Library");
      const ioRow = document.createElement("div");
      ioRow.className = "wam-preset-io-actions";

      ioRow.appendChild(
        mkBtn("icon:save Save", "Save the current sound as a preset. Under the dev server it is written to src/web-audio/presets/ in the repo.", () =>
          this.saveCurrentAsPreset(),
        ),
      );
      const exportBtn = mkBtn("icon:download", "Download all saved user presets as a .json file", () =>
        this.downloadUserPresetsJson(),
      );
      exportBtn.setAttribute("data-preset-export", "");
      const importInput = document.createElement("input");
      importInput.type = "file";
      importInput.accept = ".json,application/json";
      importInput.hidden = true;
      importInput.setAttribute("data-preset-import-input", "");
      const importBtn = mkBtn("icon:upload", "Import user presets from a .json file", () => importInput.click());
      importBtn.setAttribute("data-preset-import", "");
      importInput.addEventListener("change", async () => {
        const file = importInput.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          this.importUserPresetsJson(text);
        } catch (err) {
          alert?.(`Preset import failed: ${err?.message || err}`);
        } finally {
          importInput.value = "";
        }
      });
      ioRow.append(exportBtn, importBtn, importInput);

      if (inlineCuration) {
        ioRow.appendChild(
          mkBtn("icon:trash-2 Del", "Delete the selected preset (built-ins only under the dev server).", () =>
            this.deleteSelectedPreset(),
          ),
        );
        ioRow.appendChild(
          mkBtn("icon:clipboard Export", "Copy all user presets to clipboard as JSON", () =>
            this.exportAllUserPresets(),
          ),
        );
      }

      ioWrap.appendChild(ioRow);
      ioCtrl.appendChild(ioWrap);
      controls.appendChild(ioEl);
    }

    return this.select;
  }

  /** Play a preview hit/note on the host instrument for sound-design auditioning. */
  async audition({ onlyIfRunning = false } = {}) {
    const inst = this._host?._instrument;
    const ctx = inst?.ctx;
    if (!inst || !ctx) return;
    if (ctx.state !== "running") {
      if (onlyIfRunning) return;
      try {
        await ctx.resume();
      } catch {
        return;
      }
    }
    if (typeof this._host._triggerJam === "function") {
      this._host._triggerJam(ctx.currentTime, 0.25);
    } else if (typeof inst.trigger === "function") {
      inst.trigger(60, 0.25, 0.85, ctx.currentTime);
    }
  }

  refreshOptions() {
    const select = this.select;
    if (!select) return;
    const prev = select.value;
    const Cls = this._host._instrument.constructor;
    const entries = Cls.PRESET_DATA?.presets ?? Object.keys(Cls.PRESETS ?? {}).map((name) => ({ name, tags: [] }));
    select.replaceChildren();
    const mkOpt = (name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name.replace(/_/g, " ");
      return opt;
    };
    if (entries.some((e) => e.tags?.length)) {
      const groups = new Map();
      for (const e of entries) {
        const tag = e.tags?.[0] ?? "other";
        if (!groups.has(tag)) groups.set(tag, []);
        groups.get(tag).push(e.name);
      }
      for (const [tag, names] of groups) {
        const og = document.createElement("optgroup");
        og.label = tag;
        for (const n of names) og.appendChild(mkOpt(n));
        select.appendChild(og);
      }
    } else {
      for (const e of entries) select.appendChild(mkOpt(e.name));
    }
    this.refreshUserOptions();
    if (prev && [...select.options].some((o) => o.value === prev)) select.value = prev;
  }

  refreshUserOptions() {
    if (!this.select) return;
    const prev = this.select.value;
    this._fillUserOptions();
    if (prev && this.select.value !== prev && [...this.select.options].some((o) => o.value === prev)) this.select.value = prev;
  }

  _fillUserOptions() {
    this.select.querySelectorAll("option[data-user]").forEach((o) => o.remove());
    const names = Object.keys(this.loadUserPresets());
    if (names.length === 0) return;
    const sep = document.createElement("option");
    sep.disabled = true;
    sep.textContent = "── User ──";
    sep.setAttribute("data-user", "");
    this.select.appendChild(sep);
    for (const name of names) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      opt.setAttribute("data-user", "");
      this.select.appendChild(opt);
    }
  }

  stepPreset(dir = 1) {
    const select = this.select;
    if (!select) return;
    const opts = [...select.options].filter((o) => !o.disabled);
    if (!opts.length) return;
    const i = opts.findIndex((o) => o.value === select.value);
    const next = opts[(i + dir + opts.length) % opts.length];
    select.value = next.value;
    select.dispatchEvent(new Event("change"));
  }

  /** Name of the loaded preset — the reset/"modified" baseline, so changing it re-checks every control. */
  get loadedName() {
    return this._loadedName ?? null;
  }

  set loadedName(name) {
    this._loadedName = name;
    refreshModifiedIn(this._host);
  }

  applyPreset(name) {
    const host = this._host;
    if (!host._instrument) return;
    host._instrument.applyPreset(name);
    for (const def of host.constructor.SLIDER_DEFS || []) {
      if (def.param === "volume") continue;
      const knob = host._sliders[def.param];
      if (knob && host._instrument) {
        const val = host._instrument[def.param];
        knob.value = val;
        knob.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param: def.param, value: val } }));
      }
    }
    for (const [param, { el }] of Object.entries(host._selects)) {
      el.value = host._instrument[param];
    }
    for (const param of Object.keys(host._toggles)) {
      host._setToggleState(param, !!host._instrument[param]);
    }
    if (this.select) this.select.value = name;
    this.loadedName = name;
    host._syncExtraControls();
    host._applyPresetMods?.(presetMods(host._instrument.constructor.PRESET_DATA, name));
  }

  /**
   * A param's value in the loaded preset (built-in or user), falling back to the
   * built-in "Default" preset; undefined when no preset defines it.
   */
  presetValue(param) {
    const builtIn = this._host._instrument?.constructor?.PRESETS ?? {};
    const name = this.loadedName;
    if (name) {
      const v = builtIn[name]?.[param] ?? this.loadUserPresets()[name]?.[param];
      if (v !== undefined) return v;
    }
    return builtIn.Default?.[param];
  }

  syncSliders() {
    const host = this._host;
    for (const def of host.constructor.SLIDER_DEFS || []) {
      if (def.param === "volume") continue;
      const slider = host._sliders[def.param];
      if (slider && host._instrument) slider.value = host._instrument[def.param];
    }
  }

  captureSoundPreset() {
    const host = this._host;
    const schema = host._instrument?.constructor.PARAMS ?? null;
    let params;
    if (schema) {
      params = {};
      for (const def of presetParamDefs(schema)) {
        const v = host._instrument[def.param];
        if (v === undefined) continue;
        params[def.param] = (def.type ?? "number") === "number" && typeof v === "number" ? quantize(def, v) : v;
      }
    } else {
      params = {};
      for (const def of host.constructor.SLIDER_DEFS || []) {
        if (def.param === "volume" || def.param === "chance") continue;
        const val = host._instrument[def.param];
        if (val !== undefined) params[def.param] = val;
      }
      for (const param of Object.keys(host._selects)) {
        const val = host._instrument[param];
        if (val !== undefined) params[param] = val;
      }
      for (const param of Object.keys(host._toggles)) {
        const val = host._instrument[param];
        if (val !== undefined) params[param] = val;
      }
    }
    params.volume = Math.round((host._instrument.volume ?? 1) * 100) / 100;
    return params;
  }

  async saveCurrentAsPreset() {
    const host = this._host;
    const Cls = host._instrument.constructor;
    const current = this.select?.value ?? "";
    const rawName = await promptPopover("Preset name:", current, { confirmLabel: "Save" });
    const name = rawName?.trim();
    if (!name) return;
    const params = this.captureSoundPreset();
    const mods = host.capturePresetMods?.() ?? [];

    if (canWritePresets() && Cls.PRESET_DATA) {
      const exists = !!Cls.PRESETS[name];
      if (
        exists &&
        !(await confirmPopover(`Overwrite preset "${name}" in the repo?`, {
          confirmLabel: "Overwrite",
          tone: "accent",
        }))
      ) {
        return;
      }
      const tagInput = await promptPopover(
        "Tags (comma-separated, optional — e.g. bass, acid):",
        presetTags(Cls.PRESET_DATA, name).join(", "),
        { confirmLabel: "Save" },
      );
      if (tagInput === null) return;
      const tags = tagInput.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
      try {
        await savePresetToRepo(Cls.PRESET_DATA.instrument, { name, tags, params, mods });
        upsertPreset(Cls, { name, tags, params, mods });
        this.refreshOptions();
        this.select.value = name;
        console.log(`[WAM] Preset "${name}" written to src/web-audio/presets/${Cls.PRESET_DATA.instrument}.json`);
        return;
      } catch (err) {
        console.error(err);
        await alertPopover(`Couldn't write to the repo (${err.message}). Saving as a local user preset instead.`);
      }
    }
    const userPresets = this.loadUserPresets();
    if (mods.length) params.mods = mods;
    userPresets[name] = params;
    this.saveUserPresets(userPresets);
    this.refreshUserOptions();
    this.select.value = name;
    navigator.clipboard.writeText(`"${name}": ${JSON.stringify(params, null, 2)},`).then(() => {
      console.log(`[WAM] Preset "${name}" saved & copied to clipboard`);
    });
  }

  async deleteSelectedPreset() {
    const name = this.select?.value;
    if (!name) return;
    const userPresets = this.loadUserPresets();
    if (!userPresets[name]) {
      const Cls = this._host._instrument.constructor;
      if (!canWritePresets() || !Cls.PRESET_DATA) {
        await alertPopover(`"${name}" is a built-in preset. Delete it under the dev server, or edit src/web-audio/presets/.`);
        return;
      }
      if (Object.keys(Cls.PRESETS).length <= 1) {
        await alertPopover("Can't delete the last preset.");
        return;
      }
      if (
        !(await confirmPopover(`Delete built-in preset "${name}" from the repo?`, {
          confirmLabel: "Delete",
          tone: "danger",
        }))
      ) {
        return;
      }
      try {
        await deletePresetFromRepo(Cls.PRESET_DATA.instrument, name);
        removePreset(Cls, name);
        this.refreshOptions();
        console.log(`[WAM] Preset "${name}" removed from src/web-audio/presets/${Cls.PRESET_DATA.instrument}.json`);
      } catch (err) {
        console.error(err);
        await alertPopover(`Couldn't delete from the repo: ${err.message}`, { tone: "danger" });
      }
      return;
    }
    if (
      !(await confirmPopover(`Delete user preset "${name}"?`, {
        confirmLabel: "Delete",
        tone: "danger",
      }))
    ) {
      return;
    }
    delete userPresets[name];
    this.saveUserPresets(userPresets);
    this.refreshUserOptions();
    if (this.select.options.length > 0) this.select.value = this.select.options[0].value;
  }

  exportAllUserPresets() {
    const userPresets = this.loadUserPresets();
    const names = Object.keys(userPresets);
    if (names.length === 0) {
      alertPopover("No user presets saved for this instrument.");
      return;
    }
    const json = JSON.stringify(userPresets, null, 2);
    navigator.clipboard.writeText(json).then(() => {
      alertPopover(`${names.length} preset(s) copied to clipboard.`);
      console.log(`[WAM] Exported ${names.length} user presets for ${this._host._instrument?.constructor.name}:\n${json}`);
    });
  }

  downloadUserPresetsJson() {
    const bundle = serializeUserPresetsBundle();
    const clsName = this._host?._instrument?.constructor?.name;
    if (clsName && Object.keys(bundle.instruments).length === 0) {
      // Offer the currently tweaked patch if no user presets were saved yet
      const curName = this.select?.value ? `${this.select.value} (Custom)` : "Custom";
      bundle.instruments[clsName] = { [curName]: this.captureSoundPreset() };
    }
    const json = JSON.stringify(bundle, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL?.(blob);
    if (url) {
      const a = document.createElement("a");
      a.href = url;
      a.download = "wam-presets.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL?.(url), 1000);
    }
    return bundle;
  }

  importUserPresetsJson(rawJson) {
    const res = importUserPresetsBundle(rawJson, {
      fallbackInstrument: this._host?._instrument?.constructor?.name ?? null,
    });
    this.refreshUserOptions();
    return res;
  }

  // ---- Sound design (randomize / mutate / undo / per-section randomize) ----

  /** The sound now: every param, and the LFOs its preset brought. */
  _snapshot() {
    return { ...captureValues(this._host._instrument), [MODS]: this._host.presetModList ?? [] };
  }

  recordSound() {
    if (!this.hasSchema) return;
    this.history.record(this._snapshot());
    this._updateHistoryButtons();
  }

  resetHistory() {
    this.history.clear();
    this._updateHistoryButtons();
  }

  _updateHistoryButtons() {
    if (this.undoBtn) this.undoBtn.disabled = !this.history.canUndo;
    if (this.redoBtn) this.redoBtn.disabled = !this.history.canRedo;
  }

  _applyParamValues(values) {
    const host = this._host;
    for (const [param, value] of Object.entries(values)) {
      const knob = host._sliders[param];
      const select = host._selects[param]?.el;
      const toggle = host._toggles[param];
      if (knob) knob.value = value;
      if (select) select.value = value;
      if (toggle) host._setToggleState(param, !!value);
      const target = knob ?? select ?? toggle?.el;
      if (target) {
        target.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param, value } }));
      } else {
        host._instrument[param] = value;
      }
    }
    host._instrument._rebake?.();
    host._instrument._markDirty?.();
    host._syncExtraControls();
    if (values[MODS]) host._applyPresetMods?.(values[MODS]);
  }

  attachSectionRandomizers(root) {
    const schema = this._host._instrument?.constructor.PARAMS;
    if (!schema) return;
    const randomizable = new Set(schema.filter((d) => d.rand !== false).map((d) => d.param));
    for (const section of root.querySelectorAll(".wam-section:not([data-fx-section]):not([data-ctrl-bar]):not(.wam-preset-section)")) {
      const params = [
        ...Object.entries(this._host._sliders).filter(([, el]) => section.contains(el)).map(([p]) => p),
        ...Object.entries(this._host._selects).filter(([, { el }]) => section.contains(el)).map(([p]) => p),
        ...Object.entries(this._host._toggles).filter(([, { el }]) => section.contains(el)).map(([p]) => p),
      ].filter((p) => randomizable.has(p));
      if (!params.length) continue;
      const title = section.querySelector(".wam-title");
      if (!title || title.querySelector(".wam-section-rand-btn")) continue;
      let textEl = title.querySelector(".wam-title-text");
      if (!textEl) {
        const labelText = title.textContent.trim();
        title.textContent = "";
        textEl = document.createElement("span");
        textEl.className = "wam-title-text";
        textEl.textContent = labelText;
        title.appendChild(textEl);
      }
      const sectionLabel = textEl.textContent.trim();
      const btn = document.createElement("button");
      btn.className = "wam-section-rand-btn";
      btn.type = "button";
      setIcon(btn, "dice-5");
      btn.title = `Randomize ${sectionLabel} controls`;
      btn.setAttribute("aria-label", `Randomize ${sectionLabel}`);
      btn.dataset.sectionRand = sectionLabel;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.randomizeSection(params, sectionLabel);
      });
      title.classList.add("wam-title-row");
      title.appendChild(btn);
    }
  }

  randomizeSection(params, sectionLabel = null) {
    if (!this.hasSchema || !params?.length) return;
    const only = new Set(params);
    const label = sectionLabel ? `Randomize ${sectionLabel}` : "Randomize section";
    const display = sectionLabel ? `Rand ${sectionLabel}` : "Rand Section";
    this._changeSound((schema, current, opts) => randomizeValues(schema, current, { ...opts, only }), {
      label,
      display,
    });
    this.audition({ onlyIfRunning: true });
  }

  _changeSound(compute, { label = "Randomize", display = "Rand Sound" } = {}) {
    const host = this._host;
    const Cls = host._instrument.constructor;
    const before = this._snapshot();
    this.history.record(before);
    const opts = { constrain: Cls.constrain?.bind(Cls) };
    const next = compute(Cls.PARAMS, before, opts);
    this._applyParamValues(next);
    this._updateHistoryButtons();
    const track = host.trackTitle;
    recordAction({
      label: track ? `${track} · ${label}` : label,
      display,
      beforeDisplay: "previous",
      valid: () => host.isConnected,
      undo: () => {
        this._applyParamValues(before);
        this._updateHistoryButtons();
        host._emitChange();
      },
      redo: () => {
        this._applyParamValues(next);
        this._updateHistoryButtons();
        host._emitChange();
      },
    });
    host._emitChange();
  }

  mutate(amount = MUTATE_AMOUNTS.medium) {
    if (!this.hasSchema) return;
    this._changeSound((params, current, opts) => mutateValues(params, current, amount, opts), {
      label: "Mutate",
      display: "≈ Sound",
    });
  }

  undo() {
    if (!this.hasSchema) return;
    const prev = this.history.undo(this._snapshot());
    if (prev) this._applyParamValues(prev);
    this._updateHistoryButtons();
    if (prev) this._host._emitChange();
  }

  redo() {
    if (!this.hasSchema) return;
    const next = this.history.redo(this._snapshot());
    if (next) this._applyParamValues(next);
    this._updateHistoryButtons();
    if (next) this._host._emitChange();
  }

  randomize() {
    if (this.hasSchema) {
      this._changeSound((params, current, opts) => randomizeValues(params, current, opts), {
        label: "Randomize",
        display: "Rand Sound",
      });
      return;
    }
    const host = this._host;
    for (const def of host.constructor.SLIDER_DEFS || []) {
      if (def.param === "volume" || def.param === "chance") continue;
      const min = parseFloat(def.min);
      const max = parseFloat(def.max);
      const step = parseFloat(def.step) || 0.01;
      let val = scaleFromNormalized(Math.random(), min, max, def.scale);
      val = Math.min(max, Math.max(min, Math.round(val / step) * step));
      host._instrument[def.param] = val;
    }
    for (const [param, { el, parse }] of Object.entries(host._selects)) {
      const opts = [...el.options].filter((o) => !o.disabled);
      if (opts.length > 0) {
        const pick = opts[Math.floor(Math.random() * opts.length)];
        el.value = pick.value;
        host._instrument[param] = parse ? parse(pick.value) : pick.value;
      }
    }
    host._instrument._rebake?.();
    host._instrument._markDirty?.();
    this.syncSliders();
    host._syncExtraControls();
  }
}
