// ═══════════════════════════════════════════════════
// USD vs TWD ROUTE COMPARISON
// Pure math for "bring USD or bring TWD to this branch?". No DOM, no storage.
//
// TWD route:  1 TWD → twdRate THB (branch TWD buying rate).
// USD route:  1 TWD → 1/cost USD (user's Taiwan purchase cost, TWD per USD)
//             → usdRate/cost THB (branch USD buying rate).
// USD wins iff usdRate / cost > twdRate, i.e. cost < usdRate / twdRate.
//
// Every input is an integer scaled by RATE_SCALE (1e6), matching the
// exchange-rate contract, so the decision, break-even and THB amount are all
// exact BigInt arithmetic.
// ═══════════════════════════════════════════════════

import { RATE_SCALE, parseRateText } from './exchange-rates.js';

/** @typedef {'usd'|'twd'|'even'} RouteVerdict */
/**
 * @typedef {Object} RouteComparison
 * @property {number} breakevenScaledE6 largest 0.01-step USD cost at which USD still wins or ties
 * @property {RouteVerdict|null} verdict null when no user cost is given
 * @property {number|null} extraThbPer10kTwd extra THB the winning route yields per NT$10,000
 */

/** Plausible TWD-per-USD range; anything outside is treated as a typo. */
export const USD_COST_MIN_SCALED_E6 = 20 * RATE_SCALE;
export const USD_COST_MAX_SCALED_E6 = 50 * RATE_SCALE;

/** Differences under 0.1% are within counter rounding, so call them even. */
export const EVEN_THRESHOLD_BPS = 10n;

/** Basis for the tangible "extra THB" amount shown to the user. */
export const COMPARE_BASIS_TWD = 10_000;

const SCALE = BigInt(RATE_SCALE);
const CENT_STEP = BigInt(RATE_SCALE / 100);

/**
 * Parse the user's TWD-per-USD cost. Accepts a plain decimal like "32.15"
 * (full-width digits included) and a single "," "，" or "。" as the decimal
 * separator; rejects blanks, signs, grouping and values outside the
 * plausible range.
 * @param {unknown} text
 * @returns {{rateScaledE6:number, displayDecimals:number}|null}
 */
export function parseUsdCost(text) {
  if (typeof text !== 'string') return null;
  // Chinese IMEs can emit full-width digits, periods and commas, and "。" for ".".
  const halfWidth = text
    .replace(/[０-９．，]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/。/g, '.');
  // iOS decimal keypads show only the region's separator, often ",". In the
  // 20–50 range a lone comma can only be a decimal point, never grouping.
  const ascii = /^[^.,]*,[^.,]*$/.test(halfWidth) ? halfWidth.replace(',', '.') : halfWidth;
  const parsed = parseRateText(ascii);
  if (!parsed) return null;
  if (parsed.rateScaledE6 < USD_COST_MIN_SCALED_E6 || parsed.rateScaledE6 > USD_COST_MAX_SCALED_E6) return null;
  return parsed;
}

/**
 * Canonical text for a parsed cost: keeps the user's precision, drops
 * leading zeros and whitespace, so storage and display agree.
 * @param {{rateScaledE6:number, displayDecimals:number}} cost
 */
export function formatUsdCost(cost) {
  return (cost.rateScaledE6 / RATE_SCALE).toFixed(cost.displayDecimals);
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
 * Compare the two routes at one branch.
 * @param {{usdRateScaledE6:unknown, twdRateScaledE6:unknown, usdCostScaledE6?:number|null}} input
 * @returns {RouteComparison|null} null when either branch rate is unusable
 */
export function compareUsdTwdRoutes({ usdRateScaledE6, twdRateScaledE6, usdCostScaledE6 = null }) {
  if (!isPositiveScaled(usdRateScaledE6) || !isPositiveScaled(twdRateScaledE6)) return null;
  const usd = BigInt(usdRateScaledE6);
  const twd = BigInt(twdRateScaledE6);

  // Floor to a whole cent: "USD wins below X" must stay true for every cost
  // a user can type at the displayed precision.
  const breakeven = (usd * SCALE / twd) / CENT_STEP * CENT_STEP;
  /** @type {RouteComparison} */
  const result = { breakevenScaledE6: Number(breakeven), verdict: null, extraThbPer10kTwd: null };
  if (!isPositiveScaled(usdCostScaledE6)) return result;

  const cost = BigInt(usdCostScaledE6);
  // THB per TWD, both sides multiplied by cost * SCALE to stay integral.
  const viaUsd = usd * SCALE;
  const viaTwd = twd * cost;
  const diff = viaUsd - viaTwd;
  const absDiff = diff < 0n ? -diff : diff;
  /** @type {RouteVerdict} */
  const verdict = absDiff * 10_000n < EVEN_THRESHOLD_BPS * viaTwd ? 'even' : diff > 0n ? 'usd' : 'twd';

  // THB-per-TWD gap = absDiff / (cost * SCALE); scale to the basis amount
  // and round half-up in integers.
  const denominator = cost * SCALE;
  const extra = (absDiff * BigInt(COMPARE_BASIS_TWD) * 2n + denominator) / (2n * denominator);
  return { ...result, verdict, extraThbPer10kTwd: verdict === 'even' ? null : Number(extra) };
}
