import { LOCATION_STATUSES } from '../src/data/csv-parser.js';

// The "Locations (PoC)" data source used during the 2026-07 migration has
// been deleted — there is now a single Notion Locations database, and
// NOTION_API_KEY is the sole credential used to reach it.
export const FORMAL_DATA_SOURCE_ID = 'e55c2315-8ea2-837d-9637-07c1118486c8';

// Haversine distance in meters. Cross-checks a resolved/candidate place
// against the currently-stored Lat/Lng so a run can flag "moved more than
// 150m" for human review (originally scripts/resolve.mjs's Phase 1 PoC
// resolver spike; moved here since this core module is the only consumer
// left after the PoC resolver was retired).
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export const TARGET_STATUSES = new Set(LOCATION_STATUSES);

export function assertAllowedDataSource(dataSourceId, expectedDataSourceId = FORMAL_DATA_SOURCE_ID) {
  if (dataSourceId !== expectedDataSourceId) {
    throw new Error(
      `Refusing data source ${dataSourceId}: not allowlisted ${expectedDataSourceId}`
    );
  }
}

export function mapsUrlForPlaceId(placeId) {
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', placeId);
  url.searchParams.set('query_place_id', placeId);
  return url.toString();
}
