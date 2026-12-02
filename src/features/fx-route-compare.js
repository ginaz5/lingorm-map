// ═══════════════════════════════════════════════════
// USD COST DIALOG — "bring USD or TWD?" comparison setting
// The user's own TWD-per-USD purchase cost, saved per device. Exchange panels
// open this dialog from their "enter / edit cost" button, so the place the user
// is reading stays open. It is a native modal <dialog>: centered on desktop,
// a bottom sheet on mobile (styles.css). Panels read state.fxUsdCost.
// ═══════════════════════════════════════════════════

import { state } from '../core/state.js';
import { t } from '../core/i18n.js';
import { formatUsdCost, parseUsdCost } from '../data/fx-route-compare.js';

export const USD_COST_STORAGE_KEY = 'fx_usd_cost';

/** Panel buttons carry this attribute so focus can return after a re-render. */
export const USD_COST_TRIGGER_ATTRIBUTE = 'data-fx-cost-trigger';

/** @typedef {{rateScaledE6:number, displayDecimals:number}} UsdCost */
/** @typedef {'valid'|'blank'|'invalid'} UsdCostCommit */

/** @returns {UsdCost|null} */
export function loadStoredUsdCost() {
  try {
    const stored = localStorage.getItem(USD_COST_STORAGE_KEY);
    return stored === null ? null : parseUsdCost(stored);
  } catch {
    return null;
  }
}

/** @param {UsdCost|null} cost */
function persistUsdCost(cost) {
  try {
    if (cost) localStorage.setItem(USD_COST_STORAGE_KEY, formatUsdCost(cost));
    else localStorage.removeItem(USD_COST_STORAGE_KEY);
  } catch {
    // Private mode or full storage: the value still applies for this visit.
  }
}

/**
 * Apply text as the saved cost. Blank clears it; invalid text changes nothing
 * so the dialog can stay open with an error.
 * @param {string} text
 * @returns {UsdCostCommit}
 */
export function commitUsdCost(text) {
  if (!text.trim()) {
    state.fxUsdCost = null;
    persistUsdCost(null);
    return 'blank';
  }
  const cost = parseUsdCost(text.trim());
  if (!cost) return 'invalid';
  state.fxUsdCost = cost;
  persistUsdCost(cost);
  return 'valid';
}

/** @param {UsdCost|null} left @param {UsdCost|null} right */
function sameCost(left, right) {
  return left?.rateScaledE6 === right?.rateScaledE6;
}

/** @type {((trigger?: HTMLElement|null) => void)|null} */
let openDialog = null;

/**
 * Open the cost dialog. Used by inline panel buttons via `window`.
 * @param {HTMLElement|null} [trigger] element that gets focus back on close
 */
export function openUsdCostDialog(trigger = null) {
  openDialog?.(trigger);
}

/**
 * Restore the saved cost and wire the dialog.
 * @param {() => void} onChange called after the dialog closes, only when the effective cost changed
 * @param {Document} [documentRoot]
 */
export function initUsdCostDialog(onChange, documentRoot = document) {
  state.fxUsdCost = loadStoredUsdCost();
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('fx-cost-dialog'));
  const formElement = /** @type {HTMLFormElement|null} */ (documentRoot.getElementById('fx-cost-form'));
  const inputElement = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-usd-cost'));
  if (!dialogElement || !formElement || !inputElement) return null;
  const dialog = dialogElement;
  const input = inputElement;
  const hint = documentRoot.getElementById('fx-usd-cost-hint');
  const clearButton = documentRoot.getElementById('fx-cost-clear');

  /** @type {HTMLElement|null} */
  let returnFocus = null;
  /** id of the region (place detail body or list card) the trigger lived in */
  let returnScopeId = '';
  let changed = false;
  let startedOnBackdrop = false;

  /** @param {boolean} invalid */
  function showHint(invalid) {
    if (invalid) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    if (!hint) return;
    const key = invalid ? 'fx_usd_cost_invalid' : 'fx_usd_cost_hint';
    // data-i18n keeps the right message if the language changes.
    hint.dataset.i18n = key;
    hint.textContent = t(key);
    hint.classList.toggle('is-invalid', invalid);
  }

  /** @param {HTMLElement|null} [trigger] */
  function open(trigger = null) {
    if (dialog.open) return;
    returnFocus = trigger ?? /** @type {HTMLElement|null} */ (documentRoot.activeElement);
    returnScopeId = /** @type {HTMLElement|null} */ (returnFocus?.closest?.('#place-detail-body, .loc-card[id]') ?? null)?.id ?? '';
    changed = false;
    startedOnBackdrop = false;
    input.value = state.fxUsdCost ? formatUsdCost(state.fxUsdCost) : '';
    showHint(false);
    if (clearButton) clearButton.hidden = !state.fxUsdCost;
    dialog.showModal();
    input.focus();
    input.select?.();
  }

  /** @param {boolean} didChange */
  function close(didChange) {
    changed = didChange;
    if (dialog.open) dialog.close();
  }

  function restoreFocus() {
    const target = returnFocus?.isConnected ? returnFocus
      // The panel re-rendered: focus its replacement button in the same region.
      : /** @type {HTMLElement|null} */ (documentRoot.getElementById(returnScopeId)
        ?.querySelector?.(`[${USD_COST_TRIGGER_ATTRIBUTE}]`) ?? null);
    target?.focus({ preventScroll: true });
    returnFocus = null;
  }

  formElement.addEventListener('submit', event => {
    event.preventDefault();
    const before = state.fxUsdCost;
    const result = commitUsdCost(input.value);
    if (result === 'invalid') {
      showHint(true);
      input.focus();
      return;
    }
    close(!sameCost(before, state.fxUsdCost));
  });
  input.addEventListener('input', () => showHint(false));
  clearButton?.addEventListener('click', () => {
    const before = state.fxUsdCost;
    commitUsdCost('');
    close(!sameCost(before, state.fxUsdCost));
  });
  documentRoot.getElementById('fx-cost-close')?.addEventListener('click', () => close(false));

  /** @param {MouseEvent} event */
  function isBackdrop(event) {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
  }
  dialog.addEventListener('pointerdown', event => { startedOnBackdrop = isBackdrop(event); });
  dialog.addEventListener('click', event => {
    if (startedOnBackdrop && isBackdrop(event)) close(false);
    startedOnBackdrop = false;
  });
  // Escape, the close button and the backdrop all land here; only Save and
  // Clear set `changed`. Re-render first so focus can find the new button.
  dialog.addEventListener('close', () => {
    const didChange = changed;
    changed = false;
    if (didChange) onChange();
    restoreFocus();
  });

  openDialog = open;
  return { open };
}
