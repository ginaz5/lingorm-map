import assert from 'node:assert/strict';
import test from 'node:test';

import GREEN from '../data/superrich-branches.json' with { type: 'json' };
import { ORANGE_BRANCHES } from '../src/data/exchange-rates-1965-branch.js';
import { state } from '../src/core/state.js';
import { T, lang, setLang } from '../src/core/i18n.js';
import {
  COMPARE_BASIS_TWD,
  compareUsdTwdRoutes,
  formatCents,
  formatUsdCost,
  parseUsdCost,
} from '../src/data/fx-route-compare.js';
import {
  USD_COST_STORAGE_KEY,
  commitUsdCost,
  initUsdCostInput,
  loadStoredUsdCost,
} from '../src/features/fx-route-compare.js';
import { syncExchangeControls } from '../src/features/exchange-rates.js';
import { renderExchangeRates, renderRouteCompare } from '../src/ui/render.js';

const greenSlug = Object.keys(GREEN.branches)[0];
const orangeSlug = Object.keys(ORANGE_BRANCHES)[0];

const cell = (denom, value) => ({
  denom, rateScaledE6: value, displayDecimals: value === null ? null : 2,
  unavailableReason: value === null ? 'missing' : null,
});
const greenQuote = ({ hundred = 33_000_000, fifty = hundred, twd = 1_020_000 } = {}) => ({ rates: {
  USD_100: cell('USD_100', hundred), USD_50: cell('USD_50', fifty), TWD: cell('TWD', twd),
} });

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
function setup(t, { storage = memoryStorage(), elements = {} } = {}) {
  const previousState = { ...state };
  const previousLanguage = lang;
  const globals = {
    document: { getElementById: id => elements[id] ?? null, createElement: () => ({ dataset: {} }) },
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
    fxUsdCost: null,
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

function fakeInput() {
  const listeners = {};
  const attributes = new Map();
  return {
    value: '',
    addEventListener: (type, listener) => { listeners[type] = listener; },
    setAttribute: (name, value) => { attributes.set(name, value); },
    removeAttribute: name => { attributes.delete(name); },
    getAttribute: name => attributes.get(name) ?? null,
    type(text) { this.value = text; listeners.input?.(); },
    commit(text) { this.value = text; listeners.change?.(); },
  };
}

function fakeHint() {
  const classes = new Set();
  return {
    dataset: {}, textContent: '',
    classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); }, contains: name => classes.has(name) },
  };
}

// ─── Pure math ───────────────────────────────────────

test('parseUsdCost accepts plausible TWD-per-USD values only', () => {
  assert.deepEqual(parseUsdCost('32.15'), { rateScaledE6: 32_150_000, displayDecimals: 2 });
  assert.deepEqual(parseUsdCost(' 31.9 '), { rateScaledE6: 31_900_000, displayDecimals: 1 });
  assert.deepEqual(parseUsdCost('３２．５'), { rateScaledE6: 32_500_000, displayDecimals: 1 });
  assert.deepEqual(parseUsdCost('20'), { rateScaledE6: 20_000_000, displayDecimals: 0 });
  assert.deepEqual(parseUsdCost('50'), { rateScaledE6: 50_000_000, displayDecimals: 0 });
  for (const value of ['19.99', '50.01', '', '  ', '-32', '32,15', '1e2', '32.', 'NT$32', 32, null]) {
    assert.equal(parseUsdCost(value), null, `${JSON.stringify(value)} should be rejected`);
  }
  assert.equal(formatUsdCost({ rateScaledE6: 32_100_000, displayDecimals: 2 }), '32.10');
});

test('break-even is floored to a cent so "USD wins below X" stays true', () => {
  for (const [usd, twd] of [[33_000_000, 1_020_000], [33_040_000, 1_020_000], [32_875_000, 1_017_500], [32_640_000, 1_020_000]]) {
    const { breakevenScaledE6, verdict } = compareUsdTwdRoutes({ usdRateScaledE6: usd, twdRateScaledE6: twd });
    assert.equal(verdict, null);
    assert.equal(breakevenScaledE6 % 10_000, 0);
    // USD route >= TWD route at the shown break-even, and < one cent above it.
    assert.ok(BigInt(usd) * 1_000_000n >= BigInt(twd) * BigInt(breakevenScaledE6));
    assert.ok(BigInt(usd) * 1_000_000n < BigInt(twd) * BigInt(breakevenScaledE6 + 10_000));
  }
  assert.equal(formatCents(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000 }).breakevenScaledE6), '32.35');
});

