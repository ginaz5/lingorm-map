import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
  USD_COST_TRIGGER_ATTRIBUTE,
  bankOfTaiwanRatesUrl,
  commitUsdCost,
  initUsdCostDialog,
  loadStoredUsdCost,
  openUsdCostDialog,
} from '../src/features/fx-route-compare.js';
import { buildPlaceDetailContent, renderExchangeRates, renderList, renderRouteCompare } from '../src/ui/render.js';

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
    document: { getElementById: id => elements[id] ?? null, createElement: () => ({ dataset: {} }), activeElement: null },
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


// ─── Pure math ───────────────────────────────────────

test('parseUsdCost accepts plausible TWD-per-USD values only', () => {
  assert.deepEqual(parseUsdCost('32.15'), { rateScaledE6: 32_150_000, displayDecimals: 2 });
  assert.deepEqual(parseUsdCost(' 31.9 '), { rateScaledE6: 31_900_000, displayDecimals: 1 });
  assert.deepEqual(parseUsdCost('３２．５'), { rateScaledE6: 32_500_000, displayDecimals: 1 });
  assert.deepEqual(parseUsdCost('20'), { rateScaledE6: 20_000_000, displayDecimals: 0 });
  assert.deepEqual(parseUsdCost('50'), { rateScaledE6: 50_000_000, displayDecimals: 0 });
  // Comma-decimal keypads (iOS regional setting) and Chinese IME punctuation.
  assert.deepEqual(parseUsdCost('32,15'), { rateScaledE6: 32_150_000, displayDecimals: 2 });
  assert.deepEqual(parseUsdCost('３２，１５'), { rateScaledE6: 32_150_000, displayDecimals: 2 });
  assert.deepEqual(parseUsdCost('32。5'), { rateScaledE6: 32_500_000, displayDecimals: 1 });
  for (const value of ['19.99', '50.01', '', '  ', '-32', '32,1,5', '3,2.15', '32.1,5', '32.。1', '1,000', '32,', '1e2', '32.', 'NT$32', 32, null]) {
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


// ─── Saved cost ──────────────────────────────────────

test('the saved cost is restored and invalid storage is ignored', t => {
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.10' }) });
  assert.deepEqual(loadStoredUsdCost(), { rateScaledE6: 32_100_000, displayDecimals: 2 });
  localStorage.setItem(USD_COST_STORAGE_KEY, '320');
  assert.equal(loadStoredUsdCost(), null);
  globalThis.localStorage = { getItem() { throw new Error('blocked'); } };
  assert.equal(loadStoredUsdCost(), null);
});

test('committing persists valid values, clears on blank, and ignores invalid text', t => {
  const { storage } = setup(t);
  assert.equal(commitUsdCost('31.5'), 'valid');
  assert.equal(state.fxUsdCost?.rateScaledE6, 31_500_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.5');
  assert.equal(commitUsdCost('99'), 'invalid');
  assert.equal(state.fxUsdCost?.rateScaledE6, 31_500_000, 'invalid text keeps the saved cost');
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.5');
  assert.equal(commitUsdCost('   '), 'blank');
  assert.equal(state.fxUsdCost, null);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), null);
  // Storage failures never block the in-memory value.
  globalThis.localStorage = { setItem() { throw new Error('full'); }, removeItem() { throw new Error('full'); } };
  assert.equal(commitUsdCost('32'), 'valid');
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_000_000);
});

test('fee inputs persist separately from the effective cost and reload without adding the fee twice', t => {
  const { storage } = setup(t);
  assert.equal(commitUsdCost('３２．１０', { usdAmountText: '1000', feeTwdText: '100' }), 'valid');
  const expected = {
    rateScaledE6: 32_200_000, displayDecimals: 2,
    feeInput: { baseCostText: '32.10', usdAmountText: '1000', feeTwdText: '100' },
  };
  assert.deepEqual(state.fxUsdCost, expected);
  assert.deepEqual(JSON.parse(storage.getItem(USD_COST_STORAGE_KEY)), {
    version: 1, ...expected.feeInput,
  });
  assert.deepEqual(loadStoredUsdCost(), expected);

  // A small exchange can legitimately cost more than NT$50 per USD after fees.
  assert.equal(commitUsdCost('50', { usdAmountText: '10', feeTwdText: '100' }), 'valid');
  assert.equal(state.fxUsdCost.rateScaledE6, 60_000_000);
  assert.equal(loadStoredUsdCost().rateScaledE6, 60_000_000);
});

test('invalid stored fee inputs are rejected instead of trusting a saved effective cost', t => {
  const { storage } = setup(t);
  const valid = { version: 1, baseCostText: '32.1', usdAmountText: '1000', feeTwdText: '100' };
  for (const value of [
    '{', 'null', '[]',
    JSON.stringify({ ...valid, version: 2 }),
    JSON.stringify({ ...valid, usdAmountText: '0' }),
    JSON.stringify({ ...valid, feeTwdText: '-100' }),
    JSON.stringify({ ...valid, baseCostText: '99' }),
    JSON.stringify({ ...valid, feeTwdText: 100 }),
    JSON.stringify({ version: 1, rateScaledE6: 32_200_000, displayDecimals: 2 }),
  ]) {
    storage.setItem(USD_COST_STORAGE_KEY, value);
    assert.equal(loadStoredUsdCost(), null, value);
  }
});

test('blank or zero additional fees keep legacy cost storage and need no USD amount', t => {
  const { storage } = setup(t);
  for (const feeTwdText of ['', '0', '０．００']) {
    assert.equal(commitUsdCost('32.10', { feeTwdText }), 'valid');
    assert.deepEqual(state.fxUsdCost, { rateScaledE6: 32_100_000, displayDecimals: 2 });
    assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.10');
  }
  const before = state.fxUsdCost;
  assert.equal(commitUsdCost('32.1', { usdAmountText: '', feeTwdText: '100' }), 'invalid');
  assert.equal(state.fxUsdCost, before);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.10');
});

test('a purchase amount is stored and restored even when no extra fee is charged', t => {
  const { storage } = setup(t);
  for (const feeTwdText of ['', '0']) {
    assert.equal(commitUsdCost('32.10', { usdAmountText: '１０００', feeTwdText }), 'valid');
    const expected = {
      rateScaledE6: 32_100_000, displayDecimals: 2,
      feeInput: { baseCostText: '32.10', usdAmountText: '1000', feeTwdText: '0' },
    };
    assert.deepEqual(state.fxUsdCost, expected);
    assert.deepEqual(JSON.parse(storage.getItem(USD_COST_STORAGE_KEY)), { version: 1, ...expected.feeInput });
    assert.deepEqual(loadStoredUsdCost(), expected);
  }
  assert.equal(commitUsdCost('32.10'), 'valid');
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.10', 'removing the amount restores the legacy normalized comparison setting');
});

test('an entered purchase amount must be valid and positive even without a fee', t => {
  const { storage } = setup(t);
  commitUsdCost('32.10');
  const before = state.fxUsdCost;
  for (const usdAmountText of ['0', '-1', 'abc', '1,000', '1000000001']) {
    assert.equal(commitUsdCost('32.10', { usdAmountText }), 'invalid', usdAmountText);
    assert.equal(state.fxUsdCost, before);
    assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.10');
  }
});

// ─── Cost dialog ─────────────────────────────────────

function fakeTarget(extra = {}) {
  const listeners = {};
  return {
    listeners,
    addEventListener: (type, listener) => { listeners[type] = listener; },
    ...extra,
  };
}

/** A DOM double for the dialog, its form controls and a panel trigger. */
function dialogDom() {
  const focus = { current: null };
  const makeInput = () => {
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
  const makeHint = () => {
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
  const input = makeInput();
  const amount = makeInput();
  const fee = makeInput();
  const hint = makeHint();
  const amountHint = makeHint();
  const feeHint = makeHint();
  const feeFields = { open: false };
  const effective = { hidden: true, textContent: '', dataset: {} };
  const clear = fakeTarget({ hidden: false, click() { this.listeners.click?.(); } });
  const closeButton = fakeTarget({ click() { this.listeners.click?.(); } });
  const reference = { href: 'https://rate.bot.com.tw/xrt?Lang=zh-TW' };
  const replacement = { focus() { focus.current = this; } };
  const title = { focus() { focus.current = this; } };
  const scope = {
    id: 'place-detail-body',
    hasTrigger: true,
    querySelector(selector) { return this.hasTrigger && selector === `[${USD_COST_TRIGGER_ATTRIBUTE}]` ? replacement : null; },
  };
  const trigger = { isConnected: true, focus() { focus.current = this; }, closest: () => scope };
  const elements = {
    'fx-cost-dialog': dialog, 'fx-cost-form': form, 'fx-usd-cost': input,
    'fx-usd-cost-hint': hint, 'fx-cost-clear': clear, 'fx-cost-close': closeButton,
    'fx-cost-ref': reference, 'place-detail-body': scope, 'place-detail-title': title,
    'fx-usd-amount': amount, 'fx-usd-amount-hint': amountHint, 'fx-fee-twd': fee, 'fx-fee-fields': feeFields,
    'fx-fee-hint': feeHint, 'fx-cost-effective': effective,
  };
  return { elements, dialog, form, input, amount, fee, hint, amountHint, feeHint, feeFields, effective, clear, closeButton, reference, trigger, replacement, title, scope, focus };
}

test('opening the dialog prefills the saved cost, focuses the input and shows Clear only when saved', t => {
  const dom = dialogDom();
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }), elements: dom.elements });
  const controller = initUsdCostDialog(() => {}, globalThis.document);
  assert.ok(controller);
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_100_000);

  openUsdCostDialog(dom.trigger);
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.input.value, '32.1');
  assert.equal(dom.clear.hidden, false);
  assert.equal(dom.focus.current, dom.input);

  dom.closeButton.click();
  commitUsdCost('');
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.input.value, '');
  assert.equal(dom.clear.hidden, true);
});

