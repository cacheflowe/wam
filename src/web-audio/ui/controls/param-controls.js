/**
 * Schema-driven non-numeric controls: enum params → labeled <select>, bool
 * params → labeled On/Off toggle, both built from the instrument's
 * `static PARAMS` (global/param-schema.js).
 *
 * `mkSlider("filterType")` lands here for enum/bool params, so every param —
 * numeric or not — is placed the same way. The controls go through the
 * existing `_registerSelect` / `_registerToggle` plumbing, so presets,
 * randomize/mutate, restore and MIDI learn treat them like any registered control.
 *
 * Part of WebAudioControlsBase (ui/controls-base.js): installed onto its
 * prototype (see ./install.js).
 */
import { createCtrl, createSection } from "../controls-factory.js";
import { isNumeric, optionLabel } from "../../global/param-schema.js";
import { paramPosition } from "../input-learn.js";

export class ParamControls {
  // ---- Public track identity & hardware inspection API ----

  /** Built-in instrument type title (e.g. `"Sampler"`, `"Poly Synth"`). */
  get instrumentTitle() {
    return this._title ?? this._defaultTitle();
  }

  /** Optional user-assigned custom track name (`""` when unset). */
  get trackName() {
    return this._trackName ?? "";
  }

  set trackName(v) {
    this.setTrackName(v);
  }

  /** Set or clear custom track name (`""` resets to default instrument title). */
  setTrackName(v, { silent = false } = {}) {
    const clean = String(v ?? "").trim().slice(0, 40);
    if (clean === (this._trackName ?? "")) return clean;
    this._trackName = clean;
    this._setStripTrackName?.(clean);
    if (!silent) this._emitChange();
    return clean;
  }

  /** Instrument's static PARAMS schema, or null for unmigrated instruments. */
  get paramSchema() {
    return this._instrument?.constructor.PARAMS ?? null;
  }

  /** Map of param → control element (knobs/sliders + FX unit controls). */
  get learnRegistry() {
    return this._learnRegistry;
  }

  /** Manual MIDI/keyboard param bindings (copy). */
  get paramBindings() {
    return { ...this._paramBindings };
  }

  /** True if `param` has a manual binding. */
  hasManualBinding(param) {
    return !!this._paramBindings?.[param];
  }

  /** True if any manual binding targets `controlId` (e.g. a fader). */
  hasControlBinding(controlId, matchControl) {
    return Object.values(this._paramBindings ?? {}).some((b) => matchControl(b) === controlId);
  }

  /** True if `param` is backed by a registered `<select>` or discrete `<wam-slider>`. */
  hasChoiceParam(param) {
    return !!this._selects?.[param]?.el || !!this._sliders?.[param]?.values?.length;
  }

  /** Display label for a param (control attribute fallback). */
  paramLabel(param) {
    return this._learnRegistry?.[param]?.getAttribute?.("label") ?? param;
  }

  /** Normalized { value, display } for a param, or null. */
  paramDisplay(param) {
    return paramPosition(this, param);
  }

  /** Mappable FX knob definitions from the panel's FX unit. */
  get fxParamDefs() {
    return Object.entries(this._fxUnit?._learnRegistry ?? {}).map(([param, el]) => ({
      param,
      label: el.getAttribute("label") ?? param,
      group: "fx",
      type: "number",
      priority: 3,
    }));
  }

  /** Build a numeric `<wam-knob>` or `<wam-slider>` from a schema/slider def. */
  _makeNumericControl(def, instrument) {
    const tag = def.knob === false ? "wam-slider" : "wam-knob";
    const s = document.createElement(tag);
    s.setAttribute("param", def.param);
    s.setAttribute("label", def.label);
    s.setAttribute("min", def.min);
    s.setAttribute("max", def.max);
    s.setAttribute("step", def.step);
    if (def.scale) s.setAttribute("scale", def.scale);
    if (def.color) s.setAttribute("color", def.color);
    const tooltip = def.tooltip ?? (this.constructor.SLIDER_DEFS || []).find((d) => d.param === def.param)?.tooltip;
    if (tooltip) s.setAttribute("data-tooltip", tooltip);
    s.value = instrument[def.param];
    // Double-click / double-tap reset target, resolved at click time.
    (this._initialValues ??= {})[def.param] ??= instrument[def.param];
    s.resolveDefault = () => this._paramDefault(def.param);
    this._sliders[def.param] = s;
    this._wireInputLearn(s, def.param);
    return s;
  }

