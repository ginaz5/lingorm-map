import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COUNTRY_CODES,
  DESTINATION_KEYS,
  isValidDestinationPair,
} from '../src/data/destinations.js';
import {
  DESTINATION_FILTER_STORAGE_KEY,
  countrySelectionState,
  fitDestinationMenuHeight,
  initDestinationFilter,
  loadDestinationFilter,
  reconcileDestinationFilter,
  renderDestinationFilter,
  saveDestinationFilter,
  toggleCountryDestinations,
} from '../src/features/destination-filter.js';
import { lang, setLang, t } from '../src/core/i18n.js';
import { state } from '../src/core/state.js';

test('destination taxonomy exposes stable countries and valid pairs', () => {
  assert.deepEqual(COUNTRY_CODES, ['TH', 'VN', 'TW', 'HK', 'MO', 'JP', 'AE', 'KR']);
  assert.deepEqual(DESTINATION_KEYS, [
    'bangkok',
    'khon-kaen',
    'chiang-mai',
    'khao-yai',
    'koh-samui',
    'pattaya',
    'chonburi',
    'si-racha',
    'ubon-ratchathani',
    'nakhon-pathom',
    'ho-chi-minh-city',
    'taipei',
    'taichung',
    'kaohsiung',
    'tainan',
    'hualien',
    'hong-kong',
    'macau',
    'tokyo',
    'dubai',
    'seoul',
  ]);
  assert.equal(isValidDestinationPair('TH', 'bangkok'), true);
  assert.equal(isValidDestinationPair('TH', 'chonburi'), true);
  assert.equal(isValidDestinationPair('TH', 'si-racha'), true);
  assert.equal(isValidDestinationPair('TH', 'nakhon-pathom'), true);
  assert.equal(isValidDestinationPair('VN', 'nakhon-pathom'), false);
  assert.equal(isValidDestinationPair('VN', 'si-racha'), false);
  assert.equal(isValidDestinationPair('VN', 'bangkok'), false);
  assert.equal(isValidDestinationPair('TW', 'kaohsiung'), true);
  assert.equal(isValidDestinationPair('HK', 'hong-kong'), true);
  assert.equal(isValidDestinationPair('MO', 'macau'), true);
  assert.equal(isValidDestinationPair('TW', 'hong-kong'), false);
  assert.equal(isValidDestinationPair('JP', 'tokyo'), true);
  assert.equal(isValidDestinationPair('TH', 'tokyo'), false);
  assert.equal(isValidDestinationPair('JP', 'bangkok'), false);
  assert.equal(isValidDestinationPair('AE', 'dubai'), true);
  assert.equal(isValidDestinationPair('TH', 'dubai'), false);
  assert.equal(isValidDestinationPair('AE', 'bangkok'), false);
  assert.equal(isValidDestinationPair('KR', 'seoul'), true);
  assert.equal(isValidDestinationPair('JP', 'seoul'), false);
  assert.equal(isValidDestinationPair('KR', 'tokyo'), false);
});

test('destination menu height stays above the mobile panel boundary', () => {
  const button = {
    getBoundingClientRect: () => ({ bottom: 231 }),
  };
  const menu = { style: { maxHeight: '' } };

  assert.equal(
    fitDestinationMenuHeight(
      /** @type {HTMLElement} */ (/** @type {unknown} */ (button)),
      /** @type {HTMLElement} */ (/** @type {unknown} */ (menu)),
      512,
    ),
    267,
  );
  assert.equal(menu.style.maxHeight, '267px');

  assert.equal(
    fitDestinationMenuHeight(
      /** @type {HTMLElement} */ (/** @type {unknown} */ (button)),
      /** @type {HTMLElement} */ (/** @type {unknown} */ (menu)),
      900,
    ),
    460,
  );
  assert.equal(menu.style.maxHeight, '460px');
});

test('empty destination selection displays the all destinations label', () => {
  const buttonLabel = { textContent: '' };
  const groups = {
    innerHTML: '',
    querySelectorAll: () => [],
  };
  const allInput = { checked: false };
  const elements = new Map([
    ['dest-filter-label', buttonLabel],
    ['dest-filter-groups', groups],
    ['dest-filter-all', allInput],
  ]);
  const previousDocumentDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'document'
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { getElementById: id => elements.get(id) ?? null },
  });
  state.data = [];
  state.selectedDestinations = new Set();

  try {
    renderDestinationFilter();
    assert.equal(buttonLabel.textContent, t('all_destinations'));
    assert.equal(allInput.checked, true);
  } finally {
    if (previousDocumentDescriptor) {
      Object.defineProperty(globalThis, 'document', previousDocumentDescriptor);
    } else {
      delete globalThis.document;
    }
    state.data = [];
    state.selectedDestinations = new Set();
  }
});