test('saving a new cost persists it, closes, re-renders once and returns focus', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);

  openUsdCostDialog(dom.trigger);
  dom.input.value = ' ３１．５０ ';
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(state.fxUsdCost?.rateScaledE6, 31_500_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.50');
  assert.equal(changes, 1);
  assert.equal(dom.focus.current, dom.trigger);

  // Saving the same value at the same precision closes without a re-render.
  openUsdCostDialog(dom.trigger);
  dom.input.value = '31.50';
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(changes, 1);

  // The panel shows the cost as typed, so a precision change re-renders.
  openUsdCostDialog(dom.trigger);
  dom.input.value = '31.5';
  dom.form.submit();
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.5');
  assert.equal(changes, 2);
});

test('saving a blank field is an input error and keeps the saved cost', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }), elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);

  openUsdCostDialog(dom.trigger);
  dom.input.value = '  ';
  dom.form.submit();
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.input.getAttribute('aria-invalid'), 'true');
  assert.equal(dom.hint.dataset.i18n, 'fx_usd_cost_invalid');
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_100_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.1');
  assert.equal(changes, 0);
});

test('a comma-decimal cost from a regional keypad saves as typed', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  initUsdCostDialog(() => {}, globalThis.document);
  openUsdCostDialog(dom.trigger);
  dom.input.value = '32,15';
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_150_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.15');
});

