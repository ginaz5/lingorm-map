import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import GREEN from '../data/superrich-branches.json' with { type: 'json' };
import { ORANGE_BRANCHES } from '../src/data/exchange-rates-1965-branch.js';
import { state } from '../src/core/state.js';
import { T, lang, setLang } from '../src/core/i18n.js';
import {
  DEFAULT_USD_AMOUNT,
  FEE_MAX_TWD,
  USD_AMOUNT_MAX,
  USD_AMOUNT_MIN,
  compareUsdTwdRoutes,
  formatCents,
  formatUsdCost,
  parseFeeTwd,
  parseUsdAmount,
  parseUsdCost,
} from '../src/data/fx-route-compare.js';
import {
  LEGACY_FEE_KEY,
  LEGACY_USD_AMOUNT_KEY,
  LEGACY_USD_COST_KEY,
  ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE,
  SETTINGS_STORAGE_KEY,
  USD_COST_TRIGGER_ATTRIBUTE,
  bankOfTaiwanRatesUrl,
  bankTotalTwd,
  clearUsdComparison,
  initRouteExplanation,
  initUsdCostDialog,
  loadStoredSettings,
  openRouteExplanation,
  openUsdCostDialog,
  refreshRouteExplanation,
  saveUsdComparison,
} from '../src/features/fx-route-compare.js';
import { buildPlaceDetailContent, renderExchangeRates, renderList, renderRouteCompare, renderRouteExplanation } from '../src/ui/render.js';

const greenSlug = Object.keys(GREEN.branches)[0];
const orangeSlug = Object.keys(ORANGE_BRANCHES)[0];

const cell = (denom, value, displayDecimals = 2) => ({
  denom, rateScaledE6: value, displayDecimals: value === null ? null : displayDecimals,
  unavailableReason: value === null ? 'missing' : null,
});
const greenQuote = ({ hundred = 33_000_000, fifty = hundred, twd = 1_020_000 } = {}) => ({ rates: {
  USD_100: cell('USD_100', hundred), USD_50: cell('USD_50', fifty), TWD: cell('TWD', twd),
} });
/** The worked example: USD 100 at 32.90, USD 50 at 32.85, TWD at 1.0185. */
const exampleQuote = ({ fifty = 32_850_000 } = {}) => ({ rates: {
  USD_100: cell('USD_100', 32_900_000), USD_50: cell('USD_50', fifty), TWD: cell('TWD', 1_018_500, 4),
} });
const rate = (rateScaledE6, displayDecimals = 2) => ({ rateScaledE6, displayDecimals });
const record = (fields) => JSON.stringify({ v: 1, usd: null, fee: null, ...fields });

function memoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: key => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: key => { items.delete(key); },
  };
}

