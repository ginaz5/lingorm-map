import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setLang } from '../src/core/i18n.js';
import { state } from '../src/core/state.js';
import { renderList } from '../src/ui/render.js';

const previousState = { ...state };
const previousDocument = globalThis.document;
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

afterEach(() => {
  setLang('zh');
  Object.assign(state, previousState);
  globalThis.document = previousDocument;
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
  else delete globalThis.localStorage;
});

function renderEmpty({ language = 'zh', favoritesOnly = false, favorites = [], query = '', category = '', type = '', destinations = [] } = {}) {
  const elements = {
    'loc-list': { innerHTML: '' },
    search: { value: query },
    'cat-filter': { value: category },
    'label-filter': { value: type },
  };
  globalThis.document = { getElementById: id => elements[id] ?? null };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem() {} } });
  setLang(language);
  Object.assign(state, {
    isLoading: false, visIdx: [], favFilterOn: favoritesOnly,
    favorites: new Set(favorites), selectedDestinations: new Set(destinations),
  });
  renderList();
  return elements['loc-list'].innerHTML;
}

test('an empty saved list explains saving and offers browsing without losing favorites', () => {
  for (const language of ['zh', 'en']) {
    const html = renderEmpty({ language, favoritesOnly: true, query: 'cafe' });
    assert.match(html, language === 'zh' ? /還沒有收藏地點/ : /No saved places yet/);
    assert.match(html, language === 'zh' ? /點地點旁的愛心即可收藏/ : /Tap the heart on a place to save it/);
    assert.match(html, /data-empty-action="browse-all"/);
    assert.doesNotMatch(html, /data-empty-action="clear-filters"/);
    assert.equal(state.favFilterOn, true, 'rendering does not change the selected mode');
  }
});

test('search and each filter offer clearing restrictions while retaining saved IDs and mode', () => {
  for (const restriction of [{ query: 'cafe' }, { category: 'Cafe' }, { type: 'LingOrm' }, { destinations: ['bangkok'] }]) {
    const html = renderEmpty({ favoritesOnly: true, favorites: ['saved'], ...restriction });
    assert.match(html, /沒有符合的地點/);
    assert.match(html, /data-empty-action="clear-filters"/);
    assert.match(html, /清除搜尋與篩選/);
    assert.doesNotMatch(html, /還沒有收藏地點/);
    assert.deepEqual([...state.favorites], ['saved']);
    assert.equal(state.favFilterOn, true);
  }
  assert.match(renderEmpty({ language: 'en', query: 'cafe' }), /Clear search and filters/);
});

test('saved IDs without available locations offer browsing all instead of a no-favorites claim', () => {
  const html = renderEmpty({ favoritesOnly: true, favorites: ['inactive-place'] });
  assert.match(html, /data-empty-action="browse-all"/);
  assert.doesNotMatch(html, /還沒有收藏地點/);
});

test('an unfiltered empty data set does not offer a redundant clear action', () => {
  assert.doesNotMatch(renderEmpty(), /data-empty-action/);
});
