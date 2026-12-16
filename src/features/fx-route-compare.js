// ═══════════════════════════════════════════════════
// USD COMPARISON DIALOG — "bring USD or TWD?" settings
// Three inputs in bank-counter order, saved per device: how many USD to buy
// (optional, default USD 1,000), the bank's TWD-per-USD rate (required) and
// the bank's extra fee in TWD (optional). The dialog shows what the bank would
// charge. Exchange panels open it from their "enter / edit" button, so the
// place the user is reading stays open. It is a native modal <dialog>:
// centered on desktop, a bottom sheet on mobile.
// Panels read state.fxUsdCost, state.fxUsdAmount and state.fxFeeTwd.
// ═══════════════════════════════════════════════════

import { branchContext, trackBranch } from '../services/fx-analytics.js';
import { state } from '../core/state.js';
import { lang, t } from '../core/i18n.js';
import {
  DEFAULT_USD_AMOUNT,
  formatUsdCost,
  parseFeeTwd,
  parseUsdAmount,
  parseUsdCost,
} from '../data/fx-route-compare.js';

/** All three settings live in one JSON record, written in one call, so a
 * storage failure can never leave a saved rate with a stale amount or fee. */
export const SETTINGS_STORAGE_KEY = 'fx_usd_compare';
/** Earlier unreleased builds stored the fields under separate keys. */
export const LEGACY_USD_COST_KEY = 'fx_usd_cost';
export const LEGACY_USD_AMOUNT_KEY = 'fx_usd_amount';
export const LEGACY_FEE_KEY = 'fx_fee_twd';
const LEGACY_KEYS = [LEGACY_USD_COST_KEY, LEGACY_USD_AMOUNT_KEY, LEGACY_FEE_KEY];
const STORAGE_KEYS = [SETTINGS_STORAGE_KEY, ...LEGACY_KEYS];

/** Panel buttons carry these attributes so focus can return after a re-render. */
export const USD_COST_TRIGGER_ATTRIBUTE = 'data-fx-cost-trigger';
export const ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE = 'data-fx-explain-trigger';

/** @typedef {import('../data/fx-route-compare.js').UsdCost} UsdCost */
/** @typedef {'amount'|'rate'|'fee'} UsdField */
/** @typedef {{ok:true, persisted:boolean}|{ok:false, field:UsdField}} SaveResult */
/** @typedef {{cost:UsdCost|null, amount:number|null, fee:number|null}} UsdSettings */

/**
 * Bank of Taiwan board rates in the UI language.
 * @param {string} language
 */
export function bankOfTaiwanRatesUrl(language) {
  return `https://rate.bot.com.tw/xrt?Lang=${language === 'en' ? 'en-US' : 'zh-TW'}`;
}

/**
 * What the bank charges for `amount` USD at `cost` plus `fee`, in whole TWD.
 * Mirrors compareUsdTwdRoutes so the dialog and the panel always agree.
 * @param {number} amount @param {UsdCost} cost @param {number} fee
 */
export function bankTotalTwd(amount, cost, fee) {
  const scaled = BigInt(amount) * BigInt(cost.rateScaledE6);
  return Number((2n * scaled + 1_000_000n) / 2_000_000n) + fee;
}

/** @param {string} key @returns {string|null} */
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** @type {UsdSettings} */
const EMPTY_SETTINGS = Object.freeze({ cost: null, amount: null, fee: null });

/**
 * Read a field saved as a string or number; anything else counts as unset.
 * @param {unknown} value @param {(text: string) => number|null} parse
 */
function storedNumber(value, parse) {
  return typeof value === 'string' || typeof value === 'number' ? parse(String(value)) : null;
}

/**
 * Settings from the earlier per-field keys. The rate key may also hold a JSON
 * object from an even earlier build; only its base rate is kept.
 * @returns {UsdSettings}
 */
function loadLegacySettings() {
  const storedRate = readStorage(LEGACY_USD_COST_KEY);
  let cost = null;
  if (storedRate?.startsWith('{')) {
    try {
      cost = parseUsdCost(JSON.parse(storedRate)?.baseCostText);
    } catch {
      cost = null;
    }
  } else if (storedRate !== null) {
    cost = parseUsdCost(storedRate);
  }
  if (!cost) return EMPTY_SETTINGS;
  return {
    cost,
    amount: storedNumber(readStorage(LEGACY_USD_AMOUNT_KEY), parseUsdAmount),
    fee: storedNumber(readStorage(LEGACY_FEE_KEY), parseFeeTwd) || null,
  };
}