test('verdict and extra THB per NT$10,000 use exact integer math', () => {
  const compare = cost => compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: cost });
  // 33 / 31.5 = 1.047619 THB per TWD vs 1.02 → 276.19 THB per 10,000.
  assert.deepEqual(compare(31_500_000), { breakevenScaledE6: 32_350_000, verdict: 'usd', extraThbPer10kTwd: 276 });
  // 33 / 32 = 1.03125 vs 1.02 → exactly 112.5, rounded half-up.
  assert.equal(compare(32_000_000).extraThbPer10kTwd, 113);
  // 33 / 33 = 1.00 vs 1.02 → TWD gets 200 THB more.
  assert.deepEqual(compare(33_000_000), { breakevenScaledE6: 32_350_000, verdict: 'twd', extraThbPer10kTwd: 200 });
  assert.equal(COMPARE_BASIS_TWD, 10_000);
});

test('differences under 0.1% are reported as even, including an exact tie', () => {
  assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: 32_640_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: 32_000_000 }).verdict, 'even');
  // 33 / 32.35 is 0.009% above 1.02; 33 / 32.36 is 0.022% below.
  for (const cost of [32_350_000, 32_360_000]) {
    const result = compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: cost });
    assert.equal(result.verdict, 'even');
    assert.equal(result.extraThbPer10kTwd, null);
  }
  // Costs below 33 / 1.02 / 1.001 ≈ 32.3206 put USD more than 0.1% ahead.
  assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: 32_300_000 }).verdict, 'usd');
});

test('an unusable branch rate produces no comparison', () => {
  for (const [usd, twd] of [[null, 1_020_000], [33_000_000, null], [0, 1_020_000], [33_000_000, 1.5], [undefined, undefined]]) {
    assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: usd, twdRateScaledE6: twd, usdCostScaledE6: 32_000_000 }), null);
  }
});

// ─── USD cost input ──────────────────────────────────

test('the saved cost is restored and invalid storage is ignored', t => {
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.10' }) });
  assert.deepEqual(loadStoredUsdCost(), { rateScaledE6: 32_100_000, displayDecimals: 2 });
  localStorage.setItem(USD_COST_STORAGE_KEY, '320');
  assert.equal(loadStoredUsdCost(), null);
  globalThis.localStorage = { getItem() { throw new Error('blocked'); } };
  assert.equal(loadStoredUsdCost(), null);
});

test('committing persists valid values, clears on blank, and keeps storage on invalid', t => {
  const { storage } = setup(t);
  assert.equal(commitUsdCost('31.5'), 'valid');
  assert.equal(state.fxUsdCost?.rateScaledE6, 31_500_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.5');
  assert.equal(commitUsdCost('99'), 'invalid');
  assert.equal(state.fxUsdCost, null);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.5');
  assert.equal(commitUsdCost('   '), 'blank');
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), null);
  // Storage failures never block the in-memory value.
  globalThis.localStorage = { setItem() { throw new Error('full'); }, removeItem() { throw new Error('full'); } };
  assert.equal(commitUsdCost('32'), 'valid');
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_000_000);
});

test('the input restores, normalizes, validates and re-renders only on real changes', t => {
  const input = fakeInput();
  const hint = fakeHint();
  const { storage } = setup(t, {
    storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }),
    elements: { 'fx-usd-cost': input, 'fx-usd-cost-hint': hint },
  });
  let changes = 0;
  initUsdCostInput(() => { changes++; });
  assert.equal(input.value, '32.1');
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_100_000);

  input.commit(' ３１．５０ ');
  assert.equal(input.value, '31.50');
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.50');
  assert.equal(changes, 1);

  input.commit('31.5');
  assert.equal(changes, 1, 'same effective cost does not re-render');

  input.commit('3150');
  assert.equal(state.fxUsdCost, null);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(hint.dataset.i18n, 'fx_usd_cost_invalid');
  assert.equal(hint.textContent, T.zh.fx_usd_cost_invalid);
  assert.equal(hint.classList.contains('is-invalid'), true);
  assert.equal(changes, 2);

  input.type('31');
  assert.equal(input.getAttribute('aria-invalid'), null);
  assert.equal(hint.dataset.i18n, 'fx_usd_cost_hint');
  assert.equal(hint.classList.contains('is-invalid'), false);

  input.commit('');
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), null);
  assert.equal(changes, 2, 'invalid → blank keeps the cost null');
});

