import assert from 'node:assert/strict';
import test from 'node:test';

import { state } from '../src/core/state.js';
import { setLang } from '../src/core/i18n.js';
import {
  acceptSharedFavorites,
  dismissSharedFavorites,
  favoritesForUrl,
  loadFavorites,
  resolveSharedFavorites,
  saveFavorites,
  toggleFavorite,
  toggleFavoriteWithNotice,
} from '../src/features/favorites.js';
import { applyFiltersAndSyncMap } from '../src/app/app-coordinator.js';

function installBrowserState({ search = '', pathname = '/map', hash = '', historyState = null, stored = null } = {}) {
  const storage = new Map();
  if (stored !== null) storage.set('favorites', stored);
  const replacedUrls = [];
  const replacedStates = [];

  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  globalThis.window = {
    location: { search, pathname, hash },
    history: {
      state: historyState,
      replaceState: (nextState, _title, url) => {
        replacedUrls.push(url);
        replacedStates.push(nextState);
      },
    },
  };

  return { storage, replacedUrls, replacedStates };
}

function cleanupBrowserState() {
  delete globalThis.localStorage;
  delete globalThis.window;
  delete globalThis.document;
  state.favorites = new Set();
  state.sharedFavorites = null;
  state.favFilterOn = false;
  state.data = [];
  state.visIdx = [];
  state.isLoading = true;
  state.map = null;
  state.provider = null;
  state.markers = [];
}

/** Two public places and one that was unpublished after the link was shared. */
function publishSharedPlaces() {
  state.data = [
    { id: 'the-siam-hotel', status: 'Published' },
    { id: 'dear-december-cafe', status: 'Published' },
    { id: 'closed-cafe', status: 'Paused' },
  ];
}

test('opening a shared favorites link never replaces the stored favorites', () => {
  const stored = JSON.stringify(['old-favorite', 'the-siam-hotel']);
  const { storage, replacedUrls } = installBrowserState({
    search: '?favs=the-siam-hotel,dear-december-cafe,closed-cafe,unknown',
    stored,
  });

  try {
    loadFavorites();
    assert.deepEqual([...state.favorites], ['old-favorite', 'the-siam-hotel']);
    assert.equal(storage.get('favorites'), stored);
    assert.deepEqual(replacedUrls, [], 'the link stays in the address until the user decides');

    publishSharedPlaces();
    assert.equal(resolveSharedFavorites(), true);
    assert.deepEqual([...state.sharedFavorites], ['the-siam-hotel', 'dear-december-cafe'],
      'only public places are offered');

    // A heart tapped before deciding is saved, and a reload still offers the list.
    globalThis.document = { querySelectorAll: () => [] };
    toggleFavorite('own-pick');
    assert.equal(storage.get('favorites'), JSON.stringify(['old-favorite', 'the-siam-hotel', 'own-pick']));
    assert.equal(replacedUrls.at(-1), '?favs=the-siam-hotel%2Cdear-december-cafe');
    assert.equal(favoritesForUrl(), state.sharedFavorites);

    assert.equal(acceptSharedFavorites(), 1, 'an already saved place is not counted twice');
    const merged = ['old-favorite', 'the-siam-hotel', 'own-pick', 'dear-december-cafe'];
    assert.deepEqual([...state.favorites], merged);
    assert.equal(storage.get('favorites'), JSON.stringify(merged));
    assert.equal(state.sharedFavorites, null);
    assert.equal(favoritesForUrl(), state.favorites);
  } finally {
    cleanupBrowserState();
  }
});

test('skipping a shared favorites link restores the address without saving anything', () => {
  const stored = JSON.stringify(['old-favorite']);
  const { storage, replacedUrls } = installBrowserState({ search: '?favs=the-siam-hotel', stored });

  try {
    loadFavorites();
    publishSharedPlaces();
    assert.equal(resolveSharedFavorites(), true);
    dismissSharedFavorites();

    assert.equal(state.sharedFavorites, null);
    assert.deepEqual([...state.favorites], ['old-favorite']);
    assert.equal(storage.get('favorites'), stored);
    assert.deepEqual(replacedUrls, ['?favs=old-favorite']);
  } finally {
    cleanupBrowserState();
  }
});