/** Install globals and a green + orange exchange state; restore everything afterwards. */
function setup(t, { storage = memoryStorage(), elements = {}, defaultView = undefined } = {}) {
  const previousState = { ...state };
  const previousLanguage = lang;
  const globals = {
    document: {
      getElementById: id => elements[id] ?? null, createElement: () => ({ dataset: {} }), activeElement: null, defaultView,
    },
    localStorage: storage,
  };
  const previousGlobals = Object.fromEntries(Object.keys(globals).map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  setLang('zh');
  Object.assign(state, {
    data: [
      { id: greenSlug, nameEn: 'Green', nameZh: '綠標', notesEn: '', notesZh: '', catEn: '', catZh: '', icon: '💱', type: 'Currency Exchange', status: 'Published' },
      { id: orangeSlug, nameEn: 'Orange', nameZh: '橘標', notesEn: '', notesZh: '', catEn: '', catZh: '', icon: '💱', type: 'Currency Exchange', status: 'Published' },
    ],
    visIdx: [0, 1], favorites: new Set(), isLoading: false, activeIdx: -1,
    exchangeSort: 'default', exchangeRatesEnabled: true, exchangeHasUsableSnapshot: true,
    exchangeRatesLoading: false, exchangeRatesExpired: false, exchangeCompletedAt: '2026-12-01T03:00:00.000Z',
    exchangeRatesBySlug: { [greenSlug]: greenQuote() },
    exchange1965Branches: {}, exchange1965Enabled: null, provider: null,
    fxUsdCost: null, fxUsdAmount: null, fxFeeTwd: null,
  });
  t.after(() => {
    Object.assign(state, previousState);
    // Tests may swap in a throwing storage; setLang writes to localStorage.
    globalThis.localStorage = storage;
    setLang(previousLanguage);
    for (const [key, descriptor] of Object.entries(previousGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { storage, elements };
}

/** Plain text of the explanation, one line per paragraph or step. */
function explanationText(html) {
  return html.replace(/<\/(?:p|li)>/g, '\n').replace(/<[^>]+>/g, '').split('\n').map(line => line.trim()).filter(Boolean);
}

/** The orange branch quoted with USD 50/100 at 33.04 and TWD at 1.02. */
function quoteOrange() {
  state.exchange1965Branches = { [orangeSlug]: {
    quote: { completedAt: '2026-12-01T03:00:00.000Z', branch: { slug: orangeSlug, rates: {
      USD_1965: { denom: 'USD_1965', rateScaledE6: 33_040_000, displayDecimals: 2, unavailableReason: null },
      TWD_1965: { denom: 'TWD_1965', rateScaledE6: 1_020_000, displayDecimals: 2, unavailableReason: null },
    } } },
    expiresAtMs: Date.now() + 60_000, loading: false, reason: null, retryAtMs: null,
  } };
}

// ─── Pure math ───────────────────────────────────────

test('parseUsdCost accepts plausible TWD-per-USD rates only', () => {
  assert.deepEqual(parseUsdCost('32.15'), rate(32_150_000));
  assert.deepEqual(parseUsdCost(' 31.9 '), rate(31_900_000, 1));
  assert.deepEqual(parseUsdCost('３２．５'), rate(32_500_000, 1));
  assert.deepEqual(parseUsdCost('20'), rate(20_000_000, 0));
  assert.deepEqual(parseUsdCost('50'), rate(50_000_000, 0));
  // Comma-decimal keypads (iOS regional setting) and Chinese IME punctuation.
  assert.deepEqual(parseUsdCost('32,15'), rate(32_150_000));
  assert.deepEqual(parseUsdCost('３２，１５'), rate(32_150_000));
  assert.deepEqual(parseUsdCost('32。5'), rate(32_500_000, 1));
  for (const value of ['19.99', '50.01', '', '  ', '-32', '32,1,5', '3,2.15', '32.1,5', '32.。1', '1,000', '32,', '1e2', '32.', 'NT$32', 32, null]) {
    assert.equal(parseUsdCost(value), null, `${JSON.stringify(value)} should be rejected`);
  }
  assert.equal(formatUsdCost(rate(32_100_000)), '32.10');
  assert.equal(formatUsdCost(rate(32_100_000, 1)), '32.1');
});

test('USD amounts are multiples of 50 and fees are whole TWD, with optional thousands separators', () => {
  assert.equal(parseUsdAmount('1000'), 1_000);
  assert.equal(parseUsdAmount(' 1,550 '), 1_550);
  assert.equal(parseUsdAmount('１，０００'), 1_000);
  assert.equal(parseUsdAmount('50'), USD_AMOUNT_MIN);
  assert.equal(parseUsdAmount('1,000,000'), USD_AMOUNT_MAX);
  // Only USD 100 and USD 50 notes are quoted, so smaller notes cannot be priced.
  for (const value of ['1020', '1005', '75', '49', '1000050', '1000.5', '10,00', '1,0000', '-100', '', 'abc', 'USD 100', 1000, null]) {
    assert.equal(parseUsdAmount(value), null, `amount ${JSON.stringify(value)} should be rejected`);
  }
  assert.equal(parseFeeTwd('0'), 0);
  assert.equal(parseFeeTwd('100'), 100);
  assert.equal(parseFeeTwd('1,200'), 1_200);
  assert.equal(parseFeeTwd('100,000'), FEE_MAX_TWD);
  for (const value of ['100001', '100.5', '-1', '', 'NT$100', 100, null]) {
    assert.equal(parseFeeTwd(value), null, `fee ${JSON.stringify(value)} should be rejected`);
  }
});

test('break-even is floored to a cent so "USD wins below X" stays true', () => {
  for (const [usd, twd] of [[33_000_000, 1_020_000], [33_040_000, 1_020_000], [32_875_000, 1_017_500], [32_640_000, 1_020_000]]) {
    const { breakevenScaledE6, verdict, extraThb, totalTwd } = compareUsdTwdRoutes({ usdRateScaledE6: usd, twdRateScaledE6: twd });
    assert.equal(verdict, null);
    assert.equal(extraThb, null);
    assert.equal(totalTwd, null);
    assert.equal(breakevenScaledE6 % 10_000, 0);
    // USD route >= TWD route at the shown break-even, and < one cent above it.
    assert.ok(BigInt(usd) * 1_000_000n >= BigInt(twd) * BigInt(breakevenScaledE6));
    assert.ok(BigInt(usd) * 1_000_000n < BigInt(twd) * BigInt(breakevenScaledE6 + 10_000));
  }
  assert.equal(formatCents(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000 }).breakevenScaledE6), '32.35');
});

test('the comparison follows the bank: Q USD costs Q × rate + fee, and TWD brings that same cash', () => {
  const compare = (cost, usdAmount, feeTwd) => compareUsdTwdRoutes({
    usdRateScaledE6: 32_900_000, usdFiftyRateScaledE6: 32_850_000, twdRateScaledE6: 1_018_500,
    usdCostScaledE6: cost, usdAmount, feeTwd,
  });
  assert.equal(DEFAULT_USD_AMOUNT, 1_000);
  // 1,000 × 32.1 + 100 = 32,200 TWD → ฿32,795.7 in TWD vs ฿32,900 in USD.
  assert.deepEqual(compare(32_100_000, 1_000, 100), {
    breakevenScaledE6: 32_300_000, verdict: 'usd', usdAmount: 1_000, hundredsUsd: 1_000, fiftyUsd: 0,
    missingFifty: false, feeTwd: 100, usdThb: 32_900, usdPerDollarScaledE6: 32_900_000,
    totalTwd: 32_200, costPerDollarScaledE6: 32_200_000, twdThb: 32_796, extraThb: 104,
  });
  // Without a fee: 32,100 TWD → ฿32,693.85.
  assert.equal(compare(32_100_000, 1_000, null).extraThb, 206);
  // A fixed fee weighs more on a small purchase and can flip the verdict:
  // USD 100 at 32.1 + 100 fee = 3,310 TWD → ฿3,371 in TWD vs ฿3,290 in USD.
  const small = compare(32_100_000, 100, 100);
  assert.deepEqual([small.verdict, small.totalTwd, small.twdThb, small.usdThb, small.extraThb, small.costPerDollarScaledE6],
    ['twd', 3_310, 3_371, 3_290, 81, 33_100_000]);
  // The bank charges whole TWD: 350 × 32.155 = 11,254.25 → 11,254.
  assert.equal(compare(32_155_000, 350, null).totalTwd, 11_254);
  assert.equal(bankTotalTwd(350, rate(32_155_000, 3), 0), 11_254);
  assert.equal(bankTotalTwd(1_000, rate(32_100_000, 1), 100), 32_200);
  // Defaults: a blank, out-of-range or non-multiple-of-50 amount → USD 1,000; an invalid fee → none.
  for (const amount of [null, 0, 49, 1_020, 1.5, Number.NaN]) assert.equal(compare(32_100_000, amount, null).usdAmount, 1_000);
  for (const fee of [null, -1, 100_001, 1.5]) assert.equal(compare(32_100_000, 1_000, fee).feeTwd, 0);
});

test('a USD 50 note is priced at the USD 50 rate, never the USD 100 rate (review P1)', () => {
  // The reviewer's case: rate 32, no fee, USD 50; USD 100 at 32.90, USD 50 at 32.80, TWD at 1.0265.
  const fifty = compareUsdTwdRoutes({
    usdRateScaledE6: 32_900_000, usdFiftyRateScaledE6: 32_800_000, twdRateScaledE6: 1_026_500,
    usdCostScaledE6: 32_000_000, usdAmount: 50,
  });
  assert.deepEqual([fifty.verdict, fifty.usdThb, fifty.twdThb, fifty.extraThb], ['twd', 1_640, 1_642, 2],
    'at the USD 100 rate this would wrongly say USD wins by ฿3');
  assert.deepEqual([fifty.hundredsUsd, fifty.fiftyUsd], [0, 50]);

  // USD 1,050 = ten 100s at 32.90 + one 50 at 32.80 = ฿34,540.
  const mixed = compareUsdTwdRoutes({
    usdRateScaledE6: 32_900_000, usdFiftyRateScaledE6: 32_800_000, twdRateScaledE6: 1_026_500,
    usdCostScaledE6: 32_000_000, usdAmount: 1_050,
  });
  assert.deepEqual([mixed.hundredsUsd, mixed.fiftyUsd, mixed.usdThb, mixed.usdPerDollarScaledE6], [1_000, 50, 34_540, 32_895_238]);

  // No USD 50 quote: the comparison refuses instead of borrowing the USD 100 rate.
  const missing = compareUsdTwdRoutes({
    usdRateScaledE6: 32_900_000, usdFiftyRateScaledE6: null, twdRateScaledE6: 1_026_500,
    usdCostScaledE6: 32_000_000, usdAmount: 1_050,
  });
  assert.deepEqual([missing.missingFifty, missing.verdict, missing.usdThb, missing.extraThb], [true, null, null, null]);
  // Whole hundreds never need the USD 50 quote.
  const hundreds = compareUsdTwdRoutes({
    usdRateScaledE6: 32_900_000, usdFiftyRateScaledE6: null, twdRateScaledE6: 1_026_500,
    usdCostScaledE6: 32_000_000, usdAmount: 1_000,
  });
  assert.deepEqual([hundreds.missingFifty, hundreds.verdict], [false, 'usd']);
});

test('differences under 0.1% are reported as even, including an exact tie', () => {
  // USD 33.00, TWD 1.00, rate 33.00 → 33,000 TWD = ฿33,000 both ways.
  const tie = compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_000_000, usdCostScaledE6: 33_000_000 });
  assert.deepEqual([tie.verdict, tie.usdThb, tie.twdThb, tie.extraThb, tie.breakevenScaledE6], ['even', 33_000, 33_000, null, 33_000_000]);
  for (const cost of [32_350_000, 32_360_000]) {
    assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: cost }).verdict, 'even');
  }
  assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: 32_300_000 }).verdict, 'usd');
});

test('cents round half-up in integers, not through a float', () => {
  // (32.175).toFixed(2) is "32.17": the float is 32.17499…
  assert.equal(formatCents(32_175_000), '32.18');
  assert.equal(formatCents(32_165_000), '32.17');
  assert.equal(formatCents(32_174_999), '32.17');
  assert.equal(formatCents(1_005_000), '1.01');
  assert.equal(formatCents(32_300_000), '32.30');
});

test('the per-dollar cost always sits on the verdict side of the shown break-even', () => {
  // The explanation compares these two numbers in words, so they must never contradict the verdict.
  for (const [amount, fee] of [[1_000, 0], [100, 100], [50, 0], [1_050, 300], [200, 50]]) {
    for (let cost = 31_000_000; cost <= 34_000_000; cost += 7_000) {
      const r = compareUsdTwdRoutes({
        usdRateScaledE6: 32_900_000, usdFiftyRateScaledE6: 32_800_000, twdRateScaledE6: 1_018_500,
        usdCostScaledE6: cost, usdAmount: amount, feeTwd: fee,
      });
      const own = Number(formatCents(r.costPerDollarScaledE6));
      const breakeven = Number(formatCents(r.breakevenScaledE6));
      if (r.verdict === 'usd') assert.ok(own < breakeven, `usd: ${amount} ${fee} ${cost}`);
      if (r.verdict === 'twd') assert.ok(own > breakeven, `twd: ${amount} ${fee} ${cost}`);
    }
  }
});

