// ═══════════════════════════════════════════════════
// USD COMPARISON DIALOG — "bring USD or TWD?" settings
// Two inputs, both saved per device: the TWD-per-USD rate the user would pay
// in Taiwan (required) and how many TWD they plan to exchange (optional,
// default NT$10,000). Exchange panels open this dialog from their
// "enter / edit" button, so the place the user is reading stays open. It is a
// native modal <dialog>: centered on desktop, a bottom sheet on mobile.
// Panels read state.fxUsdCost and state.fxBudgetTwd.
// ═══════════════════════════════════════════════════

import { state } from '../core/state.js';
import { lang, t } from '../core/i18n.js';
import { formatUsdCost, parseBudgetTwd, parseUsdCost } from '../data/fx-route-compare.js';

export const USD_COST_STORAGE_KEY = 'fx_usd_cost';
export const BUDGET_STORAGE_KEY = 'fx_budget_twd';

/** Panel buttons carry these attributes so focus can return after a re-render. */
export const USD_COST_TRIGGER_ATTRIBUTE = 'data-fx-cost-trigger';
export const ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE = 'data-fx-explain-trigger';

/** @typedef {import('../data/fx-route-compare.js').UsdCost} UsdCost */
/** @typedef {{ok:true}|{ok:false, field:'rate'|'budget'}} SaveResult */

/**
 * Bank of Taiwan board rates in the UI language.
 * @param {string} language
 */
export function bankOfTaiwanRatesUrl(language) {
  return `https://rate.bot.com.tw/xrt?Lang=${language === 'en' ? 'en-US' : 'zh-TW'}`;
}

/** @param {string} key @returns {string|null} */
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** @returns {UsdCost|null} */
export function loadStoredUsdCost() {
  const stored = readStorage(USD_COST_STORAGE_KEY);
  if (stored === null) return null;
  // Pre-release preview builds stored a JSON object with the base rate plus
  // fee inputs; keep its rate and drop the retired fee fields.
  if (stored.startsWith('{')) {
    try {
      return parseUsdCost(JSON.parse(stored)?.baseCostText);
    } catch {
      return null;
    }
  }
  return parseUsdCost(stored);
}

/** @returns {number|null} */
export function loadStoredBudget() {
  const stored = readStorage(BUDGET_STORAGE_KEY);
  return stored === null ? null : parseBudgetTwd(stored);
}

/** @param {string} key @param {string|null} value */
function writeStorage(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode or full storage: the value still applies for this visit.
  }
}

/**
 * Validate and save both inputs together. A blank budget means the default.
 * Nothing changes unless both are valid.
 * @param {{rateText:string, budgetText:string}} input
 * @returns {SaveResult}
 */
export function saveUsdComparison({ rateText, budgetText }) {
  const cost = parseUsdCost(rateText);
  if (!cost) return { ok: false, field: 'rate' };
  const budget = budgetText.trim() ? parseBudgetTwd(budgetText) : null;
  if (budgetText.trim() && budget === null) return { ok: false, field: 'budget' };
  state.fxUsdCost = cost;
  state.fxBudgetTwd = budget;
  writeStorage(USD_COST_STORAGE_KEY, formatUsdCost(cost));
  writeStorage(BUDGET_STORAGE_KEY, budget === null ? null : String(budget));
  return { ok: true };
}

/** Remove the saved rate and budget. */
export function clearUsdComparison() {
  state.fxUsdCost = null;
  state.fxBudgetTwd = null;
  writeStorage(USD_COST_STORAGE_KEY, null);
  writeStorage(BUDGET_STORAGE_KEY, null);
}

/**
 * Panels show the rate as typed ("31.50" vs "31.5"), so a precision change
 * still counts as a change.
 * @param {{cost:UsdCost|null, budget:number|null}} left
 * @param {{cost:UsdCost|null, budget:number|null}} right
 */
function sameSettings(left, right) {
  return left.cost?.rateScaledE6 === right.cost?.rateScaledE6
    && left.cost?.displayDecimals === right.cost?.displayDecimals
    && left.budget === right.budget;
}

