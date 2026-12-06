let _themeCSSInjected = false;

/**
 * Inject global `--wam-*` design tokens once per document.
 * Prepended inside `:where(:root)` (zero specificity) so any host app
 * stylesheet or `[data-wam-theme]` override wins cleanly without `!important`.
 * Preserves per-instrument `--slider-accent` / `--fx-accent` overrides.
 */
export function injectThemeCSS() {
  if (typeof document === "undefined") return;
  if (document.getElementById("wam-theme-tokens")) {
    _themeCSSInjected = true;
    return;
  }
  if (_themeCSSInjected && document.head?.querySelector("#wam-theme-tokens")) return;
  _themeCSSInjected = true;
  const s = document.createElement("style");
  s.id = "wam-theme-tokens";
  s.textContent = /* css */ `
    :where(:root) {
      /* Typography */
      --wam-font-mono: monospace;
      --wam-font-size-title: 0.7em;
      --wam-font-size-label: 0.62em;
      --wam-font-size-ctrl: 0.8em;
      --wam-font-size-val: 0.65em;
      --wam-font-size-xs-val: 0.56em;

      /* Radii */
      --wam-radius-panel: 6px;
      --wam-radius-section: 5px;
      --wam-radius-ctrl: 3px;

      /* Control Height & Layout Grid (Option A: Compact 42px / Standard 58px) */
      --wam-section-pad-y: 5px;
      --wam-section-pad-x: 7px;
      --wam-section-gap: 4px;
      --wam-section-title-h: 18px;
      --wam-ctrl-gap-y: 4px;
      --wam-ctrl-gap-x: 6px;
      --wam-label-h: 12px;
      --wam-label-gap: 2px;
      --wam-knob-svg-std: 32px;
      --wam-knob-val-h: 10px;
      --wam-knob-svg-xs: 28px;
      --wam-ctrl-h-compact: 28px;
      --wam-slot-h-compact: calc(var(--wam-label-h) + var(--wam-label-gap) + var(--wam-ctrl-h-compact));
      --wam-ctrl-h-std: 44px;
      --wam-slot-h-std: calc(var(--wam-label-h) + var(--wam-label-gap) + var(--wam-ctrl-h-std));
      --wam-stack-gap: 4px;
      --wam-ctrl-h-stack: calc((var(--wam-slot-h-std) - var(--wam-stack-gap)) / 2);
      --wam-ctrl-h-strip: 22px;
      --wam-ctrl-h-slim: 19px;
      --wam-pattern-tab-h: 19px;
      --wam-pattern-strip-gap: 2px;
      --wam-pattern-dot-h: 7px;

      /* Surfaces, Borders, Text & Accents (base dark theme; override to re-theme globally) */
      --wam-bg-panel: #141414;
      --wam-bg-section: rgba(255, 255, 255, 0.02);
      --wam-bg-section-fx: rgba(15, 20, 35, 0.3);
      --wam-bg-input: #1a1a1a;
      --wam-bg-well: #0d0d0d;
      --wam-bg-pill: #14161e;
      --wam-bg-meter: #222;
      --wam-border-panel: #222;
      --wam-border-section: #2a2a2a;
      --wam-border-section-fx: #2a2a3a;
      --wam-border-divider: #1d1d1d;
      --wam-border-fx-divider: #23263a;
      --wam-border-ctrl: #333;
      --wam-border-ctrl-hover: #555;
      --wam-knob-track: #222;
      --wam-text-muted: #555;
      --wam-text-ctrl: #888;
      --wam-text-pill: #7c8499;
      --wam-text-pill-hover: #cfd6e8;
      --wam-accent-default: #0f0;
      --wam-accent-contrast: #000;
      --wam-danger: #c00;
      --wam-danger-text: #e66;
      --wam-danger-border: #6f2f2f;
      --wam-select-scrub-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 16' fill='none' stroke='%238892a8' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 6.2L6 3.5l2.5 2.7'/%3E%3Cpath d='M3.5 9.8L6 12.5l2.5-2.7'/%3E%3C/svg%3E");
      --wam-select-scrub-icon-active: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 16' fill='none' stroke='%23ffffff' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 6.2L6 3.5l2.5 2.7'/%3E%3Cpath d='M3.5 9.8L6 12.5l2.5-2.7'/%3E%3C/svg%3E");
    }
  `;
  (document.head ?? document.documentElement).prepend(s);
}