/**
 * The saved settings. A record without a valid rate is ignored as a whole,
 * and an invalid amount or fee falls back to its default.
 * @returns {UsdSettings}
 */
export function loadStoredSettings() {
  const stored = readStorage(SETTINGS_STORAGE_KEY);
  if (stored === null) return loadLegacySettings();
  try {
    const record = JSON.parse(stored);
    const cost = record?.v === 1 ? parseUsdCost(record.rate) : null;
    if (!cost) return EMPTY_SETTINGS;
    return {
      cost,
      amount: storedNumber(record.usd, parseUsdAmount),
      fee: storedNumber(record.fee, parseFeeTwd) || null,
    };
  } catch {
    return EMPTY_SETTINGS;
  }
}

/**
 * @param {UsdSettings} settings
 * @returns {boolean} false when storage refused the write (the settings still apply for this visit)
 */
function persistSettings(settings) {
  try {
    if (settings.cost) {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({
        v: 1, rate: formatUsdCost(settings.cost), usd: settings.amount, fee: settings.fee,
      }));
    } else {
      localStorage.removeItem(SETTINGS_STORAGE_KEY);
    }
  } catch {
    // Private mode or full storage: the value still applies for this visit.
    return false;
  }
  // The single record now wins; tidying the old keys may fail harmlessly.
  for (const key of LEGACY_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignored: the new record takes precedence when both exist.
    }
  }
  return true;
}

/** @param {UsdSettings} settings */
function applySettings(settings) {
  state.fxUsdCost = settings.cost;
  state.fxUsdAmount = settings.amount;
  state.fxFeeTwd = settings.fee;
}

/** @returns {UsdSettings} */
function currentSettings() {
  return { cost: state.fxUsdCost, amount: state.fxUsdAmount, fee: state.fxFeeTwd };
}

/**
 * Validate and save all three inputs together. A blank amount means the
 * default USD 1,000 and a blank fee means none. Nothing changes unless every
 * field is valid; the first invalid field is reported in dialog order.
 * @param {{amountText:string, rateText:string, feeText:string}} input
 * @returns {SaveResult}
 */
export function saveUsdComparison({ amountText, rateText, feeText }) {
  const amount = amountText.trim() ? parseUsdAmount(amountText) : null;
  if (amountText.trim() && amount === null) return { ok: false, field: 'amount' };
  const cost = parseUsdCost(rateText);
  if (!cost) return { ok: false, field: 'rate' };
  const fee = feeText.trim() ? parseFeeTwd(feeText) : null;
  if (feeText.trim() && fee === null) return { ok: false, field: 'fee' };
  // A zero fee is the same as no fee.
  const settings = { cost, amount, fee: fee || null };
  applySettings(settings);
  return { ok: true, persisted: persistSettings(settings) };
}

/** Remove every saved setting. */
export function clearUsdComparison() {
  applySettings(EMPTY_SETTINGS);
  persistSettings(EMPTY_SETTINGS);
}

/**
 * Panels show the rate as typed ("31.50" vs "31.5"), so a precision change
 * still counts as a change.
 * @param {UsdSettings} left @param {UsdSettings} right
 */
