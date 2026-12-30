import { recordPlaceSelection } from '../services/place-history.js';
import { lang, t } from '../core/i18n.js';
import { state } from '../core/state.js';
import {
  getExchangeRateCell,
  canCombineGreenUsd,
  getExchangeBrand,
  isExchangeSortAvailable,
  isExchangeLocation,
  isSupportedLocation,
  EXCHANGE_TYPE,
  syncExchangeControls,
} from '../features/exchange-rates.js';
import { DENOMS } from '../data/exchange-rates.js';
import { getBranchQueryState, getExchangeRateCell1965 } from '../features/exchange-rates-1965-branch.js';
import { DENOMS_1965 } from '../data/exchange-rates-1965.js';
import { compareUsdTwdRoutes, formatCents, formatUsdCost } from '../data/fx-route-compare.js';
import { ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE, USD_COST_TRIGGER_ATTRIBUTE } from '../features/fx-route-compare.js';
import {
  LOCATION_TYPES,
  locationTypeLabel,
} from '../data/location-types.js';
import { trackLocationOpen } from '../services/analytics.js';
import { openPlaceDetail } from './place-detail.js';
import { focusWhenReady } from '../map/viewport.js';
import { showSelectedMarker } from '../map/map.js';
import { renderActiveFilters } from '../features/filter-sheet.js';
import { renderFilterChips } from '../features/filter-chips.js';
import { locationCategoryLabel } from '../data/location-categories.js';
import { locationSearchRank, searchWords } from '../data/location-search.js';

// ISO commit time of data/locations.csv, injected by Vite (see vite.config.js).
// Guarded so non-Vite contexts (Node tests) don't throw a ReferenceError.
const DATA_UPDATED_ISO = typeof __DATA_UPDATED__ !== 'undefined' ? __DATA_UPDATED__ : '';

// Render the data-updated date in UTC, e.g. "2026/07/22 (UTC)".
/** @param {string} iso @returns {string} */
export function formatUpdated(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d).replace(/-/g, '/');
  return `${ymd} (UTC)`;
}

/** @typedef {import('../data/csv-parser.js').LocationRow} LocationRow */

/** @param {string} id @returns {HTMLElement} */
function requiredElement(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el;
}

/** @param {string} id @returns {HTMLInputElement} */
function requiredInput(id) {
  return /** @type {HTMLInputElement} */ (requiredElement(id));
}

/** @param {string} id @returns {HTMLSelectElement} */
function requiredSelect(id) {
  return /** @type {HTMLSelectElement} */ (requiredElement(id));
}

const HEART_PATH = "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z";
/** @param {boolean} active @returns {string} */
export const heartSVG = (active) =>
  `<svg width="18" height="18" viewBox="0 0 24 24"
    fill="${active ? '#e05252' : 'none'}"
    stroke="${active ? '#e05252' : 'currentColor'}"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true"><path d="${HEART_PATH}"/></svg>`;

// ═══════════════════════════════════════════════════
// PUBLICATION HELPERS
// ═══════════════════════════════════════════════════
export const PUBLIC_LOCATION_STATUSES = Object.freeze(['Published']);

/**
 * The single "can this row be shown" check shared by the list, search,
 * favorites, filter counts, destination options and map markers: published,
 * and supported by this build (see isSupportedLocation).
 * @param {LocationRow} row @returns {boolean}
 */
export function isPublicLocation(row) {
  return PUBLIC_LOCATION_STATUSES.includes(row.status) && isSupportedLocation(row);
}

/** @param {LocationRow} row @returns {boolean} */
export function isApproximateCoords(row) {
  return /^(true|yes|1|approx|approximate)$/i.test(String(row.approx || '').trim());
}