test('a link with nothing new needs no decision', () => {
  // The address bar mirrors favorites, so an ordinary reload looks like this.
  const own = installBrowserState({
    search: '?favs=the-siam-hotel', stored: JSON.stringify(['the-siam-hotel', 'old-favorite']),
  });
  try {
    loadFavorites();
    assert.equal(state.sharedFavorites, null);
    assert.deepEqual(own.replacedUrls, ['?favs=the-siam-hotel%2Cold-favorite']);
    assert.equal(resolveSharedFavorites(), false);

    // Every shared place has been unpublished or never existed.
    const gone = installBrowserState({ search: '?favs=closed-cafe,unknown' });
    loadFavorites();
    assert.notEqual(state.sharedFavorites, null, 'unknown until locations load');
    publishSharedPlaces();
    assert.equal(resolveSharedFavorites(), false);
    assert.equal(state.sharedFavorites, null);
    assert.equal(gone.storage.has('favorites'), false);
    assert.deepEqual(gone.replacedUrls, ['/map']);
  } finally {
    cleanupBrowserState();
  }
});

test('loadFavorites restores localStorage and tolerates corrupt values', () => {
  const valid = installBrowserState({ stored: JSON.stringify(['the-siam-hotel']) });

  try {
    loadFavorites();
    assert.deepEqual([...state.favorites], ['the-siam-hotel']);
    assert.deepEqual(valid.replacedUrls, ['?favs=the-siam-hotel']);

    valid.storage.set('favorites', '{broken json');
    state.favorites = new Set(['stale']);
    loadFavorites();
    assert.deepEqual([...state.favorites], []);
  } finally {
    cleanupBrowserState();
  }
});

test('saveFavorites removes an empty favorites query while retaining other params', () => {
  const { storage, replacedUrls } = installBrowserState({
    search: '?favs=old&lang=en',
    pathname: '/map',
  });

  try {
    state.favorites = new Set();
    saveFavorites();

    assert.equal(storage.get('favorites'), '[]');
    assert.deepEqual(replacedUrls, ['?lang=en']);
  } finally {
    cleanupBrowserState();
  }
});

test('saveFavorites keeps an active place, hash and navigation state', () => {
  const historyState = { lingormPlace: { version: 1, place: 'place-a', depth: 1 }, other: 'keep' };
  const { replacedUrls, replacedStates } = installBrowserState({
    search: '?place=place-a&favs=old&lang=en', hash: '#notes', historyState,
  });
  try {
    state.favorites = new Set(['new-favorite']);
    saveFavorites();
    assert.deepEqual(replacedUrls, ['?place=place-a&favs=new-favorite&lang=en#notes']);
    assert.equal(replacedStates[0], historyState);
  } finally {
    cleanupBrowserState();
  }
});

test('coordinated filters show only favorites in both list and map', () => {
  const elements = {
    search: { value: '' },
    'cat-filter': { value: '' },
    'label-filter': { value: '' },
    'loc-list': { innerHTML: '' },
    'result-info': { textContent: '' },
  };
  globalThis.document = { getElementById: id => elements[id] };

  try {
    state.isLoading = false;
    state.favFilterOn = true;
    state.favorites = new Set(['favorite-cafe']);
    state.data = [
      {
        id: 'favorite-cafe', nameEn: 'Favorite Cafe', nameZh: 'Favorite Cafe', alt: '',
        notesEn: '', notesZh: '', catEn: 'Cafe', catZh: '咖啡廳', icon: '☕',
        status: 'Published', lat: '13.7', lng: '100.5', src: '', sourceUrl: '', approx: '',
      },
      {
        id: 'other-cafe', nameEn: 'Other Cafe', nameZh: 'Other Cafe', alt: '',
        notesEn: '', notesZh: '', catEn: 'Cafe', catZh: '咖啡廳', icon: '☕',
        status: 'Published', lat: '13.8', lng: '100.6', src: '', sourceUrl: '', approx: '',
      },
    ];
    state.map = { id: 'map' };
    state.provider = 'google';
    state.markers = [{ map: state.map }, { map: state.map }];

    applyFiltersAndSyncMap();

    assert.deepEqual(state.visIdx, [0]);
    assert.match(elements['loc-list'].innerHTML, /Favorite Cafe/);
    assert.match(
      elements['loc-list'].innerHTML,
      /toggleFavorite\('favorite-cafe', event, 'list_card'\)/,
    );
    assert.doesNotMatch(elements['loc-list'].innerHTML, /Other Cafe/);
    assert.equal(state.markers[0].map, state.map);
    assert.equal(state.markers[1].map, null);
  } finally {
    cleanupBrowserState();
  }
});

