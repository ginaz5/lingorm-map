import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import GREEN from '../data/superrich-branches.json' with { type: 'json' };
import { ORANGE_BRANCHES } from '../src/data/exchange-rates-1965-branch.js';
import { state } from '../src/core/state.js';
import { T, lang, setLang } from '../src/core/i18n.js';
import {
  BUDGET_MAX_TWD,
  BUDGET_MIN_TWD,
  DEFAULT_BUDGET_TWD,
  compareUsdTwdRoutes,
  formatCents,
  formatUsdCost,
  parseBudgetTwd,
  parseUsdCost,
} from '../src/data/fx-route-compare.js';
import {
  BUDGET_STORAGE_KEY,
  ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE,
  USD_COST_STORAGE_KEY,
  USD_COST_TRIGGER_ATTRIBUTE,
  bankOfTaiwanRatesUrl,
  clearUsdComparison,
  initRouteExplanation,
  initUsdCostDialog,
  loadStoredBudget,
  loadStoredUsdCost,
  openRouteExplanation,
  openUsdCostDialog,
  saveUsdComparison,
} from '../src/features/fx-route-compare.js';
import { buildPlaceDetailContent, renderExchangeRates, renderList, renderRouteCompare, renderRouteExplanation } from '../src/ui/render.js';

const greenSlug = Object.keys(GREEN.branches)[0];
const orangeSlug = Object.keys(ORANGE_BRANCHES)[0];

const cell = (denom, value) => ({
  denom, rateScaledE6: value, displayDecimals: value === null ? null : 2,
  unavailableReason: value === null ? 'missing' : null,
});
const greenQuote = ({ hundred = 33_000_000, fifty = hundred, twd = 1_020_000 } = {}) => ({ rates: {
  USD_100: cell('USD_100', hundred), USD_50: cell('USD_50', fifty), TWD: cell('TWD', twd),
} });
const rate = (rateScaledE6, displayDecimals = 2) => ({ rateScaledE6, displayDecimals });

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
    fxUsdCost: null, fxBudgetTwd: null,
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

test('parseBudgetTwd accepts whole TWD amounts with optional thousands separators', () => {
  assert.equal(parseBudgetTwd('30000'), 30_000);
  assert.equal(parseBudgetTwd(' 30,000 '), 30_000);
  assert.equal(parseBudgetTwd('３０，０００'), 30_000);
  assert.equal(parseBudgetTwd('1,000'), BUDGET_MIN_TWD);
  assert.equal(parseBudgetTwd('10,000,000'), BUDGET_MAX_TWD);
  for (const value of ['999', '10000001', '30000.5', '30,00', '3,0000', '-3000', '', '  ', 'abc', '3萬', 'NT$30000', 30000, null]) {
    assert.equal(parseBudgetTwd(value), null, `${JSON.stringify(value)} should be rejected`);
  }
});

test('break-even is floored to a cent so "USD wins under X" stays true', () => {
  for (const [usd, twd] of [[33_000_000, 1_020_000], [33_040_000, 1_020_000], [32_875_000, 1_017_500], [32_640_000, 1_020_000]]) {
    const { breakevenScaledE6, verdict, extraThb } = compareUsdTwdRoutes({ usdRateScaledE6: usd, twdRateScaledE6: twd });
    assert.equal(verdict, null);
    assert.equal(extraThb, null);
    assert.equal(breakevenScaledE6 % 10_000, 0);
    // USD route >= TWD route at the shown break-even, and < one cent above it.
    assert.ok(BigInt(usd) * 1_000_000n >= BigInt(twd) * BigInt(breakevenScaledE6));
    assert.ok(BigInt(usd) * 1_000_000n < BigInt(twd) * BigInt(breakevenScaledE6 + 10_000));
  }
  assert.equal(formatCents(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000 }).breakevenScaledE6), '32.35');
});