function currentSettings() {
  return { cost: state.fxUsdCost, budget: state.fxBudgetTwd };
}

/** @type {((trigger?: HTMLElement|null) => void)|null} */
let openDialog = null;

/**
 * Open the dialog. Used by inline panel buttons via `window`.
 * @param {HTMLElement|null} [trigger] element that gets focus back on close
 */
export function openUsdCostDialog(trigger = null) {
  openDialog?.(trigger);
}

/**
 * Restore the saved settings and wire the dialog.
 * @param {() => void} onChange called after the dialog closes, only when the settings changed
 * @param {Document} [documentRoot]
 */
export function initUsdCostDialog(onChange, documentRoot = document) {
  state.fxUsdCost = loadStoredUsdCost();
  state.fxBudgetTwd = loadStoredBudget();
  // Another tab saved or cleared the settings (key null: storage was cleared).
  documentRoot.defaultView?.addEventListener('storage', event => {
    if (event.key !== null && event.key !== USD_COST_STORAGE_KEY && event.key !== BUDGET_STORAGE_KEY) return;
    const before = currentSettings();
    state.fxUsdCost = loadStoredUsdCost();
    state.fxBudgetTwd = loadStoredBudget();
    if (!sameSettings(before, currentSettings())) onChange();
  });
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('fx-cost-dialog'));
  const formElement = /** @type {HTMLFormElement|null} */ (documentRoot.getElementById('fx-cost-form'));
  const rateElement = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-usd-cost'));
  if (!dialogElement || !formElement || !rateElement) return null;
  const dialog = dialogElement;
  const rateInput = rateElement;
  const budgetInput = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-budget-twd'));
  const rateHint = documentRoot.getElementById('fx-usd-cost-hint');
  const budgetHint = documentRoot.getElementById('fx-budget-hint');
  const clearButton = documentRoot.getElementById('fx-cost-clear');
  const referenceLink = /** @type {HTMLAnchorElement|null} */ (documentRoot.getElementById('fx-cost-ref'));

  /** @type {HTMLElement|null} */
  let returnFocus = null;
  /** id of the region (place detail body or list card) the trigger lived in */
  let returnScopeId = '';
  let changed = false;
  let startedOnBackdrop = false;

  /**
   * @param {HTMLInputElement|null} input @param {HTMLElement|null} hint
   * @param {string|null} normalKey hint shown while valid; null leaves it empty (hidden)
   * @param {string} errorKey @param {boolean} invalid
   */
  function showFieldState(input, hint, normalKey, errorKey, invalid) {
    if (invalid) input?.setAttribute('aria-invalid', 'true');
    else input?.removeAttribute('aria-invalid');
    if (!hint) return;
    const key = invalid ? errorKey : normalKey;
    // data-i18n keeps the right message if the language changes.
    if (key) hint.dataset.i18n = key;
    else delete hint.dataset.i18n;
    hint.textContent = key ? t(key) : '';
    hint.classList.toggle('is-invalid', invalid);
  }

  /** @param {'rate'|'budget'|null} invalidField */
  function showErrors(invalidField) {
    showFieldState(rateInput, rateHint, 'fx_usd_cost_hint', 'fx_usd_cost_invalid', invalidField === 'rate');
    showFieldState(budgetInput, budgetHint, null, 'fx_budget_invalid', invalidField === 'budget');
  }

  /** @param {HTMLElement|null} [trigger] */
  function open(trigger = null) {
    if (dialog.open) return;
    returnFocus = trigger ?? /** @type {HTMLElement|null} */ (documentRoot.activeElement);
    returnScopeId = /** @type {HTMLElement|null} */ (returnFocus?.closest?.('#place-detail-body, .loc-card[id]') ?? null)?.id ?? '';
    changed = false;
    startedOnBackdrop = false;
    rateInput.value = state.fxUsdCost ? formatUsdCost(state.fxUsdCost) : '';
    if (budgetInput) budgetInput.value = state.fxBudgetTwd === null ? '' : String(state.fxBudgetTwd);
    showErrors(null);
    if (clearButton) clearButton.hidden = !state.fxUsdCost;
    // The language cannot change while the modal is open, so set it here.
    if (referenceLink) referenceLink.href = bankOfTaiwanRatesUrl(lang);
    dialog.showModal();
    rateInput.focus();
    rateInput.select?.();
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
    const before = currentSettings();
    const result = saveUsdComparison({ rateText: rateInput.value, budgetText: budgetInput?.value ?? '' });
    if (!result.ok) {
      showErrors(result.field);
      (result.field === 'rate' ? rateInput : budgetInput)?.focus();
      return;
    }
    close(!sameSettings(before, currentSettings()));
  });
  for (const input of [rateInput, budgetInput]) input?.addEventListener('input', () => showErrors(null));
  clearButton?.addEventListener('click', () => {
    const before = currentSettings();
    clearUsdComparison();
    close(!sameSettings(before, currentSettings()));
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

// ═══════════════════════════════════════════════════
// "HOW IS IT CALCULATED?" DIALOG
// Opened from the ⓘ next to the panel heading. The panel re-renders on every
// rate poll, so the explanation lives in its own static <dialog> and is
// filled once when opened, from the branch named on the trigger.
// ═══════════════════════════════════════════════════

/** @type {((trigger: HTMLElement|null) => void)|null} */
let openExplanationDialog = null;

/**
 * Open the explanation for the branch on the trigger's data attributes.
 * Used by inline panel buttons via `window`.
 * @param {HTMLElement|null} trigger
 */
export function openRouteExplanation(trigger) {
  openExplanationDialog?.(trigger);
}

/**
 * @param {(slug: string, brand: 'green'|'orange') => string} renderBody builds the dialog body markup
 * @param {Document} [documentRoot]
 */
export function initRouteExplanation(renderBody, documentRoot = document) {
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('fx-explain-dialog'));
  const bodyElement = documentRoot.getElementById('fx-explain-body');
  if (!dialogElement || !bodyElement) return null;
  const dialog = dialogElement;
  const body = bodyElement;
  const closeButton = documentRoot.getElementById('fx-explain-close');
  /** @type {HTMLElement|null} */
  let returnFocus = null;
  let returnScopeId = '';
  let startedOnBackdrop = false;

  /** @param {HTMLElement|null} trigger */
  function open(trigger) {
    const slug = trigger?.dataset?.fxSlug;
    const brand = trigger?.dataset?.fxBrand;
    if (dialog.open || !slug || (brand !== 'green' && brand !== 'orange')) return;
    returnFocus = trigger;
    returnScopeId = /** @type {HTMLElement|null} */ (trigger?.closest?.('#place-detail-body, .loc-card[id]') ?? null)?.id ?? '';
    startedOnBackdrop = false;
    body.innerHTML = renderBody(slug, brand);
    dialog.showModal();
    closeButton?.focus();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  closeButton?.addEventListener('click', close);
  /** @param {MouseEvent} event */
  function isBackdrop(event) {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
  }
  dialog.addEventListener('pointerdown', event => { startedOnBackdrop = isBackdrop(event); });
  dialog.addEventListener('click', event => {
    if (startedOnBackdrop && isBackdrop(event)) close();
    startedOnBackdrop = false;
  });
  dialog.addEventListener('close', () => {
    // A rate poll may have re-rendered the panel meanwhile: fall back to the
    // replacement ⓘ in the same region, then the place title.
    const target = returnFocus?.isConnected ? returnFocus
      : /** @type {HTMLElement|null} */ (documentRoot.getElementById(returnScopeId)
        ?.querySelector?.(`[${ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE}]`)
        ?? documentRoot.getElementById('place-detail-title'));
    target?.focus({ preventScroll: true });
    returnFocus = null;
  });

  openExplanationDialog = open;
  return { open };
}