test('fee input previews and saves the effective cost, then reopens the original inputs', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.feeFields.open, false);
  assert.equal(dom.effective.hidden, true);
  dom.input.type('32.10');
  dom.amount.type('1000');
  dom.fee.type('100');
  assert.equal(dom.effective.hidden, false);
  assert.match(dom.effective.textContent, /32\.20/);
  assert.equal(state.fxUsdCost, null, 'a preview does not commit the cost');
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(state.fxUsdCost.rateScaledE6, 32_200_000);
  assert.equal(changes, 1);

  const saved = storage.getItem(USD_COST_STORAGE_KEY);
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.feeFields.open, true);
  assert.equal(dom.input.value, '32.10', 'base rate is not replaced by the fee-inclusive cost');
  assert.equal(dom.amount.value, '1000');
  assert.equal(dom.fee.value, '100');
  dom.form.submit();
  assert.equal(state.fxUsdCost.rateScaledE6, 32_200_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), saved);
  assert.equal(changes, 1, 'saving the unchanged fee inputs is a no-op');
});

test('a fee-free purchase amount reopens without showing a fee-inclusive cost or opening the fee fields', t => {
  const dom = dialogDom();
  setup(t, { elements: dom.elements });
  initUsdCostDialog(() => {}, globalThis.document);
  openUsdCostDialog(dom.trigger);
  dom.input.type('32.10');
  dom.amount.type('1000');
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(state.fxUsdCost.feeInput.usdAmountText, '1000');

  openUsdCostDialog(dom.trigger);
  assert.equal(dom.input.value, '32.10');
  assert.equal(dom.amount.value, '1000');
  assert.equal(dom.feeFields.open, false, 'a purchase amount alone does not imply separate fees');
  assert.doesNotMatch(dom.effective.textContent, /含手續費|including fees/i, 'do not label a zero-fee amount as a fee-inclusive preview');
});