test('verdict and extra THB for the budget use exact integer math', () => {
  const compare = (cost, budgetTwd) => compareUsdTwdRoutes({
    usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: cost, budgetTwd,
  });
  assert.equal(DEFAULT_BUDGET_TWD, 10_000);
  // 33 / 31.5 = 1.047619 THB per TWD vs 1.02 → 276.19 THB per NT$10,000.
  assert.deepEqual(compare(31_500_000), {
    breakevenScaledE6: 32_350_000, verdict: 'usd', budgetTwd: 10_000,
    twdThb: 10_200, usdCents: 31_746, usdThb: 10_476, extraThb: 276,
  });
  // 33 / 32 = 1.03125 vs 1.02 → exactly 112.5, rounded half-up.
  assert.equal(compare(32_000_000).extraThb, 113);
  // 33 / 33 = 1.00 vs 1.02 → TWD gets 200 THB more per NT$10,000.
  assert.deepEqual(compare(33_000_000), {
    breakevenScaledE6: 32_350_000, verdict: 'twd', budgetTwd: 10_000,
    twdThb: 10_200, usdCents: 30_303, usdThb: 10_000, extraThb: 200,
  });
  // The gap scales with the budget: NT$30,000 → 828.57.
  assert.equal(compare(31_500_000, 30_000).extraThb, 829);
  assert.equal(compare(33_000_000, 30_000).extraThb, 600);
  // An unusable budget falls back to the default rather than failing.
  for (const budgetTwd of [null, 0, -1, 1.5, Number.NaN]) assert.equal(compare(31_500_000, budgetTwd).extraThb, 276);
});

test('differences under 0.1% are reported as even, including an exact tie', () => {
  assert.deepEqual(
    compareUsdTwdRoutes({ usdRateScaledE6: 32_640_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: 32_000_000 }),
    { breakevenScaledE6: 32_000_000, verdict: 'even', budgetTwd: 10_000, twdThb: 10_200, usdCents: 31_250, usdThb: 10_200, extraThb: null },
  );
  // 33 / 32.35 is 0.009% above 1.02; 33 / 32.36 is 0.022% below.
  for (const cost of [32_350_000, 32_360_000]) {
    assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: cost }).verdict, 'even');
  }
  // Rates below 33 / 1.02 / 1.001 ≈ 32.3206 put USD more than 0.1% ahead.
  assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: 32_300_000 }).verdict, 'usd');
});

test('at the minimum budget a winning route never shows ฿0', () => {
  for (let cost = 32_000_000; cost <= 32_700_000; cost += 1_000) {
    const result = compareUsdTwdRoutes({
      usdRateScaledE6: 33_000_000, twdRateScaledE6: 1_020_000, usdCostScaledE6: cost, budgetTwd: BUDGET_MIN_TWD,
    });
    if (result.verdict === 'usd' || result.verdict === 'twd') assert.ok(result.extraThb >= 1, `cost ${cost}`);
  }
});

test('an unusable branch rate produces no comparison', () => {
  for (const [usd, twd] of [[null, 1_020_000], [33_000_000, null], [0, 1_020_000], [33_000_000, 1.5], [undefined, undefined]]) {
    assert.equal(compareUsdTwdRoutes({ usdRateScaledE6: usd, twdRateScaledE6: twd, usdCostScaledE6: 32_000_000 }), null);
  }
});

// ─── Saved settings ──────────────────────────────────

test('saved rate and budget are restored; invalid or blocked storage is ignored', t => {
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.10', [BUDGET_STORAGE_KEY]: '30000' }) });
  assert.deepEqual(loadStoredUsdCost(), rate(32_100_000));
  assert.equal(loadStoredBudget(), 30_000);
  localStorage.setItem(USD_COST_STORAGE_KEY, '320');
  localStorage.setItem(BUDGET_STORAGE_KEY, '5');
  assert.equal(loadStoredUsdCost(), null);
  assert.equal(loadStoredBudget(), null);
  // Pre-release preview builds stored fee inputs as JSON: keep only the rate.
  localStorage.setItem(USD_COST_STORAGE_KEY, JSON.stringify({ version: 1, baseCostText: '32.1', usdAmountText: '1000', feeTwdText: '100' }));
  assert.deepEqual(loadStoredUsdCost(), rate(32_100_000, 1));
  localStorage.setItem(USD_COST_STORAGE_KEY, '{broken');
  assert.equal(loadStoredUsdCost(), null);
  globalThis.localStorage = { getItem() { throw new Error('blocked'); } };
  assert.equal(loadStoredUsdCost(), null);
  assert.equal(loadStoredBudget(), null);
});

