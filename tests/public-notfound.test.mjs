import assert from 'node:assert/strict';
import test from 'node:test';

function makeLocation(status, name = status) {
  return {
    nameEn: name,
    nameZh: name,
    alt: '',
    notesEn: '',
    notesZh: '',
    catEn: 'Cafe',
    catZh: '咖啡廳',
    icon: '☕',
    status,
    lat: '13.7',
    lng: '100.5',
    src: '',
    sourceUrl: '',
    approx: '',
  };
}

test('public filters and list show only Published locations', async () => {
  const { state } = await import('../src/core/state.js');
  const { applyFilters } = await import('../src/ui/render.js');

  const elements = {
    search: { value: '' },
    'cat-filter': { value: '' },
    'label-filter': { value: '' },
    'loc-list': { innerHTML: '' },
    'result-info': { textContent: '' },
  };
  const previousDocument = globalThis.document;
  globalThis.document = {
    getElementById: (id) => elements[id],
  };

  try {
    state.isLoading = false;
    state.data = [
      makeLocation('Published', 'Visible published'),
      makeLocation('Verified', 'Hidden verified'),
      makeLocation('Needs Review', 'Hidden review'),
      makeLocation('Draft', 'Hidden draft'),
      makeLocation('Verifying', 'Hidden verifying'),
      makeLocation('Could Not Find', 'Hidden not found'),
      makeLocation('Closed', 'Hidden closed'),
      makeLocation('Paused', 'Hidden paused'),
      makeLocation('Inactive', 'Hidden inactive'),
      makeLocation('Unexpected', 'Hidden unknown'),
    ];

    applyFilters();

    assert.deepEqual(state.visIdx, [0]);
    assert.equal(elements['result-info'].textContent, '顯示 1 / 1 個地點');
    for (const hiddenName of [
      'Hidden verified',
      'Hidden review',
      'Hidden draft',
      'Hidden verifying',
      'Hidden not found',
      'Hidden closed',
      'Hidden paused',
      'Hidden inactive',
      'Hidden unknown',
    ]) {
      assert.doesNotMatch(elements['loc-list'].innerHTML, new RegExp(hiddenName));
    }
    assert.equal(state.data[5].status, 'Could Not Find');
  } finally {
    globalThis.document = previousDocument;
    state.data = [];
    state.visIdx = [];
    state.isLoading = true;
  }
});

test('map markers use the same public status allowlist', async () => {
  const { state } = await import('../src/core/state.js');
  const { buildMarkers } = await import('../src/map/map.js');

  const createdDataPoints = [];
  const previousDocument = globalThis.document;
  const previousHere = globalThis.H;
  globalThis.document = {
    createElement: () => ({ className: '', textContent: '', style: {} }),
  };
  globalThis.H = {
    map: {
      DomIcon: class {
        constructor(element) {
          this.element = element;
        }
      },
      DomMarker: class {
        constructor(position, options) {
          this.position = position;
          this.options = options;
        }

        setData() {}
        addEventListener() {}
      },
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
    state.map = { addObject() {}, removeObject() {}, addLayer() {}, removeLayer() {} };
    state.provider = 'here';
    state.markers = [];
    state.markerClusterer = null;
    state.data = [
      makeLocation('Published', 'Visible published'),
      makeLocation('Verified', 'Hidden verified'),
      makeLocation('Needs Review', 'Hidden review'),
      makeLocation('Draft', 'Hidden draft'),
      makeLocation('Verifying', 'Hidden verifying'),
      makeLocation('Could Not Find', 'Hidden not found'),
      makeLocation('Closed', 'Hidden closed'),
      makeLocation('Paused', 'Hidden paused'),
      makeLocation('Inactive', 'Hidden inactive'),
      makeLocation('Unexpected', 'Hidden unknown'),
    ];
    state.visIdx = [0];

    await buildMarkers();

    assert.equal(createdDataPoints.length, 1);
  } finally {
    globalThis.document = previousDocument;
    globalThis.H = previousHere;
    state.map = null;
    state.provider = null;
    state.markers = [];
    state.markerClusterer = null;
    state.data = [];
    state.visIdx = [];
  }
});

test('activateCard opens the place detail and centers the HERE map at place zoom', async () => {
  const { state } = await import('../src/core/state.js');
  const { activateCard } = await import('../src/ui/render.js');

  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const centers = [];
  const zooms = [];
  const activeClassOps = [];
  const cardClassOps = [];
  const markerClassOps = [];
  const detailElements = {
    panel: { dataset: {} },
    'panel-results': { hidden: false },
    'place-detail': { hidden: true },
    'place-detail-body': { innerHTML: '', scrollTop: 40 },
    'loc-list': { scrollTop: 300 },
    'card-0': { classList: { add: (name) => cardClassOps.push(['add', name]) } },
  };

  globalThis.document = {
    querySelectorAll: () => [
      { classList: { remove: (name) => activeClassOps.push(['remove', name]) } },
    ],
    getElementById: (id) => detailElements[id] ?? null,
  };
  globalThis.window = { innerWidth: 1024 };
  const previousHere = globalThis.H;
  const objects = [];
  globalThis.H = { map: {
    DomIcon: class { constructor(element) { this.element = element; } },
    DomMarker: class { constructor(position, options) { Object.assign(this, { position, options }); } },
  } };
  globalThis.document.createElement = () => ({ className: '', textContent: '', classList: { add() {} } });

  try {
    state.activeIdx = -1;
    state.provider = 'here';
    state.data = [makeLocation('Published', 'Visible published')];
    state.map = {
      getViewPort: () => ({ resize() {} }),
      setCenter: (position) => centers.push(position),
      setZoom: (zoom) => zooms.push(zoom),
      addObject: (object) => objects.push(object),
      removeObject() {},
    };
    state.markers = [{
      id: 'marker-0',
      __markerContent: {
        classList: { toggle: (name, active) => markerClassOps.push([name, active]) },
      },
    }];

    activateCard(0);

    assert.equal(state.activeIdx, 0);
    assert.deepEqual(centers, [{ lat: 13.7, lng: 100.5 }]);
    assert.deepEqual(zooms, [15]);
    assert.equal(detailElements['place-detail'].hidden, false);
    assert.equal(detailElements['panel-results'].hidden, true);
    assert.equal(detailElements.panel.dataset.view, 'place');
    assert.match(detailElements['place-detail-body'].innerHTML, /Visible published/);
    assert.equal(detailElements['place-detail-body'].scrollTop, 0);
    assert.deepEqual(activeClassOps, [['remove', 'active']]);
    assert.deepEqual(cardClassOps, [['add', 'active']]);
    assert.deepEqual(markerClassOps, [['active', true]]);
    assert.equal(objects.length, 1, 'selected-place pin added to the HERE map');
    assert.deepEqual(objects[0].position, { lat: 13.7, lng: 100.5 });
  } finally {
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
    globalThis.H = previousHere;
    state.activeIdx = -1;
    state.provider = null;
    state.data = [];
    state.map = null;
    state.markers = [];
  }
});