test('a fee-included cost below the shown break-even never makes TWD the better route', () => {
  // The hint compares the cost including any fee with the displayed threshold.
  for (const [amount, fee] of [[1_000, 0], [1_000, 100], [100, 100], [50, 0], [1_050, 300]]) {
    for (let cost = 31_000_000; cost <= 34_000_000; cost += 3_000) {
      const r = compareUsdTwdRoutes({
        usdRateScaledE6: 32_900_000, usdFiftyRateScaledE6: 32_800_000, twdRateScaledE6: 1_018_500,
        usdCostScaledE6: cost, usdAmount: amount, feeTwd: fee,
      });
      if (/** @type {number} */ (r.costPerDollarScaledE6) < r.breakevenScaledE6) {
        assert.notEqual(r.verdict, 'twd', `${amount} ${fee} ${cost}`);
      }
    }
  }
});

test('at the minimum amount a winning route never shows ฿0', () => {
  for (let cost = 32_000_000; cost <= 32_700_000; cost += 1_000) {
    const result = compareUsdTwdRoutes({
      usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: cost, usdAmount: USD_AMOUNT_MIN,
    });
    if (result.verdict === 'usd' || result.verdict === 'twd') assert.ok(result.extraThb >= 1, `cost ${cost}`);
  }
});

test('an unusable USD 100 or TWD rate produces no comparison', () => {
  for (const [usd, twd] of [[null, 1_020_000], [33_000_000, null], [0, 1_020_000], [33_000_000, 1.5], [undefined, undefined]]) {
    assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: usd, twdRateScaledE6: twd, usdCostScaledE6: 32_000_000 }), null);
  }
});

// ─── Saved settings ──────────────────────────────────

test('settings load from one record; an invalid rate voids it and bad fields fall back', t => {
  setup(t, { storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: record({ rate: '32.10', usd: 1_550, fee: 100 }) }) });
  assert.deepEqual(loadStoredSettings(), { cost: rate(32_100_000), amount: 1_550, fee: 100 });
  localStorage.setItem(SETTINGS_STORAGE_KEY, record({ rate: '32.1', usd: 1_020, fee: -1 }));
  assert.deepEqual(loadStoredSettings(), { cost: rate(32_100_000, 1), amount: null, fee: null });
  for (const bad of [record({ rate: '320' }), JSON.stringify({ v: 2, rate: '32.1' }), '{broken', 'null']) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, bad);
    assert.deepEqual(loadStoredSettings(), { cost: null, amount: null, fee: null }, bad);
  }
  globalThis.localStorage = { getItem() { throw new Error('blocked'); } };
  assert.deepEqual(loadStoredSettings(), { cost: null, amount: null, fee: null });
});

test('earlier per-field keys are still read until the next save replaces them', t => {
  const { storage } = setup(t, { storage: memoryStorage({
    [LEGACY_USD_COST_KEY]: '32.1', [LEGACY_USD_AMOUNT_KEY]: '1500', [LEGACY_FEE_KEY]: '100',
  }) });
  assert.deepEqual(loadStoredSettings(), { cost: rate(32_100_000, 1), amount: 1_500, fee: 100 });
  storage.setItem(LEGACY_USD_COST_KEY, JSON.stringify({ version: 1, baseCostText: '32.2' }));
  assert.deepEqual(loadStoredSettings().cost, rate(32_200_000, 1), 'an even older JSON rate keeps its base rate');

  assert.deepEqual(saveUsdComparison({ amountText: '1000', rateText: '32', feeText: '' }), { ok: true, persisted: true });
  assert.deepEqual([...storage.items.keys()].filter(key => key !== 'lang'), [SETTINGS_STORAGE_KEY], 'the save leaves one record');
});

test('saving writes all three fields in one call and never half-applies (review P3)', t => {
  const writes = [];
  const storage = memoryStorage();
  const recording = {
    ...storage,
    getItem: storage.getItem,
    setItem: (key, value) => { writes.push(key); storage.setItem(key, value); },
    removeItem: storage.removeItem,
  };
  setup(t, { storage: recording });
  writes.length = 0; // setup stores the UI language
  assert.deepEqual(saveUsdComparison({ amountText: '1,550', rateText: '31,5', feeText: '100' }), { ok: true, persisted: true });
  assert.deepEqual(writes, [SETTINGS_STORAGE_KEY], 'one write for every field');
  assert.deepEqual(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)), { v: 1, rate: '31.5', usd: 1_550, fee: 100 });
  assert.deepEqual([state.fxUsdCost, state.fxUsdAmount, state.fxFeeTwd], [rate(31_500_000, 1), 1_550, 100]);

  // The reviewer's case: storage fails during the save. Nothing is half-written, so a
  // reload shows the previous complete settings rather than a new rate with an old fee.
  globalThis.localStorage = { ...recording, setItem() { throw new Error('QuotaExceededError'); } };
  assert.deepEqual(saveUsdComparison({ amountText: '100', rateText: '32.1', feeText: '' }), { ok: true, persisted: false },
    'the caller learns the settings last only for this visit');
  assert.deepEqual([state.fxUsdAmount, state.fxFeeTwd], [100, null], 'the new values still apply for this visit');
  globalThis.localStorage = recording;
  assert.deepEqual(loadStoredSettings(), { cost: rate(31_500_000, 1), amount: 1_550, fee: 100 });

  assert.deepEqual(saveUsdComparison({ amountText: '10', rateText: '99', feeText: 'x' }), { ok: false, field: 'amount' });
  assert.deepEqual(saveUsdComparison({ amountText: '1020', rateText: '32', feeText: '' }), { ok: false, field: 'amount' });
  assert.deepEqual(saveUsdComparison({ amountText: '', rateText: '99', feeText: 'x' }), { ok: false, field: 'rate' });
  assert.deepEqual(saveUsdComparison({ amountText: '', rateText: '', feeText: '' }), { ok: false, field: 'rate' });
  assert.deepEqual(saveUsdComparison({ amountText: '', rateText: '32', feeText: '100.5' }), { ok: false, field: 'fee' });

  // Blank amount means the default; blank or zero fee means none.
  for (const feeText of ['  ', '0']) {
    assert.deepEqual(saveUsdComparison({ amountText: '', rateText: '32', feeText }), { ok: true, persisted: true });
    assert.deepEqual(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)), { v: 1, rate: '32', usd: null, fee: null });
  }

  clearUsdComparison();
  assert.equal(state.fxUsdCost, null);
  assert.equal(storage.getItem(SETTINGS_STORAGE_KEY), null);
});

// ─── Dialog ──────────────────────────────────────────

function fakeTarget(extra = {}) {
  const listeners = {};
  return {
    listeners,
    addEventListener: (type, listener) => { listeners[type] = listener; },
    ...extra,
  };
}

/** A DOM double for the dialog, its three fields and a panel trigger. */
function dialogDom() {
  const focus = { current: null };
  const field = () => {
    const attributes = new Map();
    return fakeTarget({
      value: '',
      focus() { focus.current = this; },
      select() {},
      setAttribute: (name, value) => { attributes.set(name, value); },
      removeAttribute: name => { attributes.delete(name); },
      getAttribute: name => attributes.get(name) ?? null,
      type(text) { this.value = text; this.listeners.input?.(); },
    });
  };
  const hint = () => {
    const classes = new Set();
    return {
      dataset: {}, textContent: '',
      classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); }, contains: name => classes.has(name) },
    };
  };
  const dialog = fakeTarget({
    open: false,
    showModal() { this.open = true; },
    close() { if (!this.open) return; this.open = false; this.listeners.close?.(); },
    getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 100 }),
  });
  const form = fakeTarget({ submit() { this.listeners.submit?.({ preventDefault() {} }); } });
  const amountInput = field();
  const rateInput = field();
  const feeInput = field();
  const amountHint = hint();
  const rateHint = hint();
  const feeHint = hint();
  const total = { textContent: '' };
  const clear = fakeTarget({ hidden: false, click() { this.listeners.click?.(); } });
  const closeButton = fakeTarget({ click() { this.listeners.click?.(); } });
  const referenceLink = { href: '' };
  const replacement = { focus() { focus.current = this; } };
  const title = { focus() { focus.current = this; } };
  const scope = { id: 'place-detail-body', querySelector: selector => (selector === `[${USD_COST_TRIGGER_ATTRIBUTE}]` ? scope.button : null), button: replacement };
  const trigger = { isConnected: true, focus() { focus.current = this; }, closest: () => scope };
  const elements = {
    'fx-cost-dialog': dialog, 'fx-cost-form': form,
    'fx-usd-amount': amountInput, 'fx-usd-cost': rateInput, 'fx-fee-twd': feeInput,
    'fx-usd-amount-hint': amountHint, 'fx-usd-cost-hint': rateHint, 'fx-fee-hint': feeHint,
    'fx-cost-total': total, 'fx-cost-clear': clear, 'fx-cost-close': closeButton,
    'fx-cost-ref': referenceLink, 'place-detail-body': scope, 'place-detail-title': title,
  };
  return {
    elements, dialog, form, amountInput, rateInput, feeInput, amountHint, rateHint, feeHint, total,
    clear, closeButton, referenceLink, trigger, replacement, title, scope, focus,
  };
}