// ═══════════════════════════════════════════════════
// SOURCE TAGS
// ═══════════════════════════════════════════════════
/** @param {LocationRow} row @returns {string} */
export function renderSources(row) {
  if (isExchangeLocation(row)) return '';
  const src = row.src || '';
  const srcUrl = row.sourceUrl || '';
  if (!src) return '';
  const tokens = src.split(/\s*[+,]\s*/).map((/** @type {string} */ s) => s.trim()).filter(Boolean);
  const urls = srcUrl.split(/\s*,\s*/).map((/** @type {string} */ s) => s.trim()).filter(Boolean);
  const tags = tokens.map((token, idx) => {
    /** @param {string} label @param {string} url */
    const labelFor = (label, url) => {
      if (label === 'Threads') {
        const handle = (url.match(/threads\.(?:com|net)\/@([^/?#]+)/i) || [])[1];
        if (handle) return `Threads @${handle}`;
      }
      return label;
    };
    // Match "@handle" or "Threads @handle" — link to specific post if available
    const handleMatch = token.match(/@(\S+)$/);
    if (handleMatch) {
      const url = urls[idx] || urls[0] || `https://www.threads.net/@${handleMatch[1]}`;
      return `<a class="src-tag" href="${url}" target="_blank" onclick="event.stopPropagation()">${token}</a>`;
    }
    /** @type {Record<string,string>} */
    const PLATFORM_URLS = {
      'KKday':'https://www.kkday.com','Trip.com':'https://www.trip.com',
      'Threads':'https://www.threads.net','Douban':'https://www.douban.com',
      'Google Maps':'https://maps.google.com',
    };
    const url = urls[idx] || urls[0] || PLATFORM_URLS[token] || '';
    if (url) {
      return `<a class="src-tag" href="${url}" target="_blank" onclick="event.stopPropagation()">${labelFor(token, url)}</a>`;
    }
    return `<span class="src-tag src-tag-plain">${token}</span>`;
  });
  return `<div class="src-tags">${tags.join('')}</div>`;
}

const OFFICIAL_EXCHANGE_URLS = Object.freeze({
  green: 'https://www.superrichthailand.com/exchange-rate',
  orange: 'https://www.superrich1965.com/en/exchange-rate',
});

/** @param {string} value */
function escapeAttribute(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** @param {string|null} iso */
export function formatExchangeCheckedAt(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(part => [part.type, part.value]));
  const datePart = lang === 'zh' ? `${parts.month}/${parts.day}` : `${parts.day}/${parts.month}`;
  return `${datePart} ${parts.hour}:${parts.minute}`;
}

/** Explain only known availability state; the clock describes the schedule,
 * not the cause of a missing quote or a promised next successful update.
 * @param {boolean|null} enabled @param {boolean} expired @param {boolean} orange
 */
function unavailableExchangeMessage(enabled, expired, orange) {
  if (enabled === false) return t('fx_status_disabled');
  if (expired) return t('fx_status_expired');
  const minuteOfDay = ((Math.floor(Date.now() / 60_000) + 7 * 60) % (24 * 60) + 24 * 60) % (24 * 60);
  const offset = orange ? 7 : 0;
  if (minuteOfDay < 8 * 60 + offset || minuteOfDay > 22 * 60 + 30 + offset) {
    return t('fx_status_outside_schedule');
  }
  return t('fx_status_missing');
}

/** @param {string} sort @returns {'green'|'orange'|null} */
function brandForSort(sort) {
  if (DENOMS.includes(/** @type {any} */ (sort))) return 'green';
  if (DENOMS_1965.includes(/** @type {any} */ (sort))) return 'orange';
  return null;
}

/** @param {string} slug @param {string} denom @param {'green'|'orange'} brand */
function exchangeRateCell(slug, denom, brand) {
  return brand === 'green'
    ? getExchangeRateCell(slug, /** @type {'USD_100'|'USD_50'|'TWD'} */ (denom))
    : getExchangeRateCell1965(slug, /** @type {'USD_1965'|'TWD_1965'} */ (denom));
}

/** @param {string} denom @param {'green'|'orange'} brand */
function bestVisibleRate(denom, brand) {
  let best = null;
  for (const index of state.visIdx) {
    const row = state.data[index];
    if (getExchangeBrand(row) !== brand) continue;
    const value = exchangeRateCell(row.id, denom, brand)?.rateScaledE6;
    if (Number.isSafeInteger(value) && (best === null || value > best)) best = value;
  }
  return best;
}

/** Quotes compared per brand. Green prices USD 100 and USD 50 notes at their
 * own rates (never one for the other); orange quotes USD 50/100 together. */
const ROUTE_COMPARE_DENOMS = Object.freeze({
  green: Object.freeze({ usd: 'USD_100', usdFifty: 'USD_50', twd: 'TWD' }),
  orange: Object.freeze({ usd: 'USD_1965', usdFifty: 'USD_1965', twd: 'TWD_1965' }),
});

const INFO_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 11v5M12 8h.01"></path></svg>';

/** A rate as the rate rows show it. @param {{rateScaledE6:number, displayDecimals:number}} cell */
function formatRateCell(cell) {
  return (cell.rateScaledE6 / 1_000_000).toFixed(cell.displayDecimals);
}

/** @param {number} value */
function formatWhole(value) {
  return value.toLocaleString('en-US');
}

/** Compare for one branch with the saved settings. @param {string} slug @param {'green'|'orange'} brand */
function compareForBranch(slug, brand) {
  const denoms = ROUTE_COMPARE_DENOMS[brand];
  if (!denoms) return null;
  const usdCell = exchangeRateCell(slug, denoms.usd, brand);
  const fiftyCell = denoms.usdFifty === denoms.usd ? usdCell : exchangeRateCell(slug, denoms.usdFifty, brand);
  const twdCell = exchangeRateCell(slug, denoms.twd, brand);
  const comparison = compareUsdTwdRoutes({
    usdRateScaledE6: usdCell?.rateScaledE6,
    usdFiftyRateScaledE6: fiftyCell?.rateScaledE6 ?? null,
    twdRateScaledE6: twdCell?.rateScaledE6,
    usdCostScaledE6: state.fxUsdCost?.rateScaledE6 ?? null,
    usdAmount: state.fxUsdAmount,
    feeTwd: state.fxFeeTwd,
  });
  return comparison && usdCell && twdCell ? { comparison, denoms, usdCell, fiftyCell, twdCell } : null;
}

/**
 * The USD notes a comparison prices, e.g. "USD 100", "USD 100、USD 50" or
 * orange's "USD 50/100".
 * @param {{usd:string, usdFifty:string}} denoms
 * @param {{hundredsUsd:number, fiftyUsd:number}} comparison
 */
function usdNotesLabel(denoms, comparison) {
  if (denoms.usdFifty === denoms.usd) return t(`fx_denom_${denoms.usd.toLowerCase()}`);
  if (comparison.fiftyUsd > 0 && comparison.hundredsUsd > 0) {
    return `${t('fx_denom_usd_100')}${lang === 'en' ? ', ' : '、'}${t('fx_denom_usd_50')}`;
  }
  return comparison.fiftyUsd > 0 ? t('fx_denom_usd_50') : t('fx_denom_usd_100');
}

/** Up to four decimals, trailing zeros trimmed to two. @param {number} scaledE6 */
function formatAverageRate(scaledE6) {
  return (Math.round(scaledE6 / 100) / 10_000).toFixed(4).replace(/(\.\d\d\d?)0+$/, '$1').replace(/(\.\d\d)0$/, '$1');
}

/**
 * Body of the "How is it calculated?" dialog for one branch: what the bank
 * charges for the USD, what each route gets at this branch, the result, the
 * break-even and where the user's own per-dollar cost sits against it. Every
 * number comes from the same comparison the panel shows, so the steps add up
 * to the panel's verdict.
 * @param {string} slug @param {'green'|'orange'} brand
 */
export function renderRouteExplanation(slug, brand) {
  if (!ROUTE_COMPARE_DENOMS[brand]) return '';
  const found = compareForBranch(slug, brand);
  if (!found || !Number.isInteger(found.usdCell.displayDecimals) || !Number.isInteger(found.twdCell.displayDecimals)) {
    return `<p class="fx-explain-intro">${t('fx_explain_unavailable')}</p>`;
  }
  const { comparison, denoms, usdCell, fiftyCell, twdCell } = found;
  const amount = formatWhole(comparison.usdAmount);
  if (comparison.missingFifty || comparison.usdThb === null || comparison.usdPerDollarScaledE6 === null) {
    return `<p class="fx-explain-intro">${t('fx_compare_no_fifty', amount)}</p>`;
  }
  const usdRate = formatRateCell(usdCell);
  const twdRate = formatRateCell(twdCell);
  const green = denoms.usdFifty !== denoms.usd;
  const usesFifty = green && comparison.fiftyUsd > 0;
  const fiftyRate = usesFifty && fiftyCell && Number.isInteger(fiftyCell.displayDecimals) ? formatRateCell(fiftyCell) : usdRate;
  // The USD line names each note's own rate.
  const usdLine = usesFifty && comparison.hundredsUsd > 0
    ? t('fx_explain_usd_mixed', formatWhole(comparison.hundredsUsd), usdRate, formatWhole(comparison.fiftyUsd), fiftyRate, formatWhole(comparison.usdThb))
    : t('fx_explain_usd', amount, usesFifty ? fiftyRate : usdRate, formatWhole(comparison.usdThb));
  // Per-USD THB on the USD route: a quoted rate, or the average for mixed notes.
  const perDollar = usesFifty && comparison.hundredsUsd > 0 ? formatAverageRate(comparison.usdPerDollarScaledE6)
    : usesFifty ? fiftyRate : usdRate;
  const breakeven = formatCents(comparison.breakevenScaledE6);
  /** @type {string[]} */
  const steps = [];
  if (state.fxUsdCost && comparison.verdict && comparison.totalTwd !== null && comparison.twdThb !== null
      && comparison.costPerDollarScaledE6 !== null) {
    const rate = formatUsdCost(state.fxUsdCost);
    const total = formatWhole(comparison.totalTwd);
    steps.push(comparison.feeTwd
      ? t('fx_explain_buy_fee', amount, rate, formatWhole(comparison.feeTwd), total)
      : t('fx_explain_buy', amount, rate, total));
    steps.push(usdLine);
    steps.push(t('fx_explain_twd', total, twdRate, formatWhole(comparison.twdThb)));
    steps.push(comparison.verdict === 'even' ? t('fx_explain_result_even')
      : t(`fx_explain_result_${comparison.verdict}`, formatWhole(comparison.extraThb ?? 0)));
    // Neutral break-even, then the user's own per-dollar cost (fee included)
    // with the direction that matches the verdict; none when about the same.
    steps.push(t('fx_explain_breakeven', perDollar, twdRate, breakeven));
    const ownCost = formatCents(comparison.costPerDollarScaledE6);
    steps.push(comparison.verdict === 'usd' ? t('fx_explain_your_cost_below', ownCost, breakeven)
      : comparison.verdict === 'twd' ? t('fx_explain_your_cost_above', ownCost, breakeven)
        // Both shown values are rounded to cents, so comparing them in words
        // could contradict the exact 0.1% test; the result line says it.
        : t('fx_explain_your_cost_even', ownCost));
  } else {
    steps.push(t('fx_explain_buy_pending', amount));
    steps.push(usdLine);
    steps.push(t('fx_explain_twd_pending', twdRate));
    steps.push(t('fx_explain_cost_per_dollar'));
    steps.push(t('fx_explain_breakeven_pending', perDollar, twdRate, breakeven, amount));
  }
  const intro = t('fx_explain_intro', usdNotesLabel(denoms, comparison), t(`fx_denom_${denoms.twd.toLowerCase()}`));
  return `<p class="fx-explain-intro">${intro}</p>
    <ol class="fx-explain-steps">${steps.map(step => `<li>${step}</li>`).join('')}</ol>
    ${state.fxUsdAmount === null ? `<p class="fx-explain-note">${t('fx_explain_amount_default')}</p>` : ''}
    <p class="fx-explain-note">${t('fx_explain_note')}</p>`;
}

/**
 * "Bring USD or TWD?" for one branch, in one format everywhere: without a
 * saved rate it shows the break-even rate; with one it names the better
 * route and the extra THB for the USD the user buys (default USD 1,000).
 * Renders nothing unless both the USD and TWD quotes are valid.
 *
 * `compact` (list cards) is the verdict line alone; the place detail adds the
 * question with the ⓘ, the user's cost and the edit button.
 * @param {string} slug @param {'green'|'orange'} brand
 * @param {{compact?: boolean}} [options]
 */
export function renderRouteCompare(slug, brand, { compact = false } = {}) {
  const found = compareForBranch(slug, brand);
  if (!found) return '';
  const { comparison } = found;
  const amount = formatWhole(comparison.usdAmount);
  const { verdict: route } = comparison;
  // USD 1,000 can also mean twenty $50 bills. Name the $100 assumption
  // when a green branch quotes them differently or lacks a $50 quote.
  const notes = !route && brand === 'green' && !comparison.fiftyUsd && !canCombineGreenUsd(slug)
    ? t('fx_compare_hundreds') : '';
  // The amount needs a USD 50 note this branch does not quote: say so rather
  // than pricing it at the USD 100 rate. Before a rate is saved, give the
  // break-even as a rule for the amount it was worked out for (USD 50 notes
  // can move it) against the fee-included cost per dollar. Below it USD wins
  // or ties, since the break-even is floored to the cent.
  const verdict = comparison.missingFifty ? t('fx_compare_no_fifty', amount)
    : route === 'usd' || route === 'twd' ? t(`fx_compare_${route}`, amount, formatWhole(comparison.extraThb ?? 0))
      : route === 'even' ? t('fx_compare_even')
        : t('fx_compare_breakeven', amount, formatCents(comparison.breakevenScaledE6), notes);
  const verdictLine = `<div class="fx-compare-verdict${route ? ` is-${route}` : ''}">${verdict}</div>`;
  if (compact) return `<div class="fx-compare is-compact">${verdictLine}</div>`;

  const hasRate = !!(state.fxUsdCost && route && comparison.totalTwd !== null);
  // The user's total cost, fee included; the rate, fee and break-even are in the ⓘ.
  const basis = hasRate ? t('fx_compare_your_cost', amount, formatWhole(/** @type {number} */ (comparison.totalTwd))) : '';
  // With a saved rate the button edits it, including when this branch cannot
  // price the chosen amount, so the user can change the amount from here.
  const button = state.fxUsdCost
    ? `<button type="button" class="fx-compare-edit" ${USD_COST_TRIGGER_ATTRIBUTE} aria-label="${t('fx_compare_edit_aria')}" onclick="event.stopPropagation();openUsdCostDialog(this)">${t('fx_compare_edit')}</button>`
    : `<button type="button" class="fx-compare-set" ${USD_COST_TRIGGER_ATTRIBUTE} onclick="event.stopPropagation();openUsdCostDialog(this)">${t('fx_compare_set_cost')}</button>`;
  const infoButton = `<button type="button" class="fx-compare-info" ${ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE} data-fx-slug="${escapeAttribute(slug)}" data-fx-brand="${brand}" aria-label="${t('fx_explain_btn')}" aria-haspopup="dialog" onclick="event.stopPropagation();openRouteExplanation(this)">${INFO_ICON}</button>`;
  return `<div class="fx-compare">
      <div class="fx-compare-label">${t('fx_compare_label')}${infoButton}</div>
      ${verdictLine}
      <div class="fx-compare-detail">${basis ? `<span>${basis}</span> ` : ''}${button}</div>
    </div>`;
}

/**
 * @param {LocationRow} row
 * @param {{compact?: boolean}} [options] compact: list-card variant of the USD/TWD line
 */
export function renderExchangeRates(row, { compact = false } = {}) {
  const brand = getExchangeBrand(row);
  if (!brand) return '';
  const orange = brand === 'orange';
  const queried = orange ? getBranchQueryState(row.id) : undefined;
  const brandState = orange ? {
    enabled: queried?.quote ? true : state.exchange1965Enabled, completedAt: queried?.quote?.completedAt ?? null,
    ratesLoading: false, hasUsableSnapshot: !!queried?.quote,
  } : {
    enabled: state.exchangeRatesEnabled,
    completedAt: state.exchangeCompletedAt,
    ratesLoading: state.exchangeRatesLoading,
    hasUsableSnapshot: state.exchangeHasUsableSnapshot,
  };
  const combinedUsd = !orange && canCombineGreenUsd(row.id);
  const denoms = orange ? DENOMS_1965 : DENOMS.filter(denom => !combinedUsd || denom !== 'USD_50');
  const checked = formatExchangeCheckedAt(brandState.completedAt);
  const activeSort = brandState.enabled === true && brandForSort(state.exchangeSort) === brand
    ? state.exchangeSort : null;
  const best = activeSort ? bestVisibleRate(activeSort, brand) : null;
  let hasValidRate = false;
  const rows = denoms.map(denom => {
    const cell = brandState.hasUsableSnapshot ? exchangeRateCell(row.id, denom, brand) : null;
    const valid = Number.isSafeInteger(cell?.rateScaledE6) && Number.isInteger(cell?.displayDecimals);
    hasValidRate ||= valid;
    const value = valid
      ? (cell.rateScaledE6 / 1_000_000).toFixed(cell.displayDecimals)
      : t('fx_unavailable');
    const currency = denom === 'TWD' || denom === 'TWD_1965' ? 'TWD' : 'USD';
    const matchesSort = activeSort === denom || (combinedUsd && denom === 'USD_100' && activeSort === 'USD_50');
    const isBest = matchesSort && valid && best !== null && cell.rateScaledE6 === best;
    const denomLabel = combinedUsd && denom === 'USD_100' ? 'fx_denom_usd_combined' : `fx_denom_${denom.toLowerCase()}`;
    return `<div class="fx-rate-row">
      <span class="fx-denom">${t(denomLabel)}</span>
      <span class="fx-value${valid ? '' : ' is-unavailable'}">${isBest ? `<span class="fx-best">${t('fx_best')}</span> ` : ''}${valid ? t('fx_rate_value', currency, value) : value}</span>
    </div>`;
  }).join('');
  const loading = brandState.ratesLoading && !brandState.hasUsableSnapshot
    ? `<div class="fx-loading">${t('fx_loading')}</div>` : '';
  const unavailable = !hasValidRate && !loading
    ? `<p class="fx-status"${brandState.enabled !== null ? ' data-fx-unavailable' : ''}>${unavailableExchangeMessage(brandState.enabled,
      orange ? queried?.reason === 'expired' : state.exchangeRatesExpired, orange)}</p>` : '';
  const checkedTime = checked && brandState.hasUsableSnapshot
    ? `<time class="fx-checked" datetime="${escapeAttribute(brandState.completedAt || '')}">${t('fx_checked', checked)}</time>` : '';
  // The update window only helps explain a missing quote; with valid rates
  // the update time is enough.
  const schedule = hasValidRate ? '' : `<div class="fx-schedule">${t(orange ? 'fx_schedule_1965' : 'fx_schedule')}</div>`;
  const updateInfo = checkedTime || schedule ? `<div class="fx-update-info">${checkedTime}${schedule}</div>` : '';
  // List cards stay short; the disclaimer and official link live in the place detail.
  const meta = compact ? '' : `
    <div class="fx-meta">
      <span class="fx-disclaimer">${t('fx_disclaimer')}</span>
      <a href="${OFFICIAL_EXCHANGE_URLS[brand]}" target="_blank" rel="noopener" aria-label="${t(orange ? 'fx_source_note_1965' : 'fx_source_note')}" onclick="event.stopPropagation()">${t('fx_source_link')}</a>
    </div>`;
  // Lists hold many of these regions: name each one after its branch so
  // screen-reader landmark lists can tell them apart (axe landmark-unique).
  const branchName = (lang === 'zh' ? row.nameZh : row.nameEn) || row.nameEn || row.nameZh || '';
  const panelLabel = branchName ? t('fx_panel_label_named', branchName) : t('fx_panel_label');
  return `<section class="fx-panel${orange ? ' is-exchange-orange' : ''}" data-fx-branch="${escapeAttribute(row.id)}" aria-label="${escapeAttribute(panelLabel)}">
    <div class="fx-brand">${t(orange ? 'fx_brand_orange' : 'fx_brand_green')}</div>
    ${loading}
    <div class="fx-rates${loading ? ' is-loading' : ''}"${hasValidRate ? ' data-fx-available' : ''}>${rows}</div>
    ${unavailable}
    ${brandState.hasUsableSnapshot ? renderRouteCompare(row.id, brand, { compact }) : ''}
    ${updateInfo}${meta}
  </section>`;
}

/**
 * @param {number[]} indexes
 * @param {'default'|'USD_100'|'USD_50'|'TWD'|'USD_1965'|'TWD_1965'} sort
 */
export function sortVisibleIndexes(indexes, sort) {
  if (sort === 'default') return [...indexes];
  const targetBrand = brandForSort(sort);
  if (!targetBrand) return [...indexes];
  return [...indexes].sort((leftIndex, rightIndex) => {
    const left = state.data[leftIndex];
    const right = state.data[rightIndex];
    const leftBrand = getExchangeBrand(left);
    const rightBrand = getExchangeBrand(right);
    const leftTarget = leftBrand === targetBrand;
    const rightTarget = rightBrand === targetBrand;
    if (leftTarget !== rightTarget) return leftTarget ? -1 : 1;
    if (!leftTarget) {
      if ((leftBrand !== null) !== (rightBrand !== null)) return leftBrand !== null ? -1 : 1;
      if (leftBrand !== null && rightBrand !== null) return left.id.localeCompare(right.id);
      return leftIndex - rightIndex;
    }
    const leftRate = exchangeRateCell(left.id, sort, targetBrand)?.rateScaledE6;
    const rightRate = exchangeRateCell(right.id, sort, targetBrand)?.rateScaledE6;
    const leftValid = Number.isSafeInteger(leftRate);
    const rightValid = Number.isSafeInteger(rightRate);
    if (leftValid !== rightValid) return leftValid ? -1 : 1;
    if (leftValid && rightValid && leftRate !== rightRate) return rightRate - leftRate;
    return left.id.localeCompare(right.id);
  });
}

// ═══════════════════════════════════════════════════
// LOCATION ACTIONS + PLACE DETAIL CONTENT
// ═══════════════════════════════════════════════════
/**
 * @param {number} i
 * @param {import('../data/csv-parser.js').LocationRow} row
 * @param {'list_card'|'popup'} source
 * @returns {string}
 */
function renderLocationActions(i, row, source) {
  const hasCoords = parseFloat(row.lat) && parseFloat(row.lng);
  return `<div class="popup-actions">
    <button class="fav-btn${state.favorites.has(row.id) ? ' fav-active' : ''}"
      data-fav-id="${row.id}"
      aria-pressed="${state.favorites.has(row.id)}"
      aria-label="${t(state.favorites.has(row.id) ? 'favorite_remove' : 'favorite_add')}"
      onclick="toggleFavorite('${row.id}', event, '${source}')">
      ${heartSVG(state.favorites.has(row.id))}
    </button>
    ${hasCoords ? `
    <button class="popup-nav-btn" onclick="event.stopPropagation();openNavigation(${i}, '${source}')" aria-label="${t('nav_btn')}">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 3l-7.5 18-3-7.5L3 11 21 3z"/></svg>
    </button>
    <button class="popup-maps-btn" onclick="event.stopPropagation();openInGoogleMaps(${i}, '${source}')" aria-label="${t('open_maps_btn')}">
      <svg width="12" height="14" viewBox="0 0 48 56" aria-hidden="true"><path d="M24 2C13.5 2 5 10.5 5 21c0 14 19 33 19 33S43 35 43 21C43 10.5 34.5 2 24 2z" fill="#34A853"/><path d="M24 2 L5 21 L24 21 Z" fill="#EA4335"/><path d="M24 2 L43 21 L24 21 Z" fill="#4285F4"/><path d="M5 21 L24 21 L24 40 Z" fill="#FBBC04"/><circle cx="24" cy="21" r="8" fill="white"/></svg>
    </button>` : ''}
  </div>`;
}

const NAV_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 3l-7.5 18-3-7.5L3 11 21 3z"/></svg>';
const MAPS_ICON = '<svg viewBox="0 0 48 56" aria-hidden="true"><path d="M24 2C13.5 2 5 10.5 5 21c0 14 19 33 19 33S43 35 43 21C43 10.5 34.5 2 24 2z" fill="#34A853"/><path d="M24 2 L5 21 L24 21 Z" fill="#EA4335"/><path d="M24 2 L43 21 L24 21 Z" fill="#4285F4"/><path d="M5 21 L24 21 L24 40 Z" fill="#FBBC04"/><circle cx="24" cy="21" r="8" fill="white"/></svg>';
const SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>';

/**
 * Round, labelled action buttons under the place title. Analytics keeps the
 * historical `popup` interaction source for this view so reports stay
 * comparable with the InfoWindow era.
 * @param {number} i
 * @param {LocationRow} row
 * @returns {string}
 */
function renderPlaceActions(i, row) {
  const hasCoords = parseFloat(row.lat) && parseFloat(row.lng);
  const isFav = state.favorites.has(row.id);
  /** @param {string} icon @param {string} label */
  const content = (icon, label) =>
    `<span class="place-action-icon">${icon}</span><span class="place-action-label">${label}</span>`;
  return `<div class="place-actions" role="group" aria-label="${t('place_actions')}">
    ${hasCoords ? `<button type="button" class="place-action is-primary" onclick="openNavigation(${i}, 'popup')">${content(NAV_ICON, t('nav_btn'))}</button>` : ''}
    <button type="button" class="place-action fav-btn${isFav ? ' fav-active' : ''}" data-fav-id="${row.id}"
      aria-pressed="${isFav}" onclick="toggleFavorite('${row.id}', event, 'popup')">${content(heartSVG(isFav), t('save_btn'))}</button>
    ${hasCoords ? `<button type="button" class="place-action" onclick="openInGoogleMaps(${i}, 'popup')">${content(MAPS_ICON, t('open_maps_btn'))}</button>` : ''}
    <button type="button" class="place-action" onclick="sharePlace(${i}, 'popup')">${content(SHARE_ICON, t('share_btn'))}</button>
  </div>`;
}

/**
 * Full place view rendered into #place-detail-body: title, collection badges,
 * actions, the complete notes, exchange rates, and sources.
 * @param {number} i
 * @returns {string}
 */
export function buildPlaceDetailContent(i) {
  const row = state.data[i];
  const name = lang === 'zh' ? row.nameZh : row.nameEn;
  const notes = lang === 'zh' ? row.notesZh : row.notesEn;
  const cat = lang === 'zh' ? row.catZh : row.catEn;
  const type = row.type ? locationTypeLabel(row.type, lang) : '';
  const approx = isApproximateCoords(row);
  return `<div class="place-content">
    <div class="place-head">
      <div class="place-icon" aria-hidden="true">${row.icon}</div>
      <div class="place-title-wrap">
        <h2 class="place-name" id="place-detail-title" tabindex="-1">${name}</h2>
        ${row.alt ? `<div class="place-alt">${row.alt}</div>` : ''}
      </div>
    </div>
    <div class="badges place-badges">
      ${cat ? `<span class="badge b-cat">${cat}</span>` : ''}
      ${type ? `<span class="badge ${isExchangeLocation(row) ? `b-exchange${getExchangeBrand(row) === 'orange' ? ' is-exchange-orange' : ''}` : 'b-label'}">${type}</span>` : ''}
    </div>
    ${renderPlaceActions(i, row)}
    <div class="place-notes">${notes}</div>
    ${renderExchangeRates(row)}
    ${approx ? `<div class="approx-tag">${t('approx')}</div>` : ''}
    ${renderSources(row)}
  </div>`;
}

// ═══════════════════════════════════════════════════
// CARD LIST
// ═══════════════════════════════════════════════════
/**
 * List cards clamp notes to two lines, so blank separator lines would waste
 * that budget. The place detail keeps the notes exactly as authored.
 * @param {string} notes
 * @returns {string}
 */
export function compactCardNotes(notes) {
  return (notes || '').trim().replace(/\n[ \t]*(?:\n[ \t]*)+/g, '\n');
}

// The markup last written to each list. Reading innerHTML back never equals it:
// the browser re-serializes attributes and entities, so comparing against the
// DOM would rebuild every card on each rate refresh. In-place updates (favorite
// hearts, the active card) follow the same state the markup is rendered from.
/** @type {WeakMap<HTMLElement, string>} */
const renderedListMarkup = new WeakMap();

/** Preserve keyboard position when a rate refresh replaces card markup.
 * @param {HTMLElement} list @param {string} html
 */
function setListContent(list, html) {
  if (renderedListMarkup.get(list) === html) return;
  renderedListMarkup.set(list, html);
  const focused = /** @type {HTMLElement|null} */ (document.activeElement);
  const cardId = focused?.closest?.('.loc-card')?.id;
  const originalScope = cardId ? document.getElementById(cardId) ?? list : list;
  const identity = focused && list.contains?.(focused)
    ? ['id', 'data-fav-id', 'href', 'onclick'].map(attribute => ({
      attribute, value: focused.getAttribute(attribute),
    })).find(item => item.value !== null) : null;
  const matchIndex = identity && focused ? [...(originalScope.querySelectorAll?.('button, a, [tabindex]') ?? [])]
    .filter(element => element.getAttribute(identity.attribute) === identity.value).indexOf(focused) : -1;
  const scrollTop = list.scrollTop;
  list.innerHTML = html;
  if (identity) {
    const scope = cardId ? document.getElementById(cardId) : list;
    const matches = [...(scope?.querySelectorAll?.('button, a, [tabindex]') ?? [])]
      .filter(element => element.getAttribute(identity.attribute) === identity.value);
    const target = matches[Math.max(0, matchIndex)];
    /** @type {HTMLElement|undefined} */ (target)?.focus({ preventScroll: true });
    if (!target) list.focus?.({ preventScroll: true });
  }
  list.scrollTop = scrollTop;
}

export function renderList() {
  const list = requiredElement('loc-list');
  if (state.isLoading) {
    setListContent(list, `<div class="empty"><div class="loading-spinner"></div>${t('sheet_loading')}</div>`);
    return;
  }
  if (state.locationLoadFailed && !state.locationsLoaded) {
    setListContent(list, `<div class="empty" role="status">
      <div class="empty-title">${t('locations_load_failed')}</div>
      <p class="empty-hint">${t('locations_load_hint')}</p>
      <button type="button" id="locations-retry" class="empty-action" data-empty-action="retry-load">${t('locations_retry')}</button>
    </div>`);
    return;
  }
  if (!state.visIdx.length) {
    const noFavorites = state.favFilterOn && state.favorites.size === 0;
    const hasNarrowingFilters = !!(
      /** @type {HTMLInputElement|null} */ (document.getElementById('search'))?.value.trim() ||
      /** @type {HTMLSelectElement|null} */ (document.getElementById('cat-filter'))?.value ||
      /** @type {HTMLSelectElement|null} */ (document.getElementById('label-filter'))?.value ||
      state.selectedDestinations.size
    );
    const action = noFavorites ? 'browse-all' : hasNarrowingFilters ? 'clear-filters'
      : state.favFilterOn ? 'browse-all' : null;
    setListContent(list, `<div class="empty"><div class="empty-icon">${noFavorites ? '♡' : '🔍'}</div>
      <div class="empty-title">${t(noFavorites ? 'empty_favorites' : 'empty')}</div>
      ${noFavorites ? `<p class="empty-hint">${t('empty_favorites_hint')}</p>` : ''}
      ${action ? `<button type="button" class="empty-action" data-empty-action="${action}">${t(action === 'browse-all' ? 'empty_browse_all' : 'empty_clear_filters')}</button>` : ''}
    </div>`);
    return;
  }
  setListContent(list, state.visIdx.map(i => {
    const row = state.data[i];
    const name = lang === 'zh' ? row.nameZh : row.nameEn;
    const notes = lang === 'zh' ? row.notesZh : row.notesEn;
    const cat = lang === 'zh' ? row.catZh : row.catEn;
    const type = row.type ? locationTypeLabel(row.type, lang) : '';
    const approx = isApproximateCoords(row);
    return `<div class="loc-card${state.activeIdx === i ? ' active' : ''}" id="card-${i}" tabindex="-1" onclick="activateCard(${i})">
      <div class="card-head">
        <div class="card-icon">${row.icon}</div>
        <div class="card-title-wrap">
          <button type="button" class="card-name card-open" id="card-open-${i}" onclick="event.stopPropagation();activateCard(${i})">${name}</button>
          ${row.alt ? `<div class="card-alt">${row.alt}</div>` : ''}
        </div>
      </div>
      <div class="badges">
        ${cat ? `<span class="badge b-cat">${cat}</span>` : ''}
        ${type ? `<span class="badge ${isExchangeLocation(row) ? `b-exchange${getExchangeBrand(row) === 'orange' ? ' is-exchange-orange' : ''}` : 'b-label'}">${type}</span>` : ''}
      </div>
      <div class="card-notes">${compactCardNotes(notes)}</div>
      ${renderExchangeRates(row, { compact: true })}
      ${approx ? `<div class="approx-tag">${t('approx')}</div>` : ''}
      ${renderSources(row)}
      <div class="card-footer">
        ${renderLocationActions(i, row, 'list_card')}
      </div>
    </div>`;
  }).join(''));
}

/**
 * Select a place: open its detail view, then centre it in the uncovered part
 * of the map. List cards zoom to the place; marker taps keep the user's zoom
 * and only pan the marker clear of the panel.
 * @param {number} i
 * @param {{ zoomToPlace?: boolean, source?: 'list_card'|'map_marker'|'shared_link', track?: boolean }} [options]
 */
export function activateCard(i, options = {}) {
  const row = state.data[i];
  if (!row) return;
  state.activeIdx = i;
  if (options.track !== false) trackLocationOpen(row, options.source || 'list_card');
  // Panel first: the map insets depend on the sheet / side panel it reveals.
  openPlaceDetail(i);
  recordPlaceSelection(row.id);

  const lat = parseFloat(row.lat), lng = parseFloat(row.lng);
  if (lat && lng) {
    focusWhenReady({ lat, lng }, options.zoomToPlace === false ? {} : { zoom: 15 });
    // Drawn even when the place's own marker is inside a cluster.
    showSelectedMarker(i);
  }

  document.querySelectorAll('.loc-card').forEach(c => c.classList.remove('active'));
  state.markers.forEach((marker, markerIndex) => {
    marker?.__markerContent?.classList.toggle('active', markerIndex === i);
  });
  document.getElementById('card-' + i)?.classList.add('active');
}

/**
 * @param {LocationRow} row
 * @param {string} query
 * @param {string} category
 * @param {string} type
 */
export function matchesLocationFilters(row, query, category, type) {
  if (!isPublicLocation(row)) return false;
  if (state.favFilterOn && !state.favorites.has(row.id)) return false;
  // An undecided shared list shows only its own places (features/shared-favorites.js).
  if (state.sharedFavorites && !state.sharedFavorites.has(row.id)) return false;

  const queryHit = locationSearchRank(row, searchWords(query)) >= 0;
  const categoryHit = !category || row.catEn === category;
  const typeHit = !type || row.type === type;
  const destinationHit =
    state.selectedDestinations.size === 0 ||
    state.selectedDestinations.has(row.destinationKey);

  return queryHit && categoryHit && typeHit && destinationHit;
}

/**
 * Exchange branches are a side service: about a third of all places, and the
 * only coloured markers, so by default they would hide what the map is about.
 * They appear once the visitor asks for them, by any route that can name one.
 * A rate sort is not listed here because main.js always pairs it with the
 * exchange label; the sort resets by itself when quotes expire, and that must
 * not take the branches away from someone reading them.
 * @param {string} query
 * @param {string} type
 */
function wantsExchangeLocations(query, type) {
  return type === EXCHANGE_TYPE || query.trim() !== '' ||
    state.favFilterOn || state.sharedFavorites !== null;
}

export function applyFilters() {
  const query = requiredInput('search').value;
  const category = requiredSelect('cat-filter').value;
  const type = requiredSelect('label-filter').value;
  state.visIdx = [];
  state.data.forEach((row, i) => {
    if (matchesLocationFilters(row, query, category, type)) state.visIdx.push(i);
  });
  if (!wantsExchangeLocations(query, type)) {
    const places = state.visIdx.filter(i => !isExchangeLocation(state.data[i]));
    // Some destinations only have exchange branches; list those, not nothing.
    if (places.length) state.visIdx = places;
  }
  // A search for a place's name should not list it after places that only
  // match by category or city, or mention the word in their notes. Each group
  // keeps the snapshot order, and an explicit exchange-rate sort below still
  // takes precedence (stable sort).
  const words = searchWords(query);
  if (words.length) {
    const ranks = new Map(state.visIdx.map(i => [i, locationSearchRank(state.data[i], words)]));
    state.visIdx.sort((a, b) => (ranks.get(a) ?? 0) - (ranks.get(b) ?? 0));
  }
  if (isExchangeSortAvailable(state.exchangeSort)) {
    state.visIdx = sortVisibleIndexes(state.visIdx, state.exchangeSort);
  }
  syncExchangeControls();
  renderList();
  const unavailable = state.isLoading || (state.locationLoadFailed && !state.locationsLoaded);
  requiredElement('result-info').textContent = unavailable ? '' : t('count', state.visIdx.length);
  const updatedEl = document.getElementById('last-updated');
  if (updatedEl) {
    const updated = formatUpdated(DATA_UPDATED_ISO);
    updatedEl.textContent = unavailable || !updated ? '' : t('updated', updated);
  }
  renderActiveFilters();
  renderFilterChips();
}

// ═══════════════════════════════════════════════════
// i18n — SELECT HELPERS + UI UPDATER
// ═══════════════════════════════════════════════════
/** @param {HTMLSelectElement} sel @param {string} html */
export function rebuildSelect(sel, html) {
  const prev = sel.value;
  sel.innerHTML = html;
  sel.value = prev;
}

export function updateLangUI() {
  document.querySelectorAll('[data-i18n],[data-i18n-html],[data-i18n-ph],[data-i18n-aria]').forEach(rawEl => {
    const el = /** @type {HTMLElement} */ (rawEl);
    if (el.dataset.i18n) { const v = t(el.dataset.i18n); if (v !== el.dataset.i18n) el.textContent = v; }
    else if (el.dataset.i18nHtml) { const v = t(el.dataset.i18nHtml); if (v !== el.dataset.i18nHtml) el.innerHTML = v; }
    else if (el.dataset.i18nPh) { const v = t(el.dataset.i18nPh); if (v !== el.dataset.i18nPh) /** @type {HTMLInputElement|HTMLTextAreaElement} */ (el).placeholder = v; }
    else if (el.dataset.i18nAria) { const v = t(el.dataset.i18nAria); if (v !== el.dataset.i18nAria) el.setAttribute('aria-label', v); }
  });
  // Page language for assistive tech and the menu's language switch (CSS).
  const root = document.documentElement;
  if (root) {
    root.lang = lang === 'zh' ? 'zh-TW' : 'en';
    root.dataset.lang = lang;
  }
  const langBtnLabel = document.getElementById('lang-btn-label');
  if (langBtnLabel) langBtnLabel.textContent = t('lang_btn');
}

export function buildCatFilter() {
  /** @type {Map<string, number>} */
  const categoryCounts = new Map();
  state.data
    .filter(isPublicLocation)
    .forEach(row => {
      const category = row.catEn;
      if (category) categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
    });
  const catFilter = /** @type {HTMLSelectElement|null} */ (document.getElementById('cat-filter'));
  if (!catFilter) throw new Error('Missing required element #cat-filter');
  rebuildSelect(
    catFilter,
    `<option value="">${t('all_cat')}</option>` +
    [...categoryCounts.keys()].sort((a, b) => locationCategoryLabel(a, lang).localeCompare(locationCategoryLabel(b, lang))).map(category =>
      `<option value="${category}">${t('filter_option_count', locationCategoryLabel(category, lang), categoryCounts.get(category) ?? 0)}</option>`
    ).join('')
  );
}

export function buildTypeFilter() {
  /** @type {Map<string, number>} */
  const typeCounts = new Map();
  state.data
    .filter(isPublicLocation)
    .forEach(row => {
      if (row.type) typeCounts.set(row.type, (typeCounts.get(row.type) ?? 0) + 1);
    });
  const typeFilter = /** @type {HTMLSelectElement|null} */ (document.getElementById('label-filter'));
  if (!typeFilter) throw new Error('Missing required element #label-filter');
  rebuildSelect(
    typeFilter,
    `<option value="">${t('all_labels')}</option>` +
    LOCATION_TYPES
      .filter(type => typeCounts.has(type))
      .map(type => `<option value="${type}">${t('filter_option_count', locationTypeLabel(type, lang), typeCounts.get(type) ?? 0)}</option>`)
      .join('')
  );
}
