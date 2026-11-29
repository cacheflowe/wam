/**
 * Presets facade on WebAudioControlsBase.prototype — delegates to
 * `this._presetPanel` (PresetPanel in ./preset-panel.js).
 */
export class PresetControls {
  get _presetSelect() {
    return this._presetPanel.select;
  }
  get hasPresets() {
    return this._presetPanel.hasPresets;
  }
  _buildPresetSection(controls, instrument, options) {
    return this._presetPanel.mount(controls, instrument, options);
  }
  _refreshPresetOptions() {
    return this._presetPanel.refreshOptions();
  }
  stepPreset(dir = 1) {
    return this._presetPanel.stepPreset(dir);
  }
  applyPreset(name) {
    return this._presetPanel.applyPreset(name);
  }
  _syncSliders() {
    return this._presetPanel.syncSliders();
  }
}
