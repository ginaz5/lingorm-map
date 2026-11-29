import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initPlaceHistory,
  recordPlaceSelection,
  replacePlaceWithResults,
  backToResults,
  replaceFavoritesUrl,
} from '../src/services/place-history.js';

// Native-like history entries keep independent structured states and URLs.
// Traversal dispatches popstate; push/replace never do.
function makeBrowser(path = '/map?lang=en#notes', initialState = { otherFeature: 'retained' }, { deferTraversal = false } = {}) {
  const entries = [{ url: new URL(path, 'https://example.test'), state: structuredClone(initialState) }];
  let index = 0;
  const listeners = new Set();
  const calls = [];
  const pendingTraversals = [];
  const view = {
    get location() { return entries[index].url; },
    history: {
      get state() { return entries[index].state; },
      replaceState(state, _title, url) {
        calls.push(['replace', String(url)]);
        entries[index] = { state: structuredClone(state), url: new URL(url, entries[index].url) };
      },
      pushState(state, _title, url) {
        calls.push(['push', String(url)]);
        const next = { state: structuredClone(state), url: new URL(url, entries[index].url) };
        entries.splice(index + 1, Infinity, next);
        index += 1;
      },
      go(delta) {
        calls.push(['go', delta]);
        const traverse = () => {
          const next = index + delta;
          if (next < 0 || next >= entries.length || next === index) return;
          index = next;
          for (const listener of listeners) listener(new Event('popstate'));
        };
        if (deferTraversal) pendingTraversals.push(traverse);
        else traverse();
      },
      back() { this.go(-1); },
      forward() { this.go(1); },
    },
    addEventListener(type, listener) { if (type === 'popstate') listeners.add(listener); },
    removeEventListener(type, listener) { if (type === 'popstate') listeners.delete(listener); },
  };
  return { view, entries, calls, pendingTraversals, get index() { return index; } };
}

function setup(browser = makeBrowser(), favorites = new Set(['saved'])) {
  const rendered = [];
  const invalid = [];
  const navigation = initPlaceHistory({
    view: browser.view,
    resolvePlace: slug => ['place-a', 'place-b'].includes(slug),
    getFavorites: () => favorites,
    onPlace: (slug, source) => {
      rendered.push(['place', slug, source]);
      // Mirror activateCard's route hook. Replay must suppress a second push.
      recordPlaceSelection(slug);
    },
    onResults: () => {
      rendered.push(['results']);
      // Mirror clearActiveLocation's route hook.
      replacePlaceWithResults();
    },
    onInvalidPlace: slug => invalid.push(slug),
  });
  return { ...browser, browser, navigation, rendered, invalid, favorites };
}

test('a direct place link keeps its URL and gets one local list entry for Back', t => {
  const h = setup(makeBrowser('/map?lang=en&place=place-a#notes'));
  t.after(() => h.navigation.dispose());
  assert.equal(h.entries.length, 2);
  assert.equal(h.view.location.search, '?lang=en&favs=saved&place=place-a');
  assert.equal(h.view.location.hash, '#notes');
  assert.equal(h.view.history.state.otherFeature, 'retained');
  assert.deepEqual(h.rendered, [['place', 'place-a', 'initial']]);

  h.view.history.back();
  assert.equal(h.view.location.search, '?lang=en&favs=saved');
  assert.deepEqual(h.rendered.at(-1), ['results']);
  h.view.history.forward();
  assert.equal(new URLSearchParams(h.view.location.search).get('place'), 'place-a');
  assert.deepEqual(h.rendered.at(-1), ['place', 'place-a', 'history']);
  assert.equal(h.entries.length, 2, 'render callbacks never record another route');
});

test('a list starts without opening it and repeated selection does not add entries', t => {
  const h = setup();
  t.after(() => h.navigation.dispose());
  assert.deepEqual(h.rendered, [], 'initial peek/focus remains untouched');
  assert.equal(recordPlaceSelection('place-a'), true);
  assert.equal(recordPlaceSelection('place-a'), false);
  assert.equal(recordPlaceSelection('place-b'), true);
  assert.equal(h.entries.length, 3);
  assert.equal(h.view.history.state.lingormPlace.depth, 2);
  h.view.history.back();
  assert.deepEqual(h.rendered.at(-1), ['place', 'place-a', 'history']);
  h.view.history.back();
  assert.deepEqual(h.rendered.at(-1), ['results']);
  h.view.history.forward();
  assert.deepEqual(h.rendered.at(-1), ['place', 'place-a', 'history']);
  assert.equal(h.entries.length, 3);
});

test('reloading an owned place route does not insert another baseline', t => {
  const browser = makeBrowser('/map?place=place-a');
  const first = setup(browser);
  first.navigation.dispose();
  const length = browser.entries.length;
  const h = setup(browser);
  t.after(() => h.navigation.dispose());
  assert.equal(h.entries.length, length);
  assert.deepEqual(h.rendered, [['place', 'place-a', 'initial']]);
  assert.equal(backToResults(), true);
  assert.deepEqual(h.rendered.at(-1), ['results']);
  assert.equal(new URLSearchParams(h.view.location.search).has('place'), false);
});