test('destination selections persist across reload and ignore unknown keys', () => {
  const values = new Map([
    [
      DESTINATION_FILTER_STORAGE_KEY,
      JSON.stringify(['koh-samui', 'unknown', 'bangkok', 'tokyo']),
    ],
  ]);
  const previousStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });

  try {
    loadDestinationFilter();
    assert.deepEqual(
      [...state.selectedDestinations].sort(),
      ['bangkok', 'koh-samui', 'tokyo']
    );
    assert.equal(state.pendingDestinationFit, true);

    state.selectedDestinations = new Set(['koh-samui', 'bangkok', 'tokyo']);
    saveDestinationFilter();
    assert.equal(
      values.get(DESTINATION_FILTER_STORAGE_KEY),
      JSON.stringify(['bangkok', 'koh-samui', 'tokyo'])
    );
  } finally {
    if (previousStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', previousStorageDescriptor);
    } else {
      delete globalThis.localStorage;
    }
    state.selectedDestinations = new Set();
    state.pendingDestinationFit = false;
  }
});

for (const [countryCode, destinationKey, translations] of [
  ['TH', 'nakhon-pathom', [['zh', '泰國', '佛統府'], ['en', 'Thailand', 'Nakhon Pathom']]],
  ['JP', 'tokyo', [['zh', '日本', '東京'], ['en', 'Japan', 'Tokyo']]],
  ['AE', 'dubai', [['zh', '阿拉伯聯合大公國', '杜拜'], ['en', 'United Arab Emirates', 'Dubai']]],
  ['KR', 'seoul', [['zh', '韓國', '首爾'], ['en', 'South Korea', 'Seoul']]],
]) test(`${destinationKey} appears under its country in both languages only after a location is published`, () => {
  const groups = { innerHTML: '', querySelectorAll: () => [] };
  const elements = new Map([
    ['dest-filter-label', { textContent: '' }],
    ['dest-filter-groups', groups],
    ['dest-filter-all', { checked: false }],
  ]);
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const previousLanguage = lang;
  const previousData = state.data;
  const previousSelection = state.selectedDestinations;
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { getElementById: id => elements.get(id) ?? null },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { setItem() {} },
  });
  state.data = [{ status: 'Paused', countryCode, destinationKey }];
  state.selectedDestinations = new Set();

  try {
    renderDestinationFilter();
    assert.doesNotMatch(groups.innerHTML, new RegExp(`data-country-code="${countryCode}"`));
    state.data[0].status = 'Published';
    for (const [language, country, destination] of translations) {
      setLang(language);
      renderDestinationFilter();
      assert.match(groups.innerHTML, new RegExp(`data-country-code="${countryCode}"`));
      assert.match(groups.innerHTML, new RegExp(`value="${destinationKey}"`));
      assert.ok(groups.innerHTML.includes(`<span>${country}</span>`));
      assert.ok(groups.innerHTML.includes(`<span>${destination}</span>`));
    }
    toggleCountryDestinations(countryCode, new Set([destinationKey]));
    assert.deepEqual([...state.selectedDestinations], [destinationKey]);
    assert.equal(countrySelectionState(countryCode, new Set([destinationKey])).checked, true);
    toggleCountryDestinations(countryCode, new Set([destinationKey]));
    assert.equal(state.selectedDestinations.size, 0);
  } finally {
    setLang(previousLanguage);
    for (const [key, descriptor] of [
      ['document', previousDocument], ['localStorage', previousStorage],
    ]) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    state.data = previousData;
    state.selectedDestinations = previousSelection;
  }
});

test('country checkbox selects all children, reports partial state, and toggles off', () => {
  const available = new Set(['bangkok', 'khon-kaen', 'ho-chi-minh-city']);
  state.selectedDestinations = new Set(['bangkok']);

  try {
    assert.deepEqual(countrySelectionState('TH', available), {
      checked: false,
      indeterminate: true,
    });

    toggleCountryDestinations('TH', available);
    assert.deepEqual(
      [...state.selectedDestinations].sort(),
      ['bangkok', 'khon-kaen']
    );
    assert.deepEqual(countrySelectionState('TH', available), {
      checked: true,
      indeterminate: false,
    });

    state.selectedDestinations.add('ho-chi-minh-city');
    assert.deepEqual(countrySelectionState('VN', available), {
      checked: true,
      indeterminate: false,
    });

    toggleCountryDestinations('TH', available);
    assert.deepEqual([...state.selectedDestinations], ['ho-chi-minh-city']);
  } finally {
    state.selectedDestinations = new Set();
  }
});

