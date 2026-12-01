import assert from 'node:assert/strict';
import test from 'node:test';
import { state } from '../src/core/state.js';
import { lang, setLang } from '../src/core/i18n.js';
import { setAppLanguage } from '../src/app/app-coordinator.js';
import { applyFilters, buildCatFilter, buildTypeFilter } from '../src/ui/render.js';
import { element, makeMapFirstDom } from './helpers/map-first-dom.mjs';

// Model the browser's select behavior: assigning a value missing from the
// rebuilt option list clears the selection. Plain value/innerHTML stubs hide
// precisely the language-switch regression covered here.
function select() {
  let html = '', current = '', options = [];
  return Object.defineProperties(element(), {
    innerHTML: {
      get() { return html; },
      set(value) {
        html = value;
        options = [...value.matchAll(/<option value="([^"]*)"/g)].map(match => match[1]);
        current = options[0] ?? '';
      },
    },
    value: {
      get() { return current; },
      set(value) { current = options.includes(value) ? value : ''; },
    },
  });
}

function setup(t) {
  const previousState = { ...state }, previousLang = lang;
  const globals = new Map(['document', 'window', 'localStorage'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const dom = makeMapFirstDom();
  const container = () => element({
    childElementCount: 0,
    replaceChildren(...children) { this.children = children; this.childElementCount = children.length; },
  });
  Object.assign(dom.elements, {
    search: element({ value: 'match' }), 'cat-filter': select(), 'label-filter': select(),
    'result-info': element(), 'active-filters': container(), 'filter-chips': container(),
    'dest-filter-label': element(), 'dest-filter-all': element(),
    'dest-filter-groups': element({ querySelectorAll: () => [] }),
  });
  for (const [key, value] of [['document', dom.documentRoot], ['window', dom.view], ['localStorage', { setItem() {} }]]) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  setLang('zh');
  const row = (id, catEn, catZh, destinationKey = 'bangkok', type = 'LingOrm') => ({
    id, catEn, catZh, destinationKey, type, nameEn: `match ${id}`, nameZh: `match ${id}`,
    status: 'Published', notesEn: '', notesZh: '', icon: '📍', lat: '', lng: '',
  });
  Object.assign(state, {
    data: [row('restaurant', 'Restaurant', '餐廳'), row('cafe', 'Cafe', '咖啡廳'),
      row('wrong-city', 'Restaurant', '餐廳', 'tokyo'), row('wrong-type', 'Restaurant', '餐廳', 'bangkok', 'JKR Picks')],
    isLoading: false, locationsLoaded: true, locationLoadFailed: false, activeIdx: -1,
    selectedDestinations: new Set(['bangkok']), favorites: new Set(['restaurant', 'cafe', 'wrong-city', 'wrong-type']),
    favFilterOn: true, exchangeSort: 'default', markers: [], markerClusterer: null, map: null, provider: null,
  });
  t.after(() => {
    Object.assign(state, previousState);
    setLang(previousLang);
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  buildCatFilter();
  buildTypeFilter();
  dom.elements['cat-filter'].value = 'Restaurant';
  dom.elements['label-filter'].value = 'LingOrm';
  applyFilters();
  return dom;
}

test('zh → en → zh preserves category, filtered places and the other narrowing controls', t => {
  const { elements } = setup(t);
  assert.equal(elements['cat-filter'].value, 'Restaurant');
  assert.deepEqual(state.visIdx, [0]);
  for (const [language, label] of [['en', 'Restaurant'], ['zh', '餐廳']]) {
    setAppLanguage(language);
    assert.equal(elements['cat-filter'].value, 'Restaurant');
    assert.equal(elements['label-filter'].value, 'LingOrm');
    assert.equal(elements.search.value, 'match');
    assert.deepEqual(state.visIdx, [0]);
    assert.deepEqual([...state.selectedDestinations], ['bangkok']);
    assert.equal(state.favFilterOn, true);
    const active = elements['active-filters'].children.find(node => node.dataset.filter === 'category');
    assert.equal(active.dataset.value, 'Restaurant');
    assert.equal(active.children[0].textContent, label);
    const chip = elements['filter-chips'].children.find(node => node.dataset.value === 'Restaurant');
    assert.equal(chip.getAttribute('aria-pressed'), 'true');
    assert.equal(chip.children.at(-1).textContent, label);
    assert.match(elements['loc-list'].innerHTML, /id="card-0"/);
    assert.doesNotMatch(elements['loc-list'].innerHTML, /id="card-[123]"/);
  }
});

test('clearing the translated category summary releases only the category constraint', t => {
  const { elements } = setup(t);
  setAppLanguage('en');
  elements['cat-filter'].value = '';
  applyFilters();
  assert.deepEqual(state.visIdx, [0, 1]);
  assert.equal(elements['label-filter'].value, 'LingOrm');
  assert.equal(elements.search.value, 'match');
  assert.deepEqual([...state.selectedDestinations], ['bangkok']);
  setAppLanguage('zh');
  assert.equal(elements['cat-filter'].value, '');
  assert.deepEqual(state.visIdx, [0, 1]);
});
