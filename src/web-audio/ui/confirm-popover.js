/**
 * Native Popover modal helpers (`popover="auto"`) for non-blocking confirmations,
 * alerts, and prompts. Replaces `window.confirm()`, `window.alert()`, and
 * `window.prompt()`, which block the main thread and disrupt Web Audio playback.
 */
import { injectUiKitCSS } from "./ui-kit-css.js";

let _cssInjected = false;
let _activeClose = null;

function injectConfirmPopoverCSS() {
  injectUiKitCSS();
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const s = document.createElement("style");
  s.dataset.wamConfirmPopover = "";
  s.textContent = `
    .wam-confirm-popover {
      box-sizing: border-box;
      position: fixed;
      inset: 0;
      margin: auto;
      width: fit-content;
      min-width: 240px;
      max-width: min(360px, calc(100vw - 24px));
      height: fit-content;
      padding: 12px 14px;
      background: var(--wam-bg-elevated, #1a1b2a);
      color: var(--wam-text-primary, #dbe2f4);
      border: 1px solid var(--wam-border-ctrl, #333);
      border-radius: var(--wam-radius-panel, 6px);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
      display: flex;
      flex-direction: column;
      gap: 10px;
      font-family: inherit;
      font-size: 0.78rem;
      line-height: 1.4;
      z-index: 10000;
    }
    .wam-confirm-popover:not(:popover-open):not([data-open="true"]) {
      display: none;
    }
    .wam-confirm-popover[data-anchored="true"] {
      inset: auto;
      margin: 0;
    }
    .wam-confirm-popover::backdrop {
      background: rgba(0, 0, 0, 0.45);
    }
    .wam-confirm-msg {
      margin: 0;
      color: var(--wam-text-primary, #dbe2f4);
      word-break: break-word;
    }
    .wam-confirm-input {
      width: 100%;
    }
    .wam-confirm-textarea {
      width: 100%;
      min-height: 96px;
      height: auto;
      padding: 6px 8px;
      resize: vertical;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.72rem;
      line-height: 1.35;
    }
    .wam-convert-body ul { margin: 0; padding-left: 1.1em; }
    .wam-convert-body li { margin: 0 0 4px; }
    .wam-convert-trim { display: flex; gap: 10px; margin-top: 6px; }
    .wam-convert-estimate { margin: 6px 0 0; color: var(--wam-text-secondary, #9aa3b8); }
    .wam-confirm-actions {
      display: flex;
      justify-content: flex-end;
      gap: 6px;
    }
  `;
  document.head.appendChild(s);
}

function positionNearAnchor(el, anchor) {
  const rect = anchor?.getBoundingClientRect?.();
  if (!rect || (rect.width === 0 && rect.height === 0)) return;
  el.dataset.anchored = "true";
  const vw = window.innerWidth || 800;
  const vh = window.innerHeight || 600;
  const popRect = el.getBoundingClientRect();
  const w = popRect.width || 280;
  const h = popRect.height || 96;
  const margin = 12;
  const gap = 6;

  let left = rect.right - w;
  if (left < margin) left = rect.left;
  left = Math.max(margin, Math.min(left, vw - w - margin));

  let top = rect.bottom + gap;
  if (top + h > vh - margin) {
    const above = rect.top - h - gap;
    top = above >= margin ? above : Math.max(margin, vh - h - margin);
  }

  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function makeButton(label, { attr, tone = null } = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "wam-btn";
  if (tone) btn.dataset.tone = tone;
  if (attr) btn.setAttribute(attr, "");
  btn.textContent = label;
  return btn;
}

function openPopover({ role = "alertdialog", message, bodyEl = null, setup, anchor = null, dismissValue }) {
  if (typeof document === "undefined") return Promise.resolve(dismissValue);
  injectConfirmPopoverCSS();

  if (_activeClose) {
    _activeClose();
  }

  return new Promise((resolve) => {
    let settled = false;

    const el = document.createElement("div");
    el.setAttribute("popover", "auto");
    el.className = "wam-confirm-popover";
    el.setAttribute("role", role);
    el.setAttribute("aria-modal", "true");

    const msgEl = document.createElement("p");
    msgEl.className = "wam-confirm-msg";
    msgEl.textContent = String(message ?? "");

    const actions = document.createElement("div");
    actions.className = "wam-confirm-actions";

    if (bodyEl) el.append(msgEl, bodyEl, actions);
    else el.append(msgEl, actions);

    let extraCleanup = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (_activeClose === dismiss) _activeClose = null;
      el.removeEventListener("toggle", onToggle);
      el.removeEventListener("keydown", onKeyDown);
      extraCleanup?.();
      delete el.dataset.open;
      try {
        if (typeof el.hidePopover === "function") el.hidePopover();
      } catch {}
      el.remove();
      resolve(result);
    };

    const dismiss = () => finish(dismissValue);

    const onToggle = (e) => {
      if (e.newState === "closed") finish(dismissValue);
    };
    const onKeyDown = (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        finish(dismissValue);
      }
    };

    el.addEventListener("toggle", onToggle);
    el.addEventListener("keydown", onKeyDown);

    const { focusEl, cleanup } = setup({ actions, finish }) || {};
    extraCleanup = cleanup || null;

    _activeClose = dismiss;
    document.body.appendChild(el);

    if (typeof el.showPopover === "function") {
      try {
        el.showPopover();
      } catch {
        el.dataset.open = "true";
      }
    } else {
      el.dataset.open = "true";
    }

    if (anchor) {
      positionNearAnchor(el, anchor);
    }

    focusEl?.();
  });
}

