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

/** @typedef {{rateScaledE6:number, displayDecimals:number}} UsdCost */
/** @typedef {{usdAmountText:string, feeTwdText:string}} UsdCostFeeInputs */

/** Largest supported USD purchase amount or additional TWD fee. */
export const USD_FEE_AMOUNT_MAX = 1_000_000_000;

/** @param {unknown} text @param {boolean} [rejectGrouping] @returns {string|null} */
function normalizeDecimalText(text, rejectGrouping = false) {
  if (typeof text !== 'string') return null;
  const halfWidth = text.trim()
    .replace(/[０-９．，]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/。/g, '.');
  // A pasted amount such as "1,000" is ambiguous with a decimal keypad.
  // Reject the common thousands-group shape rather than charging its fee
  // against one USD. A zero whole part (0,123) is unambiguously decimal.
  const grouping = /^(\d{1,3}),\d{3}$/.exec(halfWidth);
  if (rejectGrouping && grouping && Number(grouping[1]) > 0) return null;
  // A single comma is a decimal keypad separator. Grouping separators must
  // not be entered; multiple or mixed punctuation fails decimal validation.
  return /^[^.,]*,[^.,]*$/.test(halfWidth) ? halfWidth.replace(',', '.') : halfWidth;
}

/**
 * Parse the user's TWD-per-USD cost. Accepts a plain decimal like "32.15"
 * (full-width digits included) and a single "," "，" or "。" as the decimal
 * separator; rejects blanks, signs, grouping and values outside the
 * plausible range.
 * @param {unknown} text
 * @returns {{rateScaledE6:number, displayDecimals:number}|null}
 */
export function parseUsdCost(text) {
  const ascii = normalizeDecimalText(text);
  const parsed = parseRateText(ascii);
  if (!parsed) return null;
  if (parsed.rateScaledE6 < USD_COST_MIN_SCALED_E6 || parsed.rateScaledE6 > USD_COST_MAX_SCALED_E6) return null;
  return parsed;
}

/**
 * Parse a USD purchase amount or extra TWD fee, including zero. These are
 * user-entered money amounts: reject more than six decimals instead of
 * silently rounding them. A lone comma is decimal unless it has the common
 * nonzero thousands-group shape (e.g. 1,000), which is rejected as ambiguous.
 * @param {unknown} text
 * @returns {UsdCost|null}
 */
export function parseUsdFeeAmount(text) {
  const ascii = normalizeDecimalText(text, true);
  if (ascii === null) return null;
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(ascii);
  if (!match) return null;
  const fraction = match[2] ?? '';
  const scaled = BigInt(match[1] + fraction.padEnd(6, '0'));
  if (scaled > BigInt(USD_FEE_AMOUNT_MAX) * SCALE) return null;
  return { rateScaledE6: Number(scaled), displayDecimals: fraction.length };
}

/**
 * Spread additional TWD fees across the USD actually received:
 * effective TWD/USD = base TWD/USD + extra TWD fees / received USD.
 * Fees already included in the base cost must not be entered again.
 * Blank or zero fees preserve the original cost and precision. Positive
 * fees require a positive USD amount; the effective cost may exceed 50.
 * Arithmetic is exact until one half-up rounding to the shared 1e6 scale.
 * @param {{baseCost:UsdCost|null, usdAmountText?:string, feeTwdText?:string}} input
 * @returns {UsdCost|null}
 */
export function calculateUsdCostWithFees({ baseCost, usdAmountText = '', feeTwdText = '' }) {
  if (!baseCost || !Number.isSafeInteger(baseCost.rateScaledE6)
      || baseCost.rateScaledE6 < USD_COST_MIN_SCALED_E6
      || baseCost.rateScaledE6 > USD_COST_MAX_SCALED_E6
      || !Number.isInteger(baseCost.displayDecimals)
      || baseCost.displayDecimals < 0 || baseCost.displayDecimals > 6) return null;
  if (!feeTwdText.trim()) return baseCost;
  const fee = parseUsdFeeAmount(feeTwdText);
  if (!fee) return null;
  if (fee.rateScaledE6 === 0) return baseCost;
  const usdAmount = parseUsdFeeAmount(usdAmountText);
  if (!usdAmount || usdAmount.rateScaledE6 === 0) return null;

  const amount = BigInt(usdAmount.rateScaledE6);
  const numerator = BigInt(baseCost.rateScaledE6) * amount + BigInt(fee.rateScaledE6) * SCALE;
  const scaled = (2n * numerator + amount) / (2n * amount);
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  let displayDecimals = 6;
  const minimumDecimals = Math.max(2, baseCost.displayDecimals);
  while (displayDecimals > minimumDecimals
      && scaled % (10n ** BigInt(7 - displayDecimals)) === 0n) displayDecimals--;
  return { rateScaledE6: Number(scaled), displayDecimals };
}

