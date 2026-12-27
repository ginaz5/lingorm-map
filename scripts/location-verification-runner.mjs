#!/usr/bin/env node

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import {
  FORMAL_DATA_SOURCE_ID,
  TARGET_STATUSES,
  assertAllowedDataSource,
  buildCandidatePatch,
  buildStatusMigrationPatch,
  haversineMeters,
  mapsUrlForPlaceId,
} from './location-verification-core.mjs';
import {
  reconcileSnapshotCsv,
  validateTargetRows,
} from './location-verification-validator.mjs';
import {
  CURRENT_FORMAL_BASELINE_FIELDS,
  CURRENT_FORMAL_WORKFLOW_FIELDS,
  currentFormalSchemaIssueMessages,
  inspectCurrentFormalDataSourceProperties,
  inspectCurrentFormalLocationProperties,
} from './formal-location-current-schema.mjs';
import { buildSnapshotCsv } from './export-snapshot.mjs';
import { loadSnapshotPolicy } from './validate-location-snapshot.mjs';
import {
  COUNTRIES,
  DESTINATIONS,
} from '../src/data/destinations.js';

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_VERSION = '2025-09-03';
const PLACES_API_BASE = 'https://places.googleapis.com/v1';
const LEGACY_PLACES_API_BASE = 'https://maps.googleapis.com/maps/api/place';
const REVIEW_TTL_DAYS = 30;
const COMMITTED_LOCATION_SNAPSHOT_URL = new URL(
  '../data/locations.csv',
  import.meta.url
);

const ACTIVE_FORMAL_FIELDS = CURRENT_FORMAL_BASELINE_FIELDS;
const ACTIVE_FORMAL_WORKFLOW_FIELDS = CURRENT_FORMAL_WORKFLOW_FIELDS;
// There is a single Notion Locations database (the "Locations (PoC)"
// workbench used during the 2026-07 migration has been deleted). Every runner
// command reads FORMAL_DATA_SOURCE_ID with NOTION_API_KEY and never writes:
// maintainers edit locations in Notion.
const RUNNER_DATA_SOURCE_IDS = new Set([FORMAL_DATA_SOURCE_ID]);

function assertSupportedRunnerDataSource(dataSourceId) {
  if (!RUNNER_DATA_SOURCE_IDS.has(dataSourceId)) {
    throw new Error(
      `Refusing runner action: data source ${dataSourceId} is not an approved Locations data source`
    );
  }
}

function requireNotionApiKey(notionApiKey) {
  if (!notionApiKey) throw new Error('Missing NOTION_API_KEY');
  return notionApiKey;
}

const PLACE_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'addressComponents',
  'location',
  'businessStatus',
  'types',
].join(',');

const TEXT_SEARCH_FIELD_MASK = PLACE_FIELD_MASK
  .split(',')
  .map((field) => `places.${field}`)
  .join(',');

const DESTINATION_ADDRESS_ALIASES = Object.freeze({
  tokyo: ['Tokyo', 'Tokyo-to', '東京都', '東京'],
  dubai: ['Dubai', 'دبي', '杜拜', '迪拜'],
  seoul: [
    'Seoul',
    'Seoul-si',
    'Seoul Special City',
    'Seoul-teukbyeolsi',
    '서울',
    '서울시',
    '서울특별시',
    '首爾',
    '首爾特別市',
    '首尔',
    '首尔特别市',
  ],
  bangkok: [
    'Bangkok',
    'Krung Thep Maha Nakhon',
    'กรุงเทพมหานคร',
  ],
  'khon-kaen': ['Khon Kaen', 'ขอนแก่น'],
  'chiang-mai': ['Chiang Mai', 'เชียงใหม่'],
  'khao-yai': ['Khao Yai', 'เขาใหญ่'],
  'koh-samui': ['Ko Samui', 'Koh Samui', 'เกาะสมุย'],
  pattaya: ['Pattaya', 'Pattaya City', 'พัทยา'],
  'ubon-ratchathani': ['Ubon Ratchathani', 'อุบลราชธานี'],
  'nakhon-pathom': ['Nakhon Pathom', 'นครปฐม', '佛統府'],
  'ho-chi-minh-city': [
    'Ho Chi Minh City',
    'Ho Chi Minh',
    'Thành phố Hồ Chí Minh',
    'Hồ Chí Minh',
  ],
  taipei: ['Taipei', 'Taipei City', '臺北', '台北', '臺北市', '台北市'],
  taichung: [
    'Taichung',
    'Taichung City',
    '臺中',
    '台中',
    '臺中市',
    '台中市',
  ],
  kaohsiung: ['Kaohsiung', 'Kaohsiung City', '高雄', '高雄市'],
  tainan: ['Tainan', 'Tainan City', '臺南', '台南', '臺南市', '台南市'],
  hualien: [
    'Hualien',
    'Hualien City',
    'Hualien County',
    '花蓮',
    '花蓮市',
    '花蓮縣',
  ],
  'hong-kong': [
    'Hong Kong',
    'Hong Kong SAR',
    'Hong Kong Special Administrative Region',
    '香港',
    '香港特別行政區',
  ],
  macau: [
    'Macau',
    'Macao',
    'Macau SAR',
    'Macao SAR',
    'Macao Special Administrative Region',
    '澳門',
    '澳门',
    '澳門特別行政區',
    '澳门特别行政区',
  ],
});

function normalizeId(value) {
  return String(value || '').replaceAll('-', '').toLowerCase();
}