/**
 * Show a non-blocking native top-layer confirmation popover (`popover="auto"`).
 * Resolves `true` if confirmed, or `false` on cancel / Escape / light-dismiss.
 */
export function confirmPopover(
  message,
  { confirmLabel = "Confirm", cancelLabel = "Cancel", tone = "danger", anchor = null } = {},
) {
  return openPopover({
    role: "alertdialog",
    message,
    anchor,
    dismissValue: false,
    setup: ({ actions, finish }) => {
      const cancelBtn = makeButton(cancelLabel, { attr: "data-confirm-cancel" });
      const okBtn = makeButton(confirmLabel, { attr: "data-confirm-ok", tone });
      actions.append(cancelBtn, okBtn);

      const onCancel = () => finish(false);
      const onConfirm = () => finish(true);
      cancelBtn.addEventListener("click", onCancel);
      okBtn.addEventListener("click", onConfirm);

      return {
        focusEl: () => okBtn.focus({ preventScroll: true }),
        cleanup: () => {
          cancelBtn.removeEventListener("click", onCancel);
          okBtn.removeEventListener("click", onConfirm);
        },
      };
    },
  });
}

/**
 * Show a non-blocking native top-layer alert popover (`popover="auto"`).
 * Resolves when acknowledged / dismissed.
 */
export function alertPopover(message, { okLabel = "OK", tone = "accent", anchor = null } = {}) {
  return openPopover({
    role: "alertdialog",
    message,
    anchor,
    dismissValue: undefined,
    setup: ({ actions, finish }) => {
      const okBtn = makeButton(okLabel, { attr: "data-confirm-ok", tone });
      actions.append(okBtn);
      const onOk = () => finish(undefined);
      okBtn.addEventListener("click", onOk);
      return {
        focusEl: () => okBtn.focus({ preventScroll: true }),
        cleanup: () => okBtn.removeEventListener("click", onOk),
      };
    },
  });
}

/**
 * Show a non-blocking native top-layer prompt popover (`popover="auto"`).
 * Resolves the entered string on submit, or `null` on cancel / Escape / dismiss.
 */
export function promptPopover(
  message,
  defaultValue = "",
  {
    confirmLabel = "OK",
    cancelLabel = "Cancel",
    tone = "accent",
    placeholder = "",
    multiline = false,
    readOnly = false,
    anchor = null,
  } = {},
) {
  const input = document.createElement(multiline ? "textarea" : "input");
  if (!multiline) input.type = "text";
  input.className = multiline ? "wam-input wam-confirm-textarea" : "wam-input wam-confirm-input";
  input.setAttribute("data-prompt-input", "");
  input.value = String(defaultValue ?? "");
  if (placeholder) input.placeholder = placeholder;
  if (readOnly) input.readOnly = true;

  return openPopover({
    role: "dialog",
    message,
    bodyEl: input,
    anchor,
    dismissValue: null,
    setup: ({ actions, finish }) => {
      const okBtn = makeButton(confirmLabel, { attr: "data-confirm-ok", tone });
      const cancelBtn = readOnly ? null : makeButton(cancelLabel, { attr: "data-confirm-cancel" });
      if (cancelBtn) actions.append(cancelBtn, okBtn);
      else actions.append(okBtn);

      const onCancel = () => finish(null);
      const onConfirm = () => finish(input.value);
      const onInputKey = (e) => {
        if (e.key !== "Enter") return;
        if (multiline && !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        finish(input.value);
      };

      cancelBtn?.addEventListener("click", onCancel);
      okBtn.addEventListener("click", onConfirm);
      input.addEventListener("keydown", onInputKey);

      return {
        focusEl: () => {
          input.focus({ preventScroll: true });
          input.select?.();
        },
        cleanup: () => {
          cancelBtn?.removeEventListener("click", onCancel);
          okBtn.removeEventListener("click", onConfirm);
          input.removeEventListener("keydown", onInputKey);
        },
      };
    },
  });
}

/**
 * Show a non-blocking popover with several choices and optional body content.
 * Resolves the chosen `value`, or `dismissValue` on Escape / light-dismiss.
 * @param {string} message
 * @param {{ body?: HTMLElement, choices: { label: string, value: any, tone?: string, attr?: string, disabled?: boolean }[],
 *   dismissValue?: any, anchor?: Element, focusIndex?: number }} opts
 */
export function choicePopover(message, { body = null, choices = [], dismissValue = null, anchor = null, focusIndex = choices.length - 1 } = {}) {
  return openPopover({
    role: "dialog",
    message,
    bodyEl: body,
    anchor,
    dismissValue,
    setup: ({ actions, finish }) => {
      const buttons = choices.map((c) => {
        const btn = makeButton(c.label, { attr: c.attr, tone: c.tone ?? null });
        btn.disabled = !!c.disabled;
        btn.addEventListener("click", () => finish(c.value));
        actions.append(btn);
        return btn;
      });
      return { focusEl: () => buttons[focusIndex]?.focus({ preventScroll: true }) };
    },
  });
}