function sameSettings(left, right) {
  return left.cost?.rateScaledE6 === right.cost?.rateScaledE6
    && left.cost?.displayDecimals === right.cost?.displayDecimals
    && left.amount === right.amount
    && left.fee === right.fee;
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
 * @param {{onSaved?: (result: {persisted: boolean}) => void}} [options] onSaved runs after a save
 *   that changed the settings, never for unchanged or invalid saves; `persisted` is false when
 *   storage refused the write, so the settings last only for this visit
 */
export function initUsdCostDialog(onChange, documentRoot = document, { onSaved = () => {} } = {}) {
  applySettings(loadStoredSettings());
  /** Set once the dialog is wired: keeps an open dialog in step with another tab. */
  let syncOpenDialog = () => {};
  // Another tab saved or cleared the settings (key null: storage was cleared).
  documentRoot.defaultView?.addEventListener('storage', event => {
    if (event.key !== null && !STORAGE_KEYS.includes(event.key)) return;
    const before = currentSettings();
    applySettings(loadStoredSettings());
    if (sameSettings(before, currentSettings())) return;
    syncOpenDialog();
    onChange();
  });
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('fx-cost-dialog'));
  const formElement = /** @type {HTMLFormElement|null} */ (documentRoot.getElementById('fx-cost-form'));
  const rateElement = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-usd-cost'));
  if (!dialogElement || !formElement || !rateElement) return null;
  const dialog = dialogElement;
  const rateInput = rateElement;
  const amountInput = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-usd-amount'));
  const feeInput = /** @type {HTMLInputElement|null} */ (documentRoot.getElementById('fx-fee-twd'));
  const hints = {
    amount: documentRoot.getElementById('fx-usd-amount-hint'),
    rate: documentRoot.getElementById('fx-usd-cost-hint'),
    fee: documentRoot.getElementById('fx-fee-hint'),
  };
  const totalOutput = documentRoot.getElementById('fx-cost-total');
  const clearButton = documentRoot.getElementById('fx-cost-clear');
  const referenceLink = /** @type {HTMLAnchorElement|null} */ (documentRoot.getElementById('fx-cost-ref'));
  /** @type {Record<UsdField, {input:HTMLInputElement|null, normalKey:string|null, errorKey:string}>} */
  const fields = {
    amount: { input: amountInput, normalKey: null, errorKey: 'fx_usd_amount_invalid' },
    rate: { input: rateInput, normalKey: 'fx_usd_cost_hint', errorKey: 'fx_usd_cost_invalid' },
    fee: { input: feeInput, normalKey: null, errorKey: 'fx_fee_invalid' },
  };

  /** @type {HTMLElement|null} */
  let returnFocus = null;
  /** id of the region (place detail body or list card) the trigger lived in */
  let returnScopeId = '';
  let changed = false;
  let startedOnBackdrop = false;
  /** Fields typed in since the dialog opened; the rest follow the saved settings. */
  /** @type {Set<UsdField>} */
  const edited = new Set();

  /** @param {UsdField} name */
  function savedText(name) {
    if (name === 'rate') return state.fxUsdCost ? formatUsdCost(state.fxUsdCost) : '';
    const value = name === 'amount' ? state.fxUsdAmount : state.fxFeeTwd;
    return value === null ? '' : String(value);
  }

  /** Fill the untouched fields from the saved settings. */
  function fillUntouched() {
    for (const name of /** @type {UsdField[]} */ (['amount', 'rate', 'fee'])) {
      const input = fields[name].input;
      if (input && !edited.has(name)) input.value = savedText(name);
    }
    if (clearButton) clearButton.hidden = !state.fxUsdCost;
  }

  /** @param {UsdField|null} invalidField */
  function showErrors(invalidField) {
    for (const [name, field] of /** @type {[UsdField, typeof fields.rate][]} */ (Object.entries(fields))) {
      const invalid = name === invalidField;
      if (invalid) field.input?.setAttribute('aria-invalid', 'true');
      else field.input?.removeAttribute('aria-invalid');
      const hint = hints[name];
      if (!hint) continue;
      const key = invalid ? field.errorKey : field.normalKey;
      // data-i18n keeps the right message if the language changes.
      if (key) hint.dataset.i18n = key;
      else delete hint.dataset.i18n;
      hint.textContent = key ? t(key) : '';
      hint.classList.toggle('is-invalid', invalid);
    }
  }

  /** Live "bank charges" line, shown once the rate and the other fields are valid. */
  function updateTotal() {
    if (!totalOutput) return;
    const cost = parseUsdCost(rateInput.value);
    const amountText = amountInput?.value.trim() ?? '';
    const feeText = feeInput?.value.trim() ?? '';
    const amount = amountText ? parseUsdAmount(amountText) : DEFAULT_USD_AMOUNT;
    const fee = feeText ? parseFeeTwd(feeText) : 0;
    if (!cost || amount === null || fee === null) {
      totalOutput.textContent = '';
      return;
    }
    const total = bankTotalTwd(amount, cost, fee).toLocaleString('en-US');
    const amountLabel = amount.toLocaleString('en-US');
    totalOutput.textContent = fee
      ? t('fx_cost_total_fee', amountLabel, formatUsdCost(cost), fee.toLocaleString('en-US'), total)
      : t('fx_cost_total', amountLabel, formatUsdCost(cost), total);
  }

  /** @type {ReturnType<typeof branchContext>} */
  let context = null;
  /** @param {HTMLElement|null} [trigger] */
  function open(trigger = null) {
    if (dialog.open) return;
    returnFocus = trigger ?? /** @type {HTMLElement|null} */ (documentRoot.activeElement);
    returnScopeId = /** @type {HTMLElement|null} */ (returnFocus?.closest?.('#place-detail-body, .loc-card[id]') ?? null)?.id ?? '';
    changed = false;
    startedOnBackdrop = false;
    edited.clear();
    fillUntouched();
    showErrors(null);
    updateTotal();
    // The language cannot change while the modal is open, so set it here.
    if (referenceLink) referenceLink.href = bankOfTaiwanRatesUrl(lang);
    dialog.showModal();
    context = branchContext(trigger);
    trackBranch('fx_compare_open', context);
    // Bank-counter order: how many USD first.
    const first = amountInput ?? rateInput;
    first.focus();
    first.select?.();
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
    const result = saveUsdComparison({
      amountText: amountInput?.value ?? '', rateText: rateInput.value, feeText: feeInput?.value ?? '',
    });
    if (!result.ok) {
      showErrors(result.field);
      fields[result.field].input?.focus();
      return;
    }
    const didChange = !sameSettings(before, currentSettings());
    trackBranch('fx_compare_save', context);
    close(didChange);
    // "試算" can read as a one-off estimate: say that the saved numbers are
    // kept on this device and used by every branch, or that they last only
    // for this visit when storage refused them.
    if (didChange) onSaved({ persisted: result.persisted });
  });
  for (const [name, field] of /** @type {[UsdField, typeof fields.rate][]} */ (Object.entries(fields))) {
    field.input?.addEventListener('input', () => {
      edited.add(name);
      showErrors(null);
      updateTotal();
    });
  }
  // After another tab saves, a save here keeps what was typed in this dialog
  // and takes the other tab's values for the untouched fields.
  syncOpenDialog = () => {
    if (!dialog.open) return;
    fillUntouched();
    showErrors(null);
    updateTotal();
  };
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
// rate poll, so the explanation lives in its own static <dialog>, filled from
// the branch named on the trigger. While open it is re-rendered on every
// exchange change (refreshRouteExplanation), so an expired, disabled or
// updated quote, or new settings, never leave old numbers on screen.
// ═══════════════════════════════════════════════════