test('the cost field follows the exchange sort visibility', t => {
  const field = { hidden: true };
  const options = ['default', 'USD_100', 'USD_50', 'TWD', 'USD_1965', 'TWD_1965'].map(value => ({
    value, disabled: false, textContent: '', dataset: {}, remove() {}, after() {},
  }));
  setup(t, { elements: {
    'exchange-sort': { value: 'default', options },
    'exchange-sort-label': { hidden: true }, 'exchange-sort-hint': { hidden: true, dataset: {} },
    'fx-usd-cost-field': field,
  } });
  syncExchangeControls();
  assert.equal(field.hidden, false);
  state.exchangeRatesBySlug = {};
  state.exchangeHasUsableSnapshot = false;
  state.visIdx = [];
  syncExchangeControls();
  assert.equal(field.hidden, true);
});

// ─── Branch panel ────────────────────────────────────

test('without a saved cost the green panel shows the break-even cost', t => {
  setup(t);
  const html = renderExchangeRates(state.data[0]);
  assert.match(html, /<div class="fx-compare">/);
  assert.match(html, /帶美金還是台幣？/);
  assert.match(html, /美金成本低於 NT\$32\.35 時，帶美金較划算/);
  assert.ok(html.includes(T.zh.fx_compare_set_cost));
  assert.doesNotMatch(html, /fx-compare-verdict is-/);
});

test('with a saved cost the panel names the better route and the THB gained', t => {
  setup(t);
  state.fxUsdCost = { rateScaledE6: 31_500_000, displayDecimals: 2 };
  let html = renderExchangeRates(state.data[0]);
  assert.match(html, /class="fx-compare-verdict is-usd">帶美金較划算，每 NT\$10,000 約多換 ฿276</);
  assert.match(html, /以你的美金成本 NT\$31\.50 計算；低於 NT\$32\.35 帶美金就划算/);

  state.fxUsdCost = { rateScaledE6: 33_000_000, displayDecimals: 0 };
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /class="fx-compare-verdict is-twd">帶台幣較划算，每 NT\$10,000 約多換 ฿200</);

  state.fxUsdCost = { rateScaledE6: 32_350_000, displayDecimals: 2 };
  assert.match(renderExchangeRates(state.data[0]), /class="fx-compare-verdict is-even">兩者差不多/);

  setLang('en');
  state.fxUsdCost = { rateScaledE6: 31_500_000, displayDecimals: 2 };
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /Bring USD or TWD\?/);
  assert.match(html, /Bring USD: about ฿276 more per NT\$10,000/);
  assert.match(html, /Based on your USD cost of NT\$31\.50; USD wins below NT\$32\.35/);
});

test('the comparison is hidden unless USD 100 and TWD are both quoted', t => {
  setup(t);
  for (const quote of [greenQuote({ twd: null }), greenQuote({ hundred: null, fifty: 33_000_000 })]) {
    state.exchangeRatesBySlug = { [greenSlug]: quote };
    assert.doesNotMatch(renderExchangeRates(state.data[0]), /fx-compare/);
  }
  state.exchangeRatesBySlug = { [greenSlug]: greenQuote() };
  state.exchangeHasUsableSnapshot = false;
  assert.doesNotMatch(renderExchangeRates(state.data[0]), /fx-compare/);
});

test('orange branches compare USD 50/100 against TWD from the branch quote', t => {
  setup(t);
  const rates = {
    USD_1965: { denom: 'USD_1965', rateScaledE6: 33_040_000, displayDecimals: 2, unavailableReason: null },
    TWD_1965: { denom: 'TWD_1965', rateScaledE6: 1_020_000, displayDecimals: 2, unavailableReason: null },
  };
  state.exchange1965Branches = { [orangeSlug]: {
    quote: { completedAt: '2026-12-01T03:00:00.000Z', branch: { slug: orangeSlug, rates } },
    expiresAtMs: Date.now() + 60_000, loading: false, reason: null, retryAtMs: null,
  } };
  const html = renderExchangeRates(state.data[1]);
  assert.match(html, /fx-panel is-exchange-orange/);
  assert.match(html, /美金成本低於 NT\$32\.39 時/);
  assert.equal(renderRouteCompare(orangeSlug, 'green'), '');

  state.exchange1965Branches[orangeSlug].expiresAtMs = Date.now() - 1;
  assert.doesNotMatch(renderExchangeRates(state.data[1]), /fx-compare/);
});

test('every new string is translated in both languages', () => {
  const keys = Object.keys(T.zh).filter(key => key.startsWith('fx_compare_') || key.startsWith('fx_usd_cost_'));
  assert.equal(keys.length, 11);
  for (const key of keys) {
    assert.equal(typeof T.en[key], typeof T.zh[key], `en ${key}`);
    assert.notEqual(String(T.en[key]), String(T.zh[key]), `${key} should be translated`);
  }
});
