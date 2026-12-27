/**
 * PresetCurator — inline workbench inside PresetPanel for rapid preset creation,
 * batch candidate generation ("Gen 8" / "Breed 8"), 1-click tag pills, modal-free
 * save/update, and 1-click preset tossing with undo/restore.
 */
import { MUTATE_AMOUNTS, captureValues, mutateValues, randomizeValues } from "../../global/sound-design.js";
import {
  canWritePresets,
  deletePresetFromRepo,
  presetMods,
  presetTags,
  removePreset,
  savePresetToRepo,
  upsertPreset,
} from "../../global/presets.js";
import { setIcon, setLabel } from "../icons.js";

const COMMON_TAGS = [
  "bass", "lead", "pad", "pluck", "keys", "acid", "drum",
  "perc", "sub", "fx", "warm", "bright", "dark", "gritty",
];

const ADJECTIVES = [
  "Velvet", "Chrome", "Neon", "Dusty", "Glass", "Shadow", "Solar", "Iron",
  "Liquid", "Crisp", "Hollow", "Hyper", "Midnight", "Amber", "Static", "Deep",
];

const NOUNS_BY_TAG = {
  bass: ["Sub", "Reese", "Growl", "Bass", "Weight"],
  lead: ["Lead", "Wire", "Laser", "Hook", "Blade"],
  pad: ["Cloud", "Pad", "Wash", "Haze", "Drift"],
  pluck: ["Pluck", "Pin", "Drop", "Mallet", "Snap"],
  keys: ["Keys", "Tine", "Organ", "Chord", "Bell"],
  acid: ["303", "Squelch", "Acid", "Line", "Reso"],
  drum: ["Punch", "Thump", "Hit", "Slam", " Crack"],
  perc: ["Tick", "Rim", "Wood", "Clang", "Tap"],
  fx: ["Sweep", "Zapper", "Riser", "Glitch", "Blip"],
};

export class PresetCurator {
  /**
   * @param {import("./preset-panel.js").PresetPanel} panel
   */
  constructor(panel) {
    this._panel = panel;
    this.el = null;
    this.candidates = []; // [{ values, visited }]
    this.activeCandidate = -1;
    this.selectedTags = new Set();
    this.trash = []; // [{ name, tags, params, repo }]

    this._candRow = null;
    this._nameInput = null;
    this._tagWrap = null;
    this._customTagInput = null;
    this._restoreBtn = null;
    this._statusEl = null;
  }

  get _host() {
    return this._panel._host;
  }

  get _instrument() {
    return this._host?._instrument ?? null;
  }

