import assert from 'node:assert/strict';
import test from 'node:test';

import { setLang } from '../src/core/i18n.js';
import { buildMarkers, syncVisibleMarkers } from '../src/map/map.js';
import { applyFilters } from '../src/ui/render.js';
import { loadChineseVariantsFor } from '../src/data/location-search.js';
import { state } from '../src/core/state.js';

function makeLocation(overrides = {}) {
  return {
    id: 'location',
    nameEn: 'Location',
    nameZh: '地點',
    alt: '',
    notesEn: '',
    notesZh: '',
    catEn: 'Cafe',
    catZh: '咖啡廳',
    icon: '☕',
    status: 'Published',
    lat: '13.7',
    lng: '100.5',
    src: '',
    sourceUrl: '',
    approx: '',
    countryCode: 'TH',
    destinationKey: 'bangkok',
    type: 'LingOrm',
    ...overrides,
  };
}

function installBrowserState() {
  const elements = {
    search: { value: '' },
    'cat-filter': { value: '' },
    'label-filter': { value: '' },
    'loc-list': { innerHTML: '' },
    'result-info': { textContent: '' },
  };
  const previousDocument = globalThis.document;
  const previousLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );
  globalThis.document = {
    getElementById: id => elements[id] ?? null,
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {},
    },
  });
  return {
    elements,
    restore() {
      setLang('zh');
      globalThis.document = previousDocument;
      if (previousLocalStorageDescriptor) {
        Object.defineProperty(
          globalThis,
          'localStorage',
          previousLocalStorageDescriptor,
        );
      } else {
        delete globalThis.localStorage;
      }
      state.data = [];
      state.visIdx = [];
      state.isLoading = true;
      state.map = null;
      state.provider = null;
      state.markers = [];
      state.markerClusterer = null;
      state.favorites = new Set();
      state.favFilterOn = false;
      state.sharedFavorites = null;
      state.selectedDestinations = new Set();
      state.pendingDestinationFit = false;
    },
  };
}

test('search matches names, aliases, and notes in either language', () => {
  const browser = installBrowserState();

  try {
    state.isLoading = false;
    state.data = [
      makeLocation({
        id: 'target',
        nameEn: 'English Name',
        nameZh: '中文名稱',
        alt: 'ชื่อไทย',
        notesEn: 'Ling ordered coconut chocolate',
        notesZh: 'Orm 喝了香蕉口味',
      }),
      makeLocation({
        id: 'other',
        nameEn: 'Other Place',
        nameZh: '其他地點',
      }),
    ];

    for (const query of [
      'english name',
      '中文名稱',
      'ชื่อไทย',
      'COCONUT',
      '香蕉口味',
    ]) {
      browser.elements.search.value = query;
      applyFilters();
      assert.deepEqual(state.visIdx, [0], `expected "${query}" to match the target`);
    }

    setLang('en');
    browser.elements.search.value = '香蕉口味';
    applyFilters();
    assert.deepEqual(state.visIdx, [0], 'English UI should still search Chinese notes');

    setLang('zh');
    browser.elements.search.value = 'coconut';
    applyFilters();
    assert.deepEqual(state.visIdx, [0], 'Chinese UI should still search English notes');

    browser.elements.search.value = 'not present';
    applyFilters();
    assert.deepEqual(state.visIdx, []);
  } finally {
    browser.restore();
  }
});