test('saving validates both fields together and never half-applies', t => {
  const { storage } = setup(t);
  assert.deepEqual(saveUsdComparison({ rateText: '31,5', budgetText: '30,000' }), { ok: true });
  assert.deepEqual(state.fxUsdCost, rate(31_500_000, 1));
  assert.equal(state.fxBudgetTwd, 30_000);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.5');
  assert.equal(storage.getItem(BUDGET_STORAGE_KEY), '30000');

  assert.deepEqual(saveUsdComparison({ rateText: '99', budgetText: '20000' }), { ok: false, field: 'rate' });
  assert.deepEqual(saveUsdComparison({ rateText: '', budgetText: '' }), { ok: false, field: 'rate' });
  assert.deepEqual(saveUsdComparison({ rateText: '32', budgetText: '500' }), { ok: false, field: 'budget' });
  assert.deepEqual(state.fxUsdCost, rate(31_500_000, 1), 'a failed save keeps the previous rate');
  assert.equal(state.fxBudgetTwd, 30_000, 'a failed save keeps the previous budget');

  // A blank budget means the default and removes the saved budget.
  assert.deepEqual(saveUsdComparison({ rateText: '32', budgetText: '  ' }), { ok: true });
  assert.equal(state.fxBudgetTwd, null);
  assert.equal(storage.getItem(BUDGET_STORAGE_KEY), null);

  clearUsdComparison();
  assert.equal(state.fxUsdCost, null);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), null);

  // Storage failures never block the in-memory value.
  globalThis.localStorage = { setItem() { throw new Error('full'); }, removeItem() { throw new Error('full'); } };
  assert.deepEqual(saveUsdComparison({ rateText: '32', budgetText: '20000' }), { ok: true });
  assert.equal(state.fxUsdCost?.rateScaledE6, 32_000_000);
  assert.equal(state.fxBudgetTwd, 20_000);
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

/** A DOM double for the dialog, its two fields and a panel trigger. */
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
  const rateInput = field();
  const budgetInput = field();
  const rateHint = hint();
  const budgetHint = hint();
  const clear = fakeTarget({ hidden: false, click() { this.listeners.click?.(); } });
  const closeButton = fakeTarget({ click() { this.listeners.click?.(); } });
  const referenceLink = { href: '' };
  const replacement = { focus() { focus.current = this; } };
  const title = { focus() { focus.current = this; } };
  const scope = { id: 'place-detail-body', querySelector: selector => (selector === `[${USD_COST_TRIGGER_ATTRIBUTE}]` ? scope.button : null), button: replacement };
  const trigger = { isConnected: true, focus() { focus.current = this; }, closest: () => scope };
  const elements = {
    'fx-cost-dialog': dialog, 'fx-cost-form': form, 'fx-usd-cost': rateInput, 'fx-budget-twd': budgetInput,
    'fx-usd-cost-hint': rateHint, 'fx-budget-hint': budgetHint, 'fx-cost-clear': clear, 'fx-cost-close': closeButton,
    'fx-cost-ref': referenceLink, 'place-detail-body': scope, 'place-detail-title': title,
  };
  return { elements, dialog, form, rateInput, budgetInput, rateHint, budgetHint, clear, closeButton, referenceLink, trigger, replacement, title, scope, focus };
}

test('opening prefills both fields, focuses the rate and shows Clear only when a rate is saved', t => {
  const dom = dialogDom();
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1', [BUDGET_STORAGE_KEY]: '30000' }), elements: dom.elements });
  assert.ok(initUsdCostDialog(() => {}, globalThis.document));
  assert.deepEqual(state.fxUsdCost, rate(32_100_000, 1));
  assert.equal(state.fxBudgetTwd, 30_000);

  openUsdCostDialog(dom.trigger);
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.rateInput.value, '32.1');
  assert.equal(dom.budgetInput.value, '30000');
  assert.equal(dom.clear.hidden, false);
  assert.equal(dom.focus.current, dom.rateInput);
  assert.equal(dom.referenceLink.href, bankOfTaiwanRatesUrl('zh'));

  dom.closeButton.click();
  clearUsdComparison();
  setLang('en');
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.rateInput.value, '');
  assert.equal(dom.budgetInput.value, '');
  assert.equal(dom.clear.hidden, true);
  assert.equal(dom.referenceLink.href, 'https://rate.bot.com.tw/xrt?Lang=en-US');
});