test('toggleFavorite persists state and synchronizes every matching button', () => {
  const { storage, replacedUrls } = installBrowserState();
  const buttons = [0, 1].map(() => {
    const classes = new Set();
    const attrs = new Map();
    return {
      classes,
      attrs,
      innerHTML: '',
      classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
      setAttribute: (name, value) => attrs.set(name, value),
    };
  });
  globalThis.document = {
    querySelectorAll: selector => {
      assert.equal(selector, '[data-fav-id="the-siam-hotel"]');
      return buttons;
    },
  };

  try {
    toggleFavorite('the-siam-hotel');

    assert.equal(state.favorites.has('the-siam-hotel'), true);
    assert.equal(storage.get('favorites'), JSON.stringify(['the-siam-hotel']));
    assert.deepEqual(replacedUrls, ['?favs=the-siam-hotel']);
    for (const button of buttons) {
      assert.equal(button.classes.has('fav-active'), true);
      assert.equal(button.attrs.get('aria-pressed'), 'true');
      assert.equal(button.attrs.get('aria-label'), '移除最愛');
      assert.match(button.innerHTML, /<svg/);
    }

    setLang('en');
    toggleFavorite('the-siam-hotel');
    assert.equal(buttons[0].attrs.get('aria-label'), 'Add to favorites');
    toggleFavorite('the-siam-hotel');
    assert.equal(buttons[0].attrs.get('aria-label'), 'Remove from favorites');
  } finally {
    setLang('zh');
    cleanupBrowserState();
  }
});

test('manual favorite addition shows the storage notice only once per browser', () => {
  const { storage } = installBrowserState();
  globalThis.document = { querySelectorAll: () => [] };
  let noticeCount = 0;
  const showStorageNotice = () => { noticeCount += 1; };

  try {
    toggleFavoriteWithNotice('the-siam-hotel', undefined, showStorageNotice);
    assert.equal(noticeCount, 1);
    assert.equal(storage.get('favorites-storage-notice-seen-v1'), '1');

    toggleFavoriteWithNotice('the-siam-hotel', undefined, showStorageNotice);
    toggleFavoriteWithNotice('the-siam-hotel', undefined, showStorageNotice);

    assert.equal(noticeCount, 1);
  } finally {
    cleanupBrowserState();
  }
});

test('loading favorites from a shared URL does not consume the manual storage notice', () => {
  const { storage } = installBrowserState({
    search: '?favs=the-siam-hotel',
  });

  try {
    loadFavorites();

    assert.equal(storage.has('favorites-storage-notice-seen-v1'), false);
  } finally {
    cleanupBrowserState();
  }
});

test('pointer favorite clicks release focus while keyboard clicks retain it', () => {
  installBrowserState();
  globalThis.document = { querySelectorAll: () => [] };
  let pointerBlurCount = 0;
  let keyboardBlurCount = 0;

  try {
    toggleFavoriteWithNotice(
      'pointer-favorite',
      {
        detail: 1,
        currentTarget: { blur: () => { pointerBlurCount += 1; } },
        stopPropagation() {},
      },
      () => {},
    );
    toggleFavoriteWithNotice(
      'keyboard-favorite',
      {
        detail: 0,
        currentTarget: { blur: () => { keyboardBlurCount += 1; } },
        stopPropagation() {},
      },
      () => {},
    );

    assert.equal(pointerBlurCount, 1);
    assert.equal(keyboardBlurCount, 0);
  } finally {
    cleanupBrowserState();
  }
});
