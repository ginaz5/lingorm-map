import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { state } from '../src/core/state.js';
import { applyFiltersAndSyncMap, showListFromTop } from '../src/app/app-coordinator.js';
import { initBottomSheet, getSheetSnap, setSheetSnap } from '../src/ui/bottom-sheet.js';
import { element, makeMapFirstDom } from './helpers/map-first-dom.mjs';

const original = { ...state };
afterEach(() => {
  Object.assign(state, original);
  delete globalThis.document;
  delete globalThis.window;
});
function setup() {
  const dom = makeMapFirstDom();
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
  return dom;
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