test('name and alias matches list before notes-only matches, each in snapshot order', () => {
  const browser = installBrowserState();

  try {
    // A category that no query below matches, so only names and notes decide.
    const hotel = { catEn: 'Hotel', catZh: '飯店' };
    state.isLoading = false;
    state.data = [
      makeLocation({ ...hotel, id: 'tea-notes', nameEn: 'Auntie Tea', nameZh: '奶茶店', notesZh: '也賣咖啡' }),
      makeLocation({ ...hotel, id: 'cafe-zh', nameEn: 'Bean House', nameZh: '豆子咖啡' }),
      makeLocation({ ...hotel, id: 'bar-notes', nameEn: 'Chocolate Bar', nameZh: '巧克力吧', notesEn: 'Coffee too' }),
      makeLocation({ ...hotel, id: 'cafe-en', nameEn: 'Dachshund Coffee', nameZh: '臘腸狗' }),
      makeLocation({ ...hotel, id: 'cafe-alt', nameEn: 'Eden', nameZh: '伊甸', alt: 'Eden Coffee Roasters' }),
      makeLocation({ ...hotel, id: 'unrelated', nameEn: 'Field', nameZh: '田野' }),
    ];

    browser.elements.search.value = '咖啡';
    applyFilters();
    assert.deepEqual(state.visIdx.map(i => state.data[i].id), ['cafe-zh', 'tea-notes']);

    browser.elements.search.value = '  COFFEE ';
    applyFilters();
    assert.deepEqual(state.visIdx.map(i => state.data[i].id), ['cafe-en', 'cafe-alt', 'bar-notes']);

    browser.elements.search.value = '';
    applyFilters();
    assert.deepEqual(state.visIdx, [0, 1, 2, 3, 4, 5], 'an empty search keeps the snapshot order');
  } finally {
    browser.restore();
  }
});

/** Run one search and return the matching ids in list order. */
function searchIds(browser, query) {
  browser.elements.search.value = query;
  applyFilters();
  return state.visIdx.map(i => state.data[i].id);
}

test('search ignores accents, apostrophes and word order', () => {
  const browser = installBrowserState();
  try {
    state.isLoading = false;
    state.data = [
      makeLocation({ id: 'accent', nameEn: 'Wallflowers Café', nameZh: '壁花' }),
      makeLocation({ id: 'mall', nameEn: 'Siam Paragon', nameZh: '暹羅百麗宮', catEn: 'Mall', catZh: '商場' }),
      makeLocation({ id: 'apostrophe', nameEn: 'Mother’s Kitchen', nameZh: '媽媽廚房', catEn: 'Restaurant', catZh: '餐廳' }),
      makeLocation({ id: 'thai', nameEn: 'Market', nameZh: '市集', alt: 'ตลาดน้ำ', catEn: 'Market', catZh: '市集' }),
    ];

    assert.deepEqual(searchIds(browser, 'wallflowers cafe'), ['accent']);
    assert.deepEqual(searchIds(browser, 'WALLFLOWERS CAFÉ'), ['accent']);
    assert.deepEqual(searchIds(browser, 'paragon siam'), ['mall']);
    assert.deepEqual(searchIds(browser, "mother's"), ['apostrophe']);
    assert.deepEqual(searchIds(browser, 'mothers'), ['apostrophe']);
    assert.deepEqual(searchIds(browser, 'siam kitchen'), [], 'every word has to match');
    assert.deepEqual(searchIds(browser, 'ตลาดน้ำ'), ['thai']);
    assert.deepEqual(searchIds(browser, 'ตลาดนา'), [], 'Thai vowels and tone marks still matter');
  } finally {
    browser.restore();
  }
});

test('search matches category, city, country and collection, ranked below names', () => {
  const browser = installBrowserState();
  try {
    state.isLoading = false;
    state.data = [
      makeLocation({ id: 'notes', nameEn: 'Hotel One', nameZh: '飯店一', catEn: 'Hotel', catZh: '飯店', notesZh: '旁邊有咖啡廳' }),
      makeLocation({ id: 'category', nameEn: 'Bean', nameZh: '豆子' }),
      makeLocation({ id: 'name', nameEn: 'Corner', nameZh: '街角咖啡廳' }),
      makeLocation({ id: 'tokyo', nameEn: 'Tokyo Bean', nameZh: '東京豆', countryCode: 'JP', destinationKey: 'tokyo', type: 'JKR Picks' }),
    ];

    assert.deepEqual(searchIds(browser, '咖啡廳'), ['name', 'category', 'tokyo', 'notes']);
    assert.deepEqual(searchIds(browser, '曼谷 咖啡廳'), ['category', 'name', 'notes']);
    assert.deepEqual(searchIds(browser, 'cafe bangkok'), ['category', 'name']);
    assert.deepEqual(searchIds(browser, '日本'), ['tokyo']);
    assert.deepEqual(searchIds(browser, 'jkr'), ['tokyo']);
    assert.deepEqual(searchIds(browser, 'orm'), [], 'the default LingOrm label is not searchable text');
  } finally {
    browser.restore();
  }
});