export function parsePageReference(value) {
  const input = String(value || '').trim();
  if (!input) throw new Error('--page is required');

  const compact = normalizeId(input);
  if (/^[0-9a-f]{32}$/.test(compact)) return compact;

  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`Invalid Notion page ID or URL: ${input}`);
  }

  const candidates = [...url.pathname.matchAll(/[0-9a-f]{32}/gi)];
  const id = candidates.at(-1)?.[0]?.toLowerCase();
  if (!id) throw new Error(`Notion page URL does not contain a page ID: ${input}`);
  return id;
}

function richText(prop) {
  const parts = prop?.type === 'title' ? prop.title : prop?.rich_text;
  return (parts || []).map((part) => part.plain_text || '').join('');
}

function select(prop) {
  return prop?.select?.name || '';
}

function multiSelect(prop) {
  return (prop?.multi_select || []).map((option) => option.name);
}

function checkbox(prop) {
  return prop?.checkbox ? '__YES__' : '__NO__';
}

function number(prop) {
  return typeof prop?.number === 'number' ? prop.number : null;
}

function url(prop) {
  return prop?.url || '';
}

function date(prop) {
  return prop?.date?.start || '';
}

export function notionPageToRow(page) {
  const properties = page?.properties || {};
  return {
    Slug: richText(properties.Slug),
    Name: richText(properties.Name),
    'Name ZH': richText(properties['Name ZH']),
    'Thai / Alt Name': richText(properties['Thai / Alt Name']),
    Category: select(properties.Category),
    'Google Maps URL': url(properties['Google Maps URL']),
    'Google Place ID': richText(properties['Google Place ID']),
    Lat: number(properties.Lat),
    Lng: number(properties.Lng),
    'Notes EN': richText(properties['Notes EN']),
    'Notes ZH': richText(properties['Notes ZH']),
    'Source URLs': richText(properties['Source URLs']),
    'Source Tags': multiSelect(properties['Source Tags']),
    'Country Code': select(properties['Country Code']),
    'Destination Key': select(properties['Destination Key']),
    Type: select(properties.Type),
    'Branch Group': richText(properties['Branch Group']),
    Status: select(properties.Status),
    'Review Needed': checkbox(properties['Review Needed']),
    'Verification Note': richText(properties['Verification Note']),
    'Rejected Place IDs': richText(properties['Rejected Place IDs']),
    'Candidate Payload': richText(properties['Candidate Payload']),
    'Last Verified': date(properties['Last Verified']),
  };
}

async function readJsonResponse(response, label) {
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.error?.status || body?.status || '';
    } catch {
      // HTTP status is sufficient when the response is not JSON.
    }
    throw new Error(
      `${label} failed with HTTP ${response.status}${detail ? ` (${detail})` : ''}`
    );
  }
  return response.json();
}

export async function fetchNotionPage({
  pageId,
  notionApiKey,
  fetchImpl = fetch,
}) {
  const response = await fetchImpl(`${NOTION_API_BASE}/pages/${pageId}`, {
    headers: {
      Authorization: `Bearer ${notionApiKey}`,
      'Notion-Version': NOTION_VERSION,
    },
  });
  return readJsonResponse(response, 'Notion page read');
}

export async function fetchNotionDataSource({
  dataSourceId,
  notionApiKey,
  fetchImpl = fetch,
}) {
  if (!notionApiKey) throw new Error('Missing NOTION_API_KEY');
  assertSupportedRunnerDataSource(dataSourceId);
  const response = await fetchImpl(
    `${NOTION_API_BASE}/data_sources/${dataSourceId}`,
    {
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        'Notion-Version': NOTION_VERSION,
      },
    }
  );
  return readJsonResponse(
    response,
    `Notion data source ${dataSourceId} read`
  );
}

export async function queryAllNotionDataSourcePages({
  dataSourceId,
  notionApiKey,
  fetchImpl = fetch,
}) {
  if (!notionApiKey) throw new Error('Missing NOTION_API_KEY');
  if (!String(dataSourceId || '').trim()) {
    throw new Error('Notion data source ID is required');
  }

  const results = [];
  const seenCursors = new Set();
  let startCursor = null;
  do {
    if (startCursor && seenCursors.has(startCursor)) {
      throw new Error('Notion query returned a repeated pagination cursor');
    }
    if (startCursor) seenCursors.add(startCursor);
    const body = { page_size: 100 };
    if (startCursor) body.start_cursor = startCursor;
    const response = await fetchImpl(
      `${NOTION_API_BASE}/data_sources/${dataSourceId}/query`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          'Notion-Version': NOTION_VERSION,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }
    );
    const page = await readJsonResponse(
      response,
      `Notion data source ${dataSourceId} query`
    );
    results.push(...(page.results || []));
    startCursor = page.has_more ? page.next_cursor : null;
    if (page.has_more && !startCursor) {
      throw new Error('Notion query has_more without next_cursor');
    }
  } while (startCursor);
  return results;
}

function validatorRow(page, expectedDataSourceId) {
  const dataSourceId = page.parent?.data_source_id;
  if (dataSourceId !== expectedDataSourceId) {
    throw new Error(
      `Notion query returned page ${page.id} from unexpected data source ${dataSourceId}`
    );
  }
  return {
    ...notionPageToRow(page),
    __pageId: page.id,
    __pageUrl: page.url,
    __dataSourceId: dataSourceId,
    __inTrash: Boolean(page.in_trash || page.archived),
  };
}

