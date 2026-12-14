// ═══════════════════════════════════════════════════
// USD vs TWD ROUTE COMPARISON
// Pure math for "bring USD or bring TWD to this branch?". No DOM, no storage.
//
// Inputs follow the bank counter: the user says how many USD to buy (Q,
// default USD 1,000), the bank quotes its TWD-per-USD rate (R) and may add a
// fee (F, whole TWD). The bank charges T = round(Q × R) + F TWD.
//
// USD route:  bring Q USD             → Q × usdRate THB (branch USD buying rate).
// TWD route:  bring the same T TWD    → T × twdRate THB (branch TWD buying rate).
//
// Rates are integers scaled by RATE_SCALE (1e6), matching the exchange-rate
// contract, and amounts are whole USD/TWD, so every step is exact BigInt math.
// ═══════════════════════════════════════════════════

import { RATE_SCALE, parseRateText } from './exchange-rates.js';

/** @typedef {'usd'|'twd'|'even'} RouteVerdict */
/** @typedef {{rateScaledE6:number, displayDecimals:number}} UsdCost */
/**
 * @typedef {Object} RouteComparison
 * @property {number} breakevenScaledE6 largest 0.01-step TWD-per-USD cost at which USD still wins or ties
 * @property {RouteVerdict|null} verdict null when no user rate is given
 * @property {number} usdAmount USD bought (Q)
 * @property {number} feeTwd extra bank fee in TWD (F)
 * @property {number} usdThb whole THB from bringing Q USD
 * @property {number|null} totalTwd whole TWD the bank charges (T); null without a rate
 * @property {number|null} twdThb whole THB from bringing T TWD; null without a rate
 * @property {number|null} extraThb |usdThb − twdThb|, so the shown steps add up; null when even or no rate
 */

/** Plausible TWD-per-USD rate range; anything outside is treated as a typo. */
export const USD_COST_MIN_SCALED_E6 = 20 * RATE_SCALE;
export const USD_COST_MAX_SCALED_E6 = 50 * RATE_SCALE;

/** Differences under 0.1% are within counter rounding, so call them even. */
export const EVEN_THRESHOLD_BPS = 10n;

/** USD amount used when the user leaves it blank, and its accepted range.
 * At the minimum, a gap just past the 0.1% even band is still at least ฿1. */
export const DEFAULT_USD_AMOUNT = 1_000;
export const USD_AMOUNT_MIN = 50;
export const USD_AMOUNT_MAX = 1_000_000;
export const FEE_MAX_TWD = 100_000;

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
 * Parse the bank's TWD-per-USD rate, e.g. "32.15". A single "," is a decimal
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
 * Whole amount such as "1000" or "1,000". Commas are only accepted as
 * thousands separators; decimals and out-of-range values are rejected.
 * @param {unknown} text @param {number} min @param {number} max
 * @returns {number|null}
 */
function parseWholeAmount(text, min, max) {
  if (typeof text !== 'string') return null;
  let ascii = toHalfWidth(text).replace(/\s+/g, '');
  if (/^\d{1,3}(?:,\d{3})+$/.test(ascii)) ascii = ascii.replaceAll(',', '');
  if (!/^\d+$/.test(ascii)) return null;
  const amount = Number(ascii);
  return amount >= min && amount <= max ? amount : null;
}

/** USD to buy: whole dollars (banks sell notes, not cents), 50–1,000,000.
 * @param {unknown} text */
export function parseUsdAmount(text) {
  return parseWholeAmount(text, USD_AMOUNT_MIN, USD_AMOUNT_MAX);
}

/** Extra bank fee: whole TWD, 0–100,000.
 * @param {unknown} text */
export function parseFeeTwd(text) {
  return parseWholeAmount(text, 0, FEE_MAX_TWD);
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

/** Nonnegative integer division rounded half-up.
 * @param {bigint} numerator @param {bigint} denominator */
function roundDiv(numerator, denominator) {
  return (2n * numerator + denominator) / (2n * denominator);
}

/** @param {unknown} value @param {number} min @param {number} max @param {number} fallback */
function wholeInRange(value, min, max, fallback) {
  return Number.isSafeInteger(value) && /** @type {number} */ (value) >= min && /** @type {number} */ (value) <= max
    ? /** @type {number} */ (value) : fallback;
}

/**
 * Compare bringing Q USD with bringing the TWD the bank would charge for them.
 * @param {{usdRateScaledE6:unknown, twdRateScaledE6:unknown, usdCostScaledE6?:number|null, usdAmount?:number|null, feeTwd?:number|null}} input
 * @returns {RouteComparison|null} null when either branch rate is unusable
 */
export function compareUsdTwdRoutes({ usdRateScaledE6, twdRateScaledE6, usdCostScaledE6 = null, usdAmount = null, feeTwd = null }) {
  if (!isPositiveScaled(usdRateScaledE6) || !isPositiveScaled(twdRateScaledE6)) return null;
  const usd = BigInt(usdRateScaledE6);
  const twd = BigInt(twdRateScaledE6);
  const amount = wholeInRange(usdAmount, USD_AMOUNT_MIN, USD_AMOUNT_MAX, DEFAULT_USD_AMOUNT);
  const fee = wholeInRange(feeTwd, 0, FEE_MAX_TWD, 0);
  const viaUsd = BigInt(amount) * usd; // THB × SCALE

  // Floor to a whole cent: "USD wins below X" must stay true for every
  // per-USD cost a user can reach at the displayed precision.
  const breakeven = (usd * SCALE / twd) / CENT_STEP * CENT_STEP;
  /** @type {RouteComparison} */
  const result = {
    breakevenScaledE6: Number(breakeven),
    verdict: null,
    usdAmount: amount,
    feeTwd: fee,
    usdThb: Number(roundDiv(viaUsd, SCALE)),
    totalTwd: null,
    twdThb: null,
    extraThb: null,
  };
  if (!isPositiveScaled(usdCostScaledE6)) return result;

  // The bank charges whole TWD; that same cash is what the TWD route brings.
  const totalTwd = roundDiv(BigInt(amount) * BigInt(usdCostScaledE6), SCALE) + BigInt(fee);
  const viaTwd = totalTwd * twd; // THB × SCALE
  const difference = viaUsd - viaTwd;
  const absDifference = difference < 0n ? -difference : difference;
  /** @type {RouteVerdict} */
  const verdict = absDifference * 10_000n < EVEN_THRESHOLD_BPS * viaTwd ? 'even' : difference > 0n ? 'usd' : 'twd';
  const twdThb = Number(roundDiv(viaTwd, SCALE));
  // The gap is the difference of the two rounded totals, so an explanation
  // that shows both totals adds up exactly. Rounding is monotonic, so an
  // exact gap of at least ฿1 still shows at least ฿1.
  return {
    ...result,
    verdict,
    totalTwd: Number(totalTwd),
    twdThb,
    extraThb: verdict === 'even' ? null : Math.abs(result.usdThb - twdThb),
  };
}
