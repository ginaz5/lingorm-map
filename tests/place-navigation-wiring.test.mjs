import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// Exercise the boot callback without booting remote map SDKs or the app timers.
async function navigation() {
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const body = main.match(/function initPlaceNavigation\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(body);
  const state = { isLoading: false, locationsLoaded: true, data: [{ id: 'a', status: 'Published' }, { id: 'b', status: 'Published' },
    { id: 'draft', status: 'Paused' }], visIdx: [1], favorites: new Set(['a']), sharedFavorites: null };
  const opens = [], notices = [];
  let callbacks;
  const start = Function('state', 'initPlaceHistory', 'isPublicLocation', 'activateCard', 'showSnackbar', 't',
    'clearActiveLocation', 'favoritesForUrl', 'isExchangeLocation', `let placeNavigationInitialized = false; ${body}; return initPlaceNavigation;`)(
    state, options => { callbacks = options; }, row => row.status === 'Published',
    (index, options) => opens.push({ index, options }), message => notices.push(message), key => key, () => {},
    () => state.sharedFavorites ?? state.favorites, row => row.type === 'Currency Exchange',
  );
  start();
  return { state, callbacks, opens, notices };
}

test('initial and history links outside current filters explain why the selected place is shown', async () => {
  const { callbacks, opens, notices } = await navigation();
  callbacks.onPlace('a', 'initial');
  callbacks.onPlace('a', 'history');
  assert.equal(opens.length, 2);
  assert.equal(opens[0].options.track, true);
  assert.equal(opens[1].options.track, false, 'history must not emit another open event');
  assert.deepEqual(notices, ['shared_place_outside_filters', 'shared_place_outside_filters']);
});

test('a linked exchange branch says how to list the others, since they are hidden by default', async () => {
  const { state, callbacks, opens, notices } = await navigation();
  state.data[0].type = 'Currency Exchange';
  callbacks.onPlace('a', 'initial');
  assert.equal(opens.length, 1);
  assert.deepEqual(notices, ['shared_exchange_outside_list']);
});

test('a pending shared favorites list explains itself without the outside-filters notice', async () => {
  const { state, callbacks, opens, notices } = await navigation();
  state.sharedFavorites = new Set(['b']);
  callbacks.onPlace('a', 'initial');
  assert.equal(opens.length, 1, 'the linked place still opens');
  assert.deepEqual(notices, []);
  assert.deepEqual([...callbacks.getFavorites()], ['b'], 'the address keeps the undecided list');
});

test('history resolution rejects unpublished places and does not mutate current favorites or filters', async () => {
  const { state, callbacks, opens, notices } = await navigation();
  assert.equal(callbacks.resolvePlace('draft'), false);
  callbacks.onPlace('draft', 'history');
  callbacks.onPlace('b', 'history');
  assert.equal(opens.length, 1);
  assert.equal(opens[0].index, 1);
  assert.deepEqual(notices, []);
  assert.deepEqual([...state.favorites], ['a']);
  assert.deepEqual(state.visIdx, [1]);
});
