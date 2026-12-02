// ═══════════════════════════════════════════════════
// USD COST INPUT — "bring USD or TWD?" comparison setting
// The user's own TWD-per-USD purchase cost. It lives in the filter sheet's
// exchange toolbar (static DOM, so typing never fights a list re-render) and
// is saved per device. Branch panels read state.fxUsdCost to show a verdict.
// ═══════════════════════════════════════════════════

import { state } from '../core/state.js';
import { t } from '../core/i18n.js';
import { formatUsdCost, parseUsdCost } from '../data/fx-route-compare.js';

export const USD_COST_STORAGE_KEY = 'fx_usd_cost';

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
 * Apply committed input text. A blank field clears the saved cost. An invalid
 * value hides the verdict (so no number other than the visible one is ever
 * used) but keeps the last valid saved value for the next visit.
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
  state.fxUsdCost = cost;
  if (cost) persistUsdCost(cost);
  return cost ? 'valid' : 'invalid';
}

/** @param {UsdCost|null} left @param {UsdCost|null} right */
function sameCost(left, right) {
  return left?.rateScaledE6 === right?.rateScaledE6;
}

/** @param {HTMLElement|null} hint @param {boolean} invalid */
function showUsdCostHint(hint, invalid) {
  if (!hint) return;
  const key = invalid ? 'fx_usd_cost_invalid' : 'fx_usd_cost_hint';
  // data-i18n keeps the right message when the language changes.
  hint.dataset.i18n = key;
  hint.textContent = t(key);
  hint.classList.toggle('is-invalid', invalid);
}

/**
 * Restore the saved cost and wire the input. Validation feedback clears while
 * typing; the value is applied on `change` (blur or Enter) so the list and
 * markers are not rebuilt on every keystroke.
 * @param {() => void} onChange called only when the effective cost changes
 */
export function initUsdCostInput(onChange) {
  state.fxUsdCost = loadStoredUsdCost();
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('fx-usd-cost'));
  const hint = document.getElementById('fx-usd-cost-hint');
  if (!input) return;
  input.value = state.fxUsdCost ? formatUsdCost(state.fxUsdCost) : '';
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid');
    showUsdCostHint(hint, false);
  });
  input.addEventListener('change', () => {
    const before = state.fxUsdCost;
    const result = commitUsdCost(input.value);
    if (result === 'valid' && state.fxUsdCost) input.value = formatUsdCost(state.fxUsdCost);
    if (result === 'invalid') input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    showUsdCostHint(hint, result === 'invalid');
    if (!sameCost(before, state.fxUsdCost)) onChange();
  });
}
