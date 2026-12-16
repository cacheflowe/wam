import WebAudioSlider from "./slider.js";

/**
 * `<wam-bpm>` — BPM-configured specialization of `<wam-slider>` (`param="bpm"`,
 * `label="BPM"`, `40..200`, `step="1"`, default `128`).
 */
export default class WebAudioBpm extends WebAudioSlider {
  get _defaultParam() {
    return "bpm";
  }
  get _defaultLabel() {
    return "BPM";
  }
  get _defaultMin() {
    return 40;
  }
  get _defaultMax() {
    return 200;
  }
  get _defaultStep() {
    return 1;
  }
  get _defaultValue() {
    return 128;
  }
}

if (!customElements.get("wam-bpm")) {
  customElements.define("wam-bpm", WebAudioBpm);
}