test('Simplified and Traditional Chinese match once the character table loads', async () => {
  const browser = installBrowserState();
  try {
    state.isLoading = false;
    state.data = [
      makeLocation({ id: 'restaurant', nameEn: 'Noodles', nameZh: '牛肉麵', catEn: 'Restaurant', catZh: '餐廳' }),
      makeLocation({ id: 'cafe', nameEn: 'Bean', nameZh: '豆子' }),
    ];

    assert.equal(await loadChineseVariantsFor('noodles'), false, 'Latin searches never download it');
    assert.deepEqual(searchIds(browser, '餐厅'), []);
    assert.equal(await loadChineseVariantsFor('餐厅'), true);
    assert.deepEqual(searchIds(browser, '餐厅'), ['restaurant'], 'cached fields are folded again');
    assert.deepEqual(searchIds(browser, '牛肉面'), ['restaurant']);
    assert.deepEqual(searchIds(browser, '牛肉麵'), ['restaurant']);
    assert.equal(await loadChineseVariantsFor('餐厅'), false, 'the table loads once');
  } finally {
    browser.restore();
  }
});

test('a pending shared favorites link lists only its places and combines with search', () => {
  const browser = installBrowserState();
  try {
    state.isLoading = false;
    state.data = [
      makeLocation({ id: 'shared-a', nameEn: 'Alpha' }),
      makeLocation({ id: 'own', nameEn: 'Beta' }),
      makeLocation({ id: 'shared-b', nameEn: 'Gamma' }),
    ];
    state.favorites = new Set(['own']);
    state.sharedFavorites = new Set(['shared-a', 'shared-b']);
    assert.deepEqual(searchIds(browser, ''), ['shared-a', 'shared-b']);
    assert.deepEqual(searchIds(browser, 'gamma'), ['shared-b']);
    state.sharedFavorites = null;
    assert.deepEqual(searchIds(browser, ''), ['shared-a', 'own', 'shared-b']);
  } finally {
    browser.restore();
  }
});

test('notes search combines with category, favorites, and public status', () => {
  const browser = installBrowserState();

  try {
    state.isLoading = false;
    state.data = [
      makeLocation({
        id: 'favorite-cafe',
        nameEn: 'First',
        nameZh: '第一間',
        notesZh: '共同關鍵字',
      }),
      makeLocation({
        id: 'other-cafe',
        nameEn: 'Second',
        nameZh: '第二間',
        notesZh: '共同關鍵字',
      }),
      makeLocation({
        id: 'restaurant',
        nameEn: 'Third',
        nameZh: '第三間',
        notesZh: '共同關鍵字',
        catEn: 'Restaurant',
        catZh: '餐廳',
      }),
      makeLocation({
        id: 'draft-cafe',
        nameEn: 'Draft',
        nameZh: '草稿',
        notesZh: '共同關鍵字',
        status: 'Draft',
      }),
    ];
    browser.elements.search.value = '共同關鍵字';
    browser.elements['cat-filter'].value = 'Cafe';

    applyFilters();
    assert.deepEqual(state.visIdx, [0, 1]);

    state.favFilterOn = true;
    state.favorites = new Set(['favorite-cafe', 'draft-cafe']);
    applyFilters();
    assert.deepEqual(state.visIdx, [0]);
  } finally {
    browser.restore();
  }
});

