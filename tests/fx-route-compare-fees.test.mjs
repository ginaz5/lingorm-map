import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculateUsdCostWithFees,
  compareUsdTwdRoutes,
  formatUsdCost,
  parseUsdCost,
  parseUsdFeeAmount,
} from '../src/data/fx-route-compare.js';

const baseCost = parseUsdCost('32.00');
const compare = cost => compareUsdTwdRoutes({
  usdRateScaledE6: 33_000_000,
  twdRateScaledE6: 1_020_000,
  usdCostScaledE6: cost.rateScaledE6,
});

test('additional Taiwan fees can change which exchange route wins', () => {
  assert.equal(compare(baseCost).verdict, 'usd');
  const cost = calculateUsdCostWithFees({ baseCost, usdAmountText: '1000', feeTwdText: '500' });
  assert.deepEqual(cost, { rateScaledE6: 32_500_000, displayDecimals: 2 });
  assert.deepEqual(compare(cost), {
    breakevenScaledE6: 32_350_000,
    verdict: 'twd',
    extraThbPer10kTwd: 46,
  });
});

test('a fixed fee is spread over the actual USD amount, rather than the comparison basis', () => {
  const small = calculateUsdCostWithFees({ baseCost, usdAmountText: '100', feeTwdText: '100' });
  const large = calculateUsdCostWithFees({ baseCost, usdAmountText: '1000', feeTwdText: '100' });
  assert.equal(formatUsdCost(small), '33.00');
  assert.equal(formatUsdCost(large), '32.10');
  assert.equal(compare(small).verdict, 'twd');
  assert.equal(compare(large).verdict, 'usd');
});

test('blank or zero fees preserve the legacy cost and its typed precision', () => {
  const base = parseUsdCost('32.1');
  for (const feeTwdText of ['', '  ', '0', '０．００', '0,000000']) {
    assert.equal(calculateUsdCostWithFees({ baseCost: base, feeTwdText }), base);
  }
  assert.equal(calculateUsdCostWithFees({ baseCost: base, usdAmountText: 'invalid', feeTwdText: '0' }), base);
  assert.equal(calculateUsdCostWithFees({ baseCost: base }), base);
});

test('money inputs accept regional decimal separators without floating point conversion', () => {
  assert.deepEqual(parseUsdFeeAmount(' １０００．５ '), { rateScaledE6: 1_000_500_000, displayDecimals: 1 });
  assert.deepEqual(parseUsdFeeAmount('100。25'), { rateScaledE6: 100_250_000, displayDecimals: 2 });
  assert.deepEqual(parseUsdFeeAmount('１００，２５'), { rateScaledE6: 100_250_000, displayDecimals: 2 });
  assert.deepEqual(parseUsdFeeAmount('0.000001'), { rateScaledE6: 1, displayDecimals: 6 });
  assert.deepEqual(parseUsdFeeAmount('1000000000'), { rateScaledE6: 1_000_000_000_000_000, displayDecimals: 0 });
  const cost = calculateUsdCostWithFees({ baseCost, usdAmountText: '１０００，５', feeTwdText: '１００。２５' });
  assert.equal(cost.rateScaledE6, 32_100_200);
});

test('money inputs reject malformed, negative, overprecise and oversized values', () => {
  for (const input of ['', ' ', '-1', '+1', '1e3', '1 000', '1,000,000', '1,000.00', '1.000,00',
    '1,000', '１００，０００', '123,456',
    '.1', '1.', '0.0000001', '1.1234567', '1000000000.000001', 100, null, undefined]) {
    assert.equal(parseUsdFeeAmount(input), null, String(input));
  }
});

test('ambiguous thousands-group commas are rejected without disabling decimal keypads', () => {
  for (const input of ['1000', '0,123', '1000,123', '1.000', '1,25']) {
    assert.ok(parseUsdFeeAmount(input), input);
  }
  assert.equal(calculateUsdCostWithFees({ baseCost, usdAmountText: '1,000', feeTwdText: '100' }), null);
  assert.equal(calculateUsdCostWithFees({ baseCost, usdAmountText: '1000', feeTwdText: '1,000' }), null);
  // The original 20–50 cost field has no thousands-separator ambiguity.
  assert.deepEqual(parseUsdCost('32,123'), { rateScaledE6: 32_123_000, displayDecimals: 3 });
});

test('positive fees require valid nonzero received USD, without changing the existing base range', () => {
  for (const usdAmountText of ['', '0', '0.000000', '-100', '1e3', '1000000001']) {
    assert.equal(calculateUsdCostWithFees({ baseCost, usdAmountText, feeTwdText: '100' }), null, usdAmountText);
  }
  assert.equal(calculateUsdCostWithFees({ baseCost, usdAmountText: '100', feeTwdText: 'invalid' }), null);
  assert.equal(calculateUsdCostWithFees({ baseCost: null, usdAmountText: '100', feeTwdText: '100' }), null);
  assert.equal(calculateUsdCostWithFees({ baseCost: { rateScaledE6: 19_000_000, displayDecimals: 2 } }), null);
  assert.equal(calculateUsdCostWithFees({ baseCost: { rateScaledE6: 32_000_000, displayDecimals: 7 } }), null);
  const cost = calculateUsdCostWithFees({ baseCost: parseUsdCost('50'), usdAmountText: '100', feeTwdText: '100' });
  assert.deepEqual(cost, { rateScaledE6: 51_000_000, displayDecimals: 2 });
  assert.equal(parseUsdCost('51'), null, 'the fee-inclusive result does not relax direct rate validation');
});

test('fee division rounds once half-up to six decimals and retains useful display precision', () => {
  const calculate = (usdAmountText, feeTwdText, base = baseCost) =>
    calculateUsdCostWithFees({ baseCost: base, usdAmountText, feeTwdText });
  assert.equal(formatUsdCost(calculate('2', '0.000001')), '32.000001', 'half of one scaled unit rounds up');
  assert.equal(formatUsdCost(calculate('3', '0.000001')), '32.00', 'less than half a scaled unit rounds down');
  assert.equal(formatUsdCost(calculate('300', '100', parseUsdCost('32.1'))), '32.433333');
  assert.equal(formatUsdCost(calculate('1000', '100', parseUsdCost('32.1'))), '32.20');
  assert.equal(formatUsdCost(calculate('1000', '100', parseUsdCost('32.1000'))), '32.2000');
});

test('unsafe effective costs are rejected before Number conversion', () => {
  assert.equal(calculateUsdCostWithFees({ baseCost, usdAmountText: '0.000001', feeTwdText: '1000000000' }), null);
  assert.deepEqual(calculateUsdCostWithFees({ baseCost, usdAmountText: '1', feeTwdText: '1000000000' }), {
    rateScaledE6: 1_000_000_032_000_000,
    displayDecimals: 2,
  });
});

test('formatting retains all six decimals of large safe effective costs', () => {
  const cost = calculateUsdCostWithFees({ baseCost, usdAmountText: '0.111112', feeTwdText: '1000000000' });
  assert.equal(cost.rateScaledE6, 8_999_928_032_575_995);
  assert.equal(formatUsdCost(cost), '8999928032.575995');
});