test('an invalid fee-free purchase amount keeps the dialog open and focuses the amount', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }), elements: dom.elements });
  initUsdCostDialog(() => {}, globalThis.document);
  openUsdCostDialog(dom.trigger);
  for (const value of ['0', 'abc']) {
    dom.amount.type(value);
    dom.form.submit();
    assert.equal(dom.dialog.open, true);
    assert.equal(dom.amount.getAttribute('aria-invalid'), 'true');
    assert.equal(dom.amountHint.dataset.i18n, 'fx_usd_amount_invalid');
    assert.equal(dom.focus.current, dom.amount);
    assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.1');
  }
});

test('an additional fee requires a positive USD amount and invalid fee fields preserve saved data', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }), elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  openUsdCostDialog(dom.trigger);
  dom.fee.type('100');
  dom.form.submit();
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.feeFields.open, true, 'reveal the invalid optional field');
  assert.equal(dom.amount.getAttribute('aria-invalid'), 'true');
  assert.equal(dom.focus.current, dom.amount);
  assert.equal(dom.effective.hidden, true);
  assert.equal(state.fxUsdCost.rateScaledE6, 32_100_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.1');

  dom.amount.type('1000');
  dom.fee.type('-100');
  dom.form.submit();
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.fee.getAttribute('aria-invalid'), 'true');
  assert.equal(dom.focus.current, dom.fee);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '32.1');
  assert.equal(changes, 0);

  dom.fee.type('100');
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(state.fxUsdCost.rateScaledE6, 32_200_000);
  assert.equal(changes, 1);
});

test('cancel leaves saved fee inputs untouched and Clear removes the entire fee setting', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  commitUsdCost('32.1', { usdAmountText: '1000', feeTwdText: '100' });
  const saved = storage.getItem(USD_COST_STORAGE_KEY);
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  openUsdCostDialog(dom.trigger);
  dom.amount.type('2000');
  dom.fee.type('200');
  dom.closeButton.click();
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), saved);
  assert.equal(changes, 0);

  openUsdCostDialog(dom.trigger);
  assert.equal(dom.amount.value, '1000');
  assert.equal(dom.fee.value, '100');
  dom.clear.click();
  assert.equal(state.fxUsdCost, null);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), null);
  assert.equal(changes, 1);
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.input.value, '');
  assert.equal(dom.amount.value, '');
  assert.equal(dom.fee.value, '');
  assert.equal(dom.feeFields.open, false);
  assert.equal(dom.effective.hidden, true);
});

test('the Bank of Taiwan link follows the UI language', t => {
  const dom = dialogDom();
  setup(t, { elements: dom.elements });
  initUsdCostDialog(() => {}, globalThis.document);
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.reference.href, 'https://rate.bot.com.tw/xrt?Lang=zh-TW');
  dom.closeButton.click();
  setLang('en');
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.reference.href, 'https://rate.bot.com.tw/xrt?Lang=en-US');
  assert.equal(bankOfTaiwanRatesUrl('zh'), 'https://rate.bot.com.tw/xrt?Lang=zh-TW');
});

test('a cost saved or cleared in another tab applies here and re-renders', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32' }), elements: dom.elements });
  const view = fakeTarget();
  globalThis.document.defaultView = view;
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  assert.equal(typeof view.listeners.storage, 'function');

  storage.setItem(USD_COST_STORAGE_KEY, '31');
  view.listeners.storage({ key: USD_COST_STORAGE_KEY });
  assert.deepEqual(state.fxUsdCost, { rateScaledE6: 31_000_000, displayDecimals: 0 });
  assert.equal(changes, 1);

  // Unrelated keys and unchanged values do not re-render.
  view.listeners.storage({ key: 'lang' });
  view.listeners.storage({ key: USD_COST_STORAGE_KEY });
  assert.equal(changes, 1);

  storage.removeItem(USD_COST_STORAGE_KEY);
  view.listeners.storage({ key: null }); // localStorage.clear() in another tab
  assert.equal(state.fxUsdCost, null);
  assert.equal(changes, 2);
});

test('another tab updates the fee breakdown even when the effective cost is unchanged', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  commitUsdCost('32.10', { usdAmountText: '1000', feeTwdText: '100' });
  const view = fakeTarget();
  globalThis.document.defaultView = view;
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  storage.setItem(USD_COST_STORAGE_KEY, JSON.stringify({
    version: 1, baseCostText: '32.10', usdAmountText: '2000', feeTwdText: '200',
  }));
  view.listeners.storage({ key: USD_COST_STORAGE_KEY });
  assert.equal(state.fxUsdCost.rateScaledE6, 32_200_000);
  assert.equal(state.fxUsdCost.feeInput.usdAmountText, '2000');
  assert.equal(state.fxUsdCost.feeInput.feeTwdText, '200');
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.amount.value, '2000');
  assert.equal(dom.fee.value, '200');
  assert.equal(changes, 1);
});

