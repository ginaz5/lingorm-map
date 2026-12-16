import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { state } from '../src/core/state.js';
import { clearActiveLocation, loadMapScript } from '../src/map/map.js';
import { activateCard } from '../src/ui/render.js';
import { cancelPendingFocus, flushPendingFocus, focusWhenReady } from '../src/map/viewport.js';
import { element, makeMapFirstDom } from './helpers/map-first-dom.mjs';

const originalState = { ...state };
const originals = new Map(['document', 'window', 'navigator', 'fetch', 'H']
  .map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));

afterEach(() => {
  clearActiveLocation({ restoreFocus: false });
  cancelPendingFocus();
  Object.assign(state, originalState);
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

function location(id, lat, lng) {
  return {
    id, lat: String(lat), lng: String(lng), nameEn: id, nameZh: id,
    status: 'Published', catEn: 'Cafe', catZh: '咖啡廳', icon: '☕',
    type: 'LingOrm', notesEn: '', notesZh: '', alt: '', src: '', sourceUrl: '', approx: '',
  };
}

async function setup({ selected = true, zoom = 15 } = {}) {
  const h = makeMapFirstDom({ width: 1280, mapTopBottom: 60 });
  const scripts = [];
  const googleScripts = [];
  const calls = [];
  const pins = [];
  h.elements['map-loading'] = element();
  h.elements['map-loading-msg'] = element();
  // These tests exercise provider handoff, without an unrelated inset pan.
  delete h.elements['map-top'];
  h.documentRoot.head = { appendChild: script => { if (script.src) scripts.push(script); } };
  h.documentRoot.body = { appendChild: script => googleScripts.push(script) };
  globalThis.document = h.documentRoot;
  globalThis.window = h.view;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { languages: ['en-US'], language: 'en-US' },
  });
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ googleMapsKey: 'test-key', googleMapId: 'test-map', hereApiKey: 'test-here' }),
  });
  class HereMap {
    static EngineType = { HARP: 'harp' };
    constructor(_element, _layer, options) {
      this.center = options.center;
      this.zoom = options.zoom;
      calls.push(['init', options.center, options.zoom]);
    }
    setCenter(point) { this.center = point; calls.push(['center', point]); }
    setZoom(value) { this.zoom = value; calls.push(['zoom', value]); }
    getViewPort() { return { resize() {} }; }
    addEventListener() {}
    addLayer() {}
    addObject(pin) { pins.push(pin); }
    removeObject(pin) { const index = pins.indexOf(pin); if (index >= 0) pins.splice(index, 1); }
  }
  globalThis.H = {
    Map: HereMap,
    service: { Platform: class {
      createDefaultLayers() { return { raster: { normal: { map: {} } } }; }
    } },
    mapevents: { Behavior: class {}, MapEvents: class {} },
    ui: { UI: { createDefault: () => ({ getControl: () => ({ setVisibility() {} }) }) } },
    clustering: { DataPoint: class {}, Provider: class { addEventListener() {} } },
    map: {
      layer: { ObjectLayer: class {} },
      DomIcon: class {},
      DomMarker: class { constructor(point) { this.point = point; } },
    },
  };
  Object.assign(state, {
    data: [location('Tokyo', 35.681, 139.767), location('Paris', 48.857, 2.352)],
    visIdx: [0, 1], activeIdx: selected ? 0 : -1, provider: null, map: null,
    markers: [], markerClusterer: null, userLocationMarker: null,
    googleErrorObserver: null, pendingDestinationFit: false,
    favorites: new Set(), selectedDestinations: new Set(),
  });
  await loadMapScript();
  assert.equal(googleScripts.length, 1, 'use the actual runtime config/Google loader path');

  const googleCalls = [];
  const googleMap = {
    getZoom: () => zoom,
    setCenter: point => googleCalls.push(['center', point]),
    setZoom: value => googleCalls.push(['zoom', value]),
  };
  if (selected) focusWhenReady({ lat: 35.681, lng: 139.767 }, { zoom });
  state.map = googleMap;
  state.provider = 'google';
  if (selected) {
    assert.equal(flushPendingFocus(), true, 'Google has consumed the original pending focus');
    assert.deepEqual(googleCalls, [['center', { lat: 35.681, lng: 139.767 }], ['zoom', zoom]]);
  }

  return {
    ...h, calls, pins,
    startFallback() {
      h.view.gm_authFailure();
      assert.equal(state.map, null);
      assert.equal(scripts.length, 1, 'the first HERE script is still loading');
    },
    async finishFallback() {
      for (let index = 0; index < 5; index++) {
        assert.equal(scripts.length, index + 1);
        scripts[index].onload();
        await setImmediate();
      }
      assert.equal(state.provider, 'here');
      const loads = h.view.dataLayer.filter(item => item.event === 'map_load_result');
      assert.equal(loads.length, 1);
      assert.equal(loads[0].result, 'fallback_ready');
      assert.equal(loads[0].map_provider, 'here');
      assert.ok(Number.isInteger(loads[0].map_load_ms));
    },
  };
}

for (const [source, zoom] of [['shared link', 15], ['marker selection', 8.5]]) {
  test(`Google auth fallback retains the ${source} point and zoom after pending focus was consumed`, async () => {
    const h = await setup({ zoom });
    h.elements['place-detail'].hidden = false;
    h.elements['place-detail-body'].innerHTML = 'Existing place details';
    h.startFallback();
    await h.finishFallback();

    assert.deepEqual(h.calls.filter(call => call[0] !== 'init'), [
      ['center', { lat: 35.681, lng: 139.767 }], ['zoom', zoom],
    ]);
    assert.equal(state.activeIdx, 0);
    assert.equal(h.elements['place-detail-body'].innerHTML, 'Existing place details');
    assert.equal(h.elements['place-detail'].hidden, false);
    assert.deepEqual(h.pins.map(pin => pin.point), [{ lat: 35.681, lng: 139.767 }]);
  });
}

test('clearing the selection while HERE loads cancels the preserved focus', async () => {
  const h = await setup();
  h.startFallback();
  clearActiveLocation({ restoreFocus: false });
  await h.finishFallback();

  assert.deepEqual(h.calls.map(call => call[0]), ['init']);
  assert.equal(state.activeIdx, -1);
  assert.deepEqual(h.pins, []);
});

test('selecting another place while HERE loads replaces the preserved focus', async () => {
  const h = await setup({ zoom: 8.5 });
  h.startFallback();
  activateCard(1, { track: false });
  await h.finishFallback();

  assert.deepEqual(h.calls.filter(call => call[0] !== 'init'), [
    ['center', { lat: 48.857, lng: 2.352 }], ['zoom', 15],
  ]);
  assert.equal(state.activeIdx, 1);
  assert.deepEqual(h.pins.map(pin => pin.point), [{ lat: 48.857, lng: 2.352 }]);
});

test('fallback without a selected place keeps the normal HERE initial view', async () => {
  const h = await setup({ selected: false });
  h.startFallback();
  await h.finishFallback();

  assert.deepEqual(h.calls, [['init', { lat: 13.82, lng: 100.52 }, 11]]);
  assert.deepEqual(h.pins, []);
});

test('fallback does not queue an invalid selected point', async () => {
  const h = await setup();
  state.data[0].lat = '';
  h.startFallback();
  await h.finishFallback();

  assert.deepEqual(h.calls, [['init', { lat: 13.82, lng: 100.52 }, 11]]);
  assert.deepEqual(h.pins, []);
});