test('Back to results traverses the owned place chain and Forward still works', t => {
  const h = setup();
  t.after(() => h.navigation.dispose());
  recordPlaceSelection('place-a');
  recordPlaceSelection('place-b');
  assert.equal(backToResults(), true);
  assert.deepEqual(h.calls.find(call => call[0] === 'go'), ['go', -2]);
  assert.deepEqual(h.rendered.at(-1), ['results']);
  h.view.history.forward();
  assert.deepEqual(h.rendered.at(-1), ['place', 'place-a', 'history']);
});

test('favorites saved on a place survive traversal across older URL values', t => {
  const h = setup();
  t.after(() => h.navigation.dispose());
  recordPlaceSelection('place-a');
  recordPlaceSelection('place-b');
  h.favorites.add('new-favorite');
  const routeState = structuredClone(h.view.history.state);
  replaceFavoritesUrl(h.favorites, h.view);
  assert.deepEqual(h.view.history.state, routeState, 'favorite writes retain route metadata');
  h.view.history.back();
  assert.equal(new URLSearchParams(h.view.location.search).get('favs'), 'saved,new-favorite');
  assert.deepEqual([...h.favorites], ['saved', 'new-favorite']);
  assert.equal(new URLSearchParams(h.view.location.search).get('place'), 'place-a');
  h.view.history.back();
  assert.equal(new URLSearchParams(h.view.location.search).get('favs'), 'saved,new-favorite');
  assert.equal(h.view.location.hash, '#notes');
  h.view.history.forward();
  assert.equal(new URLSearchParams(h.view.location.search).get('favs'), 'saved,new-favorite');
});

test('repeated Back while native traversal is pending cannot overshoot the local list', t => {
  const browser = makeBrowser('/map', {}, { deferTraversal: true });
  const h = setup(browser);
  t.after(() => h.navigation.dispose());
  recordPlaceSelection('place-a');
  recordPlaceSelection('place-b');
  assert.equal(backToResults(), true);
  assert.equal(backToResults(), true, 'a repeated return is still handled');
  assert.equal(recordPlaceSelection('place-a'), false, 'wait for the queued traversal before another route');
  assert.equal(browser.pendingTraversals.length, 1);
  assert.equal(h.calls.filter(call => call[0] === 'go').length, 1);
  browser.pendingTraversals.shift()();
  assert.equal(browser.index, 0);
  assert.deepEqual(h.rendered.at(-1), ['results']);
  assert.equal(recordPlaceSelection('place-a'), true, 'normal navigation resumes after popstate');
});

test('invalid/unpublished initial links replace once without a duplicate list entry', t => {
  const h = setup(makeBrowser('/map?place=not-public&favs=old&lang=en#notes'));
  t.after(() => h.navigation.dispose());
  assert.equal(h.entries.length, 1);
  assert.deepEqual(h.invalid, ['not-public']);
  assert.deepEqual(h.rendered, [['results']]);
  assert.equal(h.view.location.search, '?favs=saved&lang=en');
  assert.equal(h.view.location.hash, '#notes');
  assert.equal(recordPlaceSelection('not-public'), false);
});

test('an invalid place reached by Forward resolves to results without a history loop', t => {
  const browser = makeBrowser();
  let isPublic = true;
  const rendered = [];
  const h = initPlaceHistory({
    view: browser.view,
    resolvePlace: () => isPublic,
    getFavorites: () => [],
    onPlace: slug => rendered.push(slug),
    onResults: () => rendered.push('results'),
  });
  t.after(() => h.dispose());
  recordPlaceSelection('place-a');
  browser.view.history.back();
  isPublic = false;
  browser.view.history.forward();
  assert.deepEqual(rendered, ['results', 'results']);
  assert.equal(new URLSearchParams(browser.view.location.search).has('place'), false);
  assert.equal(browser.entries.length, 2);
});

test('filter/home invalidation replaces only the current entry without traversing', t => {
  const h = setup();
  t.after(() => h.navigation.dispose());
  recordPlaceSelection('place-a');
  h.calls.length = 0;
  assert.equal(replacePlaceWithResults(), true);
  assert.equal(h.entries.length, 2);
  assert.equal(h.view.history.state.lingormPlace.depth, 0);
  assert.equal(new URLSearchParams(h.view.location.search).has('place'), false);
  assert.equal(h.calls.some(call => call[0] === 'go'), false);
  assert.equal(backToResults(), false);
});

test('favorite URL updates retain place, hash, other query fields and unrelated state', () => {
  const browser = makeBrowser('/map?place=place-a&favs=old&lang=en#notes', { custom: { keep: true } });
  replaceFavoritesUrl(['next'], browser.view);
  assert.equal(browser.view.location.search, '?place=place-a&favs=next&lang=en');
  assert.equal(browser.view.location.hash, '#notes');
  assert.deepEqual(browser.view.history.state, { custom: { keep: true } });
  replaceFavoritesUrl([], browser.view);
  assert.equal(browser.view.location.search, '?place=place-a&lang=en');
  assert.equal(browser.view.location.hash, '#notes');
});

test('disposed/uninitialized bridges are safe and popstate listeners are removed', () => {
  const h = setup();
  recordPlaceSelection('place-a');
  h.navigation.dispose();
  assert.equal(recordPlaceSelection('place-b'), false);
  assert.equal(replacePlaceWithResults(), false);
  assert.equal(backToResults(), false);
  h.view.history.back();
  assert.deepEqual(h.rendered, []);
});