test('another tab changes the purchase amount without changing the fee-free effective cost', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  commitUsdCost('32.10', { usdAmountText: '1000' });
  const view = fakeTarget();
  globalThis.document.defaultView = view;
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);
  storage.setItem(USD_COST_STORAGE_KEY, JSON.stringify({
    version: 1, baseCostText: '32.10', usdAmountText: '2000', feeTwdText: '0',
  }));
  view.listeners.storage({ key: USD_COST_STORAGE_KEY });
  assert.equal(state.fxUsdCost.rateScaledE6, 32_100_000);
  assert.equal(state.fxUsdCost.feeInput.usdAmountText, '2000');
  assert.equal(changes, 1, 'the displayed batch totals need a re-render even at the same cost');
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.amount.value, '2000');
  assert.equal(dom.feeFields.open, false);
});

test('an invalid cost keeps the dialog open with an error until the user edits it', t => {
  const dom = dialogDom();
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }), elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);

  openUsdCostDialog(dom.trigger);
  dom.input.value = '3210';
  dom.form.submit();
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.input.getAttribute('aria-invalid'), 'true');
  assert.equal(dom.hint.dataset.i18n, 'fx_usd_cost_invalid');
  assert.equal(dom.hint.textContent, T.zh.fx_usd_cost_invalid);
  assert.equal(dom.hint.classList.contains('is-invalid'), true);
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_100_000);
  assert.equal(changes, 0);

  dom.input.type('32');
  assert.equal(dom.input.getAttribute('aria-invalid'), null);
  assert.equal(dom.hint.dataset.i18n, 'fx_usd_cost_hint');
  assert.equal(dom.hint.classList.contains('is-invalid'), false);

  // Reopening starts clean.
  dom.closeButton.click();
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.input.value, '32.1');
  assert.equal(dom.input.getAttribute('aria-invalid'), null);
});

test('Clear removes the cost; Close, Escape and the backdrop change nothing', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }), elements: dom.elements });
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
    dom.input.value = '30';
    dismiss();
    assert.equal(dom.dialog.open, false);
    assert.equal(state.fxUsdCost?.rateScaledE6, 32_100_000);
  }
  assert.equal(changes, 0);

  // A click that starts inside the dialog and ends on the backdrop does not close it.
  openUsdCostDialog(dom.trigger);
  dom.dialog.listeners.pointerdown({ target: dom.input, clientX: 50, clientY: 50 });
  dom.dialog.listeners.click({ target: dom.dialog, clientX: 150, clientY: 150 });
  assert.equal(dom.dialog.open, true);

  dom.clear.click();
  assert.equal(dom.dialog.open, false);
  assert.equal(state.fxUsdCost, null);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), null);
  assert.equal(changes, 1);
});

test('focus moves to the re-rendered panel button when the trigger was replaced', t => {
  const dom = dialogDom();
  setup(t, { elements: dom.elements });
  initUsdCostDialog(() => { dom.trigger.isConnected = false; }, globalThis.document);
  openUsdCostDialog(dom.trigger);
  dom.input.value = '31';
  dom.form.submit();
  assert.equal(dom.focus.current, dom.replacement);
});

test('focus falls back to the place title when the comparison disappeared', t => {
  const dom = dialogDom();
  setup(t, { elements: dom.elements });
  initUsdCostDialog(() => {}, globalThis.document);
  openUsdCostDialog(dom.trigger);
  // The quote expired while the dialog was open: the panel re-rendered without a button.
  dom.trigger.isConnected = false;
  dom.scope.hasTrigger = false;
  dom.dialog.close(); // Escape
  assert.equal(dom.focus.current, dom.title);
});

test('a page without the dialog still restores the saved cost', t => {
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '31.9' }) });
  assert.equal(initUsdCostDialog(() => {}, globalThis.document), null);
  assert.equal(state.fxUsdCost?.rateScaledE6, 31_900_000);
});

// ─── Branch panel ────────────────────────────────────

