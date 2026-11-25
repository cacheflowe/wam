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
import { createCtrl } from "../controls-factory.js";
import { isNumeric, optionLabel } from "../../global/param-schema.js";

export class ParamControls {
  /** The instrument's schema entry for a param, or null. */
  _schemaParam(name) {
    return this._instrument?.constructor?.PARAMS?.find((d) => d.param === name) ?? null;
  }

  /** Build the control for a non-numeric schema param (enum → select, bool → toggle). */
  _makeParamControl(def) {
    if (isNumeric(def)) throw new Error(`[WAM] _makeParamControl: "${def.param}" is numeric — use mkSlider`);
    return def.type === "bool" ? this._makeParamToggle(def) : this._makeParamSelect(def);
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