test('opening prefills all fields in bank order, focuses the USD amount and shows your cost', t => {
  const dom = dialogDom();
  setup(t, { storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: record({ rate: '32.1', usd: 1_000, fee: 100 }) }), elements: dom.elements });
  assert.ok(initUsdCostDialog(() => {}, globalThis.document));
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.dialog.open, true);
  assert.deepEqual([dom.amountInput.value, dom.rateInput.value, dom.feeInput.value], ['1000', '32.1', '100']);
  assert.equal(dom.focus.current, dom.amountInput);
  assert.equal(dom.total.textContent, '你的成本：USD 1,000 × 32.1 ＋ 手續費 100 = NT$32,200');
  assert.equal(dom.clear.hidden, false);
  assert.equal(dom.referenceLink.href, bankOfTaiwanRatesUrl('zh'));

  // The total follows typing, uses the default amount when blank, and hides when a field is invalid.
  dom.feeInput.type('');
  assert.equal(dom.total.textContent, '你的成本：USD 1,000 × 32.1 = NT$32,100');
  dom.amountInput.type('');
  dom.rateInput.type('32.5');
  assert.equal(dom.total.textContent, '你的成本：USD 1,000 × 32.5 = NT$32,500');
  dom.amountInput.type('1,550');
  assert.equal(dom.total.textContent, '你的成本：USD 1,550 × 32.5 = NT$50,375');
  dom.amountInput.type('1,520');
  assert.equal(dom.total.textContent, '', 'not a multiple of 50');
  dom.amountInput.type('1,550');
  dom.rateInput.type('3');
  assert.equal(dom.total.textContent, '');

  dom.closeButton.click();
  clearUsdComparison();
  setLang('en');
  openUsdCostDialog(dom.trigger);
  assert.deepEqual([dom.amountInput.value, dom.rateInput.value, dom.feeInput.value], ['', '', '']);
  assert.equal(dom.total.textContent, '');
  assert.equal(dom.clear.hidden, true);
  assert.equal(dom.referenceLink.href, 'https://rate.bot.com.tw/xrt?Lang=en-US');
});

test('saving persists, closes, re-renders once and returns focus; unchanged values do not re-render', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  let changes = 0;
  /** @type {boolean[]} */
  const saved = [];
  initUsdCostDialog(() => { changes++; }, globalThis.document, { onSaved: ({ persisted }) => { saved.push(persisted); } });

  openUsdCostDialog(dom.trigger);
  dom.amountInput.value = '1,000';
  dom.rateInput.value = ' ３２．１０ ';
  dom.feeInput.value = '100';
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.deepEqual(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)), { v: 1, rate: '32.10', usd: 1_000, fee: 100 });
  assert.equal(changes, 1);
  assert.deepEqual(saved, [true], 'a changed save says the numbers are kept for every branch');
  assert.equal(dom.focus.current, dom.trigger);

  openUsdCostDialog(dom.trigger);
  dom.form.submit();
  assert.equal(changes, 1, 'saving the same values closes without a re-render');
  assert.deepEqual(saved, [true], 'nor a saved notice');

  openUsdCostDialog(dom.trigger);
  dom.feeInput.value = '';
  dom.form.submit();
  assert.equal(changes, 2, 'dropping the fee re-renders');
  assert.deepEqual(saved, [true, true]);

  // Storage refuses the write: the notice must not claim the device kept it.
  globalThis.localStorage = { ...storage, setItem() { throw new Error('QuotaExceededError'); } };
  openUsdCostDialog(dom.trigger);
  dom.rateInput.value = '32.5';
  dom.form.submit();
  assert.equal(changes, 3, 'the new rate still applies for this visit');
  assert.deepEqual(saved, [true, true, false]);
  globalThis.localStorage = storage;

  openUsdCostDialog(dom.trigger);
  dom.rateInput.value = '99';
  dom.form.submit();
  assert.equal(dom.dialog.open, true, 'an invalid rate keeps the dialog open');
  assert.deepEqual(saved, [true, true, false], 'and shows no saved notice');
});

test('an invalid field keeps the dialog open with an error on that field only', t => {
  const dom = dialogDom();
  setup(t, { storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: record({ rate: '32.1' }) }), elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  openUsdCostDialog(dom.trigger);

  /** @param {string} field @param {string} key */
  const assertOnlyError = (field, key) => {
    assert.equal(dom.dialog.open, true);
    for (const name of ['amount', 'rate', 'fee']) {
      assert.equal(dom[`${name}Input`].getAttribute('aria-invalid'), name === field ? 'true' : null, `${field}: ${name}`);
    }
    assert.equal(dom[`${field}Hint`].dataset.i18n, key);
    assert.equal(dom[`${field}Hint`].textContent, T.zh[key]);
    assert.equal(dom[`${field}Hint`].classList.contains('is-invalid'), true);
    assert.equal(dom.focus.current, dom[`${field}Input`]);
  };

  for (const bad of ['10', '1020']) {
    dom.amountInput.value = bad;
    dom.form.submit();
    assertOnlyError('amount', 'fx_usd_amount_invalid');
  }
  assert.match(T.zh.fx_usd_amount_invalid, /50 的倍數/);
  dom.amountInput.type('1000');
  assert.equal(dom.amountInput.getAttribute('aria-invalid'), null);
  assert.equal(dom.amountHint.dataset.i18n, undefined, 'the amount field has no standing hint');
  assert.equal(dom.amountHint.textContent, '');

  dom.rateInput.value = '3210';
  dom.form.submit();
  assertOnlyError('rate', 'fx_usd_cost_invalid');
  dom.rateInput.type('32');
  assert.equal(dom.rateHint.dataset.i18n, 'fx_usd_cost_hint');

  dom.feeInput.value = '100.5';
  dom.form.submit();
  assertOnlyError('fee', 'fx_fee_invalid');
  dom.feeInput.type('100');
  assert.equal(dom.feeHint.textContent, '');

  assert.deepEqual(state.fxUsdCost, rate(32_100_000, 1), 'nothing is saved while a field is invalid');
  assert.equal(changes, 0);
});

test('Clear removes every setting; Close, Escape and the backdrop change nothing', t => {
  const dom = dialogDom();
  const { storage } = setup(t, {
    storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: record({ rate: '32.1', usd: 1_000, fee: 100 }) }),
    elements: dom.elements,
  });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);

  for (const dismiss of [
    () => dom.closeButton.click(),
    () => dom.dialog.close(), // native Escape
    () => {
      const outside = { target: dom.dialog, clientX: 150, clientY: 150 };
      dom.dialog.listeners.pointerdown(outside);
      dom.dialog.listeners.click(outside);
    },
  ]) {
    openUsdCostDialog(dom.trigger);
    dom.rateInput.value = '30';
    dismiss();
    assert.equal(dom.dialog.open, false);
    assert.deepEqual(state.fxUsdCost, rate(32_100_000, 1));
  }
  assert.equal(changes, 0);

  // A drag that starts inside the dialog and ends on the backdrop does not close it.
  openUsdCostDialog(dom.trigger);
  dom.dialog.listeners.pointerdown({ target: dom.rateInput, clientX: 50, clientY: 50 });
  dom.dialog.listeners.click({ target: dom.dialog, clientX: 150, clientY: 150 });
  assert.equal(dom.dialog.open, true);

  dom.clear.click();
  assert.equal(dom.dialog.open, false);
  assert.deepEqual([state.fxUsdCost, state.fxUsdAmount, state.fxFeeTwd], [null, null, null]);
  assert.equal(storage.getItem(SETTINGS_STORAGE_KEY), null);
  assert.equal(changes, 1);
});