  /**
   * Knob reset value for an instrument param: the loaded preset's value (else
   * the built-in "Default" preset), else the value when the control was built
   * (part-level params like octave aren't in presets), else the schema's
   * legacyDefault. Volume resets to unity.
   */
  _paramDefault(param) {
    if (param === "volume") return 1;
    const preset = this._presetPanel?.presetValue?.(param);
    if (Number.isFinite(preset)) return preset;
    const initial = this._initialValues?.[param];
    if (Number.isFinite(initial)) return initial;
    const legacy = this._schemaParam(param)?.legacyDefault;
    return Number.isFinite(legacy) ? legacy : undefined;
  }
  /** The instrument's schema entry for a param, or null. */
  _schemaParam(name) {
    return this._instrument?.constructor?.PARAMS?.find((d) => d.param === name) ?? null;
  }

  /** Build the control for a non-numeric schema param (bool → toggle, control: "slider" → discrete slider, else select). */
  _makeParamControl(def) {
    if (isNumeric(def)) throw new Error(`[WAM] _makeParamControl: "${def.param}" is numeric — use mkSlider`);
    if (def.type === "bool") return this._makeParamToggle(def);
    if (def.control === "slider") return this._makeParamDiscreteSlider(def);
    return this._makeParamSelect(def);
  }

  /** Labeled discrete-value `<wam-slider>` for numeric choice params (`control: "slider"`). */
  _makeParamDiscreteSlider(def) {
    const wrap = createCtrl(def.label, def.tooltip ? { tooltip: def.tooltip } : {});
    const slider = document.createElement("wam-slider");
    slider.setAttribute("size", "md");
    slider.setAttribute("label", "");
    slider.setAttribute("param", def.param);
    slider.values = def.options;
    slider.valueLabels = def.options.map((_, i) => optionLabel(def, i));
    const current = this._instrument[def.param];
    slider.value = current;
    (this._initialValues ??= {})[def.param] ??= current;
    slider.resolveDefault = () => this._paramDefault(def.param);
    this._sliders[def.param] = slider;
    this._wireInputLearn(slider, def.param);
    wrap.appendChild(slider);
    return wrap;
  }

  /** Labeled <select> for an enum param. Numeric option values parse back to the exact option. */
  _makeParamSelect(def) {
    const wrap = createCtrl(def.label, def.tooltip ? { tooltip: def.tooltip } : {});
    const select = document.createElement("select");
    select.className = "wam-select";
    def.options.forEach((value, i) => {
      const opt = document.createElement("option");
      opt.value = String(value);
      opt.textContent = optionLabel(def, i);
      select.appendChild(opt);
    });
    select.value = String(this._instrument[def.param]);
    // Map the <select>'s string back to the option itself (keeps numbers like 1/3 exact).
    const parse = (raw) => def.options.find((o) => String(o) === String(raw)) ?? raw;
    this._registerSelect(def.param, select, { parse });
    wrap.appendChild(select);
    return wrap;
  }

  /** Labeled On/Off toggle for a bool param. */
  _makeParamToggle(def) {
    const wrap = createCtrl(def.label, def.tooltip ? { tooltip: def.tooltip } : {});
    const btn = document.createElement("button");
    btn.className = "wam-toggle-btn";
    this._registerToggle(def.param, btn, null, { labels: ["On", "Off"] });
    this._setToggleState(def.param, !!this._instrument[def.param]);
    wrap.appendChild(btn);
    return wrap;
  }

  /**
   * Show a registered toggle's state: its active class (or `data-active` when
   * registered without one) and, if it has them, its On/Off labels.
   */
  _setToggleState(param, on) {
    const t = this._toggles?.[param];
    if (!t) return;
    if (t.activeClass) t.el.classList.toggle(t.activeClass, !!on);
    else t.el.toggleAttribute("data-active", !!on);
    if (t.labels) t.el.textContent = on ? t.labels[0] : t.labels[1];
  }
}
