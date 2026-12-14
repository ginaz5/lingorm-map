// ═══════════════════════════════════════════════════
// USD COST DIALOG — "bring USD or TWD?" comparison setting
// The user's own TWD-per-USD purchase cost, saved per device. Exchange panels
// open this dialog from their "enter / edit cost" button, so the place the user
// is reading stays open. It is a native modal <dialog>: centered on desktop,
// a bottom sheet on mobile (styles.css). Panels read state.fxUsdCost.
// ═══════════════════════════════════════════════════

import { state } from '../core/state.js';
import { lang, t } from '../core/i18n.js';
import { calculateUsdCostWithFees, formatUsdCost, parseUsdCost, parseUsdFeeAmount } from '../data/fx-route-compare.js';

export const USD_COST_STORAGE_KEY = 'fx_usd_cost';

/** Panel buttons carry this attribute so focus can return after a re-render. */
export const USD_COST_TRIGGER_ATTRIBUTE = 'data-fx-cost-trigger';

/**
 * Bank of Taiwan board rates in the UI language.
 * @param {string} language
 */
export function bankOfTaiwanRatesUrl(language) {
  return `https://rate.bot.com.tw/xrt?Lang=${language === 'en' ? 'en-US' : 'zh-TW'}`;
}

/** Original purchase inputs, also retained for a known amount with zero fees. */
/** @typedef {{baseCostText:string, usdAmountText:string, feeTwdText:string}} UsdCostFeeInput */
/** @typedef {{rateScaledE6:number, displayDecimals:number, feeInput?:UsdCostFeeInput}} UsdCost */
/** @typedef {'valid'|'blank'|'invalid'} UsdCostCommit */

/**
 * Keep original inputs with the effective cost so reopening never adds fees twice.
 * @param {string} text
 * @param {{usdAmountText?:string, feeTwdText?:string}} [fees]
 * @returns {UsdCost|null}
 */
function costFromInput(text, { usdAmountText = '', feeTwdText = '' } = {}) {
  const baseCost = parseUsdCost(text);
  if (!baseCost) return null;
  const cost = calculateUsdCostWithFees({ baseCost, usdAmountText, feeTwdText });
  if (!cost) return null;
  if (!usdAmountText.trim()) return cost;
  const amount = parseUsdFeeAmount(usdAmountText);
  if (!amount || amount.rateScaledE6 === 0) return null;
  const fee = parseUsdFeeAmount(feeTwdText);
  return { ...cost, feeInput: {
    baseCostText: formatUsdCost(baseCost),
    usdAmountText: formatUsdCost(amount),
    feeTwdText: fee ? formatUsdCost(fee) : '0',
  } };
}

/** @returns {UsdCost|null} */
export function loadStoredUsdCost() {
  try {
    const stored = localStorage.getItem(USD_COST_STORAGE_KEY);
    if (stored === null) return null;
    // Pre-fee versions stored a decimal string; leave those records usable.
    if (!stored.startsWith('{')) return parseUsdCost(stored);
    const input = JSON.parse(stored);
    if (input?.version !== 1 || typeof input.baseCostText !== 'string'
      || typeof input.usdAmountText !== 'string' || typeof input.feeTwdText !== 'string') return null;
    return costFromInput(input.baseCostText, input);
  } catch {
    return null;
  }
}

/** @param {UsdCost|null} cost */
function persistUsdCost(cost) {
  try {
    if (cost) localStorage.setItem(USD_COST_STORAGE_KEY, cost.feeInput
      ? JSON.stringify({ version: 1, ...cost.feeInput }) : formatUsdCost(cost));
    else localStorage.removeItem(USD_COST_STORAGE_KEY);
  } catch {
    // Private mode or full storage: the value still applies for this visit.
  }
}

/**
 * Apply text as the saved cost. Blank clears it (the dialog's Clear button);
 * invalid text changes nothing so the dialog can stay open with an error.
 * @param {string} text
 * @param {{usdAmountText?:string, feeTwdText?:string}} [fees]
 * @returns {UsdCostCommit}
 */
export function commitUsdCost(text, fees = {}) {
  if (!text.trim()) {
    state.fxUsdCost = null;
    persistUsdCost(null);
    return 'blank';
  }
  const cost = costFromInput(text.trim(), fees);
  if (!cost) return 'invalid';
  state.fxUsdCost = cost;
  persistUsdCost(cost);
  return 'valid';
}

/**
 * Same value and same typed precision: panels show the cost as typed
 * ("31.50" vs "31.5"), so a precision change still needs a re-render.
 * @param {UsdCost|null} left @param {UsdCost|null} right
 */
