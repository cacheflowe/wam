/**
 * Sound design facade on WebAudioControlsBase.prototype — delegates to
 * `this._presetPanel` (PresetPanel in ./preset-panel.js).
 */
import { MUTATE_AMOUNTS } from "../../global/sound-design.js";

export class SoundDesignControls {
  get _paramSchema() {
    return this._instrument?.constructor.PARAMS ?? null;
  }
  get _soundHistory() {
    return this._presetPanel.history;
  }
  get hasSoundSchema() {
    return this._presetPanel.hasSchema;
  }
  get canUndoSound() {
    return this._presetPanel.canUndo;
  }
  get canRedoSound() {
    return this._presetPanel.canRedo;
  }
  _recordSound() {
    return this._presetPanel.recordSound();
  }
  _attachSectionRandomizers(root) {
    return this._presetPanel.attachSectionRandomizers(root);
  }
  randomizeSection(params, label) {
    return this._presetPanel.randomizeSection(params, label);
  }
  mutate(amount = MUTATE_AMOUNTS.medium) {
    return this._presetPanel.mutate(amount);
  }
  undoSound() {
    return this._presetPanel.undo();
  }
  redoSound() {
    return this._presetPanel.redo();
  }
  randomizeSound() {
    return this._presetPanel.randomize();
  }
  _randomizeAllParams() {
    return this._presetPanel.randomize();
  }
}
