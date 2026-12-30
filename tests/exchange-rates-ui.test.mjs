import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import BRANCH_MAPPING from '../data/superrich-branches.json' with { type: 'json' };
import { state } from '../src/core/state.js';
import {
  applyExchangeRatesPayload,
  cancelExchangeScheduling,
  initExchangeRates,
  isSupportedLocation,
  nextExchangeAction,
  parseExchangeRatesPayload,
  scheduleExchangeAction,
  syncExchangeControls,
} from '../src/features/exchange-rates.js';
import {
  buildCatFilter,
  buildTypeFilter,
  isPublicLocation,
  matchesLocationFilters,
  renderExchangeRates,
  sortVisibleIndexes,
} from '../src/ui/render.js';
import { applyFiltersAndSyncMap } from '../src/app/app-coordinator.js';
import { parseCSV } from '../src/data/csv-parser.js';
import { refreshPlaceDetail } from '../src/ui/place-detail.js';
import { reconcileDestinationFilter } from '../src/features/destination-filter.js';
import { locationTypeLabel } from '../src/data/location-types.js';
import { lang, setLang, t as translate } from '../src/core/i18n.js';

const slugs = Object.keys(BRANCH_MAPPING.branches);

function apiPayload({ runId = 'run-1', controlVersion = 'control-1' } = {}) {
  return {
    schemaVersion: 1,
    checkedAt: '2026-09-09T00:05:00.000Z',
    enabled: true,
    controlVersion,
    snapshot: {
      runId,
      controlVersion,
      completedAt: '2026-09-09T00:04:30.000Z',
      nextUpdateAt: '2026-09-09T00:30:00.000Z',
      expiresAt: '2026-09-09T00:31:30.000Z',
      branches: slugs.map(slug => {
        const branch = BRANCH_MAPPING.branches[slug];
        return {
          slug,
          officialId: branch.officialId,
          branchCode: branch.branchCode,
          status: 'ok',
          rates: {
            USD_100: { denom: 'USD_100', rateScaledE6: 32_830_000, displayDecimals: 2, unavailableReason: null },
            USD_50: { denom: 'USD_50', rateScaledE6: 32_780_000, displayDecimals: 2, unavailableReason: null },
            TWD: { denom: 'TWD', rateScaledE6: 995_000, displayDecimals: 5, unavailableReason: null },
          },
        };
      }),
    },
  };
}

function resetExchangeState() {
  Object.assign(state, {
    data: [], visIdx: [], favorites: new Set(), favFilterOn: false, isLoading: false,
    selectedDestinations: new Set(),
    exchangeSort: 'default', exchangeRatesEnabled: null,
    exchangeControlVersion: null, exchangeRunId: null,
    exchangeRatesBySlug: {}, exchangeCompletedAt: null,
    exchangeNextUpdateAtMs: null, exchangeExpiresAtMs: null,
    exchangeRetryLevel: 0, exchangeLastAttemptAtMs: null,
    exchangeUpdateCheckPending: false, exchangeRatesLoading: false,
    exchangeHasUsableSnapshot: false,
  });
}

test.beforeEach(resetExchangeState);

test('public exchange payload accepts all 26 mapped branches and rejects missing coverage', () => {
  const parsed = parseExchangeRatesPayload(apiPayload());
  assert.equal(Object.keys(parsed.snapshot.bySlug).length, 26);
  assert.equal(parsed.snapshot.bySlug[slugs[0]].rates.TWD.rateScaledE6, 995_000);

  const incomplete = apiPayload();
  incomplete.snapshot.branches.pop();
  assert.equal(parseExchangeRatesPayload(incomplete), null);
});

test('scheduler pauses polling but retains expiration when hidden, offline, or fetching', () => {
  const base = {
    enabled: true, controlVersion: 'v1', runId: 'r1',
    nextUpdateAtMs: 80_000, expiresAtMs: 10_500,
    retryLevel: 0, lastAttemptAtMs: 1_000,
    visible: true, online: true,
    hasUsableSnapshot: true, updateCheckPending: true,
  };
  for (const paused of [{ visible: false }, { online: false }, { requestInFlight: true }]) {
    assert.deepEqual(nextExchangeAction(10_000, { ...base, ...paused }), { action: 'expire', delayMs: 500 });
    assert.deepEqual(nextExchangeAction(10_000, { ...base, ...paused, hasUsableSnapshot: false }), { action: 'idle', delayMs: null });
  }
  assert.deepEqual(nextExchangeAction(10_000, base), { action: 'expire', delayMs: 500 });
  assert.deepEqual(nextExchangeAction(100_000, base), { action: 'expire', delayMs: 0 });
});