test('multiple destinations use OR and combine with category using AND', () => {
  const browser = installBrowserState();

  try {
    state.isLoading = false;
    state.data = [
      makeLocation({ id: 'bangkok-cafe', destinationKey: 'bangkok' }),
      makeLocation({
        id: 'samui-cafe',
        destinationKey: 'koh-samui',
      }),
      makeLocation({
        id: 'hcmc-restaurant',
        countryCode: 'VN',
        destinationKey: 'ho-chi-minh-city',
        catEn: 'Restaurant',
        catZh: '餐廳',
      }),
    ];
    state.selectedDestinations = new Set(['bangkok', 'ho-chi-minh-city']);

    applyFilters();
    assert.deepEqual(state.visIdx, [0, 2]);

    browser.elements['cat-filter'].value = 'Cafe';
    applyFilters();
    assert.deepEqual(state.visIdx, [0]);

    state.selectedDestinations.clear();
    applyFilters();
    assert.deepEqual(state.visIdx, [0, 1]);
  } finally {
    browser.restore();
  }
});

test('Google MarkerClusterer uses the same notes search results as the list', () => {
  const browser = installBrowserState();

  try {
    const targetMarker = { id: 'target-marker' };
    const otherMarker = { id: 'other-marker' };
    const added = [];
    const removed = [];

    state.isLoading = false;
    state.data = [
      makeLocation({
        id: 'target',
        nameEn: 'Target',
        nameZh: '目標',
        notesEn: 'coconut chocolate',
      }),
      makeLocation({
        id: 'other',
        nameEn: 'Other',
        nameZh: '其他',
        notesEn: 'banana chocolate',
      }),
    ];
    state.map = { id: 'google-map' };
    state.provider = 'google';
    state.markers = [targetMarker, otherMarker];
    state.markerClusterer = {
      markers: [otherMarker],
      addMarkers: markers => added.push(...markers),
      removeMarkers: markers => removed.push(...markers),
    };
    browser.elements.search.value = 'coconut';

    applyFilters();
    syncVisibleMarkers();

    assert.deepEqual(state.visIdx, [0]);
    assert.deepEqual(added, [targetMarker]);
    assert.deepEqual(removed, [otherMarker]);
  } finally {
    browser.restore();
  }
});

test('Google markers without a cluster use the same notes search results as the list', () => {
  const browser = installBrowserState();

  try {
    const map = { id: 'google-map' };
    const targetMarker = { map };
    const otherMarker = { map };

    state.isLoading = false;
    state.data = [
      makeLocation({
        id: 'target',
        nameEn: 'Target',
        nameZh: '目標',
        notesZh: '椰子巧克力',
      }),
      makeLocation({
        id: 'other',
        nameEn: 'Other',
        nameZh: '其他',
        notesZh: '香蕉巧克力',
      }),
    ];
    state.map = map;
    state.provider = 'google';
    state.markers = [targetMarker, otherMarker];
    browser.elements.search.value = '椰子';

    applyFilters();
    assert.equal(otherMarker.map, map, 'render-only filtering should not mutate map markers');
    syncVisibleMarkers();

    assert.deepEqual(state.visIdx, [0]);
    assert.equal(targetMarker.map, map);
    assert.equal(otherMarker.map, null);
  } finally {
    browser.restore();
  }
});

test('Google marker rebuild seeds the cluster from the current filtered indexes', async () => {
  const browser = installBrowserState();
  const previousGoogle = globalThis.google;
  const clusterBuilds = [];

  class AdvancedMarkerElement {
    constructor(options) {
      this.position = options.position;
      this.content = options.content;
      this.map = null;
    }

    addListener() {}
  }

  class MarkerClusterer {
    constructor(options) {
      this.markers = [...options.markers];
      clusterBuilds.push(this.markers);
    }

    clearMarkers() {
      this.markers = [];
    }
  }

  globalThis.google = {
    maps: {
      marker: { AdvancedMarkerElement },
    },
  };
  globalThis.document.createElement = () => ({
    className: '',
    textContent: '',
    classList: {
      add() {},
      toggle() {},
    },
  });

  try {
    state.isLoading = false;
    state.data = [
      makeLocation({
        id: 'target',
        nameEn: 'Target',
        nameZh: '目標',
        notesEn: 'coconut chocolate',
      }),
      makeLocation({
        id: 'other',
        nameEn: 'Other',
        nameZh: '其他',
        notesEn: 'banana chocolate',
      }),
    ];
    state.map = { id: 'google-map' };
    state.provider = 'google';
    state.visIdx = [0];

    await buildMarkers({ markerClustererCtor: MarkerClusterer });

    assert.ok(state.markers[0]);
    assert.ok(state.markers[1], 'hidden markers remain available for later filters');
    assert.deepEqual(clusterBuilds[0], [state.markers[0]]);

    state.visIdx = [1];
    await buildMarkers({ markerClustererCtor: MarkerClusterer });

    assert.deepEqual(clusterBuilds[1], [state.markers[1]]);
  } finally {
    globalThis.google = previousGoogle;
    browser.restore();
  }
});