// Reconciles the current 20-property Notion contract, live row invariants,
// protected Slug policy, and the exact public export against the committed
// production snapshot. The operation is read-only and never repairs data.
export async function validateAllLocations({
  notionApiKey,
  fetchImpl = fetch,
  snapshotPolicy,
  committedSnapshotCsv,
}) {
  requireNotionApiKey(notionApiKey);
  const activeSnapshotPolicy = snapshotPolicy || loadSnapshotPolicy();
  const activeCommittedSnapshotCsv =
    committedSnapshotCsv ??
    readFileSync(COMMITTED_LOCATION_SNAPSHOT_URL, 'utf8');

  const dataSource = await fetchNotionDataSource({
    dataSourceId: FORMAL_DATA_SOURCE_ID,
    notionApiKey,
    fetchImpl,
  });
  const currentSchema = inspectCurrentFormalDataSourceProperties(
    dataSource.properties
  );
  if (!currentSchema.ok) {
    throw new Error(
      `Formal Locations schema does not match the current contract: ` +
        currentFormalSchemaIssueMessages(currentSchema).join('; ')
    );
  }

  const pages = await queryAllNotionDataSourcePages({
    dataSourceId: FORMAL_DATA_SOURCE_ID,
    notionApiKey,
    fetchImpl,
  });
  const rows = pages.map((page) => validatorRow(page, FORMAL_DATA_SOURCE_ID));
  const {
    issues: targetIssues,
    warnings,
    statusCounts,
    typeCounts,
    policy,
  } = validateTargetRows(rows, {
    snapshotPolicy: activeSnapshotPolicy,
  });

  let reconciliation;
  try {
    reconciliation = reconcileSnapshotCsv(
      buildSnapshotCsv(pages),
      activeCommittedSnapshotCsv
    );
  } catch (error) {
    reconciliation = {
      ok: false,
      issues: [{
        layer: 'snapshot',
        code: 'LIVE_EXPORT_FAILED',
        slug: null,
        field: null,
        message:
          error instanceof Error ? error.message : 'Live export failed',
      }],
      liveRowCount: rows.length,
      committedRowCount: 0,
      addedSlugCount: 0,
      removedSlugCount: 0,
      changedSlugCount: 0,
      changedFieldCount: 0,
    };
  }

  const issues = [...targetIssues, ...reconciliation.issues];
  const liveIssueCount = targetIssues.filter(
    ({ layer }) => layer === 'live'
  ).length;
  const policyIssueCount = targetIssues.filter(
    ({ layer }) => layer === 'policy'
  ).length;
  const {
    issues: _snapshotIssues,
    ...snapshotCheck
  } = reconciliation;

  return {
    ok: issues.length === 0,
    issues,
    warnings,
    statusCounts,
    typeCounts,
    rowCount: rows.length,
    mode: 'live',
    writePerformed: false,
    dataSource: FORMAL_DATA_SOURCE_ID,
    checks: {
      schema: {
        ok: true,
      },
      policy: {
        ok: policyIssueCount === 0,
        issueCount: policyIssueCount,
        ...policy,
      },
      live: {
        ok: liveIssueCount === 0,
        issueCount: liveIssueCount,
        warningCount: warnings.length,
      },
      snapshot: snapshotCheck,
    },
    schema: {
      ok: true,
      propertyCount: Object.keys(dataSource.properties || {}).length,
      expectedPropertyCount:
        ACTIVE_FORMAL_FIELDS.length + ACTIVE_FORMAL_WORKFLOW_FIELDS.length,
      statusOptions: currentSchema.statusOptions,
      typeOptions: currentSchema.typeOptions,
      countryOptions: currentSchema.countryOptions,
      destinationOptions: currentSchema.destinationOptions,
    },
  };
}

export async function productionPreflightPage({
  pageReference,
  notionApiKey,
  fetchImpl = fetch,
}) {
  requireNotionApiKey(notionApiKey);

  const pageId = parsePageReference(pageReference);
  const page = await fetchNotionPage({
    pageId,
    notionApiKey,
    fetchImpl,
  });
  const dataSourceId = page.parent?.data_source_id;
  if (dataSourceId !== FORMAL_DATA_SOURCE_ID) {
    throw new Error(
      `Refusing production preflight: page data source ${dataSourceId} is not formal allowlist ${FORMAL_DATA_SOURCE_ID}`
    );
  }
  if (page.in_trash || page.archived) {
    throw new Error(
      'Refusing production preflight for an archived or trashed page'
    );
  }

  const row = notionPageToRow(page);
  if (!row.Name || !row.Slug || !row.Status) {
    throw new Error(
      'Formal Notion page is missing Name, Slug, or legacy Status'
    );
  }

  const properties = new Set(Object.keys(page.properties || {}));
  const missingFormalFields = ACTIVE_FORMAL_FIELDS.filter(
    (field) => !properties.has(field)
  );
  const presentWorkflowFields = ACTIVE_FORMAL_WORKFLOW_FIELDS.filter((field) =>
    properties.has(field)
  );
  const missingWorkflowFields = ACTIVE_FORMAL_WORKFLOW_FIELDS.filter(
    (field) => !properties.has(field)
  );
  const currentSchema = inspectCurrentFormalLocationProperties(
    page.properties
  );
  const proposedPatch = TARGET_STATUSES.has(row.Status)
    ? {}
    : buildStatusMigrationPatch(row);
  const canaryWriteReady =
    missingFormalFields.length === 0 &&
    missingWorkflowFields.length === 0 &&
    currentSchema.ok;

  return {
    mode: 'formal-read-only',
    writePerformed: false,
    page: {
      id: page.id,
      url: page.url,
      recordRevision: page.last_edited_time || null,
      dataSourceId,
      name: row.Name,
      slug: row.Slug,
      status: row.Status,
    },
    schema: {
      formalFieldCount: ACTIVE_FORMAL_FIELDS.length,
      missingFormalFields,
      requiredWorkflowFieldCount: ACTIVE_FORMAL_WORKFLOW_FIELDS.length,
      presentWorkflowFields,
      missingWorkflowFields,
      expectedPropertyCount:
        ACTIVE_FORMAL_FIELDS.length + ACTIVE_FORMAL_WORKFLOW_FIELDS.length,
      wrongPropertyTypes: currentSchema.wrongTypes,
      unexpectedProperties: currentSchema.unexpected,
      statusOptions: currentSchema.statusOptions,
      typeOptions: currentSchema.typeOptions,
      countryOptions: currentSchema.countryOptions,
      destinationOptions: currentSchema.destinationOptions,
    },
    proposedPatch,
    gates: {
      formalReadBoundary: true,
      conservativeMigrationPreview: true,
      canaryWriteReady,
      formalWriteCredentialConsumed: false,
    },
  };
}

