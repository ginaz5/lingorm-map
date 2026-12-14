// ═══════════════════════════════════════════════════
// USD vs TWD ROUTE COMPARISON
// Pure math for "bring USD or bring TWD to this branch?". No DOM, no storage.
//
// The user gives what they know before buying USD: the rate they would pay
// in Taiwan (TWD per USD, any fee already folded in) and, optionally, how
// many TWD they plan to exchange (default NT$10,000).
//
// TWD route:  B TWD → B × twdRate THB (branch TWD buying rate).
// USD route:  B TWD → B / cost USD → B × usdRate / cost THB.
// USD wins iff usdRate / cost > twdRate, i.e. cost < usdRate / twdRate.
//
// Rates are integers scaled by RATE_SCALE (1e6), matching the exchange-rate
// contract, so the decision, break-even and THB gap are exact BigInt math.
// ═══════════════════════════════════════════════════

import { RATE_SCALE, parseRateText } from './exchange-rates.js';

/** @typedef {'usd'|'twd'|'even'} RouteVerdict */
/** @typedef {{rateScaledE6:number, displayDecimals:number}} UsdCost */
/**
 * @typedef {Object} RouteComparison
 * @property {number} breakevenScaledE6 largest 0.01-step USD rate at which USD still wins or ties
 * @property {RouteVerdict|null} verdict null when no user rate is given
 * @property {number|null} extraThb whole THB the winning route yields for the budget; null when even or no rate
 */

/** Plausible TWD-per-USD range; anything outside is treated as a typo. */
export const USD_COST_MIN_SCALED_E6 = 20 * RATE_SCALE;
export const USD_COST_MAX_SCALED_E6 = 50 * RATE_SCALE;

/** Differences under 0.1% are within counter rounding, so call them even. */
export const EVEN_THRESHOLD_BPS = 10n;

/** Budget used when the user leaves it blank, and its accepted range. At the
 * minimum, a gap just past the 0.1% even band is still at least ฿1. */
export const DEFAULT_BUDGET_TWD = 10_000;
export const BUDGET_MIN_TWD = 1_000;
export const BUDGET_MAX_TWD = 10_000_000;

const SCALE = BigInt(RATE_SCALE);
const CENT_STEP = BigInt(RATE_SCALE / 100);

/** Chinese IMEs emit full-width digits and punctuation, and "。" for ".".
 * @param {string} text */
function toHalfWidth(text) {
  return text.trim()
    .replace(/[０-９．，]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/。/g, '.');
}

/**
 * Parse the user's TWD-per-USD rate, e.g. "32.15". A single "," is a decimal
 * point (iOS decimal keypads show only the region's separator); in the 20–50
 * range it cannot be a thousands separator. Rejects blanks, signs and values
 * outside the plausible range.
 * @param {unknown} text
 * @returns {UsdCost|null}
 */
export function parseUsdCost(text) {
  if (typeof text !== 'string') return null;
  const halfWidth = toHalfWidth(text);
  const ascii = /^[^.,]*,[^.,]*$/.test(halfWidth) ? halfWidth.replace(',', '.') : halfWidth;
  const parsed = parseRateText(ascii);
  if (!parsed) return null;
  if (parsed.rateScaledE6 < USD_COST_MIN_SCALED_E6 || parsed.rateScaledE6 > USD_COST_MAX_SCALED_E6) return null;
  return parsed;
}

/**
 * Parse a whole-TWD budget such as "30000" or "30,000". Commas are only
 * accepted as thousands separators; decimals and out-of-range values are
 * rejected.
 * @param {unknown} text
 * @returns {number|null}
 */
export function parseBudgetTwd(text) {
  if (typeof text !== 'string') return null;
  let ascii = toHalfWidth(text).replace(/\s+/g, '');
  if (/^\d{1,3}(?:,\d{3})+$/.test(ascii)) ascii = ascii.replaceAll(',', '');
  if (!/^\d+$/.test(ascii)) return null;
  const budget = Number(ascii);
  return budget >= BUDGET_MIN_TWD && budget <= BUDGET_MAX_TWD ? budget : null;
}

/**
 * Canonical text for a parsed rate, keeping the user's precision. Integer
 * formatting so a large scaled value never loses its last decimal.
 * @param {UsdCost} cost
 */
export function formatUsdCost(cost) {
  const unit = 10n ** BigInt(6 - cost.displayDecimals);
  const rounded = (2n * BigInt(cost.rateScaledE6) + unit) / (2n * unit);
  const digits = String(rounded).padStart(cost.displayDecimals + 1, '0');
  return cost.displayDecimals === 0 ? digits
    : `${digits.slice(0, -cost.displayDecimals)}.${digits.slice(-cost.displayDecimals)}`;
}

/**
 * Format a scaled 0.01-step value with exactly two decimals.
 * @param {number} scaledE6
 */
export function formatCents(scaledE6) {
  return (scaledE6 / RATE_SCALE).toFixed(2);
}

/** @param {unknown} value @returns {value is number} */
function isPositiveScaled(value) {
  return Number.isSafeInteger(value) && /** @type {number} */ (value) > 0;
}

/**
 * Compare the two routes at one branch for the user's budget.
 * @param {{usdRateScaledE6:unknown, twdRateScaledE6:unknown, usdCostScaledE6?:number|null, budgetTwd?:number|null}} input
 * @returns {RouteComparison|null} null when either branch rate is unusable
 */
export function compareUsdTwdRoutes({ usdRateScaledE6, twdRateScaledE6, usdCostScaledE6 = null, budgetTwd = null }) {
  if (!isPositiveScaled(usdRateScaledE6) || !isPositiveScaled(twdRateScaledE6)) return null;
  const usd = BigInt(usdRateScaledE6);
  const twd = BigInt(twdRateScaledE6);

  // Floor to a whole cent: "USD wins below X" must stay true for every rate
  // a user can type at the displayed precision.
  const breakeven = (usd * SCALE / twd) / CENT_STEP * CENT_STEP;
  /** @type {RouteComparison} */
  const result = { breakevenScaledE6: Number(breakeven), verdict: null, extraThb: null };
  if (!isPositiveScaled(usdCostScaledE6)) return result;

  const cost = BigInt(usdCostScaledE6);
  // THB per TWD on both routes, multiplied by cost × SCALE to stay integral.
  const viaUsd = usd * SCALE;
  const viaTwd = twd * cost;
  const difference = viaUsd - viaTwd;
  const absDifference = difference < 0n ? -difference : difference;
  /** @type {RouteVerdict} */
  const verdict = absDifference * 10_000n < EVEN_THRESHOLD_BPS * viaTwd ? 'even' : difference > 0n ? 'usd' : 'twd';
  if (verdict === 'even') return { ...result, verdict };

  // THB gap = absDifference × budget / (cost × SCALE), rounded half-up.
  const budget = BigInt(Number.isSafeInteger(budgetTwd) && /** @type {number} */ (budgetTwd) > 0
    ? /** @type {number} */ (budgetTwd) : DEFAULT_BUDGET_TWD);
  const denominator = cost * SCALE;
  const extra = (absDifference * budget * 2n + denominator) / (2n * denominator);
  return { ...result, verdict, extraThb: Number(extra) };
}
