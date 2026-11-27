/**
 * Sequencer UI facade on WebAudioControlsBase.prototype — delegates to
 * `this._seqPanel` (SequencerPanel in ./sequencer-panel.js) so subclasses and
 * tests keep their existing hooks while the panel itself stays an independent,
 * composable object.
 */
export class SequencerUI {
  get sequencer() {
    return this._seqPanel.seq;
  }
  get _seq() {
    return this._seqPanel.seq;
  }
  set _seq(v) {
    this._seqPanel.seq = v;
  }
  get _patterns() {
    return this._seqPanel.patterns;
  }
  set _patterns(v) {
    this._seqPanel.patterns = v;
  }
  get _chain() {
    return this._seqPanel.chain;
  }
  set _chain(v) {
    this._seqPanel.chain = v;
  }
  get _playingPattern() {
    return this._seqPanel.playingPattern;
  }
  get _seqRandBtn() {
    return this._seqPanel.randBtn;
  }
  _createSequencer(expanded, color, onRandomize = null) {
    return this._seqPanel.mount(expanded, color, this._seqInitOptions(color) || {}, onRandomize);
  }
  _buildSequencerSection(opts = {}) {
    return this._seqPanel.buildSection(this._seqControls, opts);
  }
  _selectPattern(name) {
    return this._seqPanel.selectPattern(name);
  }
  _syncPatternEdit() {
    return this._seqPanel.syncPatternEdit();
  }
  _refreshMiniStrip(name) {
    return this._seqPanel.refreshMiniStrip(name);
  }
  _refreshAllMiniStrips() {
    return this._seqPanel.refreshAllMiniStrips();
  }
  _setMiniStripPlayhead(name, index) {
    return this._seqPanel.setPlayhead(name, index);
  }
  _clearMiniStripPlayhead() {
    return this._seqPanel.clearPlayhead();
  }
  _updateChainBar(color) {
    return this._seqPanel.updateChainBar(color);
  }
  _updateTabPlayingIndicators() {
    return this._seqPanel.updateTabPlayingIndicators();
  }
  /** Override to return step-seq init options. Return null to skip sequencer creation. */
  _seqInitOptions(_color) {
    return null;
  }
  set showSequencer(v) {
    this.toggleAttribute("data-no-sequencer", !v);
  }
}