async function findDuplicatePlaceIds({
  placeId,
  currentPageId,
  notionApiKey,
  dataSourceId,
  fetchImpl,
}) {
  const response = await fetchImpl(
    `${NOTION_API_BASE}/data_sources/${dataSourceId}/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        'Notion-Version': NOTION_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        page_size: 100,
        filter: {
          property: 'Google Place ID',
          rich_text: { equals: placeId },
        },
      }),
    }
  );
  const body = await readJsonResponse(response, 'Notion duplicate Place ID query');
  const currentId = normalizeId(currentPageId);
  return (body.results || [])
    .filter((page) => normalizeId(page.id) !== currentId)
    .map((page) => ({
      id: page.id,
      name: richText(page.properties?.Name),
      slug: richText(page.properties?.Slug),
    }));
}

async function fetchExistingPlace({
  placeId,
  googlePlacesKey,
  fetchImpl,
  placesApiMode = 'legacy',
}) {
  if (placesApiMode === 'legacy') {
    return fetchLegacyExistingPlace({ placeId, googlePlacesKey, fetchImpl });
  }

  const response = await fetchImpl(
    `${PLACES_API_BASE}/places/${encodeURIComponent(placeId)}`,
    {
      headers: {
        'X-Goog-Api-Key': googlePlacesKey,
        'X-Goog-FieldMask': PLACE_FIELD_MASK,
      },
    }
  );
  if (response.status === 404) return null;
  if (response.ok) {
    return {
      place: await response.json(),
      apiMode: 'places_new',
    };
  }
  if (response.status !== 403) {
    await readJsonResponse(response, 'Google Place ID refresh');
  }

  return fetchLegacyExistingPlace({ placeId, googlePlacesKey, fetchImpl });
}

async function fetchLegacyExistingPlace({
  placeId,
  googlePlacesKey,
  fetchImpl,
}) {
  const legacyUrl = new URL(`${LEGACY_PLACES_API_BASE}/details/json`);
  legacyUrl.searchParams.set('place_id', placeId);
  legacyUrl.searchParams.set(
    'fields',
    'place_id,name,formatted_address,address_components,geometry,business_status,type'
  );
  legacyUrl.searchParams.set('key', googlePlacesKey);
  const legacyResponse = await fetchImpl(legacyUrl);
  const body = await readJsonResponse(
    legacyResponse,
    'Google legacy Place ID refresh'
  );
  if (['NOT_FOUND', 'ZERO_RESULTS'].includes(body.status)) return null;
  if (body.status !== 'OK') {
    throw new Error(`Google legacy Place ID refresh failed (${body.status})`);
  }
  return {
    place: normalizeLegacyPlace(body.result),
    apiMode: 'places_legacy',
  };
}

async function searchPlaces({
  query,
  googlePlacesKey,
  fetchImpl,
  placesApiMode = 'legacy',
}) {
  if (placesApiMode === 'legacy') {
    return searchLegacyPlaces({ query, googlePlacesKey, fetchImpl });
  }

  const response = await fetchImpl(`${PLACES_API_BASE}/places:searchText`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Goog-Api-Key': googlePlacesKey,
      'X-Goog-FieldMask': TEXT_SEARCH_FIELD_MASK,
    },
    body: JSON.stringify({
      textQuery: query,
      regionCode: 'TH',
      maxResultCount: 5,
    }),
  });
  if (response.ok) {
    const body = await response.json();
    return {
      places: body.places || [],
      apiMode: 'places_new',
    };
  }
  if (response.status !== 403) {
    await readJsonResponse(response, 'Google Places text search');
  }

  return searchLegacyPlaces({ query, googlePlacesKey, fetchImpl });
}

async function searchLegacyPlaces({ query, googlePlacesKey, fetchImpl }) {
  const legacyUrl = new URL(`${LEGACY_PLACES_API_BASE}/textsearch/json`);
  legacyUrl.searchParams.set('query', query);
  legacyUrl.searchParams.set('region', 'th');
  legacyUrl.searchParams.set('key', googlePlacesKey);
  const legacyResponse = await fetchImpl(legacyUrl);
  const body = await readJsonResponse(
    legacyResponse,
    'Google legacy Places text search'
  );
  if (body.status === 'ZERO_RESULTS') {
    return { places: [], apiMode: 'places_legacy' };
  }
  if (body.status !== 'OK') {
    throw new Error(`Google legacy Places text search failed (${body.status})`);
  }
  return {
    places: (body.results || []).slice(0, 5).map(normalizeLegacyPlace),
    apiMode: 'places_legacy',
  };
}

function normalizeLegacyPlace(place) {
  return {
    id: place?.place_id || '',
    displayName: { text: place?.name || '' },
    formattedAddress: place?.formatted_address || '',
    addressComponents: normalizeAddressComponents(place?.address_components),
    location: {
      latitude: place?.geometry?.location?.lat ?? null,
      longitude: place?.geometry?.location?.lng ?? null,
    },
    businessStatus: place?.business_status || '',
    types: place?.types || [],
  };
}

function normalizeSuggestionText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('en')
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim();
}

function normalizeAddressComponents(components) {
  if (!Array.isArray(components)) return [];
  return components
    .map((component) => ({
      longText: String(
        component?.longText || component?.long_name || ''
      ).trim(),
      shortText: String(
        component?.shortText || component?.short_name || ''
      ).trim(),
      types: Array.isArray(component?.types)
        ? component.types.map((type) => String(type))
        : [],
    }))
    .filter(
      (component) =>
        component.longText || component.shortText || component.types.length > 0
    );
}

function suggestionComparison(currentValue, recommendedValue) {
  if (!recommendedValue) return 'unavailable';
  if (!currentValue) return 'missing';
  return currentValue === recommendedValue ? 'same' : 'different';
}

function suggestionField({
  currentValue,
  options,
  reason,
  observedValue = null,
}) {
  const recommendedValue = options.length === 1 ? options[0].value : null;
  return {
    currentValue: currentValue || null,
    recommendedValue,
    comparison: suggestionComparison(currentValue, recommendedValue),
    options,
    observedValue,
    reason,
  };
}

function componentEvidence(component) {
  const names = [...new Set([component.longText, component.shortText].filter(Boolean))];
  const type = component.types[0] || 'address component';
  return `${names.join(' / ')} (${type})`;
}

/**
 * Builds read-only taxonomy suggestions from Google address evidence.
 * Suggestions intentionally stay outside Candidate Payload and never mutate Notion.
 */
export function buildCandidateLocationSuggestions({
  currentCountryCode = '',
  currentDestinationKey = '',
  candidate,
}) {
  const components = normalizeAddressComponents(candidate?.addressComponents);
  const countryComponent = components.find((component) =>
    component.types.includes('country')
  );
  const observedCountryCode = String(countryComponent?.shortText || '')
    .trim()
    .toUpperCase();
  const supportedCountry = COUNTRIES.find(
    (country) => country.code === observedCountryCode
  );
  const countryOptions = supportedCountry
    ? [
        {
          value: supportedCountry.code,
          label: `${supportedCountry.en} / ${supportedCountry.zh}`,
          confidence: 'high',
          evidence: componentEvidence(countryComponent),
        },
      ]
    : [];
  const countryReason = supportedCountry
    ? 'Google 的 country 地址組成可精確對應既有 Country Code。'
    : observedCountryCode
      ? `Google 回傳 ${observedCountryCode}，但不在目前支援的國家 taxonomy。`
      : 'Google 未回傳 country 地址組成，無法安全建議。';

  const componentNames = components.flatMap((component) =>
    [component.longText, component.shortText]
      .map((value) => ({
        normalized: normalizeSuggestionText(value),
        evidence: componentEvidence(component),
      }))
      .filter((entry) => entry.normalized)
  );
  const normalizedAddress = normalizeSuggestionText(candidate?.formattedAddress);
  const destinationOptions = [];

  for (const destination of DESTINATIONS) {
    if (
      !supportedCountry ||
      destination.countryCode !== supportedCountry.code
    ) {
      continue;
    }
    const aliases = (DESTINATION_ADDRESS_ALIASES[destination.key] || [])
      .map(normalizeSuggestionText);
    // Seoul is a first-level region. Its name can also occur in a road
    // or facility name in another province.
    if (destination.key === 'seoul') {
      const region = components.find((component) =>
        component.types.includes('administrative_area_level_1')
      );
      if (region) {
        const names = [region.longText, region.shortText].map(normalizeSuggestionText);
        if (!names.some((name) => aliases.includes(name))) continue;
      }
    }
    const componentMatch = aliases
      .map((alias) =>
        componentNames.find((entry) => entry.normalized === alias)
      )
      .find(Boolean);
    const addressAlias = aliases.find(
      (alias) => alias && ` ${normalizedAddress} `.includes(` ${alias} `)
    );
    if (!componentMatch && !addressAlias) continue;
    destinationOptions.push({
      value: destination.key,
      label: `${destination.en} / ${destination.zh}`,
      confidence: componentMatch ? 'high' : 'medium',
      evidence: componentMatch
        ? componentMatch.evidence
        : `${candidate.formattedAddress} (formatted address)`,
    });
  }

  let destinationReason;
  if (destinationOptions.length === 1) {
    destinationReason =
      'Google 地址證據可精確對應一個既有 Destination Key。';
  } else if (destinationOptions.length > 1) {
    destinationReason =
      'Google 地址證據同時符合多個目的地，需要人工選擇。';
  } else {
    destinationReason =
      'Google 地址證據無法安全對應既有 destination taxonomy。';
  }

  return {
    countryCode: suggestionField({
      currentValue: currentCountryCode,
      options: countryOptions,
      observedValue: observedCountryCode || null,
      reason: countryReason,
    }),
    destinationKey: suggestionField({
      currentValue: currentDestinationKey,
      options: destinationOptions,
      reason: destinationReason,
    }),
  };
}

async function enrichLegacyCandidateAddressComponents({
  candidates,
  googlePlacesKey,
  fetchImpl,
}) {
  return Promise.all(
    candidates.map(async (candidate) => {
      if (
        normalizeAddressComponents(candidate?.addressComponents).length > 0 ||
        !candidate?.id
      ) {
        return candidate;
      }
      try {
        const refreshed = await fetchLegacyExistingPlace({
          placeId: candidate.id,
          googlePlacesKey,
          fetchImpl,
        });
        if (!refreshed?.place) return candidate;
        return {
          ...candidate,
          ...refreshed.place,
          id: candidate.id,
        };
      } catch {
        return candidate;
      }
    })
  );
}

function buildSearchQuery(row) {
  const destination = DESTINATIONS.find(
    (item) => item.key === row['Destination Key']
  );
  return [
    ...new Set(
      [row.Name, row['Thai / Alt Name'], destination?.en].filter(Boolean)
    ),
  ]
    .join(' ')
    .trim();
}

function rejectedPlaceIds(row) {
  return new Set(
    String(row['Rejected Place IDs'] || '')
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean)
  );
}

function uniqueCandidates(candidates, rejected) {
  const byId = new Map();
  for (const candidate of candidates) {
    if (!candidate?.id || rejected.has(candidate.id)) continue;
    byId.set(candidate.id, candidate);
  }
  return [...byId.values()];
}

function candidateDistance(row, candidate) {
  const lat = candidate?.location?.latitude;
  const lng = candidate?.location?.longitude;
  if (
    !Number.isFinite(row.Lat) ||
    !Number.isFinite(row.Lng) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return null;
  }
  return Math.round(haversineMeters(row.Lat, row.Lng, lat, lng));
}

function distanceRisk(distanceMeters) {
  if (distanceMeters === null) return 'unknown';
  if (distanceMeters <= 100) return 'low';
  if (distanceMeters <= 500) return 'medium';
  return 'high';
}

function plusDays(iso, days) {
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

export async function resolvePageDryRun({
  pageReference,
  notionApiKey,
  googlePlacesKey,
  expectedDataSourceId = FORMAL_DATA_SOURCE_ID,
  fetchImpl = fetch,
  now = new Date(),
  randomUUIDImpl = randomUUID,
  placesApiMode = 'legacy',
}) {
  if (!notionApiKey) throw new Error('Missing NOTION_API_KEY');
  if (!googlePlacesKey) {
    throw new Error('Missing GOOGLE_PLACE_KEY (or GOOGLE_PLACES_KEY)');
  }
  assertSupportedRunnerDataSource(expectedDataSourceId);

  const pageId = parsePageReference(pageReference);
  const page = await fetchNotionPage({ pageId, notionApiKey, fetchImpl });
  const dataSourceId = page.parent?.data_source_id;
  assertAllowedDataSource(dataSourceId, expectedDataSourceId);
  if (page.in_trash || page.archived) {
    throw new Error('Refusing resolver run for an archived or trashed page');
  }

  const row = notionPageToRow(page);
  const query = buildSearchQuery(row);
  if (!row.Name || !row.Slug || !query) {
    throw new Error('Notion page is missing Name, Slug, or resolver query input');
  }

  const rejected = rejectedPlaceIds(row);
  let candidateSource = 'text_search';
  let apiMode = null;
  let candidates = [];

  if (row['Google Place ID'] && !rejected.has(row['Google Place ID'])) {
    const refreshed = await fetchExistingPlace({
      placeId: row['Google Place ID'],
      googlePlacesKey,
      fetchImpl,
      placesApiMode,
    });
    if (refreshed) {
      candidateSource = 'existing_place_id';
      apiMode = refreshed.apiMode;
      candidates = [refreshed.place];
    }
  }

  if (candidates.length === 0) {
    const searchResult = await searchPlaces({
      query,
      googlePlacesKey,
      fetchImpl,
      placesApiMode,
    });
    apiMode = searchResult.apiMode;
    candidates = uniqueCandidates(
      searchResult.places,
      rejected
    );
    if (apiMode === 'places_legacy') {
      candidates = await enrichLegacyCandidateAddressComponents({
        candidates,
        googlePlacesKey,
        fetchImpl,
      });
    }
  }

  const resolvedAt = new Date(now).toISOString();
  const reviewExpiresAt = plusDays(resolvedAt, REVIEW_TTL_DAYS);
  const reviewRunId = `review-${randomUUIDImpl()}`;

  let result;
  let selectedCandidate = null;
  let duplicatePages = [];
  let errorCode = null;

  if (candidates.length === 0) {
    result = 'no_candidate';
  } else if (candidates.length > 1) {
    result = 'ambiguous';
  } else {
    selectedCandidate = candidates[0];
    duplicatePages = await findDuplicatePlaceIds({
      placeId: selectedCandidate.id,
      currentPageId: page.id,
      notionApiKey,
      dataSourceId,
      fetchImpl,
    });
    if (duplicatePages.length > 0) {
      result = 'error';
      errorCode = 'duplicate_place_id';
    } else {
      result = 'place_id_candidate';
    }
  }

  const patch = buildCandidatePatch({
    row,
    dataSourceId,
    expectedDataSourceId,
    result,
    placeId: result === 'place_id_candidate' ? selectedCandidate.id : null,
    coordinateReviewRequired:
      result === 'place_id_candidate' &&
      distanceRisk(candidateDistance(row, selectedCandidate)) === 'high',
    candidateSource,
    verificationMethod:
      candidateSource === 'existing_place_id'
        ? 'places_refresh'
        : 'places_text_search',
    query,
    reviewRunId,
    resolvedAt,
    reviewExpiresAt,
    errorCode,
  });

  const displayedCandidates =
    result === 'ambiguous' ? candidates : selectedCandidate ? [selectedCandidate] : [];

  return {
    mode: 'dry-run',
    writePerformed: false,
    page: {
      id: page.id,
      url: page.url,
      recordRevision: page.last_edited_time || null,
      dataSourceId,
      name: row.Name,
      slug: row.Slug,
      status: row.Status,
      reviewNeeded: row['Review Needed'],
      currentPlaceId: row['Google Place ID'],
      countryCode: row['Country Code'],
      destinationKey: row['Destination Key'],
      category: row.Category,
      type: row.Type,
      lat: row.Lat,
      lng: row.Lng,
    },
    resolver: {
      result,
      query,
      candidateSource,
      apiMode,
      reviewRunId,
      resolvedAt,
      reviewExpiresAt,
      candidates: displayedCandidates.map((candidate) => {
        const distanceMeters = candidateDistance(row, candidate);
        return {
          placeId: candidate.id,
          name: candidate.displayName?.text || '',
          address: candidate.formattedAddress || '',
          lat: candidate.location?.latitude ?? null,
          lng: candidate.location?.longitude ?? null,
          businessStatus: candidate.businessStatus || '',
          types: Array.isArray(candidate.types)
            ? candidate.types.map((type) => String(type))
            : [],
          distanceMeters,
          distanceRisk: distanceRisk(distanceMeters),
          mapsUrl: mapsUrlForPlaceId(candidate.id),
          locationSuggestions: buildCandidateLocationSuggestions({
            currentCountryCode: row['Country Code'],
            currentDestinationKey: row['Destination Key'],
            candidate,
          }),
        };
      }),
      duplicatePages,
    },
    proposedPatch: patch,
  };
}

export function parseRunnerArgs(args) {
  const [command, ...rest] = args;
  if (command === '--help' || command === '-h') return { help: true };
  if (command === 'validate') {
    if (rest.length !== 1 || rest[0] !== '--all') {
      throw new Error('Usage: location:verify -- validate --all');
    }
    return { command, mode: 'all' };
  }
  if (command === 'production-preflight') {
    let pageReference = '';
    for (let index = 0; index < rest.length; index += 1) {
      const arg = rest[index];
      if (arg === '--page') {
        pageReference = rest[index + 1] || '';
        index += 1;
      } else if (arg.startsWith('--page=')) {
        pageReference = arg.slice('--page='.length);
      } else if (arg === '--dry-run') {
        // Explicitly accepted for readability; read-only is always the default.
      } else if (arg === '--write' || arg === '--confirm') {
        throw new Error(
          'production-preflight is read-only; --write and --confirm are not supported'
        );
      } else {
        throw new Error(`Unknown production-preflight argument: ${arg}`);
      }
    }
    if (!pageReference) throw new Error('--page is required');
    return {
      command,
      pageReference,
      mode: 'dry-run',
    };
  }
  if (command !== 'resolve') {
    throw new Error(
      'Usage: location:verify -- <resolve|validate|production-preflight> [options]'
    );
  }

  let pageReference = '';
  let placesApiMode = 'legacy';
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--page') {
      pageReference = rest[index + 1] || '';
      index += 1;
    } else if (arg.startsWith('--page=')) {
      pageReference = arg.slice('--page='.length);
    } else if (arg === '--dry-run') {
      // Explicitly accepted for readability; resolve is always read-only.
    } else if (arg === '--places-api') {
      placesApiMode = rest[index + 1] || '';
      index += 1;
    } else if (arg.startsWith('--places-api=')) {
      placesApiMode = arg.slice('--places-api='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!pageReference) throw new Error('--page is required');
  if (placesApiMode !== 'legacy') {
    throw new Error('--places-api must be legacy');
  }
  return {
    command,
    pageReference,
    mode: 'dry-run',
    placesApiMode,
  };
}

function formatValue(value) {
  return value === null || value === '' ? '(none)' : String(value);
}

export function formatDryRun(result) {
  const lines = [
    'LOCATION VERIFICATION — RESOLVE DRY-RUN',
    '',
    'Notion page',
    `  Name: ${result.page.name}`,
    `  Slug: ${result.page.slug}`,
    `  Page: ${result.page.url}`,
    `  Data source: ${result.page.dataSourceId}`,
    `  Status: ${result.page.status}`,
    `  Review Needed: ${result.page.reviewNeeded}`,
    `  Current Place ID: ${formatValue(result.page.currentPlaceId)}`,
    '',
    'Resolver',
    `  Result: ${result.resolver.result}`,
    `  Source: ${result.resolver.candidateSource}`,
    `  API mode: ${result.resolver.apiMode}`,
    `  Query: ${result.resolver.query}`,
    `  reviewRunId: ${result.resolver.reviewRunId}`,
    `  Review expires: ${result.resolver.reviewExpiresAt}`,
  ];

  if (result.resolver.candidates.length > 0) {
    lines.push('', 'Google Maps candidates — temporary interactive display');
    lines.push('  Attribution: Google Maps');
    for (const [index, candidate] of result.resolver.candidates.entries()) {
      lines.push(
        `  ${index + 1}. ${candidate.name || '(name unavailable)'}`,
        `     Place ID: ${candidate.placeId}`,
        `     Address: ${formatValue(candidate.address)}`,
        `     Coordinates: ${formatValue(candidate.lat)}, ${formatValue(candidate.lng)}`,
        `     Business status: ${formatValue(candidate.businessStatus)}`,
        `     Distance from current coordinates: ${
          candidate.distanceMeters === null ? '(unknown)' : `${candidate.distanceMeters} m`
        }`,
        `     Distance risk: ${candidate.distanceRisk}`,
        `     Google Maps: ${formatValue(candidate.mapsUrl)}`
      );
    }
  }

  if (result.resolver.duplicatePages.length > 0) {
    lines.push('', 'Duplicate Place ID block');
    for (const page of result.resolver.duplicatePages) {
      lines.push(`  - ${page.name} (${page.slug || page.id})`);
    }
  }

  lines.push(
    '',
    'Proposed Notion patch',
    JSON.stringify(result.proposedPatch, null, 2),
    '',
    'NOTION_WRITE_PERFORMED=false',
    'Do not redirect this interactive output to a file; it may contain transient Places content.'
  );
  return `${lines.join('\n')}\n`;
}

export function formatValidationReport(result) {
  const checks = result.checks || {};
  const checkStatus = (check) => (check?.ok ? 'PASS' : 'FAIL');
  const lines = [
    'LOCATION VERIFICATION — VALIDATE',
    '',
    'Execution',
    '  Mode: read-only',
    `  Data source: ${result.dataSource}`,
    '',
    'Reconciliation layers',
    `  Schema: ${checkStatus(checks.schema)} ` +
      `(${result.schema?.propertyCount || 0}/${result.schema?.expectedPropertyCount || 0})`,
    `  Slug policy: ${checkStatus(checks.policy)} ` +
      `(${result.rowCount} rows; minimum ${checks.policy?.minimumRowCount ?? 'n/a'}; ` +
      `${checks.policy?.protectedSlugCount ?? 0} protected)`,
    `  Live invariants: ${checkStatus(checks.live)} ` +
      `(${checks.live?.issueCount ?? 0} issues; ${checks.live?.warningCount ?? 0} warnings)`,
    `  Committed snapshot: ${checkStatus(checks.snapshot)} ` +
      `(${checks.snapshot?.liveRowCount ?? 0}/${checks.snapshot?.committedRowCount ?? 0} rows; ` +
      `${checks.snapshot?.changedSlugCount ?? 0} changed Slugs; ` +
      `${checks.snapshot?.changedFieldCount ?? 0} changed fields; ` +
      `+${checks.snapshot?.addedSlugCount ?? 0}/-${checks.snapshot?.removedSlugCount ?? 0})`,
    '',
    'Status distribution',
  ];
  for (const [status, count] of Object.entries(result.statusCounts).sort()) {
    lines.push(`  ${status}: ${count}`);
  }
  lines.push('', 'Type distribution');
  for (const [type, count] of Object.entries(result.typeCounts).sort()) {
    lines.push(`  ${type}: ${count}`);
  }
  lines.push('', `Warnings: ${result.warnings.length}`);
  for (const item of result.warnings) {
    const location = [item.slug, item.field].filter(Boolean).join(' / ');
    lines.push(
      `  - [${item.layer}:${item.code}]${location ? ` ${location}:` : ''} ${item.message}`
    );
  }
  lines.push('', `Issues: ${result.issues.length}`);
  for (const item of result.issues) {
    const location = [item.slug, item.field].filter(Boolean).join(' / ');
    lines.push(
      `  - [${item.layer}:${item.code}]${location ? ` ${location}:` : ''} ${item.message}`
    );
  }
  lines.push(
    '',
    'NOTION_WRITE_PERFORMED=false',
    `VALIDATION_RESULT=${result.ok ? 'PASS' : 'FAIL'}`,
    ''
  );
  return lines.join('\n');
}

export function formatProductionPreflight(result) {
  const missing = (values) =>
    values.length > 0 ? values.join(', ') : '(none)';
  return [
    'LOCATION VERIFICATION — PRODUCTION PREFLIGHT',
    '',
    'Execution',
    '  Mode: read-only',
    '  Credential: NOTION_API_KEY',
    `  Formal data source: ${result.page.dataSourceId}`,
    `  Page: ${result.page.url}`,
    `  Name: ${result.page.name}`,
    `  Slug: ${result.page.slug}`,
    `  Legacy Status: ${result.page.status}`,
    '',
    'Schema readiness',
    `  Formal fields: ${result.schema.formalFieldCount - result.schema.missingFormalFields.length}/${result.schema.formalFieldCount}`,
    `  Missing formal fields: ${missing(result.schema.missingFormalFields)}`,
    `  Target workflow fields: ${result.schema.presentWorkflowFields.length}/${result.schema.requiredWorkflowFieldCount}`,
    `  Missing target workflow fields: ${missing(result.schema.missingWorkflowFields)}`,
    '',
    'Proposed conservative initialization',
    JSON.stringify(result.proposedPatch, null, 2),
    '',
    `  Formal read boundary: ${result.gates.formalReadBoundary ? 'PASS' : 'FAIL'}`,
    `  Migration preview: ${result.gates.conservativeMigrationPreview ? 'PASS' : 'FAIL'}`,
    `  Canary write readiness: ${result.gates.canaryWriteReady ? 'READY' : 'BLOCKED'}`,
    '  Formal write credential consumed: false',
    '',
    'PRODUCTION_WRITE_ENABLED=false',
    'NOTION_WRITE_PERFORMED=false',
    `PREFLIGHT_RESULT=${result.gates.canaryWriteReady ? 'READY' : 'BLOCKED'}`,
    '',
  ].join('\n');
}

function usage() {
  return [
    'Usage:',
    '  npm run location:verify -- resolve --page <page-id-or-url> --dry-run [--places-api legacy]',
    '  npm run location:verify -- validate --all',
    '  npm run location:verify -- production-preflight --page <formal-page-id-or-url> --dry-run',
    '',
    'Every command is read-only; edit locations in Notion. Resolve uses legacy',
    'Places. production-preflight only reads the formal allowlist.',
  ].join('\n');
}

async function main() {
  const options = parseRunnerArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  if (options.command === 'validate') {
    const result = await validateAllLocations({
      notionApiKey: process.env.NOTION_API_KEY,
    });
    process.stdout.write(formatValidationReport(result));
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (options.command === 'production-preflight') {
    const result = await productionPreflightPage({
      pageReference: options.pageReference,
      notionApiKey: process.env.NOTION_API_KEY,
    });
    process.stdout.write(formatProductionPreflight(result));
    if (!result.gates.canaryWriteReady) process.exitCode = 2;
    return;
  }

  const result = await resolvePageDryRun({
    pageReference: options.pageReference,
    notionApiKey: process.env.NOTION_API_KEY,
    googlePlacesKey:
      process.env.GOOGLE_PLACE_KEY || process.env.GOOGLE_PLACES_KEY,
    placesApiMode: options.placesApiMode,
  });
  process.stdout.write(formatDryRun(result));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`location-verification-runner: ${error.message}`);
    process.exitCode = 1;
  });
}