test('focus moves to the re-rendered button, or the place title when the comparison is gone', t => {
  const dom = dialogDom();
  setup(t, { elements: dom.elements });
  initUsdCostDialog(() => { dom.trigger.isConnected = false; }, globalThis.document);
  openUsdCostDialog(dom.trigger);
  dom.rateInput.value = '31';
  dom.form.submit();
  assert.equal(dom.focus.current, dom.replacement);

  dom.trigger.isConnected = true;
  dom.scope.button = null;
  openUsdCostDialog(dom.trigger);
  dom.rateInput.value = '32';
  dom.form.submit();
  assert.equal(dom.focus.current, dom.title);
});

test('settings saved in another tab are picked up and re-rendered', t => {
  const view = fakeTarget();
  const storage = memoryStorage();
  setup(t, { storage, defaultView: view });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);

  storage.setItem(SETTINGS_STORAGE_KEY, record({ rate: '31.8', usd: 2_000, fee: 150 }));
  view.listeners.storage({ key: SETTINGS_STORAGE_KEY });
  assert.deepEqual([state.fxUsdCost, state.fxUsdAmount, state.fxFeeTwd], [rate(31_800_000, 1), 2_000, 150]);
  assert.equal(changes, 1);

  view.listeners.storage({ key: 'theme' });
  view.listeners.storage({ key: SETTINGS_STORAGE_KEY });
  assert.equal(changes, 1, 'unrelated keys and unchanged values do not re-render');

  storage.removeItem(SETTINGS_STORAGE_KEY);
  view.listeners.storage({ key: null });
  assert.equal(state.fxUsdCost, null);
  assert.equal(changes, 2);
});

test('a save in another tab fills the untouched fields of an open dialog and keeps what was typed (review 2 P3)', t => {
  const view = fakeTarget();
  const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: record({ rate: '32.1', usd: 1_000, fee: 100 }) });
  const dom = dialogDom();
  setup(t, { storage, elements: dom.elements, defaultView: view });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  openUsdCostDialog(dom.trigger);
  dom.feeInput.type('150');

  storage.setItem(SETTINGS_STORAGE_KEY, record({ rate: '31.8', usd: 2_000, fee: 0 }));
  view.listeners.storage({ key: SETTINGS_STORAGE_KEY });
  assert.equal(changes, 1, 'the panels behind the dialog follow the other tab');
  assert.deepEqual([dom.amountInput.value, dom.rateInput.value, dom.feeInput.value], ['2000', '31.8', '150']);
  assert.equal(dom.total.textContent, '你的成本：USD 2,000 × 31.8 ＋ 手續費 150 = NT$63,750');

  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.deepEqual(JSON.parse(storage.getItem(SETTINGS_STORAGE_KEY)), { v: 1, rate: '31.8', usd: 2_000, fee: 150 });

  // Cleared in the other tab: untouched fields empty out and Clear hides.
  openUsdCostDialog(dom.trigger);
  dom.rateInput.type('32');
  storage.removeItem(SETTINGS_STORAGE_KEY);
  view.listeners.storage({ key: null });
  assert.deepEqual([dom.amountInput.value, dom.rateInput.value, dom.feeInput.value], ['', '32', '']);
  assert.equal(dom.clear.hidden, true);

  // A closed dialog is left alone and refilled on the next open.
  dom.dialog.close();
  storage.setItem(SETTINGS_STORAGE_KEY, record({ rate: '33' }));
  view.listeners.storage({ key: SETTINGS_STORAGE_KEY });
  assert.equal(dom.rateInput.value, '32');
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.rateInput.value, '33');
});

test('a page without the dialog still restores the saved settings', t => {
  setup(t, { storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: record({ rate: '31.9', usd: 500 }) }) });
  assert.equal(initUsdCostDialog(() => {}, globalThis.document), null);
  assert.equal(state.fxUsdCost?.rateScaledE6, 31_900_000);
  assert.equal(state.fxUsdAmount, 500);
  assert.equal(state.fxFeeTwd, null);
});

// ─── Branch panel ────────────────────────────────────

test('without a saved rate the panel shows the break-even rate and an entry button', t => {
  setup(t);
  const html = renderExchangeRates(state.data[0]);
  assert.match(html, /<div class="fx-compare-label">帶美金還是台幣？<button type="button" class="fx-compare-info"[^>]*>[\s\S]*?<\/button><\/div>/);
  // The hint is worked out for the default USD 1,000, so it names that amount:
  // a USD 50 purchase could reverse it. It is a rule, not a verdict.
  assert.match(html, /<div class="fx-compare-verdict">換 USD 1,000，如果每美元成本（含手續費）低於 NT\$32\.35，帶美金通常較划算。<\/div>/);
  assert.doesNotMatch(html, /fx-compare-verdict is-|就帶美金/);
  assert.match(html, new RegExp(`<button type="button" class="fx-compare-set" ${USD_COST_TRIGGER_ATTRIBUTE} onclick="event\\.stopPropagation\\(\\);openUsdCostDialog\\(this\\)">試算買美金的成本（含手續費）</button>`));
  assert.doesNotMatch(html, /fx-compare-edit|USD 1,000 =/);
});

test('with a saved rate the panel shows the verdict for the USD bought and your cost', t => {
  setup(t);
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxFeeTwd = 100;
  let html = renderExchangeRates(state.data[0]);
  assert.match(html, /class="fx-compare-verdict is-usd">帶美金較划算・換 USD 1,000 多 ฿104</);
  assert.match(html, /<span>你的成本：USD 1,000 = NT\$32,200<\/span>/);
  assert.match(html, new RegExp(`class="fx-compare-edit" ${USD_COST_TRIGGER_ATTRIBUTE} aria-label="修改換匯金額、匯率與手續費"[^>]*>修改</button>`));
  const compareBlock = html.match(/<div class="fx-compare">[\s\S]*?\n {4}<\/div>/)?.[0] ?? '';
  assert.deepEqual([...compareBlock.matchAll(/class="(fx-compare[^"]*)"/g)].map(match => match[1]),
    ['fx-compare', 'fx-compare-label', 'fx-compare-info', 'fx-compare-verdict is-usd', 'fx-compare-detail', 'fx-compare-edit'],
    'heading, verdict and one detail line only');

  // A small purchase with the same fixed fee tips to TWD.
  state.fxUsdAmount = 100;
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /is-twd">帶台幣較划算・換 USD 100 的錢多 ฿81</);
  assert.match(html, /<span>你的成本：USD 100 = NT\$3,310<\/span>/);

  // An exact tie.
  state.exchangeRatesBySlug = { [greenSlug]: greenQuote({ hundred: 33_000_000, twd: 1_000_000 }) };
  state.fxUsdCost = rate(33_000_000, 0);
  state.fxUsdAmount = null;
  state.fxFeeTwd = null;
  assert.match(renderExchangeRates(state.data[0]), /is-even">帶美金或台幣都差不多</);

  setLang('en');
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxFeeTwd = 100;
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /Bring USD or TWD\?<button[^>]*aria-label="How this is calculated"[\s\S]*?<\/button><\/div>/);
  assert.match(html, /Bring USD · ฿104 more on USD 1,000/);
  assert.match(html, /<span>Your cost: USD 1,000 = NT\$32,200<\/span>/);
  assert.match(html, /aria-label="Edit USD amount, rate and fee"[^>]*>Edit</);
});