/**
 * Canonical text for a parsed cost: keeps the user's precision, drops
 * leading zeros and whitespace, so storage and display agree.
 * @param {{rateScaledE6:number, displayDecimals:number}} cost
 */
export function formatUsdCost(cost) {
  // Dividing a large safe scaled integer through Number can lose the final
  // decimal before toFixed runs. Keep formatting integral as well as math.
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

/** @param {bigint} viaUsd @param {bigint} viaTwd @returns {RouteVerdict} */
function routeVerdict(viaUsd, viaTwd) {
  const difference = viaUsd - viaTwd;
  const absoluteDifference = difference < 0n ? -difference : difference;
  return absoluteDifference * 10_000n < EVEN_THRESHOLD_BPS * viaTwd
    ? 'even' : difference > 0n ? 'usd' : 'twd';
}

/**
 * Format a nonnegative rational money amount, rounding only at display time.
 * @param {bigint} numerator @param {bigint} denominator @param {number} decimals
 */
function formatMoneyRatio(numerator, denominator, decimals) {
  const units = 10n ** BigInt(decimals);
  const rounded = (2n * numerator * units + denominator) / (2n * denominator);
  const digits = String(rounded).padStart(decimals + 1, '0');
  return decimals === 0 ? digits : `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/**
 * @typedef {Object} RoutePurchaseComparison
 * @property {RouteVerdict} verdict
 * @property {string} usdAmountText original USD amount in canonical decimal form
 * @property {string} totalTwdText same total Taiwan cost for both routes, including fees
 * @property {string} usdThbText THB received by bringing the purchased USD
 * @property {string} twdThbText THB received by bringing the same Taiwan cost in TWD
 * @property {string|null} extraThbText whole THB gained by the winning route; null within the even band
 */

/**
 * Compare this purchase, rather than scaling an amortized cost to NT$10,000.
 * The USD route brings Q USD; the TWD route brings the same total Taiwan
 * cost Q * R + F, so a separately charged fixed fee is counted exactly once.
 * Keep all products exact: multiplying the rounded effective per-USD cost
 * back by Q could change the total or the verdict near the even boundary.
 * Returned amounts are decimal strings to preserve large valid totals.
 * @param {{usdRateScaledE6:unknown, twdRateScaledE6:unknown, baseCostText:unknown, usdAmountText:unknown, feeTwdText?:unknown}} input
 * @returns {RoutePurchaseComparison|null}
 */
export function compareUsdTwdPurchase({ usdRateScaledE6, twdRateScaledE6, baseCostText, usdAmountText, feeTwdText = '' }) {
  if (!isPositiveScaled(usdRateScaledE6) || !isPositiveScaled(twdRateScaledE6)
    || typeof feeTwdText !== 'string') return null;
  const baseCost = parseUsdCost(baseCostText);
  const usdAmount = parseUsdFeeAmount(usdAmountText);
  const fee = feeTwdText.trim() ? parseUsdFeeAmount(feeTwdText) : { rateScaledE6: 0 };
  if (!baseCost || !usdAmount || usdAmount.rateScaledE6 <= 0 || !fee) return null;

  const amount = BigInt(usdAmount.rateScaledE6);
  const totalTwd = BigInt(baseCost.rateScaledE6) * amount + BigInt(fee.rateScaledE6) * SCALE;
  // Taiwan cost has scale S²; multiply the USD route by S so both THB
  // outcomes share S³ for subtraction and the percentage comparison.
  const viaUsd = amount * BigInt(usdRateScaledE6) * SCALE;
  const viaTwd = totalTwd * BigInt(twdRateScaledE6);
  const verdict = routeVerdict(viaUsd, viaTwd);
  const difference = viaUsd > viaTwd ? viaUsd - viaTwd : viaTwd - viaUsd;
  const thbScale = SCALE ** 3n;
  return {
    verdict,
    usdAmountText: formatUsdCost(usdAmount),
    totalTwdText: formatMoneyRatio(totalTwd, SCALE ** 2n, 2),
    usdThbText: formatMoneyRatio(viaUsd, thbScale, 2),
    twdThbText: formatMoneyRatio(viaTwd, thbScale, 2),
    extraThbText: verdict === 'even' ? null : formatMoneyRatio(difference, thbScale, 0),
  };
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
  const verdict = routeVerdict(viaUsd, viaTwd);

  // THB-per-TWD gap = absDiff / (cost * SCALE); scale to the basis amount
  // and round half-up in integers.
  const denominator = cost * SCALE;
  const extra = (absDiff * BigInt(COMPARE_BASIS_TWD) * 2n + denominator) / (2n * denominator);
  return { ...result, verdict, extraThbPer10kTwd: verdict === 'even' ? null : Number(extra) };
}