test('scheduler uses retry delay instead of immediately rechecking a stale run', () => {
  const decision = nextExchangeAction(5_000, {
    enabled: true, controlVersion: 'v1', runId: 'r1',
    nextUpdateAtMs: 2_000, expiresAtMs: 100_000,
    retryLevel: 1, lastAttemptAtMs: 1_000,
    visible: true, online: true,
    hasUsableSnapshot: true, updateCheckPending: true,
  });
  assert.deepEqual(decision, { action: 'fetch', delayMs: 6_000 });
});

test('same run response never extends locally anchored deadlines', () => {
  const payload = parseExchangeRatesPayload(apiPayload());
  applyExchangeRatesPayload(payload, {
    requestStartedAtMs: 1_000,
    responseReceivedAtMs: 1_100,
    waitingForNewRun: false,
  });
  const expiry = state.exchangeExpiresAtMs;
  const next = state.exchangeNextUpdateAtMs;

  applyExchangeRatesPayload(payload, {
    requestStartedAtMs: 20_000,
    responseReceivedAtMs: 20_100,
    waitingForNewRun: false,
  });
  assert.equal(state.exchangeExpiresAtMs, expiry);
  assert.equal(state.exchangeNextUpdateAtMs, next);
});

test('a new control version replaces quotes and resets retries even when the run ID is reused', () => {
  const timing = { requestStartedAtMs: 1_000, responseReceivedAtMs: 1_100, waitingForNewRun: false };
  applyExchangeRatesPayload(parseExchangeRatesPayload(apiPayload()), timing);
  state.exchangeRetryLevel = 4;
  state.exchangeSort = 'TWD';

  const replacement = apiPayload({ controlVersion: 'control-2' });
  replacement.snapshot.branches[0].rates.TWD.rateScaledE6 = 1_005_000;
  applyExchangeRatesPayload(parseExchangeRatesPayload(replacement), {
    ...timing, requestStartedAtMs: 2_000, responseReceivedAtMs: 2_100,
  });

  assert.equal(state.exchangeControlVersion, 'control-2');
  assert.equal(state.exchangeRetryLevel, 0);
  assert.equal(state.exchangeLastAttemptAtMs, 2_000);
  assert.equal(state.exchangeUpdateCheckPending, true);
  assert.equal(state.exchangeRatesBySlug[slugs[0]].rates.TWD.rateScaledE6, 1_005_000);
  assert.equal(state.exchangeSort, 'TWD');
});

test('a failed green snapshot clears its selected best-rate sort', () => {
  state.exchangeSort = 'TWD';
  state.exchangeHasUsableSnapshot = true;
  applyExchangeRatesPayload({ enabled: true, controlVersion: 'green-on', snapshot: null }, {
    requestStartedAtMs: 1_000, responseReceivedAtMs: 1_100, waitingForNewRun: false,
  });
  assert.equal(state.exchangeSort, 'default');
  assert.equal(state.exchangeHasUsableSnapshot, false);
});