test('an amount needing a USD 50 note the branch does not quote is named, with the edit button kept', t => {
  setup(t);
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote({ fifty: null }) };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxUsdAmount = 1_050;
  const html = renderExchangeRates(state.data[0]);
  assert.match(html, /<div class="fx-compare-verdict">這家分店沒有 USD 50 報價，無法比較 USD 1,050<\/div>/);
  assert.match(html, /class="fx-compare-edit"/, 'the amount can still be changed from here');
  assert.doesNotMatch(html, /較划算|NT\$/);
  assert.match(renderExchangeRates(state.data[0], { compact: true }), /無法比較 USD 1,050/);
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')), ['這家分店沒有 USD 50 報價，無法比較 USD 1,050']);

  // A quoted USD 50 note is priced at its own rate: 1,000 × 32.90 + 50 × 32.85.
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  assert.match(renderExchangeRates(state.data[0]), /帶美金較划算・換 USD 1,050 多/);
  const lines = explanationText(renderRouteExplanation(greenSlug, 'green'));
  assert.equal(lines[0], '依這家分店現鈔買入價（USD 100、USD 50・TWD 100–2,000）：');
  assert.equal(lines[2], '帶美金：USD 1,000 × 32.90 ＋ USD 50 × 32.85 ≈ ฿34,543');
  // The average per dollar is (32,900 + 1,642.5) / 1,050 = 32.8976; ÷ 1.0185 = 32.30007.
  assert.equal(lines[5], '分界點：32.8976 ÷ 1.0185 ≈ 32.30');
});

test('the no-rate hint names the USD 1,000 it holds for, since a USD 50 purchase can reverse it (review 2 P2)', t => {
  setup(t);
  state.exchangeRatesBySlug = { [greenSlug]: greenQuote({ hundred: 32_700_000, fifty: 32_600_000 }) };
  // 32.70 ÷ 1.02 = 32.0588: the break-even for the default USD 1,000 in 100s.
  assert.match(renderExchangeRates(state.data[0]), />換 USD 1,000（全用百元鈔），如果每美元成本（含手續費）低於 NT\$32\.05，帶美金通常較划算。</);
  // 32.00 is below that, yet USD 50 at 32.60 gets ฿1,630 against 1,600 × 1.02 = ฿1,632.
  state.fxUsdCost = rate(32_000_000, 0);
  state.fxUsdAmount = 50;
  assert.match(renderExchangeRates(state.data[0]), /is-twd">帶台幣較划算・換 USD 50 的錢多 ฿2</);

  setLang('en');
  state.fxUsdCost = null;
  state.fxUsdAmount = null;
  assert.match(renderExchangeRates(state.data[0]), />For USD 1,000 in \$100 bills, USD usually wins if each dollar costs under NT\$32\.05 with fees\.</);
});

test('the USD 50 sort cannot hide the $100 assumption on either the card or the detail', t => {
  setup(t);
  state.exchangeSort = 'USD_50';
  for (const fifty of [32_600_000, null]) {
    state.exchangeRatesBySlug = { [greenSlug]: greenQuote({ hundred: 32_700_000, fifty }) };
    for (const language of ['zh', 'en']) {
      setLang(language);
      for (const compact of [false, true]) {
        const html = renderExchangeRates(state.data[0], { compact });
        assert.match(html, language === 'zh' ? /USD 1,000（全用百元鈔）/ : /USD 1,000 in \$100 bills/);
        if (fifty) assert.match(html, /class="fx-best"/);
      }
    }
  }
});

test('the cost estimate includes an optional fee even when the bank rate alone is below the threshold', t => {
  setup(t);
  quoteOrange();
  const row = state.data[1];
  for (const language of ['zh', 'en']) {
    setLang(language);
    const html = renderExchangeRates(row);
    assert.match(html, language === 'zh' ? /試算買美金的成本（含手續費）/ : /Estimate USD cost with fees/);
    assert.doesNotMatch(html, /全用百元鈔|in \$100 bills/);
    assert.equal(T[language].fx_cost_title, language === 'zh' ? '試算買美金的成本' : 'Cost of buying USD');
    assert.equal(T[language].fx_fee_label, language === 'zh' ? '銀行另收的手續費（選填）' : 'Extra bank fee (optional)');
  }
  setLang('zh');
  state.fxUsdCost = rate(32_350_000);
  assert.match(renderExchangeRates(row), /is-usd">帶美金較划算/);
  state.fxFeeTwd = 100;
  assert.match(renderExchangeRates(row), /is-twd">帶台幣較划算/);
  assert.match(renderRouteExplanation(row.id, 'orange'), /每美元成本（含手續費）32\.45，高於 32\.39/);
});

test('an "about the same" explanation shows only the per-dollar cost (review 2 P3)', t => {
  setup(t);
  // 1,000 × 32.58 = NT$32,580 × 1.02 = ฿33,232 against 1,000 × 33.20 = ฿33,200: 0.095% apart.
  state.exchangeRatesBySlug = { [greenSlug]: greenQuote({ hundred: 33_200_000, twd: 1_020_000 }) };
  state.fxUsdCost = rate(32_580_000);
  assert.match(renderExchangeRates(state.data[0]), /is-even">帶美金或台幣都差不多</);
  const lines = explanationText(renderRouteExplanation(greenSlug, 'green'));
  assert.equal(lines[4], '相差不到 0.1%，視為差不多。');
  // The rounded break-even 32.54 would read as 0.12% away, so it is not set against 32.58.
  assert.equal(lines[6], '你的每美元成本（含手續費）32.58。');
  setLang('en');
  assert.equal(explanationText(renderRouteExplanation(greenSlug, 'green'))[6], 'Each dollar costs you 32.58 (fee included).');
});

test('the English explanation lists mixed notes with an English comma', t => {
  setup(t);
  setLang('en');
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxUsdAmount = 1_050;
  assert.match(explanationText(renderRouteExplanation(greenSlug, 'green'))[0], /^Using this branch's buying rates \(USD 100, USD 50 · /);
});

test('list cards show only the verdict line, worded exactly as in the place detail', t => {
  setup(t);
  let html = renderExchangeRates(state.data[0], { compact: true });
  assert.ok(html.includes('<div class="fx-compare is-compact"><div class="fx-compare-verdict">換 USD 1,000，如果每美元成本（含手續費）低於 NT$32.35，帶美金通常較划算。</div></div>'));
  assert.doesNotMatch(html, /fx-compare-label|<button/);

  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxFeeTwd = 100;
  html = renderExchangeRates(state.data[0], { compact: true });
  const verdict = html.match(/<div class="fx-compare-verdict[^"]*">[^<]+<\/div>/)?.[0];
  assert.equal(verdict, '<div class="fx-compare-verdict is-usd">帶美金較划算・換 USD 1,000 多 ฿104</div>');
  assert.ok(renderExchangeRates(state.data[0]).includes(verdict), 'card and detail share the same verdict');
});

test('the list renders compact lines and the place detail renders the full comparison', t => {
  const list = { innerHTML: '', scrollTop: 0 };
  setup(t, { elements: { 'loc-list': list } });
  state.visIdx = [0];
  renderList();
  assert.match(list.innerHTML, /fx-compare is-compact/);
  assert.doesNotMatch(list.innerHTML, /fx-compare-set|fx-compare-label/);
  const detail = buildPlaceDetailContent(0);
  assert.match(detail, /fx-compare-label/);
  assert.match(detail, /fx-compare-set/);
  assert.doesNotMatch(detail, /is-compact/);
});

test('the comparison is hidden unless USD 100 and TWD are both quoted', t => {
  setup(t);
  for (const quote of [greenQuote({ twd: null }), greenQuote({ hundred: null, fifty: 33_000_000 })]) {
    state.exchangeRatesBySlug = { [greenSlug]: quote };
    assert.doesNotMatch(renderExchangeRates(state.data[0]), /fx-compare/);
    assert.doesNotMatch(renderExchangeRates(state.data[0], { compact: true }), /fx-compare/);
  }
  state.exchangeRatesBySlug = { [greenSlug]: greenQuote() };
  state.exchangeHasUsableSnapshot = false;
  assert.doesNotMatch(renderExchangeRates(state.data[0]), /fx-compare/);
});

test('orange branches price 50 and 100 notes at their shared USD 50/100 rate', t => {
  setup(t);
  quoteOrange();
  let html = renderExchangeRates(state.data[1]);
  assert.match(html, /fx-panel is-exchange-orange/);
  assert.match(html, /換 USD 1,000，如果每美元成本（含手續費）低於 NT\$32\.39，帶美金通常較划算。/);
  state.fxUsdCost = rate(32_000_000, 0);
  state.fxUsdAmount = 1_050;
  html = renderExchangeRates(state.data[1]);
  // 1,050 × 33.04 = ฿34,692 against 33,600 TWD × 1.02 = ฿34,272.
  assert.match(html, /帶美金較划算・換 USD 1,050 多 ฿420/);
  assert.equal(explanationText(renderRouteExplanation(orangeSlug, 'orange'))[2], '帶美金：USD 1,050 × 33.04 ≈ ฿34,692');
  assert.equal(renderRouteCompare(orangeSlug, 'green'), '');

  state.exchange1965Branches[orangeSlug].expiresAtMs = Date.now() - 1;
  assert.doesNotMatch(renderExchangeRates(state.data[1]), /fx-compare/);
});

// ─── "How is it calculated?" ─────────────────────────

test('the ⓘ sits on the detail heading only and names its branch', t => {
  setup(t);
  const html = renderExchangeRates(state.data[0]);
  assert.match(html, new RegExp(`<button type="button" class="fx-compare-info" ${ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE} data-fx-slug="${greenSlug}" data-fx-brand="green" aria-label="查看算法" aria-haspopup="dialog" onclick="event\\.stopPropagation\\(\\);openRouteExplanation\\(this\\)"><svg`));
  assert.doesNotMatch(renderExchangeRates(state.data[0], { compact: true }), /fx-compare-info/);
});

test('the explanation works the verdict through in bank order and adds up to the panel', t => {
  setup(t);
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxUsdAmount = 1_000;
  state.fxFeeTwd = 100;
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')), [
    '依這家分店現鈔買入價（USD 100・TWD 100–2,000）：',
    '你的成本：USD 1,000 × 32.1 ＋ 手續費 100 = NT$32,200',
    '帶美金：USD 1,000 × 32.90 ≈ ฿32,900',
    '帶台幣：同樣的 NT$32,200 × 1.0185 ≈ ฿32,796',
    '相差 ฿104，帶美金較划算。',
    '分界點：32.90 ÷ 1.0185 ≈ 32.30',
    '你的每美元成本（含手續費）32.20，低於 32.30，所以帶美金較划算。',
    T.zh.fx_explain_note,
  ]);
  assert.match(renderExchangeRates(state.data[0]), /換 USD 1,000 多 ฿104/);

  // No fee: the bank line drops the fee.
  state.fxFeeTwd = null;
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')).slice(1, 5), [
    '你的成本：USD 1,000 × 32.1 = NT$32,100',
    '帶美金：USD 1,000 × 32.90 ≈ ฿32,900',
    '帶台幣：同樣的 NT$32,100 × 1.0185 ≈ ฿32,694',
    '相差 ฿206，帶美金較划算。',
  ]);
});

test('the break-even never contradicts the verdict (review P2)', t => {
  setup(t);
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  // The reviewer's first case: 32.29 against a 32.30 break-even is "about the same".
  state.fxUsdCost = rate(32_290_000);
  let lines = explanationText(renderRouteExplanation(greenSlug, 'green'));
  assert.equal(lines[4], '相差不到 0.1%，視為差不多。');
  assert.equal(lines[5], '分界點：32.90 ÷ 1.0185 ≈ 32.30');
  assert.equal(lines[6], '你的每美元成本（含手續費）32.29。');
  assert.ok(lines.every(line => !/就帶美金|較划算/.test(line) || line.startsWith('相差')), lines.join('\n'));

  // The reviewer's second case: 32.1 is below 32.30, but USD 100 + NT$100 fee is 33.10 per dollar.
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxUsdAmount = 100;
  state.fxFeeTwd = 100;
  lines = explanationText(renderRouteExplanation(greenSlug, 'green'));
  assert.equal(lines[4], '相差 ฿81，帶台幣較划算。');
  assert.equal(lines[6], '你的每美元成本（含手續費）33.10，高於 32.30，所以帶台幣較划算。');
  assert.match(renderExchangeRates(state.data[0]), /帶台幣較划算・換 USD 100 的錢多 ฿81/);

  setLang('en');
  assert.equal(explanationText(renderRouteExplanation(greenSlug, 'green'))[6],
    'Each dollar costs you 33.10 (fee included), above 32.30, so bringing TWD gets you more.');
});

test('the explanation rounds a three-decimal per-dollar cost half-up', t => {
  setup(t);
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  // USD 1,000 × 32.175 = NT$32,175, so each dollar costs 32.175.
  state.fxUsdCost = rate(32_175_000, 3);
  assert.equal(explanationText(renderRouteExplanation(greenSlug, 'green'))[6],
    '你的每美元成本（含手續費）32.18，低於 32.30，所以帶美金較划算。');
});

test('without a rate the explanation shows the formula, the default amount and the break-even', t => {
  setup(t);
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')), [
    '依這家分店現鈔買入價（USD 100・TWD 100–2,000）：',
    '你的成本：USD 1,000 × 銀行匯率 ＋ 手續費（如有）',
    '帶美金：USD 1,000 × 33.00 ≈ ฿33,000',
    '帶台幣：同樣的台幣 × 1.02',
    '每美元成本＝你的成本（含手續費）÷ 美元金額。',
    '分界點：33.00 ÷ 1.02 ≈ 32.35。換 USD 1,000 時，如果每美元成本低於分界點，帶美金通常較划算。',
    T.zh.fx_explain_amount_default,
    T.zh.fx_explain_note,
  ]);

  setLang('en');
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')).slice(1, 6), [
    'Your cost: USD 1,000 × bank rate + any extra fee',
    'Bring USD: USD 1,000 × 33.00 ≈ ฿33,000',
    'Bring TWD: the same TWD × 1.02',
    'Cost per dollar = your cost (including any fee) ÷ USD amount.',
    'Break-even: 33.00 ÷ 1.02 ≈ 32.35. For USD 1,000, USD usually wins if each dollar costs under this with fees.',
  ]);
});

