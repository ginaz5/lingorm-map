import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { state } from '../src/core/state.js';
import { favoritesForUrl } from '../src/features/favorites.js';
import { loadLocations } from '../src/features/forms.js';
import { isPublicLocation } from '../src/ui/render.js';
import {
  initPlaceHistory,
  recordPlaceSelection,
  replacePlaceWithResults,
} from '../src/services/place-history.js';

const header = 'Location Name,Thai / Alt Name,Category,Notes,Source URL,Verification Status,Slug,Lat,Lng,Country Code,Destination Key,Type';
const snapshot = `${header}\nThe Siam Hotel,,Hotel,,,Published,the-siam-hotel,13.7608,100.5089,TH,bangkok,LingOrm`;

// Run the actual loader and URL service through main's boot callback without
// starting map SDKs, application timers, or unrelated DOM event listeners.
async function setup(t, slug = 'the-siam-hotel') {
  const originalState = { ...state };
  const hadJitterFlag = Object.hasOwn(state, 'jitterApplied');
  const globals = new Map(['window', 'document', 'fetch'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let navigation;
  t.after(() => {
    navigation?.dispose();
    Object.assign(state, originalState);
    if (!hadJitterFlag) delete state.jitterApplied;
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  t.mock.method(console, 'warn', () => {});
  Object.assign(state, {
    data: [], isLoading: true, locationsLoaded: false, jitterApplied: false,
    visIdx: [], favorites: new Set(['saved']),
  });
  const initialUrl = `https://example.test/?place=${slug}&other=kept#notes`;
  let url = new URL(initialUrl);
  const writes = [];
  const history = {
    state: { otherFeature: 'retained' },
    replaceState(next, _title, address) {
      this.state = structuredClone(next);
      url = new URL(address, url);
      writes.push('replace');
    },
    pushState(next, _title, address) {
      this.state = structuredClone(next);
      url = new URL(address, url);
      writes.push('push');
    },
  };
  globalThis.window = {
    get location() { return url; }, history,
    addEventListener() {}, removeEventListener() {},
  };
  let removedBars = 0;
  globalThis.document = {
    createElement: () => ({ remove() { removedBars += 1; } }),
    body: { appendChild() {} },
  };
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const body = main.match(/function initPlaceNavigation\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(body);
  const opens = [], notices = [];
  let results = 0;
  const start = Function('state', 'initPlaceHistory', 'isPublicLocation', 'activateCard', 'showSnackbar', 't',
    'clearActiveLocation', 'favoritesForUrl', 'isExchangeLocation', `let placeNavigationInitialized = false; ${body}; return initPlaceNavigation;`)(
    state, options => { navigation = initPlaceHistory(options); }, isPublicLocation,
    index => {
      opens.push(state.data[index].id);
      recordPlaceSelection(state.data[index].id);
    }, message => notices.push(message), key => key,
    () => { results += 1; replacePlaceWithResults(); }, favoritesForUrl, () => false,
  );
  const jitterSource = main.match(/function applyCoordinateJitter\(\) \{[\s\S]*?\n\}/)?.[0];
  const rebuildSource = main.match(/function rebuild\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(jitterSource);
  assert.ok(rebuildSource);
  const markerCoordinates = [];
  const realRebuild = Function('state', 'buildCatFilter', 'buildTypeFilter', 'reconcileDestinationFilter',
    'renderDestinationFilter', 'applyFilters', 'setSheetSnap', 'buildMarkers', 'fitMapToVisibleLocations',
    'initPlaceNavigation', 'offerSharedFavorites', 'showListFromTop', 'pendingGuidePick', `${jitterSource}; ${rebuildSource}; return rebuild;`)(
    state, () => {}, () => {}, () => {}, () => {},
    () => { state.visIdx = state.data.map((_row, index) => index); }, () => {},
    () => { markerCoordinates.push(state.data.map(row => [row.lat, row.lng])); }, () => {}, start, () => false, () => {}, null,
  );
  let rebuilds = 0;
  const rebuild = () => {
    rebuilds += 1;
    realRebuild();
  };
  return {
    initialUrl, writes, opens, notices, rebuild, markerCoordinates,
    get url() { return url; },
    get results() { return results; },
    get rebuilds() { return rebuilds; },
    get removedBars() { return removedBars; },
  };
}

test('retry runs coordinate jitter before building markers and later rebuilds keep coordinates stable', async t => {
  const h = await setup(t);
  state.map = {};
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  await loadLocations(h.rebuild);
  assert.equal(state.jitterApplied, false, 'an empty failed load must not consume the jitter pass');

  const duplicateSnapshot = `${snapshot}\nNearby Hotel,,Hotel,,,Published,nearby-hotel,13.7608,100.5089,TH,bangkok,LingOrm\nOther Hotel,,Hotel,,,Published,other-hotel,13.75,100.50,TH,bangkok,LingOrm`;
  globalThis.fetch = async () => ({ ok: true, text: async () => duplicateSnapshot });
  await loadLocations(h.rebuild);

  assert.equal(state.jitterApplied, true);
  const coordinates = state.data.map(row => [row.lat, row.lng]);
  assert.notDeepEqual(coordinates[0], coordinates[1], 'co-located markers must be separated after retry');
  for (const coordinate of coordinates.slice(0, 2)) {
    assert.notDeepEqual(coordinate, ['13.7608', '100.5089']);
  }
  assert.deepEqual(coordinates[2], ['13.75', '100.50'], 'unique coordinates must stay unchanged');
  assert.deepEqual(h.markerCoordinates.at(-1), coordinates, 'markers must receive the adjusted coordinates');
  h.rebuild();
  assert.deepEqual(state.data.map(row => [row.lat, row.lng]), coordinates, 'jitter must only run once');
  assert.deepEqual(h.markerCoordinates.at(-1), coordinates);
  assert.deepEqual(h.opens, ['the-siam-hotel'], 'the shared place still opens once after retry');
});

for (const [label, fetchFailure] of [
  ['HTTP failure', async () => ({ ok: false, status: 503 })],
  ['rejected network request', async () => { throw new TypeError('Failed to fetch'); }],
]) {
  test(`${label} preserves the shared place until a successful retry`, async t => {
    const h = await setup(t);
    globalThis.fetch = fetchFailure;
    await loadLocations(h.rebuild);

    assert.equal(state.isLoading, false, 'the attempt still completes the loading UI');
    assert.equal(state.locationsLoaded, false);
    assert.equal(state.locationLoadFailed, true);
    assert.equal(h.rebuilds, 1);
    assert.equal(h.removedBars, 1);
    assert.equal(h.url.href, h.initialUrl);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.notices, []);
    assert.deepEqual(h.opens, []);

    globalThis.fetch = async () => ({ ok: true, text: async () => snapshot });
    await loadLocations(h.rebuild);

    assert.equal(state.locationsLoaded, true);
    assert.equal(state.locationLoadFailed, false);
    assert.equal(h.rebuilds, 2);
    assert.equal(h.removedBars, 2);
    assert.equal(h.url.searchParams.get('place'), 'the-siam-hotel');
    assert.deepEqual(h.opens, ['the-siam-hotel']);
    assert.deepEqual(h.notices, []);
    assert.equal(h.writes.filter(write => write === 'push').length, 1);
    h.rebuild();
    assert.deepEqual(h.opens, ['the-siam-hotel'], 'navigation initializes only once after success');
  });
}

for (const [label, unusable] of [
  ['empty response', ''],
  ['header-only response', header],
  ['unrecognized CSV headers', 'foo,bar\n1,2'],
  ['snapshot with no location rows', `${header}\nSource,,Source note,,,,,,,,,`],
]) {
  test(`${label} does not validate or consume the shared-place URL`, async t => {
    const h = await setup(t);
    globalThis.fetch = async () => ({ ok: true, text: async () => unusable });
    await loadLocations(h.rebuild);

    assert.equal(state.isLoading, false);
    assert.equal(state.locationsLoaded, false);
    assert.deepEqual(state.data, []);
    assert.equal(h.rebuilds, 1);
    assert.equal(h.url.href, h.initialUrl);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.notices, []);
  });
}

test('a genuinely missing place is removed after a successful snapshot load', async t => {
  const h = await setup(t, 'missing');
  globalThis.fetch = async () => ({ ok: true, text: async () => snapshot });
  await loadLocations(h.rebuild);

  assert.equal(state.locationsLoaded, true);
  assert.equal(state.data[0].id, 'the-siam-hotel');
  assert.equal(h.url.searchParams.has('place'), false);
  assert.equal(h.url.searchParams.get('other'), 'kept');
  assert.equal(h.url.hash, '#notes');
  assert.deepEqual(h.notices, ['place_not_found']);
  assert.deepEqual(h.opens, []);
  assert.equal(h.results, 1);
});