test('overlapping Google builds leave exactly one live clusterer', async () => {
  const browser = installBrowserState();
  const previousGoogle = globalThis.google;
  const previousDocument = globalThis.document;
  const clusterers = [];
  class MarkerClusterer {
    constructor(options) { this.markers = [...options.markers]; clusterers.push(this); }
    clearMarkers() { this.markers = []; }
    removeMarkers(markers) { this.markers = this.markers.filter(marker => !markers.includes(marker)); }
    addMarkers(markers) { this.markers.push(...markers); }
  }
  globalThis.google = { maps: { marker: { AdvancedMarkerElement: class { addListener() {} } } } };
  globalThis.document = { ...previousDocument, createElement: () => ({ classList: { add() {} } }) };

  try {
    state.data = [makeLocation({ id: 'a' }), makeLocation({ id: 'b' })];
    state.map = {};
    state.provider = 'google';
    state.visIdx = [0, 1];
    // The first build waits for the clusterer module while locations arrive
    // and start a second one.
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const options = { loadMarkerClusterer: () => gate };
    const first = buildMarkers(options);
    const second = buildMarkers(options);
    release(MarkerClusterer);
    await Promise.all([first, second]);

    assert.equal(clusterers.length, 1);
    assert.equal(state.markerClusterer, clusterers[0]);
    state.visIdx = [0];
    syncVisibleMarkers();
    assert.deepEqual(clusterers[0].markers, [state.markers[0]]);
  } finally {
    globalThis.google = previousGoogle;
    globalThis.document = previousDocument;
    browser.restore();
  }
});

test('HERE clustering uses the same notes search results as the list', async () => {
  const browser = installBrowserState();
  const previousHere = globalThis.H;
  const createdDataPoints = [];

  globalThis.H = {
    map: {
      layer: {
        ObjectLayer: class {
          constructor(provider) {
            this.provider = provider;
          }
        },
      },
    },
    clustering: {
      DataPoint: class {
        constructor(lat, lng, weight, data) {
          this.lat = lat;
          this.lng = lng;
          this.weight = weight;
          this.data = data;
          createdDataPoints.push(this);
        }
      },
      Provider: class {
        constructor(dataPoints, options) {
          this.dataPoints = dataPoints;
          this.options = options;
        }

        addEventListener() {}
      },
    },
  };

  try {
    state.isLoading = false;
    state.data = [
      makeLocation({
        id: 'target',
        nameEn: 'Target',
        nameZh: '目標',
        notesZh: '椰子巧克力',
      }),
      makeLocation({
        id: 'other',
        nameEn: 'Other',
        nameZh: '其他',
        notesZh: '香蕉巧克力',
      }),
    ];
    browser.elements.search.value = '椰子';

    applyFilters();
    assert.deepEqual(state.visIdx, [0]);

    state.map = {
      addLayer() {},
      removeLayer() {},
      removeObject() {},
    };
    state.provider = 'here';
    await buildMarkers();

    assert.deepEqual(createdDataPoints.map(point => point.data.index), [0]);

    // A rate refresh re-filters to the same places: the layer must stay.
    const layer = state.markerClusterer;
    applyFilters();
    syncVisibleMarkers();
    assert.equal(state.markerClusterer, layer);
    assert.equal(createdDataPoints.length, 1);

    browser.elements.search.value = '巧克力';
    applyFilters();
    syncVisibleMarkers();
    assert.notEqual(state.markerClusterer, layer);
    assert.deepEqual(createdDataPoints.slice(1).map(point => point.data.index), [0, 1]);
  } finally {
    globalThis.H = previousHere;
    browser.restore();
  }
});