test('the explanation says so when quotes are gone', t => {
  setup(t);
  quoteOrange();
  assert.equal(explanationText(renderRouteExplanation(orangeSlug, 'orange'))[0], '依這家分店現鈔買入價（USD 50/100・TWD 100–1,000）：');
  state.exchangeRatesBySlug = {};
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')), [T.zh.fx_explain_unavailable]);
  assert.equal(renderRouteExplanation(greenSlug, 'purple'), '');
});

/** A DOM double for the explanation dialog and an ⓘ trigger. */
function explanationDom() {
  const focus = { current: null };
  const listeners = {};
  const dialog = {
    open: false,
    addEventListener: (type, listener) => { listeners[type] = listener; },
    showModal() { this.open = true; },
    close() { if (!this.open) return; this.open = false; listeners.close?.(); },
    getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 100 }),
  };
  const body = { innerHTML: '' };
  const closeListeners = {};
  const closeButton = { addEventListener: (type, listener) => { closeListeners[type] = listener; }, focus() { focus.current = this; }, click() { closeListeners.click?.(); } };
  const replacement = { focus() { focus.current = this; } };
  const title = { focus() { focus.current = this; } };
  const scope = { id: 'place-detail-body', button: replacement, querySelector: selector => (selector === `[${ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE}]` ? scope.button : null) };
  const trigger = { isConnected: true, dataset: { fxSlug: greenSlug, fxBrand: 'green' }, focus() { focus.current = this; }, closest: () => scope };
  const elements = {
    'fx-explain-dialog': dialog, 'fx-explain-body': body, 'fx-explain-close': closeButton,
    'place-detail-body': scope, 'place-detail-title': title,
  };
  return { elements, dialog, listeners, body, closeButton, trigger, replacement, title, scope, focus };
}

