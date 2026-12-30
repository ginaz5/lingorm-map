import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { state } from '../src/core/state.js';
import { applyFiltersAndSyncMap, showListFromTop } from '../src/app/app-coordinator.js';
import { initBottomSheet, getSheetSnap, setSheetSnap } from '../src/ui/bottom-sheet.js';
import { element, makeMapFirstDom } from './helpers/map-first-dom.mjs';
import { initSidePanel, setPanelCollapsed, isPanelCollapsed } from '../src/ui/side-panel.js';
import GREEN from '../data/superrich-branches.json' with { type: 'json' };
import ORANGE from '../data/superrich1965-branches.json' with { type: 'json' };

const original = { ...state };
afterEach(() => {
  Object.assign(state, original);
  delete globalThis.document;
  delete globalThis.window;
});
function setup(width = 390) {
  const dom = makeMapFirstDom({ width });
  Object.assign(dom.elements, {
    search: element({ value: '' }),
    'cat-filter': element({ value: '' }),
    'label-filter': element({ value: '' }),
    'result-info': element(),
  });
  globalThis.document = dom.documentRoot;
  globalThis.window = dom.view;
  Object.assign(state, {
    data: [{ id: 'cafe', nameEn: 'Cafe', nameZh: '咖啡廳', catEn: 'Cafe', catZh: '咖啡廳',
      status: 'Published', lat: '13.7', lng: '100.5', type: 'LingOrm', destinationKey: 'bangkok',
      notesEn: '', notesZh: '', icon: '☕' }],
    activeIdx: 0, visIdx: [0], isLoading: false, map: null, provider: null,
    selectedDestinations: new Set(), favorites: new Set(['cafe']), favFilterOn: false,
    markers: [], markerClusterer: null, exchangeSort: 'default',
  });
  dom.elements['place-detail'].hidden = false;
  dom.elements['panel-results'].hidden = true;
  dom.elements.panel.dataset.view = 'place';
  dom.elements['place-detail-body'].scrollTop = 135;
  initBottomSheet({ documentRoot: dom.documentRoot });
  initSidePanel({ documentRoot: dom.documentRoot });
  setPanelCollapsed(false);
  return dom;
}

function addExchangeQuotes() {
  const green = Object.keys(GREEN.branches)[0];
  const orange = Object.keys(ORANGE.branches)[0];
  state.data.push(...[green, orange].map(id => ({ ...state.data[0], id, catEn: '', catZh: '', type: 'Currency Exchange' })));
  state.exchangeRatesEnabled = true;
  state.exchangeHasUsableSnapshot = true;
  const rate = { rateScaledE6: 33_000_000, displayDecimals: 2 };
  state.exchangeRatesBySlug = { [green]: { rates: { USD_100: rate, USD_50: rate, TWD: rate } } };
  state.exchange1965Branches = { [orange]: { quote: { branch: { rates: { USD_1965: rate, TWD_1965: rate } } },
    expiresAtMs: Date.now() + 60_000, reason: null } };
}

for (const width of [390, 1280]) {
  for (const sort of ['USD_100', 'USD_50', 'TWD', 'USD_1965', 'TWD_1965', 'default']) {
    test(`${width}px explicit ${sort} sorting reveals results at the top`, () => {
      const dom = setup(width);
      addExchangeQuotes();
      state.exchangeSort = sort;
      // main.js pairs every rate sort with the exchange label.
      if (sort !== 'default') dom.elements['label-filter'].value = 'Currency Exchange';
      dom.elements['loc-list'].scrollTop = 480;
      setSheetSnap('peek');
      if (width > 700) setPanelCollapsed(true);
      applyFiltersAndSyncMap({ exchangeSortChanged: true });
      assert.equal(state.activeIdx, -1);
      assert.equal(dom.elements['place-detail'].hidden, true);
      assert.equal(dom.elements['panel-results'].hidden, false);
      assert.equal(dom.elements['loc-list'].scrollTop, 0);
      if (width <= 700) assert.equal(getSheetSnap(), 'half');
      else assert.equal(isPanelCollapsed(), false);
      assert.equal(state.visIdx[0], sort === 'default' ? 0 : sort.endsWith('_1965') ? 2 : 1);
    });
  }

  for (const sort of ['USD_100', 'USD_1965']) {
    test(`${width}px ${sort} background refresh preserves place, scroll and panel state`, () => {
      const dom = setup(width);
      addExchangeQuotes();
      state.exchangeSort = sort;
      dom.elements['loc-list'].scrollTop = 480;
      setSheetSnap('peek');
      if (width > 700) setPanelCollapsed(true);
      applyFiltersAndSyncMap();
      assert.equal(state.activeIdx, 0);
      assert.equal(dom.elements['place-detail'].hidden, false);
      assert.equal(dom.elements['loc-list'].scrollTop, 480);
      assert.equal(dom.elements['place-detail-body'].scrollTop, 135);
      if (width <= 700) assert.equal(getSheetSnap(), 'peek');
      else assert.equal(isPanelCollapsed(), true);
    });
  }
}

test('a user filter excludes and clears an open place without stealing focus', () => {
  const dom = setup();
  dom.elements.search.value = 'not-a-match';
  const trigger = dom.elements.search;
  dom.documentRoot.activeElement = trigger;
  applyFiltersAndSyncMap({ userInitiated: true });
  assert.equal(state.activeIdx, -1);
  assert.equal(dom.elements['place-detail'].hidden, true);
  assert.equal(dom.elements['panel-results'].hidden, false);
  assert.equal(dom.documentRoot.activeElement, trigger);
  assert.deepEqual([...state.favorites], ['cafe']);
});

test('background refresh keeps the place, scroll and sheet state', () => {
  const dom = setup();
  setSheetSnap('peek');
  applyFiltersAndSyncMap();
  assert.equal(state.activeIdx, 0);
  assert.equal(dom.elements['place-detail'].hidden, false);
  assert.equal(dom.elements['place-detail-body'].scrollTop, 135);
  assert.equal(getSheetSnap(), 'peek');
});

test('Show results returns to the list and reveals it from peek', () => {
  const dom = setup();
  setSheetSnap('peek');
  showListFromTop({ focusResults: true });
  assert.equal(state.activeIdx, -1);
  assert.equal(dom.elements['panel-results'].hidden, false);
  assert.equal(dom.elements['place-detail'].hidden, true);
  assert.equal(getSheetSnap(), 'half');
  assert.equal(dom.elements['loc-list'].scrollTop, 0);
  assert.equal(dom.documentRoot.activeElement, dom.elements['loc-list']);
});

test('removing the selected favorite in favorites-only mode reveals and focuses its empty results', () => {
  const dom = setup();
  state.favFilterOn = true;
  dom.elements['place-detail-body'].focus();
  state.favorites.delete('cafe');
  setSheetSnap('peek');
  applyFiltersAndSyncMap({ userInitiated: true });
  assert.equal(state.activeIdx, -1);
  assert.equal(state.favFilterOn, true);
  assert.equal(state.favorites.size, 0);
  assert.equal(dom.documentRoot.activeElement, dom.elements['loc-list']);
  assert.equal(getSheetSnap(), 'half');
  assert.match(dom.elements['loc-list'].innerHTML, /還沒有收藏地點/);
});
