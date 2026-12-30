import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { state } from '../src/core/state.js';
import { applyFilters } from '../src/ui/render.js';
import { element } from './helpers/map-first-dom.mjs';
import GREEN from '../data/superrich-branches.json' with { type: 'json' };
import ORANGE from '../data/superrich1965-branches.json' with { type: 'json' };

const previousState = { ...state };
const previousDocument = globalThis.document;
afterEach(() => {
  Object.assign(state, previousState);
  globalThis.document = previousDocument;
});

const green = Object.keys(GREEN.branches)[0];
const orange = Object.keys(ORANGE.branches)[0];
const place = (id, destinationKey, extra = {}) => ({
  id, nameEn: id, nameZh: id, alt: '', notesEn: '', notesZh: '', catEn: 'Cafe', catZh: '咖啡廳', type: 'LingOrm',
  icon: '☕', status: 'Published', lat: '13.7', lng: '100.5', src: '', sourceUrl: '', approx: '',
  countryCode: 'TH', destinationKey, ...extra,
});
const exchange = { catEn: '', catZh: '', type: 'Currency Exchange', icon: '💱' };

/** @returns {{ listed: string[], count: string }} */
function list({ query = '', category = '', type = '', ...overrides } = {}) {
  const elements = {
    search: { value: query }, 'cat-filter': { value: category }, 'label-filter': { value: type },
    'loc-list': element(), 'result-info': element(),
  };
  globalThis.document = { getElementById: id => elements[id] ?? null };
  Object.assign(state, {
    data: [place('cafe', 'bangkok'), place(green, 'bangkok', exchange), place(orange, 'si-racha', exchange)],
    isLoading: false, locationsLoaded: true, visIdx: [], favorites: new Set(), favFilterOn: false,
    sharedFavorites: null, selectedDestinations: new Set(), exchangeSort: 'default', activeIdx: -1,
    ...overrides,
  });
  applyFilters();
  return { listed: state.visIdx.map(index => state.data[index].id), count: elements['result-info'].textContent };
}

test('exchange branches stay out of the default view and its count', () => {
  assert.deepEqual(list(), { listed: ['cafe'], count: '1 個地點' });
  assert.deepEqual(list({ category: 'Cafe' }).listed, ['cafe']);
  assert.deepEqual(list({ selectedDestinations: new Set(['bangkok']) }).listed, ['cafe']);
});

test('the exchange label, search, favorites and a shared list all show exchange branches', () => {
  assert.deepEqual(list({ type: 'Currency Exchange' }), { listed: [green, orange], count: '2 個地點' });
  assert.deepEqual(list({ query: green }).listed, [green]);
  assert.deepEqual(list({ favFilterOn: true, favorites: new Set(['cafe', green]) }).listed, ['cafe', green]);
  assert.deepEqual(list({ sharedFavorites: new Set([orange, 'cafe']) }).listed, ['cafe', orange]);
});

test('a destination with only exchange branches lists them instead of nothing', () => {
  assert.deepEqual(list({ selectedDestinations: new Set(['si-racha']) }).listed, [orange]);
});