test('without a saved cost the detail panel shows the break-even cost and an entry button', t => {
  setup(t);
  const html = renderExchangeRates(state.data[0]);
  assert.match(html, /<div class="fx-compare">/);
  assert.match(html, /帶美金還是台幣？/);
  assert.match(html, /美金成本低於 NT\$32\.35 時，帶美金較划算/);
  assert.match(html, new RegExp(`<button type="button" class="fx-compare-set" ${USD_COST_TRIGGER_ATTRIBUTE} onclick="event\\.stopPropagation\\(\\);openUsdCostDialog\\(this\\)">輸入我的美金成本</button>`));
  assert.doesNotMatch(html, /fx-compare-verdict is-/);
  assert.doesNotMatch(html, /篩選/);
});

test('full comparisons explain the actual USD and TWD banknote denominations in both languages', t => {
  setup(t);
  state.exchange1965Branches = { [orangeSlug]: {
    quote: { completedAt: '2026-12-01T03:00:00.000Z', branch: { slug: orangeSlug, rates: {
      USD_1965: cell('USD_1965', 33_040_000), TWD_1965: cell('TWD_1965', 1_020_000),
    } } },
    expiresAtMs: Date.now() + 60_000, loading: false, reason: null, retryAtMs: null,
  } };
  for (const language of ['zh', 'en']) {
    setLang(language);
    for (const [index, usd, twd] of [[0, 'USD 100', 'TWD 100–2,000'], [1, 'USD 50/100', 'TWD 100–1,000']]) {
      const html = renderExchangeRates(state.data[index]);
      const note = html.match(/class="fx-compare-denoms"[^>]*>([\s\S]*?)<\//)?.[1];
      assert.ok(note, `${language}: denomination explanation must be inside the comparison`);
      assert.ok(note.includes(usd), `${language}: ${usd}`);
      assert.ok(note.includes(twd), `${language}: ${twd}`);
      assert.match(note, /小面額|較小面額|其他面額|smaller|other denominations/i);
      assert.doesNotMatch(renderExchangeRates(state.data[index], { compact: true }), /fx-compare-denoms/, 'cards stay concise');
    }
  }
});

test('with a saved cost the detail panel names the better route, the THB gained and an edit button', t => {
  setup(t);
  state.fxUsdCost = { rateScaledE6: 31_500_000, displayDecimals: 2 };
  let html = renderExchangeRates(state.data[0]);
  assert.match(html, /class="fx-compare-verdict is-usd">[^<]*帶美金較划算[^<]*折算[^<]*฿276</);
  assert.match(html, /以你的美金成本 NT\$31\.50 計算；低於 NT\$32\.35 帶美金就划算/);
  assert.match(html, new RegExp(`class="fx-compare-edit" ${USD_COST_TRIGGER_ATTRIBUTE} aria-label="修改美金成本"[^>]*>修改</button>`));

  state.fxUsdCost = { rateScaledE6: 33_000_000, displayDecimals: 0 };
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /class="fx-compare-verdict is-twd">[^<]*帶台幣較划算[^<]*折算[^<]*฿200</);

  state.fxUsdCost = { rateScaledE6: 32_350_000, displayDecimals: 2 };
  assert.match(renderExchangeRates(state.data[0]), /class="fx-compare-verdict is-even">兩者差不多/);

  // Just under the break-even but inside the 0.1% band: no "USD wins below" clause.
  state.fxUsdCost = { rateScaledE6: 32_340_000, displayDecimals: 2 };
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /is-even">兩者差不多/);
  assert.match(html, /<span>以你的美金成本 NT\$32\.34 計算<\/span>/);
  assert.doesNotMatch(html, /低於 NT\$32\.35/);

  setLang('en');
  state.fxUsdCost = { rateScaledE6: 32_340_000, displayDecimals: 2 };
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /<span>Based on your USD cost of NT\$32\.34<\/span>/);
  assert.doesNotMatch(html, /USD wins below/);

  state.fxUsdCost = { rateScaledE6: 31_500_000, displayDecimals: 2 };
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /Bring USD or TWD\?/);
  assert.match(html, /Bring USD[^<]*276[^<]*normalized/i);
  assert.match(html, /Based on your USD cost of NT\$31\.50; USD wins below NT\$32\.35/);
  assert.match(html, /aria-label="Edit USD cost"[^>]*>Edit</);
});