function sameCost(left, right) {
  return left?.rateScaledE6 === right?.rateScaledE6
    && left?.displayDecimals === right?.displayDecimals
    && left?.feeInput?.baseCostText === right?.feeInput?.baseCostText
    && left?.feeInput?.usdAmountText === right?.feeInput?.usdAmountText
    && left?.feeInput?.feeTwdText === right?.feeInput?.feeTwdText;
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
  // Another tab saved or cleared the cost (key null: storage was cleared).
  documentRoot.defaultView?.addEventListener('storage', event => {
    if (event.key !== USD_COST_STORAGE_KEY && event.key !== null) return;
    const next = loadStoredUsdCost();
    if (sameCost(state.fxUsdCost, next)) return;
    state.fxUsdCost = next;
    onChange();
  });
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('fx-cost-dialog'));
  const formElement = /** @type {HTMLFormElement|null} */ (documentRoot.getElementById('fx-cost-form'));
  const inputElement = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-usd-cost'));
  if (!dialogElement || !formElement || !inputElement) return null;
  const dialog = dialogElement;
  const input = inputElement;
  const hint = documentRoot.getElementById('fx-usd-cost-hint');
  const clearButton = documentRoot.getElementById('fx-cost-clear');
  const referenceLink = /** @type {HTMLAnchorElement|null} */ (documentRoot.getElementById('fx-cost-ref'));
  const amountInput = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-usd-amount'));
  const feeInput = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-fee-twd'));
  const feeFields = /** @type {HTMLDetailsElement|null} */ (documentRoot.getElementById('fx-fee-fields'));
  const feeHint = documentRoot.getElementById('fx-fee-hint');
  const amountHint = documentRoot.getElementById('fx-usd-amount-hint');
  const effectiveCost = documentRoot.getElementById('fx-cost-effective');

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

  /** @param {HTMLInputElement|null} [invalidField] */
  function showFeeHint(invalidField = null) {
    for (const field of [amountInput, feeInput]) {
      if (field && field === invalidField) field.setAttribute('aria-invalid', 'true');
      else field?.removeAttribute('aria-invalid');
    }
    if (!feeHint) return;
    const key = invalidField ? 'fx_fee_invalid' : 'fx_fee_hint';
    feeHint.dataset.i18n = key;
    feeHint.textContent = t(key);
    feeHint.classList.toggle('is-invalid', !!invalidField);
  }

  /** @param {boolean} invalid */
  function showAmountHint(invalid) {
    if (invalid) amountInput?.setAttribute('aria-invalid', 'true');
    else amountInput?.removeAttribute('aria-invalid');
    if (!amountHint) return;
    const key = invalid ? 'fx_usd_amount_invalid' : 'fx_usd_amount_hint';
    amountHint.dataset.i18n = key;
    amountHint.textContent = t(key);
    amountHint.classList.toggle('is-invalid', invalid);
  }

  function updateEffectiveCost() {
    if (!effectiveCost) return;
    const cost = costFromInput(input.value, {
      usdAmountText: amountInput?.value ?? '', feeTwdText: feeInput?.value ?? '',
    });
    effectiveCost.hidden = !cost?.feeInput;
    const hasFees = (parseUsdFeeAmount(cost?.feeInput?.feeTwdText)?.rateScaledE6 ?? 0) > 0;
    effectiveCost.textContent = cost?.feeInput
      ? t(hasFees ? 'fx_cost_effective' : 'fx_cost_effective_base', formatUsdCost(cost)) : '';
  }

  /** @param {HTMLElement|null} [trigger] */
  function open(trigger = null) {
    if (dialog.open) return;
    returnFocus = trigger ?? /** @type {HTMLElement|null} */ (documentRoot.activeElement);
    returnScopeId = /** @type {HTMLElement|null} */ (returnFocus?.closest?.('#place-detail-body, .loc-card[id]') ?? null)?.id ?? '';
    changed = false;
    startedOnBackdrop = false;
    input.value = state.fxUsdCost?.feeInput?.baseCostText
      ?? (state.fxUsdCost ? formatUsdCost(state.fxUsdCost) : '');
    if (amountInput) amountInput.value = state.fxUsdCost?.feeInput?.usdAmountText ?? '';
    if (feeInput) feeInput.value = state.fxUsdCost?.feeInput?.feeTwdText ?? '';
    if (feeFields) feeFields.open = (parseUsdFeeAmount(state.fxUsdCost?.feeInput?.feeTwdText)?.rateScaledE6 ?? 0) > 0;
    showHint(false);
    showFeeHint();
    showAmountHint(false);
    updateEffectiveCost();
    if (clearButton) clearButton.hidden = !state.fxUsdCost;
    // The language cannot change while the modal is open, so set it here.
    if (referenceLink) referenceLink.href = bankOfTaiwanRatesUrl(lang);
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
      // The panel re-rendered: focus its replacement button in the same region,
      // or the place title when the comparison is gone (quote expired meanwhile).
      : /** @type {HTMLElement|null} */ (documentRoot.getElementById(returnScopeId)
        ?.querySelector?.(`[${USD_COST_TRIGGER_ATTRIBUTE}]`)
        ?? documentRoot.getElementById('place-detail-title'));
    target?.focus({ preventScroll: true });
    returnFocus = null;
  }

  formElement.addEventListener('submit', event => {
    event.preventDefault();
    const before = state.fxUsdCost;
    // Only Clear removes a saved cost; a blank Save is an input error.
    if (!parseUsdCost(input.value)) {
      showHint(true);
      input.focus();
      return;
    }
    const fees = { usdAmountText: amountInput?.value ?? '', feeTwdText: feeInput?.value ?? '' };
    const fee = parseUsdFeeAmount(fees.feeTwdText);
    const amount = parseUsdFeeAmount(fees.usdAmountText);
    if ((fees.usdAmountText.trim() || (fee?.rateScaledE6 ?? 0) > 0)
      && (!amount || amount.rateScaledE6 === 0)) {
      if (feeFields && (fee?.rateScaledE6 ?? 0) > 0) feeFields.open = true;
      showFeeHint();
      showAmountHint(true);
      amountInput?.focus();
      return;
    }
    const result = commitUsdCost(input.value, fees);
    if (result === 'invalid') {
      if (feeFields) feeFields.open = true;
      showFeeHint(feeInput);
      feeInput?.focus();
      return;
    }
    close(!sameCost(before, state.fxUsdCost));
  });
  input.addEventListener('input', () => { showHint(false); updateEffectiveCost(); });
  for (const field of [amountInput, feeInput]) {
    field?.addEventListener('input', () => { showFeeHint(); showAmountHint(false); updateEffectiveCost(); });
  }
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
