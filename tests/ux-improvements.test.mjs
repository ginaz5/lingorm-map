import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { state } from '../src/core/state.js';
import { lang, setLang, T } from '../src/core/i18n.js';
import { loadLocations } from '../src/features/forms.js';
import { initFilterChips, syncChipOverflow } from '../src/features/filter-chips.js';
import { syncExchangeControls, expireExchangeRates, applyExchangeRatesPayload } from '../src/features/exchange-rates.js';
import { expireBranchQueries, getBranchQueryState } from '../src/features/exchange-rates-1965-branch.js';
import { formatExchangeCheckedAt, renderExchangeRates, renderList } from '../src/ui/render.js';
import { element } from './helpers/map-first-dom.mjs';
import GREEN from '../data/superrich-branches.json' with { type: 'json' };
import ORANGE from '../data/superrich1965-branches.json' with { type: 'json' };

const green = Object.keys(GREEN.branches)[0];
const orange = Object.keys(ORANGE.branches)[0];

function setup(t) {
  const previous = { ...state };
  const previousLanguage = lang;
  const globals = new Map(['document', 'fetch', 'localStorage'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const nodes = {
    'loc-list': element(), search: element({ value: 'Silom' }),
    'cat-filter': element({ value: '' }), 'label-filter': element({ value: 'Currency Exchange' }),
    'exchange-sort': element({ value: 'default', options: [{ value: 'default' }, { value: 'USD_100' }, { value: 'USD_50' }] }),
    'exchange-sort-hint': element(), 'exchange-sort-label': element(),
    'filter-chips': element(), 'chip-row': element({ scrollWidth: 900, clientWidth: 320, scrollLeft: 0 }),
    'chip-more-btn': element(),
  };
  const documentRoot = Object.assign(new EventTarget(), {
    getElementById: id => nodes[id] ?? null,
    createElement: () => element({ remove() {} }),
    body: { appendChild() {} },
  });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: documentRoot });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem() {} } });
  setLang('zh');
  Object.assign(state, {
    data: [], visIdx: [], isLoading: false, locationsLoaded: false, locationLoadFailed: false,
    favFilterOn: false, favorites: new Set(['saved']), selectedDestinations: new Set(['bangkok']),
    exchangeSort: 'default', exchangeRatesEnabled: true, exchangeHasUsableSnapshot: false,
    exchangeRatesLoading: false, exchangeRatesExpired: false, exchangeRatesBySlug: {}, exchangeCompletedAt: null,
    exchange1965Enabled: true, exchange1965Branches: {},
  });
  t.after(() => {
    Object.assign(state, previous);
    setLang(previousLanguage);
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { nodes, documentRoot };
}

test('failed loads offer a retry, retain filters and favorites, and show loading before recovery', async t => {
  const { nodes } = setup(t);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  await loadLocations(renderList);
  assert.equal(state.locationLoadFailed, true);
  assert.match(nodes['loc-list'].innerHTML, /地點資料載入失敗/);
  assert.match(nodes['loc-list'].innerHTML, /data-empty-action="retry-load"/);
  assert.doesNotMatch(nodes['loc-list'].innerHTML, /沒有符合的地點/);

  let finish;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
  const retry = loadLocations(renderList);
  renderList();
  assert.match(nodes['loc-list'].innerHTML, /loading-spinner/);
  assert.equal(state.isLoading, true);
  // Repeated clicks cannot create another request while the retry is pending.
  await loadLocations(renderList);
  finish(Response.json({})); // An unusable response must remain a load error.
  await retry;
  assert.equal(state.locationLoadFailed, true);

  const snapshot = await readFile(new URL('../data/locations.csv', import.meta.url), 'utf8');
  t.mock.method(globalThis, 'fetch', async () => new Response(snapshot));
  await loadLocations(renderList);
  assert.equal(state.locationLoadFailed, false);
  assert.equal(state.locationsLoaded, true);
  assert.equal(nodes.search.value, 'Silom');
  assert.equal(nodes['label-filter'].value, 'Currency Exchange');
  assert.deepEqual([...state.selectedDestinations], ['bangkok']);
  assert.deepEqual([...state.favorites], ['saved']);
  assert.doesNotMatch(nodes['loc-list'].innerHTML, /data-empty-action="retry-load"/);
});

test('exchange timestamps use Bangkok time across midnight, regardless of the device timezone', t => {
  setup(t);
  assert.equal(formatExchangeCheckedAt('2026-11-29T18:30:00.000Z'), '11/30 01:30');
  assert.equal(formatExchangeCheckedAt('invalid'), '');
  setLang('en');
  assert.equal(formatExchangeCheckedAt('2026-11-29T18:30:00.000Z'), '30/11 01:30');
});

test('missing quotes describe known status without attributing a cause or promising an update', t => {
  setup(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-30T03:00:00Z') });
  const panel = slug => renderExchangeRates({ id: slug, nameEn: 'Fixture' });
  assert.ok(panel(green).includes(T.zh.fx_status_missing));
  assert.ok(panel(orange).includes(T.zh.fx_status_missing));
  state.exchangeRatesEnabled = false;
  state.exchange1965Enabled = false;
  assert.ok(panel(green).includes(T.zh.fx_status_disabled));
  assert.ok(panel(orange).includes(T.zh.fx_status_disabled));
  state.exchangeRatesEnabled = true;
  state.exchange1965Enabled = true;
  expireExchangeRates();
  assert.ok(panel(green).includes(T.zh.fx_status_expired));
  state.exchange1965Branches[orange] = { quote: {}, expiresAtMs: Date.now() - 1, loading: false, reason: null, retryAtMs: null };
  assert.equal(getBranchQueryState(orange).reason, 'expired');
  expireBranchQueries();
  assert.equal(getBranchQueryState(orange).reason, 'expired');
  assert.ok(panel(orange).includes(T.zh.fx_status_expired));

  // A new API response with no snapshot must not claim previously expired
  // quotes have become valid. Disabling the service clears the expiry reason.
  applyExchangeRatesPayload({ enabled: false, controlVersion: 'off' }, { requestStartedAtMs: Date.now(), responseReceivedAtMs: Date.now() });
  assert.equal(state.exchangeRatesExpired, false);
  state.exchangeRatesEnabled = true;
  state.exchange1965Branches = {};
  t.mock.timers.setTime(Date.parse('2026-11-30T01:03:00Z'));
  assert.ok(panel(green).includes(T.zh.fx_status_missing));
  assert.ok(panel(orange).includes(T.zh.fx_status_outside_schedule));
  t.mock.timers.setTime(Date.parse('2026-11-30T18:00:00Z'));
  assert.ok(panel(green).includes(T.zh.fx_status_outside_schedule));
  setLang('en');
  assert.ok(panel(orange).includes(T.en.fx_status_outside_schedule));
});

test('rate sorting remains discoverable in exchange context and recovers when quotes return', t => {
  const { nodes } = setup(t);
  syncExchangeControls();
  assert.equal(nodes['exchange-sort'].hidden, false);
  assert.equal(nodes['exchange-sort'].disabled, true);
  assert.equal(nodes['exchange-sort-hint'].textContent, T.zh.fx_sort_unavailable);
  state.exchangeHasUsableSnapshot = true;
  state.exchangeRatesBySlug = { [green]: { rates: { USD_100: { rateScaledE6: 33_000_000 } } } };
  syncExchangeControls();
  assert.equal(nodes['exchange-sort'].disabled, false);
  assert.equal(nodes['exchange-sort-hint'].textContent, T.zh.fx_sort_scope);
  state.exchangeHasUsableSnapshot = false;
  nodes['label-filter'].value = '';
  syncExchangeControls();
  assert.equal(nodes['exchange-sort'].hidden, true);
});

test('the more-filters control advances the row and disappears at its end or without overflow', t => {
  const { nodes, documentRoot } = setup(t);
  const moves = [];
  nodes['chip-row'].scrollBy = options => moves.push(options);
  initFilterChips({ documentRoot });
  assert.equal(nodes['chip-more-btn'].hidden, false);
  nodes['chip-more-btn'].dispatchEvent(new Event('click'));
  assert.equal(moves[0].left, 224);
  nodes['chip-row'].scrollLeft = 580;
  nodes['chip-row'].dispatchEvent(new Event('scroll'));
  assert.equal(nodes['chip-more-btn'].hidden, true);
  nodes['chip-row'].scrollLeft = 0;
  nodes['chip-row'].scrollWidth = 300;
  syncChipOverflow(documentRoot);
  assert.equal(nodes['chip-more-btn'].hidden, true);
});

test('hiding the focused more-filters control preserves keyboard focus after native blur', t => {
  const { nodes, documentRoot } = setup(t);
  const lastChip = element();
  lastChip.focus = options => { documentRoot.activeElement = lastChip; lastChip.focusOptions = options; };
  nodes['chip-row'].querySelector = () => lastChip;
  let hidden = false;
  Object.defineProperty(nodes['chip-more-btn'], 'hidden', {
    get: () => hidden,
    set(value) {
      hidden = value;
      // Chrome drops focus as soon as the currently focused button is hidden.
      if (value && documentRoot.activeElement === this) documentRoot.activeElement = documentRoot.body;
    },
  });
  documentRoot.activeElement = nodes['chip-more-btn'];
  nodes['chip-row'].scrollLeft = 580;
  syncChipOverflow(documentRoot);
  assert.equal(nodes['chip-more-btn'].hidden, true);
  assert.equal(documentRoot.activeElement, lastChip);
  assert.deepEqual(lastChip.focusOptions, { preventScroll: true });

  // Background overflow checks must not move focus from another control.
  documentRoot.activeElement = nodes.search;
  syncChipOverflow(documentRoot);
  assert.equal(documentRoot.activeElement, nodes.search);
});

test('more-filters focus falls back to a static filter control when generated chips are absent', t => {
  const { nodes, documentRoot } = setup(t);
  nodes['chip-row'].querySelector = () => null;
  nodes['chip-row'].scrollWidth = 300;
  for (const id of ['dest-chip', 'filter-open-btn']) {
    nodes[id] = element();
    nodes[id].focus = () => { documentRoot.activeElement = nodes[id]; };
  }
  documentRoot.activeElement = nodes['chip-more-btn'];
  syncChipOverflow(documentRoot);
  assert.equal(documentRoot.activeElement, nodes['dest-chip']);
  delete nodes['dest-chip'];
  documentRoot.activeElement = nodes['chip-more-btn'];
  syncChipOverflow(documentRoot);
  assert.equal(documentRoot.activeElement, nodes['filter-open-btn']);
});

test('favorite controls expose translated add/remove labels, and page zoom stays available', async t => {
  const { nodes } = setup(t);
  const row = { id: green, nameEn: 'Fixture', nameZh: '測試', notesEn: '', notesZh: '', icon: '💱', lat: '13.7', lng: '100.5' };
  state.data = [row]; state.visIdx = [0];
  for (const language of ['zh', 'en']) {
    setLang(language);
    renderList();
    assert.ok(nodes['loc-list'].innerHTML.includes(`aria-label="${T[language].favorite_add}"`));
    state.favorites.add(green);
    renderList();
    assert.ok(nodes['loc-list'].innerHTML.includes(`aria-label="${T[language].favorite_remove}"`));
    state.favorites.delete(green);
  }
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="fav-filter-btn"[^>]*data-i18n-aria="favorites_filter"/);
  assert.doesNotMatch(html.match(/<meta name="viewport"[^>]*>/)[0], /maximum-scale|user-scalable/);
});

test('new recovery, availability and accessibility messages are translated in both languages', () => {
  for (const key of ['locations_load_failed', 'locations_load_hint', 'locations_retry',
    'favorites_filter', 'favorite_add', 'favorite_remove', 'quick_filters_more',
    'fx_status_missing', 'fx_status_expired', 'fx_status_disabled', 'fx_status_outside_schedule', 'fx_sort_unavailable']) {
    assert.equal(typeof T.zh[key], 'string', key);
    assert.equal(typeof T.en[key], 'string', key);
    assert.notEqual(T.zh[key], T.en[key], key);
  }
});