test('saving persists, closes, re-renders once and returns focus; unchanged values do not re-render', t => {
  const dom = dialogDom();
  const { storage } = setup(t, { elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);

  openUsdCostDialog(dom.trigger);
  dom.rateInput.value = ' ３１．５０ ';
  dom.budgetInput.value = '20,000';
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), '31.50');
  assert.equal(storage.getItem(BUDGET_STORAGE_KEY), '20000');
  assert.equal(changes, 1);
  assert.equal(dom.focus.current, dom.trigger);

  openUsdCostDialog(dom.trigger);
  dom.form.submit();
  assert.equal(dom.dialog.open, false);
  assert.equal(changes, 1, 'saving the same values closes without a re-render');

  // The panel shows the rate as typed, so a precision change re-renders.
  openUsdCostDialog(dom.trigger);
  dom.rateInput.value = '31.5';
  dom.form.submit();
  assert.equal(changes, 2);
});

test('an invalid rate or budget keeps the dialog open with an error on that field only', t => {
  const dom = dialogDom();
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1' }), elements: dom.elements });
  let changes = 0;
  initUsdCostDialog(() => { changes++; }, globalThis.document);

  openUsdCostDialog(dom.trigger);
  for (const bad of ['3210', '']) {
    dom.rateInput.value = bad;
    dom.form.submit();
    assert.equal(dom.dialog.open, true);
    assert.equal(dom.rateInput.getAttribute('aria-invalid'), 'true');
    assert.equal(dom.rateHint.dataset.i18n, 'fx_usd_cost_invalid');
    assert.equal(dom.rateHint.textContent, T.zh.fx_usd_cost_invalid);
    assert.equal(dom.rateHint.classList.contains('is-invalid'), true);
    assert.equal(dom.budgetInput.getAttribute('aria-invalid'), null);
    assert.equal(dom.focus.current, dom.rateInput);
  }
  dom.rateInput.type('32');
  assert.equal(dom.rateInput.getAttribute('aria-invalid'), null);
  assert.equal(dom.rateHint.dataset.i18n, 'fx_usd_cost_hint');

  dom.budgetInput.value = '30000.5';
  dom.form.submit();
  assert.equal(dom.dialog.open, true);
  assert.equal(dom.budgetInput.getAttribute('aria-invalid'), 'true');
  assert.equal(dom.budgetHint.dataset.i18n, 'fx_budget_invalid');
  assert.equal(dom.budgetHint.classList.contains('is-invalid'), true);
  assert.equal(dom.rateInput.getAttribute('aria-invalid'), null);
  assert.equal(dom.focus.current, dom.budgetInput);
  assert.deepEqual(state.fxUsdCost, rate(32_100_000, 1), 'nothing is saved while a field is invalid');
  assert.equal(changes, 0);

  dom.budgetInput.type('30000');
  assert.equal(dom.budgetInput.getAttribute('aria-invalid'), null);
  // The budget field has no standing hint: its error clears to nothing.
  assert.equal(dom.budgetHint.dataset.i18n, undefined);
  assert.equal(dom.budgetHint.textContent, '');
  assert.equal(dom.budgetHint.classList.contains('is-invalid'), false);

  // Reopening starts clean.
  dom.closeButton.click();
  openUsdCostDialog(dom.trigger);
  assert.equal(dom.rateInput.value, '32.1');
  assert.equal(dom.budgetInput.value, '');
  assert.equal(dom.rateInput.getAttribute('aria-invalid'), null);
});

test('Clear removes both settings; Close, Escape and the backdrop change nothing', t => {
  const dom = dialogDom();
  const { storage } = setup(t, {
    storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '32.1', [BUDGET_STORAGE_KEY]: '30000' }), elements: dom.elements,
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
  assert.equal(state.fxUsdCost, null);
  assert.equal(state.fxBudgetTwd, null);
  assert.equal(storage.getItem(USD_COST_STORAGE_KEY), null);
  assert.equal(storage.getItem(BUDGET_STORAGE_KEY), null);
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

  storage.setItem(USD_COST_STORAGE_KEY, '31.8');
  storage.setItem(BUDGET_STORAGE_KEY, '25000');
  view.listeners.storage({ key: BUDGET_STORAGE_KEY });
  assert.deepEqual(state.fxUsdCost, rate(31_800_000, 1));
  assert.equal(state.fxBudgetTwd, 25_000);
  assert.equal(changes, 1);

  view.listeners.storage({ key: 'theme' });
  view.listeners.storage({ key: USD_COST_STORAGE_KEY });
  assert.equal(changes, 1, 'unrelated keys and unchanged values do not re-render');

  storage.removeItem(USD_COST_STORAGE_KEY);
  storage.removeItem(BUDGET_STORAGE_KEY);
  view.listeners.storage({ key: null });
  assert.equal(state.fxUsdCost, null);
  assert.equal(changes, 2);
});

