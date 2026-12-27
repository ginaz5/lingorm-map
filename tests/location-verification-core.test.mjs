import assert from 'node:assert/strict';
import test from 'node:test';

import { haversineMeters } from '../scripts/location-verification-core.mjs';

test('haversineMeters returns 0 for identical coordinates', () => {
  assert.equal(haversineMeters(13.75, 100.5, 13.75, 100.5), 0);
});

test('haversineMeters flags coordinates more than 150m apart (moved-place threshold)', () => {
  // ~0.01 degrees latitude at this latitude is well over 150m.
  const distance = haversineMeters(13.75, 100.5, 13.76, 100.5);
  assert.ok(distance > 150, `expected > 150m, got ${distance}`);
});