test('the comparison uses the fee-inclusive cost and identifies fees in the detail basis', t => {
  setup(t);
  commitUsdCost('32.3');
  assert.match(renderExchangeRates(state.data[0]), /fx-compare-verdict is-usd/);
  commitUsdCost('32.3', { usdAmountText: '1000', feeTwdText: '100' });
  let html = renderExchangeRates(state.data[0]);
  assert.match(html, /fx-compare-verdict is-twd/);
  assert.match(html, /手續費/);
  assert.match(html, /32\.40/);
  const compact = renderExchangeRates(state.data[0], { compact: true });
  assert.match(compact, /fx-compare-verdict is-twd/);
  assert.doesNotMatch(compact, /<button|fx-compare-detail/);

  setLang('en');
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /fees/i);
  assert.match(html, /32\.40/);
});

test('batch comparison uses the entered exchange size and equal total TWD spending in both languages', t => {
  setup(t);
  commitUsdCost('32.2', { usdAmountText: '1000', feeTwdText: '100' });
  for (const language of ['zh', 'en']) {
    setLang(language);
    const detail = renderExchangeRates(state.data[0]);
    const card = renderExchangeRates(state.data[0], { compact: true });
    for (const html of [detail, card]) {
      assert.match(html, /fx-compare-verdict is-usd/);
      assert.match(html, /本次|this exchange/i);
      assert.match(html, /฿54(?:\D|$)/, 'show the actual batch advantage, not the normalized 17 THB');
      assert.doesNotMatch(html, /每(?:\s*NT\$10,000|萬)|per NT\$10(?:,000|k)/i);
    }
    for (const amount of ['32,300.00', '33,000.00', '32,946.00']) {
      assert.ok(detail.includes(amount), `${language}: full comparison should show ${amount}`);
    }
    assert.match(detail, /USD\s*1,000/);
    assert.doesNotMatch(card, /<dl|<button|fx-compare-detail/, 'the list remains a short conclusion');
  }

  // A smaller actual transaction pays the same fixed fee and reverses the result.
  setLang('zh');
  commitUsdCost('32.2', { usdAmountText: '100', feeTwdText: '100' });
  const small = renderExchangeRates(state.data[0]);
  assert.match(small, /fx-compare-verdict is-twd/);
  assert.match(small, /฿86(?:\D|$)/);
  assert.ok(small.includes('3,320.00'));
  assert.ok(small.includes('3,386.40'));
});

test('a fee-free batch shows its actual amount without claiming that fees were added', t => {
  setup(t);
  commitUsdCost('32', { usdAmountText: '1000' });
  for (const language of ['zh', 'en']) {
    setLang(language);
    const detail = renderExchangeRates(state.data[0]);
    assert.match(detail, /本次|this exchange/i);
    assert.match(detail, /฿360(?:\D|$)/);
    assert.ok(detail.includes('32,000.00'));
    assert.ok(detail.includes('33,000.00'));
    assert.ok(detail.includes('32,640.00'));
    assert.doesNotMatch(detail, /以含手續費成本|per USD including fees/i);
  }
});

test('small batch advantages and the even band retain meaningful conclusions in both languages', t => {
  setup(t);
  commitUsdCost('32', { usdAmountText: '1' });
  for (const language of ['zh', 'en']) {
    setLang(language);
    const detail = renderExchangeRates(state.data[0]);
    assert.match(detail, /fx-compare-verdict is-usd/);
    assert.match(detail, /不到 ฿1|less than ฿1/i);
    assert.doesNotMatch(detail, /฿0(?:\D|$)/, 'do not round a known nonzero advantage to a zero-THB win');
  }

  commitUsdCost('32.35', { usdAmountText: '1000' });
  for (const language of ['zh', 'en']) {
    setLang(language);
    const detail = renderExchangeRates(state.data[0]);
    assert.match(detail, /fx-compare-verdict is-even/);
    assert.match(detail, /本次|this exchange/i);
    assert.ok(detail.includes('33,000.00'));
    assert.ok(detail.includes('32,997.00'));
  }
});

