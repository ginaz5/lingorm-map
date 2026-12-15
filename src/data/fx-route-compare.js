// ═══════════════════════════════════════════════════
// USD vs TWD ROUTE COMPARISON
// Pure math for "bring USD or bring TWD to this branch?". No DOM, no storage.
//
// Inputs follow the bank counter: the user says how many USD to buy (Q,
// default USD 1,000), the bank quotes its TWD-per-USD rate (R) and may add a
// fee (F, whole TWD). The bank charges T = round(Q × R) + F TWD.
//
// USD route:  bring Q USD             → THB at the branch USD buying rate for
//                                       each note: Q is a multiple of 50, so it
//                                       is H USD in 100s plus at most one 50.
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
 * @property {RouteVerdict|null} verdict null when no user rate is given or a needed quote is missing
 * @property {number} usdAmount USD bought (Q)
 * @property {number} hundredsUsd part of Q bought in USD 100 notes (H)
 * @property {number} fiftyUsd part of Q bought as a USD 50 note: 0 or 50
 * @property {boolean} missingFifty Q needs a USD 50 note but the branch has no USD 50 quote
 * @property {number} feeTwd extra bank fee in TWD (F)
 * @property {number|null} usdThb whole THB from bringing Q USD; null when missingFifty
 * @property {number|null} usdPerDollarScaledE6 average THB per USD on the USD route, rounded to the shared scale
 * @property {number|null} totalTwd whole TWD the bank charges (T); null without a rate
 * @property {number|null} costPerDollarScaledE6 T / Q, the TWD each USD cost including the fee; null without a rate
 * @property {number|null} twdThb whole THB from bringing T TWD; null without a rate
 * @property {number|null} extraThb |usdThb − twdThb|, so the shown steps add up; null when even or no rate
 */

/** Plausible TWD-per-USD rate range; anything outside is treated as a typo. */
export const USD_COST_MIN_SCALED_E6 = 20 * RATE_SCALE;
export const USD_COST_MAX_SCALED_E6 = 50 * RATE_SCALE;

/** Differences under 0.1% are within counter rounding, so call them even. */
export const EVEN_THRESHOLD_BPS = 10n;

/** USD amount used when the user leaves it blank, and its accepted range.
 * Amounts are multiples of 50: the branch quotes only USD 100 and USD 50
 * notes for this comparison, so smaller notes have no rate to compare with.
 * At the minimum, a gap just past the 0.1% even band is still at least ฿1. */
export const DEFAULT_USD_AMOUNT = 1_000;
export const USD_AMOUNT_MIN = 50;
export const USD_AMOUNT_MAX = 1_000_000;
export const USD_AMOUNT_STEP = 50;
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

/** USD to buy: a multiple of 50 from 50 to 1,000,000 (USD 100 and 50 notes).
 * @param {unknown} text */
export function parseUsdAmount(text) {
  const amount = parseWholeAmount(text, USD_AMOUNT_MIN, USD_AMOUNT_MAX);
  return amount !== null && amount % USD_AMOUNT_STEP === 0 ? amount : null;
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
 * Two decimals, rounded half-up in integers: `toFixed` on the float would
 * show a per-dollar cost of 32.175 as "32.17".
 * @param {number} scaledE6
 */
export function formatCents(scaledE6) {
  return formatUsdCost({ rateScaledE6: scaledE6, displayDecimals: 2 });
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
 * `usdFiftyRateScaledE6` prices a leftover USD 50 note; it defaults to the
 * main USD rate for a branch that quotes 50 and 100 notes together.
 * @param {{usdRateScaledE6:unknown, usdFiftyRateScaledE6?:unknown, twdRateScaledE6:unknown, usdCostScaledE6?:number|null, usdAmount?:number|null, feeTwd?:number|null}} input
 * @returns {RouteComparison|null} null when the USD 100 or TWD rate is unusable
 */
export function compareUsdTwdRoutes({
  usdRateScaledE6, usdFiftyRateScaledE6 = usdRateScaledE6, twdRateScaledE6,
  usdCostScaledE6 = null, usdAmount = null, feeTwd = null,
}) {
  if (!isPositiveScaled(usdRateScaledE6) || !isPositiveScaled(twdRateScaledE6)) return null;
  const twd = BigInt(twdRateScaledE6);
  const amount = Number.isSafeInteger(usdAmount) && /** @type {number} */ (usdAmount) % USD_AMOUNT_STEP === 0
    ? wholeInRange(usdAmount, USD_AMOUNT_MIN, USD_AMOUNT_MAX, DEFAULT_USD_AMOUNT) : DEFAULT_USD_AMOUNT;
  const fee = wholeInRange(feeTwd, 0, FEE_MAX_TWD, 0);
  const fiftyUsd = amount % 100;
  const hundredsUsd = amount - fiftyUsd;
  /** @type {RouteComparison} */
  const base = {
    breakevenScaledE6: 0,
    verdict: null,
    usdAmount: amount,
    hundredsUsd,
    fiftyUsd,
    missingFifty: false,
    feeTwd: fee,
    usdThb: null,
    usdPerDollarScaledE6: null,
    totalTwd: null,
    costPerDollarScaledE6: null,
    twdThb: null,
    extraThb: null,
  };
  if (fiftyUsd && !isPositiveScaled(usdFiftyRateScaledE6)) {
    // Never price a USD 50 note at the USD 100 rate.
    return { ...base, missingFifty: true, breakevenScaledE6: floorToCent(BigInt(usdRateScaledE6) * SCALE / twd) };
  }
  // THB × SCALE for each note at its own buying rate.
  const viaUsd = BigInt(hundredsUsd) * BigInt(usdRateScaledE6)
    + BigInt(fiftyUsd) * BigInt(/** @type {number} */ (fiftyUsd ? usdFiftyRateScaledE6 : 0));

  // Break-even TWD-per-USD cost: the average THB per USD ÷ the TWD rate,
  // floored to a whole cent so "USD wins below X" stays true.
  const result = {
    ...base,
    breakevenScaledE6: floorToCent(viaUsd * SCALE / (BigInt(amount) * twd)),
    usdThb: Number(roundDiv(viaUsd, SCALE)),
    usdPerDollarScaledE6: Number(roundDiv(viaUsd, BigInt(amount))),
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
    costPerDollarScaledE6: Number(roundDiv(totalTwd * SCALE, BigInt(amount))),
    twdThb,
    extraThb: verdict === 'even' ? null : Math.abs(/** @type {number} */ (result.usdThb) - twdThb),
  };
}

/** @param {bigint} scaled */
function floorToCent(scaled) {
  return Number(scaled / CENT_STEP * CENT_STEP);
}