  mount({ alwaysOpen = false } = {}) {
    const root = document.createElement("div");
    root.className = "wam-curate-panel";
    root.hidden = !alwaysOpen;
    this.el = root;

    // ---- Row 1: Candidate Generator ("Gen 8" / "Breed 8" + pills 1..8) ----
    if (this._panel.hasSchema) {
      const genBar = document.createElement("div");
      genBar.className = "wam-curate-row";

      const genBtn = this._mkBtn("icon:dice-5 Gen 8", "Generate 8 fresh random patches", () => {
        this.generateCandidates("random", 8);
      });
      const breedBtn = this._mkBtn("icon:waves Breed 8", "Generate 8 mutations around the current sound", () => {
        this.generateCandidates("mutate", 8);
      });
      const stepPrev = this._mkBtn("icon:chevron-left", "Previous candidate", () => this.stepCandidate(-1));
      const stepNext = this._mkBtn("icon:chevron-right", "Next candidate", () => this.stepCandidate(1));

      this._candRow = document.createElement("div");
      this._candRow.className = "wam-curate-cands";

      genBar.append(genBtn, breedBtn, stepPrev, this._candRow, stepNext);
      root.appendChild(genBar);
    }

    // ---- Row 2: Name + Auto-name + Save + Toss + Restore ----
    const saveBar = document.createElement("div");
    saveBar.className = "wam-curate-row";

    this._nameInput = document.createElement("input");
    this._nameInput.type = "text";
    this._nameInput.className = "wam-curate-input";
    this._nameInput.placeholder = "Preset name…";
    this._nameInput.maxLength = 80;
    this._nameInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        this.quickSave();
      }
    });

    const autoNameBtn = this._mkBtn("icon:sparkles Name", "Suggest a fresh preset name", () => {
      this._nameInput.value = this.suggestName();
      this._nameInput.focus();
    });

    const saveBtn = this._mkBtn("icon:save Save", "Save or update preset directly (no popup dialogs)", () => {
      this.quickSave();
    });
    saveBtn.classList.add("wam-curate-primary");

    const tossBtn = this._mkBtn("icon:x Toss", "Discard selected preset immediately and advance to next (undoable)", () => {
      this.tossSelectedPreset();
    });
    tossBtn.classList.add("wam-curate-danger");

    this._restoreBtn = this._mkBtn("icon:undo-2 Restore", "Restore most recently tossed preset", () => {
      this.restoreLastTossed();
    });
    this._restoreBtn.disabled = true;

    this._statusEl = document.createElement("span");
    this._statusEl.className = "wam-curate-status";

    saveBar.append(this._nameInput, autoNameBtn, saveBtn, tossBtn, this._restoreBtn, this._statusEl);
    root.appendChild(saveBar);

    // ---- Row 3: Quick Tag Pills + custom tag input ----
    const tagBar = document.createElement("div");
    tagBar.className = "wam-curate-row wam-curate-tags-row";

    this._tagWrap = document.createElement("div");
    this._tagWrap.className = "wam-curate-tags";

    this._customTagInput = document.createElement("input");
    this._customTagInput.type = "text";
    this._customTagInput.className = "wam-curate-tag-input";
    this._customTagInput.placeholder = "+tag";
    this._customTagInput.maxLength = 24;
    this._customTagInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" || e.key === ",") {
        e.preventDefault();
        const raw = this._customTagInput.value.replace(/,/g, "").trim().toLowerCase();
        if (raw) {
          this.selectedTags.add(raw);
          this._customTagInput.value = "";
          this._renderTagPills();
        }
      }
    });

    tagBar.append(this._tagWrap, this._customTagInput);
    root.appendChild(tagBar);

    this.syncFromSelectedPreset();
    return root;
  }

  toggle(force) {
    if (!this.el) return false;
    const open = typeof force === "boolean" ? force : this.el.hidden;
    this.el.hidden = !open;
    if (open) this.syncFromSelectedPreset();
    return open;
  }

  _mkBtn(label, title, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wam-action-btn wam-curate-btn";
    setLabel(b, label);
    b.title = title;
    b.addEventListener("click", onClick);
    return b;
  }

  _setStatus(msg, isError = false) {
    if (!this._statusEl) return;
    this._statusEl.textContent = msg;
    this._statusEl.toggleAttribute("data-error", isError);
  }

  _allKnownTags() {
    const set = new Set(COMMON_TAGS);
    const data = this._instrument?.constructor?.PRESET_DATA;
    for (const p of data?.presets ?? []) {
      for (const t of p.tags ?? []) set.add(t.toLowerCase());
    }
    for (const t of this.selectedTags) set.add(t.toLowerCase());
    return [...set];
  }

  _renderTagPills() {
    if (!this._tagWrap) return;
    this._tagWrap.replaceChildren();
    for (const tag of this._allKnownTags()) {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "wam-curate-tag";
      pill.textContent = tag;
      pill.toggleAttribute("data-active", this.selectedTags.has(tag));
      pill.addEventListener("click", () => {
        if (this.selectedTags.has(tag)) this.selectedTags.delete(tag);
        else this.selectedTags.add(tag);
        pill.toggleAttribute("data-active", this.selectedTags.has(tag));
      });
      this._tagWrap.appendChild(pill);
    }
  }

  /** Sync name input and tag pills when user selects an existing preset. */
  syncFromSelectedPreset() {
    const inst = this._instrument;
    if (!inst) return;
    const name = this._panel.select?.value ?? "";
    if (this._nameInput) this._nameInput.value = name;
    const tags = presetTags(inst.constructor.PRESET_DATA, name);
    this.selectedTags = new Set(tags.map((t) => t.toLowerCase()));
    this._renderTagPills();
  }

  /** Generate a collision-free suggested preset name. */
  suggestName() {
    const Cls = this._instrument?.constructor;
    const existing = new Set([
      ...Object.keys(Cls?.PRESETS ?? {}),
      ...Object.keys(this._panel.loadUserPresets()),
    ]);
    const firstTag = [...this.selectedTags][0];
    const nouns = NOUNS_BY_TAG[firstTag] ?? ["Patch", "Tone", "Sound", "Voice", "Wave"];
    for (let attempt = 0; attempt < 24; attempt++) {
      const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
      const noun = nouns[Math.floor(Math.random() * nouns.length)].trim();
      const candidate = `${adj} ${noun}`;
      if (!existing.has(candidate)) return candidate;
    }
    return `Patch ${existing.size + 1}`;
  }

  /**
   * Generate `count` candidate patches ("random" or "mutate" around current sound)
   * and select candidate 0 immediately.
   */
  generateCandidates(mode = "random", count = 8) {
    if (!this._panel.hasSchema || !this._instrument) return [];
    const Cls = this._instrument.constructor;
    const seed = captureValues(this._instrument);
    const opts = { constrain: Cls.constrain?.bind(Cls) };
    const amt = parseFloat(this._panel.mutateAmountSelect?.value) || MUTATE_AMOUNTS.medium;

    this.candidates = Array.from({ length: count }, () => ({
      values:
        mode === "mutate"
          ? mutateValues(Cls.PARAMS, seed, amt, opts)
          : randomizeValues(Cls.PARAMS, seed, opts),
      visited: false,
    }));

    this.selectCandidate(0);
    // Pre-fill a fresh name if the input currently holds an existing built-in name so
    // clicking Save doesn't overwrite a factory preset unless intended.
    if (this._nameInput && Cls.PRESETS?.[this._nameInput.value.trim()]) {
      this._nameInput.value = this.suggestName();
    }
    this._setStatus(`${mode === "mutate" ? "Bred" : "Generated"} ${count} candidates`);
    return this.candidates;
  }

  selectCandidate(index) {
    if (index < 0 || index >= this.candidates.length) return false;
    this.activeCandidate = index;
    const cand = this.candidates[index];
    cand.visited = true;
    this._panel.recordSound();
    this._panel._applyParamValues(cand.values);
    this._panel._updateHistoryButtons();
    this._host._emitChange();
    this._renderCandidatePills();
    this._panel.audition({ onlyIfRunning: true });
    return true;
  }

  stepCandidate(dir = 1) {
    const n = this.candidates.length;
    if (!n) return false;
    const cur = this.activeCandidate >= 0 ? this.activeCandidate : 0;
    return this.selectCandidate((cur + dir + n) % n);
  }

  _renderCandidatePills() {
    if (!this._candRow) return;
    this._candRow.replaceChildren();
    this.candidates.forEach((cand, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wam-curate-cand";
      btn.textContent = String(idx + 1);
      btn.title = `Audition candidate ${idx + 1}`;
      btn.toggleAttribute("data-active", idx === this.activeCandidate);
      btn.toggleAttribute("data-visited", !!cand.visited);
      btn.addEventListener("click", () => this.selectCandidate(idx));
      this._candRow.appendChild(btn);
    });
  }

  /** Save or update preset using inline name + tag pills (zero browser popups). */
  async quickSave({ writeRepo = canWritePresets() } = {}) {
    const inst = this._instrument;
    if (!inst) return false;
    const Cls = inst.constructor;
    let name = this._nameInput?.value.trim() || "";
    if (!name) {
      name = this.suggestName();
      if (this._nameInput) this._nameInput.value = name;
    }
    const tags = [...this.selectedTags];
    const params = this._panel.captureSoundPreset();
    const mods = this._host.capturePresetMods?.() ?? [];

    if (writeRepo && Cls.PRESET_DATA) {
      const existed = !!Cls.PRESETS?.[name];
      try {
        await savePresetToRepo(Cls.PRESET_DATA.instrument, { name, tags, params, mods });
        upsertPreset(Cls, { name, tags, params, mods });
        this._panel.refreshOptions();
        if (this._panel.select) this._panel.select.value = name;
        this._renderTagPills();
        this._setStatus(`${existed ? "Updated" : "Saved"} "${name}"`);
        this.onChange?.();
        return true;
      } catch (err) {
        this._setStatus(`Save failed: ${err.message}`, true);
        return false;
      }
    }

    const userPresets = this._panel.loadUserPresets();
    if (mods.length) params.mods = mods;
    userPresets[name] = params;
    this._panel.saveUserPresets(userPresets);
    this._panel.refreshUserOptions();
    if (this._panel.select) this._panel.select.value = name;
    this._setStatus(`Saved local "${name}"`);
    this.onChange?.();
    return true;
  }

  /**
   * 1-click discard of the selected preset, advancing immediately to the next
   * preset and pushing the deleted entry onto `this.trash` for undo.
   */
  async tossSelectedPreset({ writeRepo = canWritePresets() } = {}) {
    const select = this._panel.select;
    const inst = this._instrument;
    const name = select?.value;
    if (!name || !inst) return false;

    const Cls = inst.constructor;
    const userPresets = this._panel.loadUserPresets();
    const opts = [...select.options].filter((o) => !o.disabled);
    const curIdx = opts.findIndex((o) => o.value === name);
    const nextName = opts.length > 1 ? opts[(curIdx + 1) % opts.length].value : null;

    if (userPresets[name]) {
      const params = userPresets[name];
      delete userPresets[name];
      this._panel.saveUserPresets(userPresets);
      this.trash.push({ name, tags: [], params, repo: false });
      this._updateRestoreButton();
      this._panel.refreshUserOptions();
      this._selectNextAfterToss(nextName);
      this._setStatus(`Tossed "${name}"`);
      this.onChange?.();
      return true;
    }

    if (!writeRepo || !Cls.PRESET_DATA) {
      this._setStatus("Built-in toss requires Vite dev server", true);
      return false;
    }
    if (Object.keys(Cls.PRESETS ?? {}).length <= 1) {
      this._setStatus("Cannot toss the last remaining preset", true);
      return false;
    }

    const tags = [...presetTags(Cls.PRESET_DATA, name)];
    const mods = presetMods(Cls.PRESET_DATA, name);
    const params = { ...(Cls.PRESETS[name] ?? this._panel.captureSoundPreset()) };

    try {
      await deletePresetFromRepo(Cls.PRESET_DATA.instrument, name);
      removePreset(Cls, name);
      this.trash.push({ name, tags, params, mods, repo: true });
      this._updateRestoreButton();
      this._panel.refreshOptions();
      this._selectNextAfterToss(nextName);
      this._setStatus(`Tossed "${name}"`);
      this.onChange?.();
      return true;
    } catch (err) {
      this._setStatus(`Toss failed: ${err.message}`, true);
      return false;
    }
  }

  _selectNextAfterToss(nextName) {
    const select = this._panel.select;
    if (!select) return;
    const opts = [...select.options].filter((o) => !o.disabled);
    if (!opts.length) return;
    const target = opts.some((o) => o.value === nextName) ? nextName : opts[0].value;
    select.value = target;
    select.dispatchEvent(new Event("change"));
    this._panel.audition({ onlyIfRunning: true });
  }

  /** Undo the most recent `tossSelectedPreset()` action. */
  async restoreLastTossed({ writeRepo = canWritePresets() } = {}) {
    const item = this.trash.pop();
    this._updateRestoreButton();
    if (!item || !this._instrument) return false;
    const Cls = this._instrument.constructor;

    if (item.repo && writeRepo && Cls.PRESET_DATA) {
      try {
        await savePresetToRepo(Cls.PRESET_DATA.instrument, {
          name: item.name,
          tags: item.tags,
          params: item.params,
          mods: item.mods,
        });
        upsertPreset(Cls, { name: item.name, tags: item.tags, params: item.params, mods: item.mods });
        this._panel.refreshOptions();
        if (this._panel.select) {
          this._panel.select.value = item.name;
          this._panel.select.dispatchEvent(new Event("change"));
        }
        this._setStatus(`Restored "${item.name}"`);
        this.onChange?.();
        return true;
      } catch (err) {
        this.trash.push(item);
        this._updateRestoreButton();
        this._setStatus(`Restore failed: ${err.message}`, true);
        return false;
      }
    }

    const userPresets = this._panel.loadUserPresets();
    userPresets[item.name] = item.params;
    this._panel.saveUserPresets(userPresets);
    this._panel.refreshUserOptions();
    if (this._panel.select) {
      this._panel.select.value = item.name;
      this._panel.select.dispatchEvent(new Event("change"));
    }
    this._setStatus(`Restored "${item.name}"`);
    this.onChange?.();
    return true;
  }

  _updateRestoreButton() {
    if (!this._restoreBtn) return;
    this._restoreBtn.disabled = this.trash.length === 0;
    setIcon(this._restoreBtn, "undo-2", this.trash.length > 0 ? `Restore (${this.trash.length})` : "Restore");
  }
}
