import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FORMAL_DATA_SOURCE_ID,
  basisRevision,
  buildPlaceIdCandidatePatch,
  buildStatusMigrationPatch,
  haversineMeters,
  validateCandidatePayload,
} from '../scripts/location-verification-core.mjs';

test('haversineMeters returns 0 for identical coordinates', () => {
  assert.equal(haversineMeters(13.75, 100.5, 13.75, 100.5), 0);
});

test('haversineMeters flags coordinates more than 150m apart (moved-place threshold)', () => {
  // ~0.01 degrees latitude at this latitude is well over 150m.
  const distance = haversineMeters(13.75, 100.5, 13.76, 100.5);
  assert.ok(distance > 150, `expected > 150m, got ${distance}`);
});

function row(overrides = {}) {
  return {
    Slug: 'the-siam-hotel',
    Name: 'The Siam Hotel',
    'Thai / Alt Name': '',
    Category: 'Hotel',
    'Google Maps URL': 'https://example.com/maps?utm_source=test',
    'Google Place ID': 'ChIJcurrent',
    Lat: 13.7811,
    Lng: 100.505,
    'Notes EN': '',
    'Notes ZH': '',
    'Source URLs': '',
    'Branch Group': '',
    Status: 'Paused',
    'Review Needed': '__YES__',
    'Coordinate Type': 'Exact',
    'Verification Note': 'Confirmed correct hotel and entrance.',
    'Review Decision': 'Keep Current',
    'Rejected Place IDs': '',
    ...overrides,
  };
}

function candidatePatch(currentRow = row()) {
  return buildPlaceIdCandidatePatch({
    row: currentRow,
    dataSourceId: FORMAL_DATA_SOURCE_ID,
    placeId: currentRow['Google Place ID'],
    candidateSource: 'existing_place_id',
    verificationMethod: 'google_maps_manual',
    query: currentRow.Name,
    reviewRunId: 'review-001',
    resolvedAt: '2026-07-19T01:00:00.000Z',
    reviewExpiresAt: '2026-08-18T01:00:00.000Z',
  });
}

function parseEnvelope(value, prefix) {
  assert.ok(value.startsWith(`${prefix}:`));
  return JSON.parse(value.slice(prefix.length + 1));
}

test('PoC status migration is conservative and does not auto-publish legacy Verified', () => {
  assert.deepEqual(buildStatusMigrationPatch({ Status: 'Verified' }), {
    Status: 'Paused',
    'Review Needed': '__YES__',
  });
  assert.deepEqual(buildStatusMigrationPatch({ Status: 'Could Not Find' }), {
    Status: 'Inactive',
    'Review Needed': '__NO__',
  });
});

test('candidate patch persists only Place ID and workflow metadata', () => {
  const patch = candidatePatch();
  const payload = parseEnvelope(patch['Candidate Payload'], 'lv2');

  assert.equal(payload.result, 'place_id_candidate');
  assert.equal(payload.placeId, 'ChIJcurrent');
  assert.equal(payload.coordinateReviewRequired, false);
  for (const forbidden of [
    'name',
    'address',
    'lat',
    'lng',
    'businessStatus',
    'distanceMeters',
    'matchScore',
    'riskFlags',
  ]) {
    assert.equal(Object.hasOwn(payload, forbidden), false, forbidden);
  }
});

test('candidate writes fail closed for an unrecognized data source', () => {
  assert.throws(
    () =>
      buildPlaceIdCandidatePatch({
        row: row(),
        dataSourceId: '11111111-1111-1111-1111-111111111111',
        placeId: 'ChIJcandidate',
        candidateSource: 'text_search',
        verificationMethod: 'places_refresh',
        query: 'The Siam Hotel',
        reviewRunId: 'review-001',
        resolvedAt: '2026-07-19T01:00:00.000Z',
        reviewExpiresAt: '2026-08-18T01:00:00.000Z',
      }),
    /not allowlisted/
  );
});

test('candidate payload rejects persisted Places content', () => {
  assert.throws(
    () =>
      validateCandidatePayload({
        schemaVersion: 2,
        reviewRunId: 'review-001',
        result: 'place_id_candidate',
        placeId: 'ChIJcandidate',
        name: 'Forbidden API content',
        resolvedAt: '2026-07-19T01:00:00.000Z',
        reviewExpiresAt: '2026-08-18T01:00:00.000Z',
        revisionSchemaVersion: 1,
        basisRevision: 'sha256:abc',
        workflowRevision: 'sha256:def',
      }),
    /must not persist Places content: name/
  );
});

test('basis revision canonicalizes equivalent URL and coordinate forms', () => {
  assert.equal(
    basisRevision(row()),
    basisRevision(
      row({
        Lat: '13.7811000',
        Lng: '100.5050000',
        'Google Maps URL': 'https://example.com/maps',
      })
    )
  );
});