test('fresh snapshots without quotes disable best-rate sorting by denomination', () => {
  const payload = apiPayload({ runId: 'all-failed' });
  for (const branch of payload.snapshot.branches) {
    branch.status = 'failed';
    for (const cell of Object.values(branch.rates)) {
      cell.rateScaledE6 = null;
      cell.displayDecimals = null;
      cell.unavailableReason = 'missing';
    }
  }
  state.exchangeSort = 'USD_100';
  applyExchangeRatesPayload(parseExchangeRatesPayload(payload), {
    requestStartedAtMs: 1_000, responseReceivedAtMs: 1_100, waitingForNewRun: false,
  });
  assert.equal(state.exchangeHasUsableSnapshot, true);
  assert.equal(state.exchangeSort, 'default');

  const options = ['default', 'USD_100', 'USD_50', 'TWD'].map(value => ({ value, disabled: false }));
  const sort = { hidden: false, value: '', options };
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: id => id === 'exchange-sort' ? sort : null };
  try {
    syncExchangeControls();
    assert.equal(sort.hidden, true);
    assert.ok(options.slice(1).every(option => option.disabled));

    payload.snapshot.runId = 'one-quote';
    payload.snapshot.branches[0].status = 'partial';
    payload.snapshot.branches[0].rates.TWD = {
      denom: 'TWD', rateScaledE6: 995_000, displayDecimals: 5, unavailableReason: null,
    };
    applyExchangeRatesPayload(parseExchangeRatesPayload(payload), {
      requestStartedAtMs: 2_000, responseReceivedAtMs: 2_100, waitingForNewRun: false,
    });
    syncExchangeControls();
    assert.equal(sort.hidden, false);
    assert.equal(options.find(option => option.value === 'TWD').disabled, false);
    assert.equal(options.find(option => option.value === 'USD_100').disabled, true);
  } finally {
    globalThis.document = previousDocument;
  }
});

test('exchange rows are filtered by category and type like any other location', () => {
  const exchange = {
    id: slugs[0], status: 'Published', catZh: '換匯', catEn: 'Currency Exchange',
    type: '', destinationKey: 'bangkok', nameZh: '換匯店', nameEn: 'Exchange', alt: '', notesZh: '', notesEn: '',
  };
  const cafe = {
    id: 'cafe', status: 'Published', catZh: '咖啡廳', catEn: 'Cafe',
    type: 'LingOrm', destinationKey: 'bangkok', nameZh: '咖啡店', nameEn: 'Cafe', alt: '', notesZh: '', notesEn: '',
  };
  assert.equal(matchesLocationFilters(exchange, '', '', ''), true);
  assert.equal(matchesLocationFilters(exchange, '', 'Currency Exchange', ''), true);
  assert.equal(matchesLocationFilters(exchange, '', 'Cafe', ''), false);
  assert.equal(matchesLocationFilters(exchange, '', '', 'LingOrm'), false);
  assert.equal(matchesLocationFilters(cafe, '', 'Currency Exchange', ''), false);
  assert.equal(matchesLocationFilters(exchange, '不存在', '', ''), false);
});

test('best-rate sort keeps valid exchange rates first and regular locations last', () => {
  state.data = [
    { id: 'regular' },
    { id: slugs[1] },
    { id: slugs[0] },
    { id: slugs[2] },
  ];
  state.exchangeRatesBySlug = {
    [slugs[0]]: { rates: { USD_100: { rateScaledE6: 33_000_000 } } },
    [slugs[1]]: { rates: { USD_100: { rateScaledE6: 32_000_000 } } },
    [slugs[2]]: { rates: { USD_100: { rateScaledE6: null } } },
  };
  assert.deepEqual(sortVisibleIndexes([0, 1, 2, 3], 'USD_100'), [2, 1, 3, 0]);
});

function topRateFixture() {
  state.exchangeRatesEnabled = true;
  state.exchangeHasUsableSnapshot = true;
  state.exchangeSort = 'USD_100';
  state.data = slugs.slice(0, 5).map((id, index) => ({
    id, nameEn: `Branch ${index}`, nameZh: `分店 ${index}`, status: 'Published',
    catEn: 'Currency Exchange', catZh: '換匯', type: '', destinationKey: 'bangkok',
    alt: '', notesEn: '', notesZh: '', lat: '', lng: '', icon: '💱', maps: '',
  }));
  state.visIdx = [4, 3, 2, 1, 0];
  state.data.slice(0, 5).forEach((row, index) => {
    state.exchangeRatesBySlug[row.id] = { rates: {
      USD_100: { rateScaledE6: [32_000_000, 34_000_000, null, 33_000_000, 31_000_000][index], displayDecimals: 2 },
      USD_50: { rateScaledE6: [34_000_000, 31_000_000, 33_000_000, 32_000_000, null][index], displayDecimals: 2 },
      TWD: { rateScaledE6: [995_000, 990_000, 985_000, null, 999_000][index], displayDecimals: 5 },
    } };
  });
}