test('a page without the dialog still restores the saved settings', t => {
  setup(t, { storage: memoryStorage({ [USD_COST_STORAGE_KEY]: '31.9', [BUDGET_STORAGE_KEY]: '15000' }) });
  assert.equal(initUsdCostDialog(() => {}, globalThis.document), null);
  assert.equal(state.fxUsdCost?.rateScaledE6, 31_900_000);
  assert.equal(state.fxBudgetTwd, 15_000);
});

// ─── Branch panel ────────────────────────────────────

test('without a saved rate the panel shows the break-even rate and an entry button', t => {
  setup(t);
  const html = renderExchangeRates(state.data[0]);
  assert.match(html, /<div class="fx-compare-label">帶美金還是台幣？<button type="button" class="fx-compare-info"[^>]*>[\s\S]*?<\/button><\/div>/);
  assert.doesNotMatch(html, /fx-compare-denoms/, 'the rate rows above already name the banknotes');
  assert.match(html, /<div class="fx-compare-verdict">美金匯率低於 32\.35 就帶美金<\/div>/);
  assert.match(html, new RegExp(`<button type="button" class="fx-compare-set" ${USD_COST_TRIGGER_ATTRIBUTE} onclick="event\\.stopPropagation\\(\\);openUsdCostDialog\\(this\\)">輸入我的美金匯率</button>`));
  assert.doesNotMatch(html, /fx-compare-edit|你的匯率/);
});

