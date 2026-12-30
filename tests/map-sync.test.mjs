import assert from 'node:assert/strict';
import test from 'node:test';

import { applyFiltersAndSyncMap } from '../src/app/app-coordinator.js';
import { buildMarkers, syncVisibleMarkers } from '../src/map/map.js';
import { refreshPlaceDetail } from '../src/ui/place-detail.js';
import { state } from '../src/core/state.js';

function makeLocation() {
  return {
    id: 'active-location',
    nameEn: 'Active Location',
    nameZh: '目前地點',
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
  };
}

function resetMapState() {
  state.activeIdx = -1;
  state.data = [];
  state.visIdx = [];
  state.provider = null;
  state.map = null;
  state.markers = [];
  state.markerClusterer = null;
  state.pendingDestinationFit = false;
}

test('syncVisibleMarkers is a no-op before map initialization', () => {
  resetMapState();
  state.visIdx = [0];
  state.markers = [{
    setVisibility() {
      throw new Error('marker visibility should not change without a map');
    },
  }];

  assert.doesNotThrow(() => syncVisibleMarkers());
  resetMapState();
});

test('a tapped cluster splits as the zoom starts instead of after the map settles', async t => {
  const previous = { document: globalThis.document, google: globalThis.google };
  t.after(() => { Object.assign(globalThis, previous); resetMapState(); });
  resetMapState();
  const listeners = { zoom_changed: new Set(), idle: new Set() };
  const listen = (_map, name, run) => {
    listeners[name].add(run);
    return { remove: () => listeners[name].delete(run) };
  };
  const fire = name => [...listeners[name]].forEach(run => run());
  const fits = [];
  const map = { addListener: (name, run) => listen(map, name, run), fitBounds: bounds => fits.push(bounds) };
  globalThis.document = { createElement: () => ({ style: {}, classList: { add() {} } }) };
  globalThis.google = { maps: {
    marker: { AdvancedMarkerElement: class { addListener() {} } },
    event: { addListenerOnce: (target, name, run) => {
      const listener = listen(target, name, () => { listener.remove(); run(); });
      return listener;
    } },
  } };
  let renders = 0;
  let options;
  class Clusterer { constructor(given) { options = given; } render() { renders += 1; } }
  Object.assign(state, { map, provider: 'google', data: [makeLocation()], visIdx: [0] });
  await buildMarkers({ markerClustererCtor: Clusterer });

  options.onClusterClick({}, { bounds: 'cluster bounds' }, map);
  assert.deepEqual(fits, ['cluster bounds']);
  assert.equal(renders, 0);
  fire('zoom_changed');
  assert.equal(renders, 1, 'split while the map is still moving');

  fire('idle');
  fire('zoom_changed');
  assert.equal(renders, 1, 'later zooms are left to the clusterer');
});

/** @param {boolean} open */
function withDetailDocument(open, run) {
  const previousDocument = globalThis.document;
  const elements = {
    'place-detail': { hidden: !open },
    'place-detail-body': { innerHTML: 'stale', scrollTop: 120 },
  };
  globalThis.document = { getElementById: id => elements[id] ?? null };
  try {
    run(elements);
  } finally {
    globalThis.document = previousDocument;
    resetMapState();
  }
}

for (const provider of ['google', 'here']) {
  test(`refreshPlaceDetail re-renders the open place for ${provider} and keeps its scroll`, () => {
    withDetailDocument(true, elements => {
      resetMapState();
      state.activeIdx = 0;
      state.data = [makeLocation()];
      state.provider = provider;
      assert.equal(refreshPlaceDetail(), true);
      assert.match(elements['place-detail-body'].innerHTML, /目前地點/);
      assert.equal(elements['place-detail-body'].scrollTop, 120);
    });
  });
}

test('refreshPlaceDetail reports when no place is open', () => {
  withDetailDocument(false, elements => {
    state.activeIdx = 0;
    state.data = [makeLocation()];
    assert.equal(refreshPlaceDetail(), false);
    assert.equal(elements['place-detail-body'].innerHTML, 'stale');
  });
  withDetailDocument(true, () => {
    state.activeIdx = -1;
    assert.equal(refreshPlaceDetail(), false);
  });
});

test('coordinated fit delegates pending-map behavior to map.js', () => {
  const previousDocument = globalThis.document;
  const elements = {
    search: { value: '' },
    'cat-filter': { value: '' },
    'label-filter': { value: '' },
    'loc-list': { innerHTML: '' },
    'result-info': { textContent: '' },
  };
  globalThis.document = {
    getElementById: id => elements[id] ?? null,
  };
  resetMapState();
  state.isLoading = false;

  try {
    applyFiltersAndSyncMap({ fitMap: true });
    assert.equal(state.pendingDestinationFit, true);
  } finally {
    globalThis.document = previousDocument;
    state.isLoading = true;
    resetMapState();
  }
});