test('green denomination sorting keeps the best three branches first', () => {
  topRateFixture();
  const originalIndexes = [...state.visIdx];
  for (const [sort, expected] of [
    ['USD_100', [1, 3, 0]],
    ['USD_50', [0, 2, 3]],
    ['TWD', [4, 0, 1]],
  ]) {
    const sorted = sortVisibleIndexes(state.visIdx, sort);
    assert.deepEqual(sorted.slice(0, 3), expected);
    assert.equal(sorted.length, originalIndexes.length);
  }
  assert.deepEqual(state.visIdx, originalIndexes);
});

test('green rate sorting keeps ties consistent and respects filtered results', () => {
  topRateFixture();
  state.exchangeRatesBySlug[slugs[0]].rates.USD_100.rateScaledE6 = 34_000_000;
  assert.deepEqual(sortVisibleIndexes(state.visIdx, 'USD_100').slice(0, 3), [0, 1, 3]);
  assert.deepEqual(sortVisibleIndexes([2, 3, 4], 'USD_100'), [3, 4, 2]);
});

test('selecting a green rate refreshes the list at the top while background updates retain scroll', t => {
  topRateFixture();
  const listeners = {};
  const elements = {
    search: { value: '' }, 'cat-filter': { value: '' }, 'label-filter': { value: '' },
    'loc-list': { innerHTML: '', scrollTop: 900 }, 'result-info': {},
    'place-detail': { hidden: true },
    'exchange-sort': { value: 'default', options: [], addEventListener(name, fn) { listeners[name] = fn; } },
  };
  const globals = {
    document: { visibilityState: 'hidden', getElementById: id => elements[id] ?? null, addEventListener() {}, querySelectorAll: () => [] },
    window: { addEventListener() {} },
    localStorage: { getItem: () => 'true', setItem() {} },
  };
  const descriptors = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  t.after(() => {
    cancelExchangeScheduling();
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  initExchangeRates(change => applyFiltersAndSyncMap({ exchangeSortChanged: change.sortChanged }));

  elements['exchange-sort'].value = 'USD_100';
  listeners.change();
  assert.equal(elements['loc-list'].scrollTop, 0);
  assert.equal(elements['place-detail'].hidden, true);
  assert.match(elements['loc-list'].innerHTML.trimStart(), /^<div class="loc-card/);
  assert.doesNotMatch(elements['loc-list'].innerHTML, /class="fx-top"/);
  assert.deepEqual(
    [...elements['loc-list'].innerHTML.matchAll(/id="card-(\d+)"/g)].slice(0, 3).map(match => Number(match[1])),
    [1, 3, 0],
  );
  assert.deepEqual(state.visIdx.slice(0, 3), [1, 3, 0]);
  assert.equal((elements['loc-list'].innerHTML.match(/class="loc-card/g) || []).length, 5);

  elements['loc-list'].scrollTop = 400;
  applyFiltersAndSyncMap();
  assert.equal(elements['loc-list'].scrollTop, 400);
  elements['exchange-sort'].value = 'TWD';
  listeners.change();
  assert.equal(elements['loc-list'].scrollTop, 0);
  assert.deepEqual(state.visIdx.slice(0, 3), [4, 0, 1]);

  elements.search.value = '分店 4';
  applyFiltersAndSyncMap();
  assert.deepEqual(state.visIdx, [4]);
  assert.match(elements['loc-list'].innerHTML, /id="card-4"/);
  assert.equal((elements['loc-list'].innerHTML.match(/class="loc-card/g) || []).length, 1);
  elements['exchange-sort'].value = 'default';
  listeners.change();
  elements['exchange-sort'].value = 'USD_1965';
  listeners.change();
  assert.deepEqual(window.dataLayer.map(e => [e.event, e.fx_brand, e.fx_denom]), [
    ['fx_sort_change', 'green', 'USD_100'],
    ['fx_sort_change', 'green', 'TWD'],
    ['fx_sort_change', 'none', 'default'],
    ['fx_sort_change', 'orange', 'USD_100_50'],
  ]);
  assert.doesNotMatch(elements['loc-list'].innerHTML, /class="fx-top"/);
});

test('rate exposure attributes distinguish unknown, loading, unavailable and quoted branches', () => {
  const row = { id: slugs[0] };
  for (const compact of [false, true]) {
    const panel = () => renderExchangeRates(row, { compact });
    resetExchangeState();
    assert.ok(panel().includes(`data-fx-branch="${row.id}"`));
    assert.doesNotMatch(panel(), /data-fx-(?:available|unavailable)/);

    state.exchangeRatesEnabled = false;
    assert.match(panel(), /class="fx-status" data-fx-unavailable/);
    assert.doesNotMatch(panel(), /data-fx-available/);

    state.exchangeRatesEnabled = true;
    state.exchangeRatesLoading = true;
    assert.match(panel(), /class="fx-loading"/);
    assert.doesNotMatch(panel(), /data-fx-(?:available|unavailable)/);

    state.exchangeRatesLoading = false;
    state.exchangeHasUsableSnapshot = true;
    state.exchangeRatesBySlug = parseExchangeRatesPayload(apiPayload()).snapshot.bySlug;
    assert.match(panel(), /class="fx-rates" data-fx-available/);
    assert.doesNotMatch(panel(), /data-fx-unavailable/);
  }
});

test('each rate region is named after its branch so landmarks stay distinguishable', () => {
  resetExchangeState();
  const label = html => html.match(/<section class="fx-panel[^"]*"[^>]*aria-label="([^"]*)"/)?.[1];
  const row = { id: slugs[0], nameEn: 'Ratchadamri "1"', nameZh: '叻差丹利 <1>' };
  assert.equal(label(renderExchangeRates(row)), '叻差丹利 &lt;1&gt;：買入匯率');
  assert.equal(label(renderExchangeRates({ id: slugs[1], nameEn: 'Vibhavadi' })), 'Vibhavadi：買入匯率',
    'a missing Chinese name falls back to the English one');
  assert.equal(label(renderExchangeRates({ id: slugs[0] })), '分店買入匯率', 'unnamed rows keep the generic label');

  const previousLang = lang;
  const previousLocalStorage = globalThis.localStorage;
  globalThis.localStorage = { setItem() {} };
  try {
    setLang('en');
    assert.equal(label(renderExchangeRates(row, { compact: true })), 'Ratchadamri &quot;1&quot;: buying rates');
  } finally {
    setLang(previousLang);
    if (previousLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousLocalStorage;
  }

  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.deepEqual([...page.matchAll(/<h1\b[^>]*>([^<]*)<\/h1>/g)].map(match => match[1]), ['LingOrm Map'],
    'the map page has exactly one level-one heading');
});

test('exchange panel contains three rows and compact metadata without a duplicate Maps link', () => {
  const row = {
    id: slugs[0], nameEn: 'Ratchadamri 1', notesEn: 'G floor',
    maps: 'https://maps.google.com/example',
  };
  state.visIdx = [0];
  state.data = [row];
  state.exchangeRatesEnabled = true;
  state.exchangeHasUsableSnapshot = true;
  state.exchangeCompletedAt = '2026-09-09T00:04:30.000Z';
  state.exchangeRatesBySlug = parseExchangeRatesPayload(apiPayload()).snapshot.bySlug;

  const html = renderExchangeRates(row);
  assert.match(html, /USD 100/);
  assert.match(html, /USD 50/);
  assert.match(html, /TWD 100–2,000/);
  assert.doesNotMatch(html, /美元鈔/);
  assert.doesNotMatch(html, /鈔票/);
  assert.match(html, /<div class="fx-meta">/);
  assert.match(html, /<span class="fx-disclaimer">非即時匯率，以櫃檯為準<\/span>/);
  // The disclaimer already says rates are not real-time; no separate update-window label.
  assert.doesNotMatch(html, /報價更新時段|fx-update-window/);
  assert.match(html, /superrichthailand\.com\/exchange-rate/);
  assert.match(html, /aria-label="SuperRich Thailand 官網"[^>]*>官網<\/a>/);
  assert.doesNotMatch(html, /https:\/\/maps\.google\.com\/example|Google Maps/);
  assert.doesNotMatch(html, /\(UTC\)/);
  assert.doesNotMatch(html, /fx-branch-hint|官網分店/);

  state.exchangeSort = 'USD_100';
  const sortedHtml = renderExchangeRates(row);
  assert.match(sortedHtml, /<span class="fx-value"><span class="fx-best">最佳<\/span> 1 USD = 32\.83 THB<\/span>/);

  state.exchangeHasUsableSnapshot = false;
  const unavailable = renderExchangeRates(row);
  assert.equal((unavailable.match(/暫無報價/g) || []).length, 3);
  assert.match(unavailable, /非即時匯率，以櫃檯為準/);
  assert.doesNotMatch(unavailable, /報價更新時段/);

  const previousLang = lang;
  const previousLocalStorage = globalThis.localStorage;
  globalThis.localStorage = { setItem() {} };
  try {
    setLang('en');
    state.exchangeHasUsableSnapshot = true;
    const enHtml = renderExchangeRates(row);
    assert.match(enHtml, /USD 100/);
    assert.match(enHtml, /USD 50/);
    assert.match(enHtml, /TWD 100–2,000/);
    // Rate-row labels stay compact, and the comparison heading does not repeat
    // them; the ⓘ explanation names the banknotes it uses.
    const denominationLabels = [...enHtml.matchAll(/<span class="fx-denom">([^<]+)<\/span>/g)]
      .map(match => match[1]).join(' ');
    assert.doesNotMatch(denominationLabels, /banknote/);
    assert.doesNotMatch(enHtml, /fx-compare-denoms/);
    assert.doesNotMatch(enHtml, /Rate updates/);
    assert.match(enHtml, />Official website<\/a>/);
  } finally {
    setLang(previousLang);
    if (previousLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousLocalStorage;
  }
});

function browserHarness(t, onChange = () => {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
  const listeners = {};
  const browserDocument = { visibilityState: 'visible', getElementById: () => null, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const browserNavigator = { onLine: true };
  const globals = {
    document: browserDocument,
    navigator: browserNavigator,
    window: { addEventListener: (name, fn) => { listeners[name] = fn; } },
    localStorage: { getItem: () => 'true', setItem() {} },
  };
  const descriptors = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  t.after(async () => {
    state.exchangeHasUsableSnapshot = false;
    cancelExchangeScheduling();
    await new Promise(resolve => setImmediate(resolve));
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const payload = apiPayload();
  payload.checkedAt = '2026-09-09T00:31:25.000Z';
  applyExchangeRatesPayload(parseExchangeRatesPayload(payload), {
    requestStartedAtMs: Date.now(), responseReceivedAtMs: Date.now(), waitingForNewRun: false,
  });
  state.exchangeSort = 'USD_100';
  const row = { id: slugs[0], nameEn: 'Fixture branch', notesEn: '', maps: '' };
  state.data = [row];
  state.visIdx = [0];
  initExchangeRates(onChange);
  return { listeners, browserDocument, browserNavigator, row };
}

for (const provider of ['google', 'here']) {
  test(`${provider} place detail and list clear expired quotes, keep branches, and recover from a new snapshot`, async t => {
    const rows = parseCSV(readFileSync(new URL('../data/locations.csv', import.meta.url), 'utf8'));
    const branch = rows.find(row => row.id === slugs[0]);
    const regular = rows.find(row => isPublicLocation(row) && row.type !== 'Currency Exchange');
    assert.ok(branch);
    assert.ok(regular);
    assert.equal(branch.type, 'Currency Exchange');
    assert.equal(branch.catEn, '');

    const mapKeys = ['provider', 'map', 'activeIdx', 'markers', 'markerClusterer'];
    const previousMapState = Object.fromEntries(mapKeys.map(key => [key, state[key]]));
    t.after(() => Object.assign(state, previousMapState));
    const elements = {
      // A search lists exchange branches next to other places.
      search: { value: 'bangkok' }, 'cat-filter': { value: '' }, 'label-filter': { value: '' },
      'loc-list': { innerHTML: '' }, 'result-info': { textContent: '' },
      'exchange-sort': { value: 'USD_100', options: ['default', 'USD_100', 'USD_50', 'TWD'].map(value => ({ value })), addEventListener() {} },
      'exchange-sort-label': { hidden: false },
      'exchange-sort-hint': { hidden: false },
      'place-detail': { hidden: false },
      'place-detail-body': { innerHTML: '', scrollTop: 0 },
    };
    const { browserDocument, browserNavigator, listeners } = browserHarness(t, () => {
      applyFiltersAndSyncMap();
      refreshPlaceDetail();
    });
    browserDocument.getElementById = id => elements[id] ?? null;
    Object.assign(state, {
      data: [regular, branch], activeIdx: 1, provider, map: null, markers: [], markerClusterer: null,
    });
    syncExchangeControls();
    applyFiltersAndSyncMap();
    assert.equal(refreshPlaceDetail(), true);
    const detail = elements['place-detail-body'];
    for (const html of [elements['loc-list'].innerHTML, detail.innerHTML]) {
      assert.match(html, /32\.83 THB/);
      assert.match(html, /fx-best/);
      assert.match(html, /class="fx-checked"/);
    }
    assert.deepEqual(state.visIdx, [1, 0]);

    browserNavigator.onLine = false;
    listeners.offline();
    t.mock.timers.tick(5_000);
    for (const html of [elements['loc-list'].innerHTML, detail.innerHTML]) {
      assert.doesNotMatch(html, /32\.83 THB|fx-best|class="fx-checked"/);
      assert.equal((html.match(/暫無報價/g) || []).length, 3);
    }
    assert.equal(elements['exchange-sort'].hidden, false);
    assert.equal(elements['exchange-sort'].disabled, true);
    assert.equal(elements['exchange-sort-label'].hidden, false);
    assert.equal(elements['exchange-sort-hint'].hidden, false);
    assert.match(elements['exchange-sort-hint'].textContent, /暫時無法依匯率排序/);
    assert.equal(state.exchangeSort, 'default');
    assert.deepEqual(state.visIdx, [0, 1]);

    t.mock.method(globalThis, 'fetch', async () => Response.json(apiPayload({ runId: 'recovered-run' })));
    browserNavigator.onLine = true;
    listeners.online();
    t.mock.timers.tick(0);
    await new Promise(resolve => setImmediate(resolve));
    for (const html of [elements['loc-list'].innerHTML, detail.innerHTML]) {
      assert.match(html, /32\.83 THB/);
      assert.match(html, /class="fx-checked"/);
      assert.doesNotMatch(html, /暫無報價|fx-best/);
    }
    assert.equal(elements['exchange-sort'].hidden, false);
    assert.equal(elements['exchange-sort-label'].hidden, false);
    assert.equal(elements['exchange-sort-hint'].hidden, false);
    assert.equal(state.exchangeRunId, 'recovered-run');
    assert.deepEqual(state.visIdx, [0, 1]);
  });
}

test('going offline expires rendered rates and best badges without another API request', t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
  let rendered = '';
  const { listeners, browserNavigator, row } = browserHarness(t, () => {
    rendered = renderExchangeRates(state.data[0]);
  });
  assert.match(renderExchangeRates(row), /32\.83 THB/);
  assert.match(renderExchangeRates(row), /fx-best/);
  browserNavigator.onLine = false;
  listeners.offline();
  t.mock.timers.tick(5_000);
  assert.equal(state.exchangeHasUsableSnapshot, false);
  assert.equal(state.exchangeSort, 'default');
  assert.equal((rendered.match(/暫無報價/g) || []).length, 3);
  assert.doesNotMatch(rendered, /32\.83 THB|fx-best/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('expiration still runs while an API request is pending', async t => {
  let finish;
  const fetchMock = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
  browserHarness(t);
  state.exchangeLastAttemptAtMs = Date.now() - 60_000;
  scheduleExchangeAction();
  t.mock.timers.tick(0);
  assert.equal(fetchMock.mock.callCount(), 1);
  t.mock.timers.tick(5_000);
  assert.equal(state.exchangeHasUsableSnapshot, false);
  assert.equal(fetchMock.mock.callCount(), 1);
  const payload = apiPayload({ runId: 'new-run' });
  finish(Response.json(payload));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.exchangeHasUsableSnapshot, true);
  assert.equal(state.exchangeRunId, 'new-run');
});

test('returning from a suspended tab clears expired prices before fetching', t => {
  const observed = [];
  t.mock.method(globalThis, 'fetch', async () => {
    observed.push(state.exchangeHasUsableSnapshot);
    return Response.json({ schemaVersion: 1, checkedAt: new Date().toISOString(), enabled: false, controlVersion: null, snapshot: null });
  });
  const { listeners, browserDocument } = browserHarness(t);
  browserDocument.visibilityState = 'hidden';
  listeners.visibilitychange();
  t.mock.timers.setTime(Date.now() + 120_000);
  browserDocument.visibilityState = 'visible';
  listeners.visibilitychange();
  assert.equal(state.exchangeHasUsableSnapshot, false);
  t.mock.timers.tick(0);
  assert.deepEqual(observed, [false]);
});

test('published exchange rows outside the shipped rate mapping stay hidden everywhere', t => {
  const supported = {
    id: slugs[0], status: 'Published', catZh: '', catEn: '',
    type: 'Currency Exchange', destinationKey: 'bangkok', nameZh: '支援換匯點', nameEn: 'Supported exchange',
    alt: '', notesZh: '', notesEn: '',
  };
  // A future snapshot may publish a branch of a brand this build does not
  // carry. It must not leak in as a regular location either.
  const unsupported = {
    ...supported, id: 'unmapped-exchange-branch', destinationKey: 'pattaya',
    nameZh: '未支援換匯點', nameEn: 'Unsupported exchange',
  };
  const cafe = {
    id: 'cafe', status: 'Published', catZh: '咖啡廳', catEn: 'Cafe',
    type: 'LingOrm', destinationKey: 'bangkok', nameZh: '咖啡店', nameEn: 'Cafe',
    alt: '', notesZh: '', notesEn: '',
  };

  assert.equal(isSupportedLocation(supported), true);
  assert.equal(isSupportedLocation(unsupported), false);
  assert.equal(isSupportedLocation(cafe), true);
  assert.equal(isPublicLocation(unsupported), false);

  // List, search, favorites and label filter.
  state.favorites = new Set([unsupported.id]);
  for (const favFilterOn of [false, true]) {
    state.favFilterOn = favFilterOn;
    assert.equal(matchesLocationFilters(unsupported, '', '', ''), false);
    assert.equal(matchesLocationFilters(unsupported, 'Unsupported', '', ''), false);
    assert.equal(matchesLocationFilters(unsupported, '', '', 'Currency Exchange'), false);
  }
  state.favFilterOn = false;
  assert.equal(matchesLocationFilters(supported, '', '', ''), true);
  assert.equal(matchesLocationFilters(cafe, '', '', ''), true);

  // Category, label and destination options only count supported rows;
  // exchange rows have no Category (they're tagged via Type only), so they
  // never contribute a blank/empty category option.
  const elements = { 'cat-filter': { value: '', innerHTML: '' }, 'label-filter': { value: '', innerHTML: '' } };
  const storage = new Map();
  const descriptors = {
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true, writable: true, value: { getElementById: id => elements[id] ?? null },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, writable: true,
    value: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  });
  t.after(() => {
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  state.data = [supported, unsupported, cafe];
  buildCatFilter();
  assert.doesNotMatch(elements['cat-filter'].innerHTML, /Currency Exchange|換匯/);
  buildTypeFilter();
  assert.ok(elements['label-filter'].innerHTML.includes(
    translate('filter_option_count', locationTypeLabel('Currency Exchange', lang), 1)
  ));
  assert.ok(elements['label-filter'].innerHTML.includes(translate('filter_option_count', locationTypeLabel('LingOrm', lang), 1)));

  state.selectedDestinations = new Set(['bangkok', 'pattaya']);
  assert.equal(reconcileDestinationFilter(), true);
  assert.deepEqual([...state.selectedDestinations], ['bangkok']);
});