test('with a saved rate the panel shows one verdict line for the budget and the rate behind it', t => {
  setup(t);
  state.fxUsdCost = rate(31_500_000);
  let html = renderExchangeRates(state.data[0]);
  assert.match(html, /class="fx-compare-verdict is-usd">帶美金較划算・換 NT\$10,000 多 ฿276</);
  assert.match(html, /<span>你的匯率 31\.50<\/span>/);
  assert.doesNotMatch(html, /就划算/, 'the break-even lives in the ⓘ explanation');
  assert.match(html, new RegExp(`class="fx-compare-edit" ${USD_COST_TRIGGER_ATTRIBUTE} aria-label="修改美金匯率與換匯金額"[^>]*>修改</button>`));
  const compareBlock = html.match(/<div class="fx-compare">[\s\S]*?\n {4}<\/div>/)?.[0] ?? '';
  assert.deepEqual([...compareBlock.matchAll(/class="(fx-compare[^"]*)"/g)].map(match => match[1]),
    ['fx-compare', 'fx-compare-label', 'fx-compare-info', 'fx-compare-verdict is-usd', 'fx-compare-detail', 'fx-compare-edit'],
    'heading, verdict and one detail line only');

  state.fxBudgetTwd = 30_000;
  assert.match(renderExchangeRates(state.data[0]), /is-usd">帶美金較划算・換 NT\$30,000 多 ฿829</);

  state.fxUsdCost = rate(33_000_000, 0);
  assert.match(renderExchangeRates(state.data[0]), /is-twd">帶台幣較划算・換 NT\$30,000 多 ฿600</);

  state.fxUsdCost = rate(32_350_000);
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /is-even">帶美金或台幣都差不多</);
  assert.match(html, /<span>你的匯率 32\.35<\/span>/);

  setLang('en');
  state.fxUsdCost = rate(31_500_000);
  state.fxBudgetTwd = null;
  html = renderExchangeRates(state.data[0]);
  assert.match(html, /Bring USD or TWD\?<button[^>]*aria-label="How this is calculated"[\s\S]*?<\/button><\/div>/);
  assert.match(html, /Bring USD · ฿276 more on NT\$10,000/);
  assert.match(html, /<span>Your rate 31\.50<\/span>/);
  assert.match(html, /aria-label="Edit USD rate and amount"[^>]*>Edit</);
});

test('list cards show only the verdict line, worded exactly as in the place detail', t => {
  setup(t);
  let html = renderExchangeRates(state.data[0], { compact: true });
  assert.ok(html.includes('<div class="fx-compare is-compact"><div class="fx-compare-verdict">美金匯率低於 32.35 就帶美金</div></div>'));
  assert.doesNotMatch(html, /fx-compare-label|<button/);

  state.fxUsdCost = rate(31_500_000);
  state.fxBudgetTwd = 30_000;
  html = renderExchangeRates(state.data[0], { compact: true });
  const verdict = html.match(/<div class="fx-compare-verdict[^"]*">[^<]+<\/div>/)?.[0];
  assert.equal(verdict, '<div class="fx-compare-verdict is-usd">帶美金較划算・換 NT$30,000 多 ฿829</div>');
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

test('orange branches compare USD 50/100 against TWD 100–1,000 from the branch quote', t => {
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
  assert.match(html, /美金匯率低於 32\.39 就帶美金/);
  assert.equal(renderRouteCompare(orangeSlug, 'green'), '');

  state.exchange1965Branches[orangeSlug].expiresAtMs = Date.now() - 1;
  assert.doesNotMatch(renderExchangeRates(state.data[1]), /fx-compare/);
});

// ─── "How is it calculated?" ─────────────────────────

/** Plain text of the explanation, one line per paragraph or step. */
function explanationText(html) {
  return html.replace(/<\/(?:p|li)>/g, '\n').replace(/<[^>]+>/g, '').split('\n').map(line => line.trim()).filter(Boolean);
}

test('the ⓘ sits on the detail heading only and names its branch', t => {
  setup(t);
  const html = renderExchangeRates(state.data[0]);
  assert.match(html, new RegExp(`<button type="button" class="fx-compare-info" ${ROUTE_EXPLAIN_TRIGGER_ATTRIBUTE} data-fx-slug="${greenSlug}" data-fx-brand="green" aria-label="查看算法" aria-haspopup="dialog" onclick="event\\.stopPropagation\\(\\);openRouteExplanation\\(this\\)"><svg`));
  assert.doesNotMatch(renderExchangeRates(state.data[0], { compact: true }), /fx-compare-info/);
});

test('the explanation works the panel verdict through with the branch rates and the user numbers', t => {
  setup(t);
  state.exchangeRatesBySlug = { [greenSlug]: { rates: {
    USD_100: cell('USD_100', 32_900_000), USD_50: cell('USD_50', 32_850_000),
    TWD: { denom: 'TWD', rateScaledE6: 1_018_500, displayDecimals: 4, unavailableReason: null },
  } } };
  state.fxUsdCost = rate(32_100_000, 1);
  state.fxBudgetTwd = 30_000;
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')), [
    '依這家分店現鈔買入價（USD 100・TWD 100–2,000）：',
    '帶台幣：NT$30,000 × 1.0185 ≈ ฿30,555',
    '帶美金：NT$30,000 ÷ 32.1 ≈ USD 934.58，再 × 32.90 ≈ ฿30,748',
    '相差 ฿193，帶美金較划算。',
    '損益兩平：32.90 ÷ 1.0185 ≈ 32.30（你的匯率低於此就帶美金）',
    T.zh.fx_explain_note,
  ]);
  // The steps add up to the panel verdict exactly.
  assert.match(renderExchangeRates(state.data[0]), /換 NT\$30,000 多 ฿193/);

  // 30,000 × 32.90 / 33.5 = 29,462.69 → ฿29,463 against ฿30,555 in TWD.
  state.fxUsdCost = rate(33_500_000, 1);
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')).slice(2, 4), [
    '帶美金：NT$30,000 ÷ 33.5 ≈ USD 895.52，再 × 32.90 ≈ ฿29,463',
    '相差 ฿1,092，帶台幣較划算。',
  ]);
  state.fxUsdCost = rate(32_300_000);
  assert.equal(explanationText(renderRouteExplanation(greenSlug, 'green'))[3], '相差不到 0.1%，視為差不多。');
});