test('the ⓘ opens the explanation for its branch and returns focus on close', t => {
  const dom = explanationDom();
  setup(t, { elements: dom.elements });
  const calls = [];
  assert.ok(initRouteExplanation((slug, brand) => { calls.push([slug, brand]); return '<p>body</p>'; }, globalThis.document));

  openRouteExplanation(dom.trigger);
  assert.equal(dom.dialog.open, true);
  assert.deepEqual(calls, [[greenSlug, 'green']]);
  assert.equal(dom.body.innerHTML, '<p>body</p>');
  assert.equal(dom.focus.current, dom.closeButton);

  dom.closeButton.click();
  assert.equal(dom.dialog.open, false);
  assert.equal(dom.focus.current, dom.trigger);

  // Backdrop click closes; a rate poll that replaced the ⓘ hands focus to its replacement.
  openRouteExplanation(dom.trigger);
  dom.trigger.isConnected = false;
  const outside = { target: dom.dialog, clientX: 150, clientY: 150 };
  dom.listeners.pointerdown(outside);
  dom.listeners.click(outside);
  assert.equal(dom.dialog.open, false);
  assert.equal(dom.focus.current, dom.replacement);

  // With no ⓘ left (quotes expired), focus goes to the place title.
  dom.scope.button = null;
  openRouteExplanation(dom.trigger);
  dom.dialog.close(); // native Escape
  assert.equal(dom.focus.current, dom.title);

  // A trigger without a known branch does nothing.
  openRouteExplanation({ dataset: { fxSlug: greenSlug, fxBrand: 'purple' } });
  openRouteExplanation(null);
  assert.equal(dom.dialog.open, false);
  assert.equal(calls.length, 3);
});

test('an open explanation follows quote updates, expiry and new settings (review P2)', t => {
  const dom = explanationDom();
  setup(t, { elements: dom.elements });
  state.exchangeRatesBySlug = { [greenSlug]: exampleQuote() };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxFeeTwd = 100;
  initRouteExplanation(renderRouteExplanation, globalThis.document);
  openRouteExplanation(dom.trigger);
  assert.match(dom.body.innerHTML, /相差 ฿104/);

  // New settings saved elsewhere.
  state.fxFeeTwd = null;
  refreshRouteExplanation();
  assert.match(dom.body.innerHTML, /相差 ฿206/);

  // The reviewer's case: the quote expires while the explanation is open.
  state.exchangeRatesBySlug = {};
  state.exchangeHasUsableSnapshot = false;
  refreshRouteExplanation();
  assert.deepEqual(explanationText(dom.body.innerHTML), [T.zh.fx_explain_unavailable]);
  assert.doesNotMatch(dom.body.innerHTML, /32\.90|฿/);

  // Closed: refreshing leaves the dialog alone.
  dom.dialog.close();
  dom.body.innerHTML = 'untouched';
  refreshRouteExplanation();
  assert.equal(dom.body.innerHTML, 'untouched');
});

// ─── Markup and strings ──────────────────────────────

test('the dialog asks in bank order: USD amount, bank rate, fee, then shows your cost', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const filterSheet = html.match(/<dialog class="filter-sheet"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.ok(filterSheet, 'filter sheet markup exists');
  assert.doesNotMatch(filterSheet, /fx-usd-cost|fx-usd-amount|fx-fee/);
  const costDialog = html.match(/<dialog class="fx-cost-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.match(costDialog, /id="fx-cost-dialog" aria-labelledby="fx-cost-title">/);
  assert.doesNotMatch(costDialog, /fx-cost-desc|fx-budget/);
  assert.deepEqual([...costDialog.matchAll(/<input[^>]*id="([^"]+)"/g)].map(match => match[1]), ['fx-usd-amount', 'fx-usd-cost', 'fx-fee-twd']);
  assert.match(costDialog, /<span class="fx-cost-prefix" aria-hidden="true">USD<\/span>\s*<input class="fx-usd-cost" id="fx-usd-amount" type="text" inputmode="numeric"/);
  assert.match(costDialog, /id="fx-usd-cost" type="text" inputmode="decimal"[\s\S]*?aria-describedby="fx-usd-cost-hint"/);
  assert.match(costDialog, /id="fx-fee-twd" type="text" inputmode="numeric"[\s\S]*?aria-describedby="fx-fee-hint"/);
  for (const id of ['fx-usd-amount-hint', 'fx-usd-cost-hint', 'fx-fee-hint']) {
    assert.match(costDialog, new RegExp(`id="${id}"[^>]*aria-live="polite"`));
  }
  assert.match(costDialog, /<output class="fx-cost-total" id="fx-cost-total" for="fx-usd-amount fx-usd-cost fx-fee-twd" aria-live="polite"><\/output>/);
  assert.ok(costDialog.indexOf('id="fx-fee-twd"') < costDialog.indexOf('id="fx-cost-total"'));
  assert.match(costDialog, /id="fx-cost-ref" href="https:\/\/rate\.bot\.com\.tw\/xrt\?Lang=zh-TW" target="_blank" rel="noopener noreferrer"/);
  assert.match(costDialog, /id="fx-cost-clear" type="button"/);
  assert.match(costDialog, /id="fx-cost-save" type="submit"/);
  for (const key of costDialog.matchAll(/data-i18n(?:-ph|-aria)?="([^"]+)"/g)) {
    assert.equal(typeof T.zh[key[1]], 'string', `zh ${key[1]}`);
    assert.equal(typeof T.en[key[1]], 'string', `en ${key[1]}`);
  }
  const explainDialog = html.match(/<dialog class="fx-cost-dialog fx-explain-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.match(explainDialog, /id="fx-explain-dialog" aria-labelledby="fx-explain-title"/);
  assert.match(explainDialog, /<h2 id="fx-explain-title" data-i18n="fx_explain_title"><\/h2>/);
  assert.match(explainDialog, /id="fx-explain-close" type="button" data-i18n-aria="fx_explain_close"/);
  assert.match(explainDialog, /<div class="fx-explain-body" id="fx-explain-body"><\/div>/);
});

test('main wires onSaved to the snackbar: saved on this device, or this visit only', async () => {
  // Source check only: when onSaved fires is covered by the dialog tests above.
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /onSaved: \(\{ persisted \}\) => showSnackbar\(t\(persisted \? 'fx_cost_saved' : 'fx_cost_saved_session'\), 5000\)/);
  assert.notEqual(T.zh.fx_cost_saved_session, T.zh.fx_cost_saved);
  assert.doesNotMatch(T.zh.fx_cost_saved_session, /已儲存/);
  assert.doesNotMatch(T.en.fx_cost_saved_session, /Saved/);
});

test('every comparison string is translated in both languages, and the fee is a field, not a note', () => {
  const pattern = /^fx_(compare|usd_cost|usd_amount|fee|cost|explain)_/;
  const keys = Object.keys(T.zh).filter(key => pattern.test(key));
  assert.equal(keys.length, 53);
  assert.deepEqual(Object.keys(T.en).filter(key => pattern.test(key)).sort(), [...keys].sort());
  for (const key of keys) {
    assert.equal(typeof T.en[key], typeof T.zh[key], `en ${key}`);
    assert.notEqual(String(T.en[key]), String(T.zh[key]), `${key} should be translated`);
  }
  assert.doesNotMatch(T.zh.fx_explain_note, /手續費/);
  assert.doesNotMatch(T.en.fx_explain_note, /fee/);
});

test('comparison counts valid submissions only, retaining the opening branch without any cost data', t => {
  const dom = dialogDom();
  setup(t, { elements: dom.elements });
  const previous = globalThis.window;
  globalThis.window = { dataLayer: [] };
  t.after(() => { if (previous) globalThis.window = previous; else delete globalThis.window; });
  const panel = { getAttribute: () => greenSlug, closest: () => null };
  dom.trigger.closest = selector => selector === '[data-fx-branch]' ? panel : dom.scope;
  initUsdCostDialog(() => {}, globalThis.document);
  openUsdCostDialog(dom.trigger);
  openUsdCostDialog(dom.trigger);
  dom.rateInput.type('bad');
  dom.form.submit();
  assert.equal(window.dataLayer.length, 1);
  dom.trigger.isConnected = false;
  dom.amountInput.type('500');
  dom.rateInput.type('32.1');
  dom.feeInput.type('25');
  dom.form.submit();
  const info = explanationDom();
  Object.assign(dom.elements, info.elements);
  info.trigger.closest = dom.trigger.closest;
  initRouteExplanation(() => 'private computation', globalThis.document);
  openRouteExplanation(info.trigger);
  refreshRouteExplanation();
  assert.deepEqual(window.dataLayer, ['fx_compare_open', 'fx_compare_save', 'fx_explanation_open'].map(event => ({
    event, location_id: greenSlug, fx_brand: 'green', interaction_source: 'popup', ui_language: 'zh',
  })));
});