/** @type {((trigger: HTMLElement|null) => void)|null} */
let openExplanationDialog = null;
/** @type {(() => void)|null} */
let refreshExplanationDialog = null;

/**
 * Re-render the open explanation from current quotes and settings. Call on
 * every exchange change; it does nothing while the dialog is closed.
 */
export function refreshRouteExplanation() {
  refreshExplanationDialog?.();
}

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
  /** @type {{slug: string, brand: 'green'|'orange'}|null} */
  let shown = null;

  /** @param {HTMLElement|null} trigger */
  function open(trigger) {
    const slug = trigger?.dataset?.fxSlug;
    const brand = trigger?.dataset?.fxBrand;
    if (dialog.open || !slug || (brand !== 'green' && brand !== 'orange')) return;
    returnFocus = trigger;
    returnScopeId = /** @type {HTMLElement|null} */ (trigger?.closest?.('#place-detail-body, .loc-card[id]') ?? null)?.id ?? '';
    startedOnBackdrop = false;
    shown = { slug, brand };
    body.innerHTML = renderBody(slug, brand);
    dialog.showModal();
    trackBranch('fx_explanation_open', branchContext(trigger));
    closeButton?.focus();
  }

  function refresh() {
    if (!dialog.open || !shown) return;
    const html = renderBody(shown.slug, shown.brand);
    if (body.innerHTML !== html) body.innerHTML = html;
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
    shown = null;
  });

  openExplanationDialog = open;
  refreshExplanationDialog = refresh;
  return { open, refresh };
}