test('list cards show one short verdict line without the question or buttons', t => {
  setup(t);
  let html = renderExchangeRates(state.data[0], { compact: true });
  assert.match(html, /<div class="fx-compare is-compact"><div class="fx-compare-verdict">美金成本低於 NT\$32\.35 就帶美金<\/div><\/div>/);
  assert.doesNotMatch(html, /fx-compare-label|<button/);

  state.fxUsdCost = { rateScaledE6: 31_500_000, displayDecimals: 2 };
  assert.match(renderExchangeRates(state.data[0], { compact: true }), /is-usd">[^<]*帶美金較划算[^<]*折算[^<]*฿276</);
  state.fxUsdCost = { rateScaledE6: 33_000_000, displayDecimals: 0 };
  assert.match(renderExchangeRates(state.data[0], { compact: true }), /is-twd">[^<]*帶台幣較划算[^<]*折算[^<]*฿200</);
  state.fxUsdCost = { rateScaledE6: 32_350_000, displayDecimals: 2 };
  assert.match(renderExchangeRates(state.data[0], { compact: true }), /is-even">帶美金或台幣都差不多</);
  setLang('en');
  state.fxUsdCost = { rateScaledE6: 31_500_000, displayDecimals: 2 };
  html = renderExchangeRates(state.data[0], { compact: true });
  assert.match(html, /Bring USD[^<]*276[^<]*normalized/i);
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
  assert.match(renderExchangeRates(state.data[1], { compact: true }), /美金成本低於 NT\$32\.39 就帶美金/);
  assert.equal(renderRouteCompare(orangeSlug, 'green'), '');

  commitUsdCost('32.2', { usdAmountText: '1000', feeTwdText: '100' });
  const batch = renderExchangeRates(state.data[1]);
  assert.match(batch, /本次/);
  assert.match(batch, /฿94(?:\D|$)/);
  assert.ok(batch.includes('33,040.00'), 'orange uses its own USD 50/100 buying rate');
  assert.ok(batch.includes('32,946.00'));
  assert.doesNotMatch(batch, /每(?:\s*NT\$10,000|萬)/);

  state.exchange1965Branches[orangeSlug].expiresAtMs = Date.now() - 1;
  assert.doesNotMatch(renderExchangeRates(state.data[1]), /fx-compare/);
});

// ─── Markup and strings ──────────────────────────────

test('the cost lives in its own dialog, not in the filter sheet', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const filterSheet = html.match(/<dialog class="filter-sheet"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.ok(filterSheet, 'filter sheet markup exists');
  assert.doesNotMatch(filterSheet, /fx-usd-cost/);
  const costDialog = html.match(/<dialog class="fx-cost-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.match(costDialog, /id="fx-cost-dialog" aria-labelledby="fx-cost-title" aria-describedby="fx-cost-desc"/);
  assert.match(costDialog, /<input class="fx-usd-cost" id="fx-usd-cost" type="text" inputmode="decimal"/);
  assert.match(costDialog, /aria-describedby="fx-usd-cost-hint"/);
  assert.match(costDialog, /id="fx-usd-cost-hint"[^>]*aria-live="polite"/);
  assert.match(costDialog, /href="https:\/\/rate\.bot\.com\.tw\/xrt\?Lang=zh-TW" target="_blank" rel="noopener noreferrer"/);
  assert.match(costDialog, /id="fx-cost-clear" type="button"/);
  assert.match(costDialog, /id="fx-cost-save" type="submit"/);
  for (const id of ['fx-usd-amount', 'fx-fee-twd']) {
    assert.match(costDialog, new RegExp(`<label[^>]*for="${id}"[^>]*data-i18n=`));
    assert.match(costDialog, new RegExp(`<input[^>]*id="${id}"[^>]*inputmode="decimal"`));
  }
  assert.match(costDialog, /<details[^>]*id="fx-fee-fields"/);
  const feeFields = costDialog.match(/<details[^>]*id="fx-fee-fields"[\s\S]*?<\/details>/)?.[0];
  assert.ok(feeFields);
  assert.doesNotMatch(feeFields, /id="fx-usd-amount"/, 'the batch amount must be available without opening optional fees');
  assert.match(costDialog, /id="fx-usd-amount-hint"[^>]*aria-live="polite"/);
  assert.match(costDialog, /id="fx-cost-effective"/);
  for (const key of costDialog.matchAll(/data-i18n(?:-ph|-aria)?="([^"]+)"/g)) {
    assert.equal(typeof T.zh[key[1]], 'string', `zh ${key[1]}`);
    assert.equal(typeof T.en[key[1]], 'string', `en ${key[1]}`);
  }
});

test('every new string is translated in both languages', () => {
  const keys = Object.keys(T.zh).filter(key => /^fx_(compare|usd_cost|cost|fee|usd_amount)_/.test(key));
  const englishKeys = Object.keys(T.en).filter(key => /^fx_(compare|usd_cost|cost|fee|usd_amount)_/.test(key));
  assert.deepEqual(keys.sort(), englishKeys.sort());
  for (const key of keys) {
    assert.equal(typeof T.en[key], typeof T.zh[key], `en ${key}`);
    assert.notEqual(String(T.en[key]), String(T.zh[key]), `${key} should be translated`);
  }
});
