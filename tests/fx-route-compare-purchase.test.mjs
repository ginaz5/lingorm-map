import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculateUsdCostWithFees,
  compareUsdTwdPurchase,
  compareUsdTwdRoutes,
  parseUsdCost,
} from '../src/data/fx-route-compare.js';

const purchase = overrides => compareUsdTwdPurchase({
  usdRateScaledE6: 33_000_000,
  twdRateScaledE6: 1_020_000,
  baseCostText: '32.2',
  usdAmountText: '1000',
  feeTwdText: '100',
  ...overrides,
});

test('this purchase compares equal total Taiwan costs instead of a normalized NT$10,000 amount', () => {
  assert.deepEqual(purchase(), {
    verdict: 'usd',
    usdAmountText: '1000',
    totalTwdText: '32300.00',
    usdThbText: '33000.00',
    twdThbText: '32946.00',
    extraThbText: '54',
  });
});

test('the same fixed fee can reverse the winning route for a smaller purchase', () => {
  assert.deepEqual(purchase({ usdAmountText: '100' }), {
    verdict: 'twd',
    usdAmountText: '100',
    totalTwdText: '3320.00',
    usdThbText: '3300.00',
    twdThbText: '3386.40',
    extraThbText: '86',
  });
});

test('blank and zero fees support a purchase comparison without changing the batch amount', () => {
  for (const feeTwdText of ['', ' ', '0', '０．００']) {
    assert.deepEqual(purchase({ baseCostText: '32.00', feeTwdText }), {
      verdict: 'usd', usdAmountText: '1000', totalTwdText: '32000.00',
      usdThbText: '33000.00', twdThbText: '32640.00', extraThbText: '360',
    });
  }
});

test('an exact tie and gaps below 0.1% use the existing even band', () => {
  const common = { baseCostText: '32', feeTwdText: '' };
  assert.deepEqual(purchase({ ...common, usdRateScaledE6: 32_640_000 }), {
    verdict: 'even', usdAmountText: '1000', totalTwdText: '32000.00',
    usdThbText: '32640.00', twdThbText: '32640.00', extraThbText: null,
  });
  assert.equal(purchase({ ...common, usdRateScaledE6: 32_672_639 }).verdict, 'even');
  assert.equal(purchase({ ...common, usdRateScaledE6: 32_672_640 }).verdict, 'usd', 'exactly 0.1% is outside the band');
  assert.equal(purchase({ ...common, usdRateScaledE6: 32_607_360 }).verdict, 'twd');
});

test('batch totals and verdict do not reuse a rounded effective per-USD cost', () => {
  const input = {
    baseCostText: '32.00', usdAmountText: '1000000', feeTwdText: '0.4',
    usdRateScaledE6: 32_672_640,
  };
  const result = purchase(input);
  assert.equal(result.totalTwdText, '32000000.40');
  assert.equal(result.twdThbText, '32640000.41');
  assert.equal(result.verdict, 'even');
  const roundedCost = calculateUsdCostWithFees({ baseCost: parseUsdCost(input.baseCostText), ...input });
  assert.equal(roundedCost.rateScaledE6, 32_000_000);
  assert.equal(compareUsdTwdRoutes({
    usdRateScaledE6: input.usdRateScaledE6, twdRateScaledE6: 1_020_000,
    usdCostScaledE6: roundedCost.rateScaledE6,
  }).verdict, 'usd', 'rounding the effective cost first would cross the even boundary');
});

test('money totals round half-up for display and the gap rounds after exact subtraction', () => {
  const result = purchase({
    usdAmountText: '０．５', baseCostText: '32.01', feeTwdText: '0.005',
    usdRateScaledE6: 33_010_000,
  });
  assert.deepEqual(result, {
    verdict: 'usd', usdAmountText: '0.5', totalTwdText: '16.01',
    usdThbText: '16.51', twdThbText: '16.33', extraThbText: '0',
  });
  // The displayed totals differ by 11.50; the unrounded gap is 11.49970.
  const nearHalf = purchase({
    baseCostText: '32.01', usdAmountText: '1', feeTwdText: '0.005',
    usdRateScaledE6: 44_155_000,
  });
  assert.equal(nearHalf.usdThbText, '44.16');
  assert.equal(nearHalf.twdThbText, '32.66');
  assert.equal(nearHalf.extraThbText, '11');
  assert.equal(purchase({
    baseCostText: '32', usdAmountText: '1', feeTwdText: '0',
    usdRateScaledE6: 44_140_000,
  }).extraThbText, '12', 'a true half THB rounds up');
});

test('regional input normalization preserves the original USD precision', () => {
  assert.deepEqual(purchase({
    baseCostText: '３２，１２', usdAmountText: '１０００．５０', feeTwdText: '１００。２５',
    usdRateScaledE6: 33_040_000,
  }), {
    verdict: 'usd', usdAmountText: '1000.50', totalTwdText: '32236.31',
    usdThbText: '33056.52', twdThbText: '32881.04', extraThbText: '175',
  });
});

test('missing, malformed, out-of-range and unsafe inputs produce no batch comparison', () => {
  for (const overrides of [
    { usdAmountText: '' }, { usdAmountText: '0' }, { usdAmountText: '1,000' },
    { usdAmountText: '-1' }, { usdAmountText: '1000000001' }, { usdAmountText: null },
    { baseCostText: '19.99' }, { baseCostText: '50.01' }, { baseCostText: undefined },
    { feeTwdText: '-1' }, { feeTwdText: '1,000' }, { feeTwdText: '0.0000001' },
    { feeTwdText: '1000000001' }, { feeTwdText: null },
    { usdRateScaledE6: null }, { usdRateScaledE6: 0 }, { usdRateScaledE6: 1.5 },
    { twdRateScaledE6: -1 }, { twdRateScaledE6: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    assert.equal(purchase(overrides), null, JSON.stringify(overrides));
  }
});

test('large supported batches retain totals beyond Number safe integer precision', () => {
  assert.deepEqual(purchase({
    baseCostText: '50', usdAmountText: '1000000000', feeTwdText: '1000000000',
    usdRateScaledE6: Number.MAX_SAFE_INTEGER, twdRateScaledE6: 1_000_000,
  }), {
    verdict: 'usd', usdAmountText: '1000000000', totalTwdText: '51000000000.00',
    usdThbText: '9007199254740991000.00', twdThbText: '51000000000.00',
    extraThbText: '9007199203740991000',
  });
});
