import assert from 'node:assert/strict';
import test from 'node:test';

import { NEARBY_KM, nearbyZoom } from '../src/map/viewport.js';

const SIAM = { lat: 13.7463, lng: 100.5347 };
/** A point `km` east of Siam. @param {number} km */
const east = km => ({ lat: SIAM.lat, lng: SIAM.lng + km / (111.2 * Math.cos(SIAM.lat * Math.PI / 180)) });

/** Screen distance from the centre at `zoom`. @param {number} km @param {number} zoom */
const pixels = (km, zoom) => km * 1000 / (156_543 * Math.cos(SIAM.lat * Math.PI / 180) / 2 ** zoom);

test('the zoom shows the five nearest places and ignores the rest', () => {
  const places = [6, 1, 4, 2, 3, 25].map(east);
  const zoom = nearbyZoom(SIAM, places, 170);
  assert.ok(zoom !== null);
  assert.ok(pixels(6, zoom) <= 170, 'the fifth nearest is inside the edge');
  assert.ok(pixels(6, zoom + 1) > 170, 'and the map is no further out than needed');
});

test('one nearby place is enough, and places far away do not zoom the map out', () => {
  const zoom = nearbyZoom(SIAM, [east(3), east(400), east(480)], 170);
  assert.ok(zoom !== null && pixels(3, zoom) <= 170 && pixels(3, zoom + 1) > 170);
});

test('standing at a place stops at street level', () => {
  assert.equal(nearbyZoom(SIAM, [SIAM], 170), 17);
});

test('nothing nearby gives no zoom', () => {
  assert.equal(nearbyZoom(SIAM, [], 170), null);
  assert.equal(nearbyZoom(SIAM, [east(NEARBY_KM + 1)], 170), null);
});