test('loaded public data removes unavailable saved destinations and persists the repair', () => {
  const values = new Map();
  const previousStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });
  state.data = [
    { status: 'Published', destinationKey: 'bangkok' },
    { status: 'Paused', destinationKey: 'koh-samui' },
  ];
  state.selectedDestinations = new Set(['bangkok', 'koh-samui']);
  state.pendingDestinationFit = true;

  try {
    assert.equal(reconcileDestinationFilter(), true);
    assert.deepEqual([...state.selectedDestinations], ['bangkok']);
    assert.equal(
      values.get(DESTINATION_FILTER_STORAGE_KEY),
      JSON.stringify(['bangkok'])
    );
    assert.equal(state.pendingDestinationFit, true);
  } finally {
    if (previousStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', previousStorageDescriptor);
    } else {
      delete globalThis.localStorage;
    }
    state.data = [];
    state.selectedDestinations = new Set();
    state.pendingDestinationFit = false;
  }
});

test('empty public data preserves saved destinations after a loading failure', () => {
  state.data = [];
  state.selectedDestinations = new Set(['koh-samui']);
  state.pendingDestinationFit = true;

  try {
    assert.equal(reconcileDestinationFilter(), false);
    assert.deepEqual([...state.selectedDestinations], ['koh-samui']);
    assert.equal(state.pendingDestinationFit, true);
  } finally {
    state.selectedDestinations = new Set();
    state.pendingDestinationFit = false;
  }
});

test('Escape closes an open destination menu without also dismissing a surrounding dialog', () => {
  const saved = ['document', 'window', 'localStorage']
    .map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  const node = (extra = {}) => Object.assign(new EventTarget(), {
    hidden: false, textContent: '', innerHTML: '', checked: false, style: {},
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, value); },
    getAttribute(name) { return this.attributes.get(name); },
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ bottom: 700 }),
    focus() {},
    ...extra,
  });
  const menu = node({ hidden: true });
  const button = node();
  const elements = new Map([
    ['dest-filter-btn', button], ['dest-filter-menu', menu], ['dest-filter-groups', node()],
    ['dest-filter-all', node()], ['dest-filter-clear', node()], ['dest-filter-label', node()],
    ['panel', node()],
  ]);
  const documentRoot = Object.assign(new EventTarget(), { getElementById: id => elements.get(id) ?? null });
  for (const [key, value] of [
    ['document', documentRoot],
    ['window', new EventTarget()],
    ['localStorage', { getItem: () => null, setItem() {} }],
  ]) Object.defineProperty(globalThis, key, { configurable: true, value });

  try {
    initDestinationFilter(() => {});
    button.dispatchEvent(new Event('click'));
    assert.equal(menu.hidden, false);

    const escape = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    documentRoot.dispatchEvent(escape);
    assert.equal(menu.hidden, true);
    assert.equal(escape.defaultPrevented, true, 'dialog close request must be suppressed');

    const secondEscape = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    documentRoot.dispatchEvent(secondEscape);
    assert.equal(secondEscape.defaultPrevented, false, 'closed menu lets Escape reach the dialog');
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    state.selectedDestinations = new Set();
    state.pendingDestinationFit = false;
  }
});

test('openDestinationFilter expands the destination list for the destination chip', async () => {
  const { openDestinationFilter, closeDestinationFilter } = await import('../src/features/destination-filter.js');
  const previousDocument = globalThis.document;
  const attributes = new Map();
  const button = {
    setAttribute: (name, value) => attributes.set(name, value),
    getBoundingClientRect: () => ({ bottom: 100 }),
  };
  const menu = { hidden: true, style: {} };
  globalThis.document = {
    getElementById: id => ({ 'dest-filter-btn': button, 'dest-filter-menu': menu,
      panel: { getBoundingClientRect: () => ({ bottom: 700 }) } })[id] ?? null,
  };
  try {
    openDestinationFilter();
    assert.equal(menu.hidden, false);
    assert.equal(attributes.get('aria-expanded'), 'true');
    closeDestinationFilter();
    assert.equal(menu.hidden, true);
    assert.equal(attributes.get('aria-expanded'), 'false');
  } finally {
    globalThis.document = previousDocument;
  }
});
