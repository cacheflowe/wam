let _controlsCSSInjected = false;

/**
 * Inject shared CSS for `<wam-*-controls>` components.
 * Call from any controls component's bind() — only injects once.
 */
export function injectControlsCSS() {
  if (_controlsCSSInjected) return;
  _controlsCSSInjected = true;
  const s = document.createElement("style");
  s.textContent = /* css */ `
    .wam-panel {
      display: block;
      background: #141414;
      border: 1px solid #222;
      border-radius: 6px;
      font-family: monospace;
      -webkit-user-select: none;
      user-select: none;
    }
    /* ---- Transport strip groups ---- */
    .wam-strip-bpm-group {
      display: flex;
      align-items: center;
      flex: 2 1 120px;
      min-width: 100px;
    }
    .wam-strip-scale-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 0 0 auto;
    }
    .wam-strip-scale-group .wam-select { max-width: 90px; }
    /* ---- Nav group label ---- */
    .wam-title {
      font-size: 0.7em;
      color: var(--slider-accent, #555);
      text-transform: uppercase;
      letter-spacing: 0.1em;
      padding: 10px 14px 0;
    }
    .wam-controls {
      display: flex;
      flex-direction: column;
      gap: 0;
      padding: 6px 14px 10px;
    }

    /* ---- Combined Ctrl+FX row ---- */
    .wam-section-top {
      padding: 4px 0;
    }
    .wam-section-top > .wam-controls {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: 8px;
      padding: 6px 14px 10px;
    }
    /* FX sections get a slightly darker background to differentiate from Ctrl */
    .wam-controls .wam-section[data-fx-section] {
      background: rgba(15, 20, 35, 0.3);
      border-color: #2a2a3a;
    }
    /* Ctrl and FX toggle independently within the same flowing grid, keyed
       off the data-fx-section marker FX sections already carry. Descendant
       (not child) combinator — <wam-fx-unit> sits between .wam-controls and
       its .wam-section children via display:contents, which doesn't change
       the DOM tree that selectors match against. */
    .wam-section-top[data-hide-ctrl] .wam-controls .wam-section:not([data-fx-section]) {
      display: none;
    }
    .wam-section-top[data-hide-fx] .wam-controls .wam-section[data-fx-section] {
      display: none;
    }
    .wam-section {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px;
      border: 1px solid #2a2a2a;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.02);
    }
    .wam-section .wam-title { padding: 0; }
    .wam-title-lockable { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
    .wam-lock-btn {
      all: unset;
      cursor: pointer;
      font-size: 0.7rem;
      line-height: 1;
      opacity: 0.3;
      filter: grayscale(1);
      transition: opacity 0.15s;
    }
    .wam-lock-btn:hover { opacity: 0.8; }
    .wam-lock-btn[data-locked] { opacity: 1; filter: none; }
    .wam-section[data-locked] { border-style: dashed; }
    .wam-section-controls {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(56px, 1fr));
      align-items: start;
      gap: 8px 6px;
    }
    .wam-wave-row {
      display: flex;
      gap: 6px;
      width: 100%;
    }
    /* ---- Shared control foundation ---- */
    /* All interactive controls share the same height, font, and box model.
       <input> elements need the element+class selector (input.wam-num-input) to reach
       specificity (0,1,1) — matching PicoCSS's input:not(...) rules — and win by
       source order since this style tag is injected after PicoCSS loads. */
    .wam-select,
    input.wam-num-input,
    .wam-wave-btn,
    .wam-toggle-btn,
    .wam-mute-btn,
    .wam-solo-btn,
    .wam-action-btn,
    .wam-jam-btn,
    .wam-play-btn {
      font-family: monospace;
      font-size: 0.8em;
      height: 22px;
      min-height: 22px;
      line-height: 1;
      box-sizing: border-box;
      border-radius: 3px;
      cursor: pointer;
    }
    /* ---- Passive inputs (select, number, wave) ---- */
    .wam-select,
    input.wam-num-input,
    .wam-wave-btn {
      background: #1a1a1a;
      color: #888;
      border: 1px solid #333;
    }
    .wam-select { 
      padding: 0 5px; 
      min-width:100px; 
      max-width: 160px; 
    }
    input.wam-num-input {
      padding: 0 5px;
      width: 52px;
      -moz-appearance: textfield;
    }
    input.wam-num-input::-webkit-inner-spin-button,
    input.wam-num-input::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
    .wam-wave-btn { padding: 0 10px; }
    .wam-wave-btn.wam-wave-active {
      color: var(--slider-accent, #0f0);
      border-color: var(--slider-accent, #0f0);
    }
    /* ---- Neutral toggle buttons (Ctrl / Seq / FX / Mute / Solo) ---- */
    .wam-toggle-btn,
    .wam-mute-btn,
    .wam-solo-btn {
      padding: 0 10px;
      background: transparent;
      color: #555;
      border: 1px solid #333;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .wam-toggle-btn[data-active] {
      background: color-mix(in srgb, var(--slider-accent, #0f0) 15%, transparent);
      color: var(--slider-accent, #0f0);
      border-color: var(--slider-accent, #0f0);
    }
    .wam-toggle-btn:hover { color: #888; border-color: #555; }
    .wam-toggle-btn[data-active]:hover {
      background: color-mix(in srgb, var(--slider-accent, #0f0) 25%, transparent);
    }
    .wam-mute-btn.wam-muted { background: #a00; color: #fff; border-color: #a00; }
    .wam-solo-btn.wam-soloed { background: #c90; color: #fff; border-color: #c90; }
    /* ---- Accent buttons (action, jam, play) ---- */
    .wam-action-btn,
    .wam-jam-btn,
    .wam-play-btn {
      background: color-mix(in srgb, var(--slider-accent, #0f0) 10%, #111);
      color: var(--slider-accent, #0f0);
      border: 1px solid var(--slider-accent, #0f0);
      white-space: nowrap;
    }
    .wam-action-btn { padding: 0 12px; }
    .wam-jam-btn    { padding: 0 10px; text-transform: uppercase; letter-spacing: 0.05em;
      /* Touch: no double-tap zoom delay, no text selection / callout on hold-to-learn. */
      touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .wam-play-btn   { padding: 0 14px; letter-spacing: 0.04em; }
    .wam-action-btn:hover,
    .wam-jam-btn:hover,
    .wam-play-btn:hover { background: var(--slider-accent, #0f0); color: #000; }
    .wam-jam-btn.wam-jam-learning {
      background: var(--slider-accent, #0f0);
      color: #000;
      animation: wam-jam-pulse 0.6s ease-in-out infinite alternate;
    }
    @keyframes wam-jam-pulse {
      from { opacity: 1; }
      to   { opacity: 0.5; }
    }
    .wam-play-btn.wam-playing {
      background: color-mix(in srgb, var(--slider-accent, #0f0) 20%, #111);
    }
    /* ---- Record button ---- */
    .wam-rec-btn {
      font-family: monospace;
      font-size: 0.8em;
      height: 22px;
      min-height: 22px;
      line-height: 1;
      box-sizing: border-box;
      border-radius: 3px;
      cursor: pointer;
      padding: 0 10px;
      background: color-mix(in srgb, #c00 10%, #111);
      color: #c00;
      border: 1px solid #c00;
      white-space: nowrap;
    }
    .wam-rec-btn:hover { background: #c00; color: #fff; }
    .wam-rec-btn.wam-recording {
      background: #c00;
      color: #fff;
      animation: wam-rec-pulse 1s ease-in-out infinite;
    }
    @keyframes wam-rec-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.6; }
    }
    .wam-rec-timer {
      font-family: monospace;
      font-size: 0.75em;
      color: #c00;
      min-width: 2.5em;
    }
    .wam-rec-video-btn:not(.wam-recording) {
      background: color-mix(in srgb, #c80 10%, #111);
      color: #c80;
      border-color: #c80;
    }
    .wam-rec-video-btn:not(.wam-recording):hover { background: #c80; color: #000; }
    .wam-rec-loop-select {
      width: 100px;
      min-width: 100px;
      padding: 0 2px;
      text-align: center;
    }
    /* ---- Labeled control wrapper ---- */
    .wam-ctrl {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      grid-column: span 2;
    }
    .wam-ctrl-wide { grid-column: span 4; }
    .wam-ctrl label {
      font-size: 0.7em;
      color: #555;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .wam-ctrl > :nth-child(2) {
      margin-bottom: var(--pico-spacing);
    }
    /* ---- Action row ---- */
    .wam-action-row {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-top: 1px solid #1e1e1e;
    }
    /* ---- Section visibility ---- */
    [data-hidden] { display: none !important; }
    .wam-section-seq { border-top: 1px solid #1d1d1d; }
    .wam-section-top[data-hidden] + .wam-section-seq { border-top: none; }
    .wam-section-top[data-hidden] + .wam-section-seq { border-top: none; }
    /* ---- Channel strip ---- */
    .wam-channel-strip {
      display: flex;
      align-items: center;
      gap: 6px 10px;
      flex-wrap: wrap;
      padding: 6px 12px;
      border-bottom: 1px solid #1d1d1d;
      border-radius: 5px 5px 0 0;
      overflow: visible;
      /* Sticky so the name/mute/solo/collapse row stays reachable while
         scrolling through a tall expanded panel — most useful on mobile. */
      position: sticky;
      top: 0;
      z-index: 10;
      background: #141414;
    }
    .wam-strip-name-group {
      display: flex;
      align-items: center;
      gap: 5px;
      flex: 0 1 160px;
      min-width: 80px;
      overflow: hidden;
    }
    .wam-strip-name {
      font-size: 1rem;
      color: var(--slider-accent, #0f0);
      text-transform: uppercase;
      letter-spacing: 0.1em;
      opacity: 0.75;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .wam-strip-chevron {
      font-size: 1.1rem;
      color: #555;
      transition: transform 0.15s ease;
      line-height: 1;
      flex-shrink: 0;
    }
    [data-collapsed] > .wam-channel-strip .wam-strip-chevron { transform: rotate(-90deg); }
    .wam-strip-viz-group {
      display: flex;
      align-items: center;
      gap: 5px;
      flex: 1 1 90px;
      max-width: 180px;
      min-width: 70px;
    }
    .wam-strip-viz-group wam-level-meter { flex-shrink: 0; }
    .wam-strip-viz-group wam-waveform {
      flex: 1;
      height: 30px;
      min-width: 40px;
      background: #080808;
      border-radius: 2px;
    }
    .wam-strip-jam-group {
      display: flex;
      align-items: center;
      gap: 4px;
      flex: 0 0 auto;
    }
    .wam-strip-jam-group:empty { display: none; }
    .wam-strip-mix-group {
      display: flex;
      align-items: flex-end;
      gap: 6px;
      flex: 2 1 180px;
      min-width: 140px;
    }
    .wam-strip-mix-group wam-knob             { flex: 0 0 auto; }
    .wam-strip-mix-group wam-knob[param="pan"] { flex: 0 0 auto; }
    .wam-strip-mute-solo-group {
      display: flex;
      gap: 6px;
      flex: 0 0 auto;
    }
    .wam-strip-nav-group {
      display: flex;
      align-items: flex-end;
      gap: 4px;
      flex: 0 0 auto;
      margin-left: auto;
    }
    .wam-strip-nav-group .wam-ctrl { min-width: auto; }
    .wam-strip-nav-group:empty { display: none; }
    @media (max-width: 520px) {
      .wam-strip-name-group { flex: 0 0 100%; overflow: visible; padding-bottom: 2px; }
      .wam-strip-nav-group  { margin-left: 0; }
      /* Stack mute/solo into a narrow column instead of a row, freeing
         horizontal space for the vol/pan knobs. */
      .wam-strip-mute-solo-group { flex-direction: column; gap: 2px; }
      .wam-strip-mute-solo-group .wam-ctrl label { display: none; }
      /* Waveform is a nice-to-have at this width — shrink it to reclaim space. */
      .wam-strip-viz-group { max-width: 90px; }
      .wam-strip-viz-group wam-waveform { height: 20px; }
    }
    /* ---- Expanded / collapsed ---- */
    /* Sections are hidden via data-hidden (setAllPanels). data-collapsed only
     drives the chevron rotation above — keeping the two concerns separate */
    [data-no-sequencer] wam-step-seq,
    [data-no-sequencer] .wam-action-row { display: none; }
    /* ---- PicoCSS tooltip overrides for slider label ---- */
    .wam-label-text[data-tooltip],
    .wam-ctrl label[data-tooltip],
    .wam-title[data-tooltip] {
      cursor: help;
      border-bottom: 0;
    }
    .wam-label-text[data-tooltip]::before,
    .wam-ctrl label[data-tooltip]::before,
    .wam-title[data-tooltip]::before {
      white-space: normal;
      overflow: visible;
      min-width: 130px;
      width: 130px;
      text-align: left;
      line-height: 1;
      font-family: monospace;
      font-size: 0.5rem;
    }
  `;
  document.head.appendChild(s);
}