test('without a rate the explanation shows the formula, the default amount and the break-even', t => {
  setup(t);
  const lines = explanationText(renderRouteExplanation(greenSlug, 'green'));
  assert.deepEqual(lines, [
    '依這家分店現鈔買入價（USD 100・TWD 100–2,000）：',
    '帶台幣：NT$10,000 × 1.02 ≈ ฿10,200',
    '帶美金：NT$10,000 ÷ 你的美金匯率，再 × 33.00',
    T.zh.fx_explain_result_pending,
    '損益兩平：33.00 ÷ 1.02 ≈ 32.35（你的匯率低於此就帶美金）',
    T.zh.fx_explain_budget_default,
    T.zh.fx_explain_note,
  ]);

  setLang('en');
  assert.deepEqual(explanationText(renderRouteExplanation(greenSlug, 'green')).slice(1, 3), [
    'Bring TWD: NT$10,000 × 1.02 ≈ ฿10,200',
    'Bring USD: NT$10,000 ÷ your USD rate, then × 33.00',
  ]);
});

test('the explanation covers orange branches and says so when quotes are gone', t => {
  setup(t);
  const rates = {
    USD_1965: { denom: 'USD_1965', rateScaledE6: 33_040_000, displayDecimals: 2, unavailableReason: null },
    TWD_1965: { denom: 'TWD_1965', rateScaledE6: 1_020_000, displayDecimals: 2, unavailableReason: null },
  };
  state.exchange1965Branches = { [orangeSlug]: {
    quote: { completedAt: '2026-12-01T03:00:00.000Z', branch: { slug: orangeSlug, rates } },
    expiresAtMs: Date.now() + 60_000, loading: false, reason: null, retryAtMs: null,
  } };
  const lines = explanationText(renderRouteExplanation(orangeSlug, 'orange'));
  assert.equal(lines[0], '依這家分店現鈔買入價（USD 50/100・TWD 100–1,000）：');
  assert.match(lines[4], /33\.04 ÷ 1\.02 ≈ 32\.39/);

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

// ─── Markup and strings ──────────────────────────────

test('the dialog has exactly two fields: the rate and an optional budget', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const filterSheet = html.match(/<dialog class="filter-sheet"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.ok(filterSheet, 'filter sheet markup exists');
  assert.doesNotMatch(filterSheet, /fx-usd-cost|fx-budget/);
  const costDialog = html.match(/<dialog class="fx-cost-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.match(costDialog, /id="fx-cost-dialog" aria-labelledby="fx-cost-title">/);
  assert.doesNotMatch(costDialog, /fx-cost-desc/, 'the title already asks the question');
  assert.match(costDialog, /<p class="fx-cost-hint" id="fx-budget-hint" aria-live="polite"><\/p>/);
  assert.deepEqual([...costDialog.matchAll(/<input[^>]*id="([^"]+)"/g)].map(match => match[1]), ['fx-usd-cost', 'fx-budget-twd']);
  assert.match(costDialog, /id="fx-usd-cost" type="text" inputmode="decimal"[\s\S]*?aria-describedby="fx-usd-cost-hint"/);
  assert.match(costDialog, /id="fx-budget-twd" type="text" inputmode="numeric"[\s\S]*?aria-describedby="fx-budget-hint"/);
  assert.match(costDialog, /id="fx-usd-cost-hint"[^>]*aria-live="polite"/);
  assert.match(costDialog, /id="fx-budget-hint"[^>]*aria-live="polite"/);
  assert.doesNotMatch(costDialog, /<details|fx-fee|fx-usd-amount|fx-cost-effective/);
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

test('every comparison string is translated in both languages', () => {
  const keys = Object.keys(T.zh).filter(key => /^fx_(compare|usd_cost|cost|budget|explain)_/.test(key));
  assert.equal(keys.length, 21 + 15, '21 for the comparison and dialog, 15 for the explanation');
  assert.deepEqual(Object.keys(T.en).filter(key => /^fx_(compare|usd_cost|cost|budget|explain)_/.test(key)).sort(), [...keys].sort());
  for (const key of keys) {
    assert.equal(typeof T.en[key], typeof T.zh[key], `en ${key}`);
    assert.notEqual(String(T.en[key]), String(T.zh[key]), `${key} should be translated`);
  }
});
