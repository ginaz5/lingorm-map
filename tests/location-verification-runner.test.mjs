import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildCandidateLocationSuggestions,
  formatValidationReport,
  notionPageToRow,
  parsePageReference,
  parseRunnerArgs,
  productionPreflightPage,
  queryAllNotionDataSourcePages,
  resolvePageDryRun,
  validateAllLocations,
} from '../scripts/location-verification-runner.mjs';
import {
  CURRENT_FORMAL_COUNTRY_OPTIONS,
  CURRENT_FORMAL_DESTINATION_OPTIONS,
  CURRENT_FORMAL_LOCATION_PROPERTIES,
  CURRENT_FORMAL_LOCATION_PROPERTY_TYPES,
  CURRENT_FORMAL_STATUS_OPTIONS,
  CURRENT_FORMAL_TYPE_OPTIONS,
} from '../scripts/formal-location-current-schema.mjs';
import { buildSnapshotCsv } from '../scripts/export-snapshot.mjs';

// Arbitrary data source ID used only in fail-closed tests to represent a
// page that lives outside the single allowlisted Locations database.
const OTHER_DATA_SOURCE_ID = 'eefc0f40-698c-4870-97b7-e8860091f668';
const FORMAL_DATA_SOURCE_ID = 'e55c2315-8ea2-837d-9637-07c1118486c8';
const PAGE_ID = '3a1c2315-8ea2-810c-9814-d95050c65916';

function title(value) {
  return {
    type: 'title',
    title: [{ plain_text: value }],
  };
}

function richText(value) {
  return {
    type: 'rich_text',
    rich_text: value ? [{ plain_text: value }] : [],
  };
}

function select(value) {
  return {
    type: 'select',
    select: value ? { name: value } : null,
  };
}

function page(overrides = {}) {
  return {
    id: PAGE_ID,
    url: `https://www.notion.so/${PAGE_ID.replaceAll('-', '')}`,
    parent: {
      type: 'data_source_id',
      data_source_id: FORMAL_DATA_SOURCE_ID,
    },
    archived: false,
    in_trash: false,
    last_edited_time: '2026-07-28T08:00:00.000Z',
    properties: {
      Name: title('漢王廟 (Han Wang Miao)'),
      Slug: richText('han-wang-miao'),
      'Name ZH': richText('漢王廟'),
      'Thai / Alt Name': richText(''),
      Category: select('Neighbourhood'),
      'Country Code': select('TH'),
      'Destination Key': select('bangkok'),
      Type: select('LingOrm'),
      'Google Maps URL': {
        type: 'url',
        url: 'https://www.google.com/maps/search/?api=1&query=Han+Wang+Miao',
      },
      'Google Place ID': richText('ChIJcurrent'),
      'Coordinates Approx': { type: 'checkbox', checkbox: false },
      Lat: { type: 'number', number: 13.73288 },
      Lng: { type: 'number', number: 100.51218 },
      'Notes EN': richText(''),
      'Notes ZH': richText(''),
      'Source URLs': richText(''),
      'Source Tags': {
        type: 'multi_select',
        multi_select: [{ name: 'Threads' }],
      },
      'Branch Group': richText(''),
      Origin: select('manual'),
      Status: select('Paused'),
      'Review Needed': { type: 'checkbox', checkbox: true },
      'Review Decision': select(''),
      'Coordinate Type': select(''),
      'Verification Note': richText(''),
      'Rejected Place IDs': richText(''),
      'Candidate Summary': richText(''),
      'Candidate Maps URL': { type: 'url', url: null },
      'Candidate Payload': richText(''),
      'Apply Metadata': richText(''),
      'Last Verified': { type: 'date', date: null },
      'Place ID Checked At': { type: 'date', date: null },
    },
    ...overrides,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('page references accept raw IDs and Notion URLs', () => {
  assert.equal(parsePageReference(PAGE_ID), PAGE_ID.replaceAll('-', ''));
  assert.equal(
    parsePageReference(
      'https://app.notion.com/p/3a1c23158ea2810c9814d95050c65916?pvs=1'
    ),
    PAGE_ID.replaceAll('-', '')
  );
});

test('Notion page properties are converted to canonical runner row values', () => {
  const row = notionPageToRow(page());
  assert.equal(row.Name, '漢王廟 (Han Wang Miao)');
  assert.equal(row.Slug, 'han-wang-miao');
  assert.equal(row.Status, 'Paused');
  assert.equal(row['Country Code'], 'TH');
  assert.equal(row['Destination Key'], 'bangkok');
  assert.equal(row.Type, 'LingOrm');
  assert.equal(row['Review Needed'], '__YES__');
  assert.deepEqual(row['Source Tags'], ['Threads']);
});

test('Candidate address evidence suggests supported Country Code and Destination Key options', () => {
  const suggestions = buildCandidateLocationSuggestions({
    currentCountryCode: 'TH',
    currentDestinationKey: '',
    candidate: {
      formattedAddress: 'Silom, Bang Rak, Bangkok 10500, Thailand',
      addressComponents: [
        {
          longText: 'Bangkok',
          shortText: 'Bangkok',
          types: ['administrative_area_level_1'],
        },
        {
          longText: 'Thailand',
          shortText: 'TH',
          types: ['country'],
        },
      ],
    },
  });

  assert.equal(suggestions.countryCode.recommendedValue, 'TH');
  assert.equal(suggestions.countryCode.comparison, 'same');
  assert.deepEqual(
    suggestions.countryCode.options.map((option) => option.value),
    ['TH']
  );
  assert.equal(suggestions.destinationKey.recommendedValue, 'bangkok');
  assert.equal(suggestions.destinationKey.comparison, 'missing');
  assert.equal(
    suggestions.destinationKey.options[0].confidence,
    'high'
  );
});

test('Candidate address evidence maps supported international and Nakhon Pathom destinations', () => {
  const cases = [
    ...['Nakhon Pathom', 'นครปฐม', '佛統府'].map(name => ({
      countryCode: 'TH',
      destinationKey: 'nakhon-pathom',
      formattedAddress: `43/3, Sam Phran, ${name}, Thailand`,
      area: { longText: name, shortText: name, types: ['administrative_area_level_1'] },
      country: { longText: 'Thailand', shortText: 'TH', types: ['country'] },
    })),
    ...['Dubai', 'دبي'].map(name => ({
      countryCode: 'AE',
      destinationKey: 'dubai',
      formattedAddress: `Dubai International Airport, ${name}, United Arab Emirates`,
      area: { longText: name, shortText: name, types: ['administrative_area_level_1'] },
      country: { longText: 'United Arab Emirates', shortText: 'AE', types: ['country'] },
    })),
    ...[
      'Seoul', 'Seoul-si', 'Seoul Special City', 'Seoul-teukbyeolsi',
      '서울', '서울시', '서울특별시', '首爾', '首尔',
    ].map(name => ({
      countryCode: 'KR',
      destinationKey: 'seoul',
      formattedAddress: `Gangnam-gu, ${name}, South Korea`,
      area: { longText: name, shortText: name, types: ['administrative_area_level_1'] },
      country: { longText: 'South Korea', shortText: 'KR', types: ['country'] },
    })),
    ...['Tokyo', 'Tokyo-to', '東京都'].map(name => ({
      countryCode: 'JP',
      destinationKey: 'tokyo',
      formattedAddress: `Marunouchi, Chiyoda City, ${name}, Japan`,
      area: {
        longText: name,
        shortText: name,
        types: ['administrative_area_level_1'],
      },
      country: {
        longText: 'Japan',
        shortText: 'JP',
        types: ['country'],
      },
    })),
    {
      countryCode: 'TW',
      destinationKey: 'kaohsiung',
      formattedAddress: 'No. 1, Kaohsiung City, Taiwan',
      area: {
        longText: '高雄市',
        shortText: '高雄市',
        types: ['administrative_area_level_1'],
      },
      country: {
        longText: 'Taiwan',
        shortText: 'TW',
        types: ['country'],
      },
    },
    {
      countryCode: 'HK',
      destinationKey: 'hong-kong',
      formattedAddress: 'Tsim Sha Tsui, Hong Kong',
      area: {
        longText: 'Hong Kong',
        shortText: 'HK',
        types: ['administrative_area_level_1'],
      },
      country: {
        longText: 'Hong Kong',
        shortText: 'HK',
        types: ['country'],
      },
    },
    {
      countryCode: 'MO',
      destinationKey: 'macau',
      formattedAddress: 'Avenida de Almeida Ribeiro, Macao',
      area: {
        longText: 'Macao',
        shortText: 'Macao',
        types: ['administrative_area_level_1'],
      },
      country: {
        longText: 'Macao',
        shortText: 'MO',
        types: ['country'],
      },
    },
  ];

  for (const item of cases) {
    const suggestions = buildCandidateLocationSuggestions({
      candidate: {
        formattedAddress: item.formattedAddress,
        addressComponents: [item.area, item.country],
      },
    });
    assert.equal(
      suggestions.countryCode.recommendedValue,
      item.countryCode
    );
    assert.equal(
      suggestions.destinationKey.recommendedValue,
      item.destinationKey
    );
  }
});

test('Seoul address fallback respects explicit evidence of a different Korean region', () => {
  const country = { longText: '대한민국', shortText: 'KR', types: ['country'] };
  const gangnam = buildCandidateLocationSuggestions({
    candidate: {
      formattedAddress: '대한민국 서울특별시 강남구',
      addressComponents: [country],
    },
  });
  assert.equal(gangnam.destinationKey.recommendedValue, 'seoul');
  assert.equal(gangnam.destinationKey.options[0].confidence, 'medium');

  const otherRegion = buildCandidateLocationSuggestions({
    candidate: {
      formattedAddress: 'Seoul Road, Busan, South Korea',
      addressComponents: [
        { longText: 'Seoul', types: ['route'] },
        { longText: 'Busan', types: ['administrative_area_level_1'] },
        country,
      ],
    },
  });
  assert.equal(otherRegion.countryCode.recommendedValue, 'KR');
  assert.equal(otherRegion.destinationKey.recommendedValue, null);
  assert.deepEqual(otherRegion.destinationKey.options, []);
});

test('Candidate taxonomy suggestions fail closed for unsupported or unmapped addresses', () => {
  const suggestions = buildCandidateLocationSuggestions({
    currentCountryCode: 'TH',
    currentDestinationKey: 'khao-yai',
    candidate: {
      formattedAddress: 'Pak Chong, Nakhon Ratchasima, Thailand',
      addressComponents: [
        {
          longText: 'Nakhon Ratchasima',
          shortText: 'Nakhon Ratchasima',
          types: ['administrative_area_level_1'],
        },
        {
          longText: 'Thailand',
          shortText: 'TH',
          types: ['country'],
        },
      ],
    },
  });

  assert.equal(suggestions.countryCode.recommendedValue, 'TH');
  assert.equal(suggestions.destinationKey.recommendedValue, null);
  assert.deepEqual(suggestions.destinationKey.options, []);
  assert.equal(suggestions.destinationKey.comparison, 'unavailable');

  const unsupportedCountry = buildCandidateLocationSuggestions({
    currentCountryCode: '',
    currentDestinationKey: '',
    candidate: {
      formattedAddress: 'Pattaya Street, Singapore',
      addressComponents: [
        {
          longText: 'Pattaya',
          shortText: 'Pattaya',
          types: ['route'],
        },
        {
          longText: 'Singapore',
          shortText: 'SG',
          types: ['country'],
        },
      ],
    },
  });
  assert.equal(unsupportedCountry.countryCode.observedValue, 'SG');
  assert.equal(unsupportedCountry.countryCode.recommendedValue, null);
  assert.deepEqual(unsupportedCountry.destinationKey.options, []);

  const osaka = buildCandidateLocationSuggestions({
    candidate: {
      formattedAddress: 'Chuo Ward, Osaka, Japan',
      addressComponents: [
        { longText: 'Osaka', shortText: 'Osaka', types: ['administrative_area_level_1'] },
        { longText: 'Japan', shortText: 'JP', types: ['country'] },
      ],
    },
  });
  assert.equal(osaka.countryCode.recommendedValue, 'JP');
  assert.equal(osaka.destinationKey.recommendedValue, null);
  assert.deepEqual(osaka.destinationKey.options, []);
});

test('resolve dry-run defaults to legacy Place ID refresh and never writes Notion', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/v1/pages/')) return jsonResponse(page());
    if (String(url).includes('/place/details/json')) {
      return jsonResponse({
        status: 'OK',
        result: {
          place_id: 'ChIJcurrent',
          name: 'Han Wang Shrine',
          formatted_address: 'Bangkok',
          address_components: [
            {
              long_name: 'Bangkok',
              short_name: 'Bangkok',
              types: ['administrative_area_level_1'],
            },
            {
              long_name: 'Thailand',
              short_name: 'TH',
              types: ['country'],
            },
          ],
          geometry: {
            location: { lat: 13.7329, lng: 100.5122 },
          },
          business_status: 'OPERATIONAL',
          types: ['place_of_worship'],
        },
      });
    }
    if (String(url).includes('/data_sources/')) {
      return jsonResponse({ results: [page()] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const result = await resolvePageDryRun({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    googlePlacesKey: 'google-test-key',
    fetchImpl,
    now: new Date('2026-07-19T08:00:00.000Z'),
    randomUUIDImpl: () => '00000000-0000-4000-8000-000000000001',
  });

  assert.equal(result.mode, 'dry-run');
  assert.equal(result.writePerformed, false);
  assert.equal(result.resolver.result, 'place_id_candidate');
  assert.equal(result.resolver.candidateSource, 'existing_place_id');
  assert.equal(result.resolver.apiMode, 'places_legacy');
  assert.equal(result.page.countryCode, 'TH');
  assert.equal(result.page.destinationKey, 'bangkok');
  assert.equal(
    result.resolver.candidates[0].locationSuggestions.countryCode
      .recommendedValue,
    'TH'
  );
  assert.equal(
    result.resolver.candidates[0].locationSuggestions.destinationKey
      .recommendedValue,
    'bangkok'
  );
  assert.match(
    new URL(
      calls.find(({ url }) => url.includes('/place/details/json')).url
    ).searchParams.get('fields'),
    /address_components/
  );
  assert.equal(result.proposedPatch['Candidate Summary'], '[Candidate Ready]');
  assert.match(result.proposedPatch['Candidate Maps URL'], /query_place_id=ChIJcurrent/);

  const payload = JSON.parse(
    result.proposedPatch['Candidate Payload'].slice('lv2:'.length)
  );
  assert.equal(payload.placeId, 'ChIJcurrent');
  assert.equal(payload.coordinateReviewRequired, false);
  assert.equal(
    payload.reviewRunId,
    'review-00000000-0000-4000-8000-000000000001'
  );
  assert.equal(
    calls.some(({ options }) => (options.method || 'GET') === 'PATCH'),
    false
  );
});

test('resolve marks a single candidate over 500 metres away as requiring coordinate correction', async () => {
  const fetchImpl = async (url) => {
    const value = String(url);
    if (value.includes('/v1/pages/')) return jsonResponse(page());
    if (value.includes('/place/details/json')) {
      return jsonResponse({
        status: 'OK',
        result: {
          place_id: 'ChIJcurrent',
          name: 'Han Wang Shrine',
          formatted_address: 'Bangkok',
          geometry: {
            location: { lat: 13.71, lng: 100.54 },
          },
          business_status: 'OPERATIONAL',
        },
      });
    }
    if (value.includes('/data_sources/')) {
      return jsonResponse({ results: [page()] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const result = await resolvePageDryRun({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    googlePlacesKey: 'google-test-key',
    fetchImpl,
    now: new Date('2026-07-19T08:00:00.000Z'),
    randomUUIDImpl: () => '00000000-0000-4000-8000-000000000091',
  });
  const payload = JSON.parse(
    result.proposedPatch['Candidate Payload'].slice('lv2:'.length)
  );

  assert.equal(result.resolver.candidates[0].distanceRisk, 'high');
  assert.equal(payload.coordinateReviewRequired, true);
  assert.equal(
    result.proposedPatch['Candidate Summary'],
    '[Candidate Ready] [Coordinate Correction Required]'
  );
});

test('resolve dry-run falls back to legacy Places when Places New is forbidden', async () => {
  const fetchImpl = async (url) => {
    const value = String(url);
    if (value.includes('/v1/pages/')) return jsonResponse(page());
    if (value.includes('places.googleapis.com/v1/places/ChIJcurrent')) {
      return jsonResponse(
        { error: { status: 'PERMISSION_DENIED' } },
        403
      );
    }
    if (value.includes('/place/details/json')) {
      return jsonResponse({
        status: 'OK',
        result: {
          place_id: 'ChIJcurrent',
          name: 'Han Wang Shrine',
          formatted_address: 'Bangkok',
          geometry: {
            location: { lat: 13.7329, lng: 100.5122 },
          },
          business_status: 'OPERATIONAL',
          types: ['place_of_worship'],
        },
      });
    }
    if (value.includes('/data_sources/')) {
      return jsonResponse({ results: [page()] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const result = await resolvePageDryRun({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    googlePlacesKey: 'google-test-key',
    fetchImpl,
    now: new Date('2026-07-19T08:00:00.000Z'),
    randomUUIDImpl: () => '00000000-0000-4000-8000-000000000003',
    placesApiMode: 'auto',
  });

  assert.equal(result.resolver.result, 'place_id_candidate');
  assert.equal(result.resolver.apiMode, 'places_legacy');
  assert.equal(result.resolver.candidates[0].placeId, 'ChIJcurrent');
});

test('duplicate Place IDs are blocked before a candidate patch can be written', async () => {
  const duplicate = page({
    id: '4b2d3426-9fb3-921d-a925-ea6151d76027',
    properties: {
      ...page().properties,
      Name: title('Different location'),
      Slug: richText('different-location'),
    },
  });
  const fetchImpl = async (url) => {
    const value = String(url);
    if (value.includes('/v1/pages/')) return jsonResponse(page());
    if (value.includes('/v1/places/ChIJcurrent')) {
      return jsonResponse({
        id: 'ChIJcurrent',
        displayName: { text: 'Example Candidate' },
        location: { latitude: 13.7, longitude: 100.5 },
      });
    }
    if (value.includes('/data_sources/')) {
      return jsonResponse({ results: [page(), duplicate] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const result = await resolvePageDryRun({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    googlePlacesKey: 'google-test-key',
    fetchImpl,
    now: new Date('2026-07-19T08:00:00.000Z'),
    randomUUIDImpl: () => '00000000-0000-4000-8000-000000000004',
    placesApiMode: 'auto',
  });

  const payload = JSON.parse(
    result.proposedPatch['Candidate Payload'].slice('lv2:'.length)
  );
  assert.equal(result.resolver.result, 'error');
  assert.equal(payload.errorCode, 'duplicate_place_id');
  assert.equal(Object.hasOwn(payload, 'placeId'), false);
  assert.equal(result.resolver.duplicatePages[0].slug, 'different-location');
});

test('resolve dry-run fails closed for a page outside the allowlisted Locations database', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return jsonResponse(
      page({
        parent: {
          type: 'data_source_id',
          data_source_id: OTHER_DATA_SOURCE_ID,
        },
      })
    );
  };

  await assert.rejects(
    resolvePageDryRun({
      pageReference: PAGE_ID,
      notionApiKey: 'notion-test-key',
      googlePlacesKey: 'google-test-key',
      fetchImpl,
    }),
    /not allowlisted/
  );
  assert.equal(calls.length, 1);
});

test('resolve dry-run can inspect an explicitly allowlisted formal page without writing', async () => {
  const formalPage = page({
    parent: {
      type: 'data_source_id',
      data_source_id: FORMAL_DATA_SOURCE_ID,
    },
  });
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const value = String(url);
    const method = options.method || 'GET';
    calls.push({ url: value, method });
    if (value.includes('/v1/pages/') && method === 'GET') {
      return jsonResponse(formalPage);
    }
    if (value.includes('/place/details/json')) {
      return jsonResponse({
        status: 'OK',
        result: {
          place_id: 'ChIJcurrent',
          name: 'Han Wang Shrine',
          formatted_address: 'Bangkok',
          geometry: {
            location: { lat: 13.7329, lng: 100.5122 },
          },
          business_status: 'OPERATIONAL',
        },
      });
    }
    if (value.includes('/data_sources/')) {
      return jsonResponse({ results: [formalPage] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const result = await resolvePageDryRun({
    pageReference: PAGE_ID,
    notionApiKey: 'formal-read-key',
    googlePlacesKey: 'google-test-key',
    expectedDataSourceId: FORMAL_DATA_SOURCE_ID,
    fetchImpl,
    now: new Date('2026-07-19T08:00:00.000Z'),
    randomUUIDImpl: () => '00000000-0000-4000-8000-000000000099',
  });

  assert.equal(result.page.dataSourceId, FORMAL_DATA_SOURCE_ID);
  assert.equal(result.writePerformed, false);
  assert.equal(result.resolver.apiMode, 'places_legacy');
  assert.equal(calls.some(({ method }) => method === 'PATCH'), false);
});

test('multiple Text Search results produce ambiguous payload without a Place ID', async () => {
  const pageWithoutPlaceId = page();
  pageWithoutPlaceId.properties['Google Place ID'] = richText('');

  const fetchImpl = async (url) => {
    if (String(url).includes('/v1/pages/')) {
      return jsonResponse(pageWithoutPlaceId);
    }
    if (String(url).endsWith('/places:searchText')) {
      return jsonResponse({
        places: [
          {
            id: 'ChIJone',
            displayName: { text: 'One' },
            location: { latitude: 13.7, longitude: 100.5 },
          },
          {
            id: 'ChIJtwo',
            displayName: { text: 'Two' },
            location: { latitude: 13.8, longitude: 100.6 },
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const result = await resolvePageDryRun({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    googlePlacesKey: 'google-test-key',
    fetchImpl,
    now: new Date('2026-07-19T08:00:00.000Z'),
    randomUUIDImpl: () => '00000000-0000-4000-8000-000000000002',
    placesApiMode: 'auto',
  });

  const payload = JSON.parse(
    result.proposedPatch['Candidate Payload'].slice('lv2:'.length)
  );
  assert.equal(result.resolver.result, 'ambiguous');
  assert.equal(result.proposedPatch['Candidate Summary'], '[Multiple Candidates]');
  assert.equal(Object.hasOwn(payload, 'placeId'), false);
  assert.equal(result.resolver.candidates.length, 2);
  assert.match(
    result.resolver.candidates[0].mapsUrl,
    /query_place_id=ChIJone/
  );
  assert.match(
    result.resolver.candidates[1].mapsUrl,
    /query_place_id=ChIJtwo/
  );
  assert.notEqual(
    result.resolver.candidates[0].mapsUrl,
    result.resolver.candidates[1].mapsUrl
  );
});

test('legacy Text Search enriches Candidate suggestions with Place Details address components', async () => {
  const pageWithoutPlaceId = page();
  pageWithoutPlaceId.properties['Google Place ID'] = richText('');
  let detailsCalls = 0;

  const fetchImpl = async (url) => {
    const value = String(url);
    if (value.includes('/v1/pages/')) {
      return jsonResponse(pageWithoutPlaceId);
    }
    if (value.includes('/place/textsearch/json')) {
      return jsonResponse({
        status: 'OK',
        results: [
          {
            place_id: 'ChIJsearched',
            name: 'Searched place',
            formatted_address: 'Bangkok, Thailand',
            geometry: {
              location: { lat: 13.7, lng: 100.5 },
            },
            business_status: 'OPERATIONAL',
          },
        ],
      });
    }
    if (value.includes('/place/details/json')) {
      detailsCalls += 1;
      return jsonResponse({
        status: 'OK',
        result: {
          place_id: 'ChIJsearched',
          name: 'Searched place',
          formatted_address: 'Bangkok, Thailand',
          address_components: [
            {
              long_name: 'Bangkok',
              short_name: 'Bangkok',
              types: ['administrative_area_level_1'],
            },
            {
              long_name: 'Thailand',
              short_name: 'TH',
              types: ['country'],
            },
          ],
          geometry: {
            location: { lat: 13.7, lng: 100.5 },
          },
          business_status: 'OPERATIONAL',
        },
      });
    }
    if (value.includes('/data_sources/')) {
      return jsonResponse({ results: [pageWithoutPlaceId] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const result = await resolvePageDryRun({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    googlePlacesKey: 'google-test-key',
    fetchImpl,
    now: new Date('2026-07-19T08:00:00.000Z'),
    randomUUIDImpl: () => '00000000-0000-4000-8000-000000000004',
  });

  assert.equal(detailsCalls, 1);
  assert.equal(result.resolver.result, 'place_id_candidate');
  assert.equal(
    result.resolver.candidates[0].locationSuggestions.countryCode
      .recommendedValue,
    'TH'
  );
  assert.equal(
    result.resolver.candidates[0].locationSuggestions.destinationKey
      .recommendedValue,
    'bangkok'
  );
});

test('resolve CLI is always a dry-run and accepts only legacy Places', () => {
  const expected = {
    command: 'resolve',
    pageReference: PAGE_ID,
    mode: 'dry-run',
    placesApiMode: 'legacy',
  };
  for (const args of [
    ['--page', PAGE_ID],
    [`--page=${PAGE_ID}`, '--dry-run'],
    ['--page', PAGE_ID, '--places-api', 'legacy'],
    ['--page', PAGE_ID, '--places-api=legacy'],
  ]) {
    assert.deepEqual(parseRunnerArgs(['resolve', ...args]), expected);
  }
  assert.throws(
    () =>
      parseRunnerArgs([
        'resolve',
        '--page',
        PAGE_ID,
        '--places-api',
        'auto',
      ]),
    /must be legacy/
  );
  assert.throws(() => parseRunnerArgs(['resolve']), /--page is required/);
});

test('retired Notion write commands are rejected before any request', () => {
  for (const flag of ['--write', '--confirm']) {
    assert.throws(
      () => parseRunnerArgs(['resolve', '--page', PAGE_ID, flag]),
      new RegExp(`Unknown argument: ${flag}`)
    );
  }
  for (const args of [
    ['apply', '--page', PAGE_ID],
    ['apply', '--page', PAGE_ID, '--confirm'],
    ['lock', 'inspect', '--page', PAGE_ID],
    ['lock', 'clear', '--page', PAGE_ID, '--confirm'],
  ]) {
    assert.throws(
      () => parseRunnerArgs(args),
      /Usage: location:verify -- <resolve\|validate\|production-preflight>/
    );
  }
});

test('validate CLI accepts only the explicit all mode', () => {
  assert.deepEqual(parseRunnerArgs(['validate', '--all']), {
    command: 'validate',
    mode: 'all',
  });
  assert.throws(() => parseRunnerArgs(['validate']), /validate --all/);
  assert.throws(
    () => parseRunnerArgs(['validate', '--all', '--page', PAGE_ID]),
    /validate --all/
  );
});

test('production-preflight CLI is explicit and has no write mode', () => {
  assert.deepEqual(
    parseRunnerArgs([
      'production-preflight',
      '--page',
      PAGE_ID,
      '--dry-run',
    ]),
    {
      command: 'production-preflight',
      pageReference: PAGE_ID,
      mode: 'dry-run',
    }
  );
  assert.deepEqual(
    parseRunnerArgs(['production-preflight', `--page=${PAGE_ID}`]),
    {
      command: 'production-preflight',
      pageReference: PAGE_ID,
      mode: 'dry-run',
    }
  );
  assert.throws(
    () =>
      parseRunnerArgs([
        'production-preflight',
        '--page',
        PAGE_ID,
        '--write',
      ]),
    /read-only/
  );
  assert.throws(
    () =>
      parseRunnerArgs([
        'production-preflight',
        '--page',
        PAGE_ID,
        '--confirm',
      ]),
    /read-only/
  );
});

test('production preflight reads one formal page and previews conservative migration without writes', async () => {
  const formalPage = page();
  formalPage.parent.data_source_id = FORMAL_DATA_SOURCE_ID;
  formalPage.properties.Status = select('Verified');
  for (const field of [
    'Branch Group',
    'Coordinates Approx',
    'Origin',
    'Review Needed',
    'Candidate Summary',
    'Candidate Maps URL',
    'Coordinate Type',
    'Review Decision',
    'Verification Note',
    'Last Verified',
    'Candidate Payload',
    'Apply Metadata',
    'Rejected Place IDs',
    'Place ID Checked At',
  ]) {
    delete formalPage.properties[field];
  }
  const calls = [];
  const result = await productionPreflightPage({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    fetchImpl: async (url, options = {}) => {
      calls.push({
        url: String(url),
        method: options.method || 'GET',
        authorization: options.headers.Authorization,
      });
      return jsonResponse(formalPage);
    },
  });

  assert.deepEqual(result.proposedPatch, {
    Status: 'Paused',
    'Review Needed': '__YES__',
  });
  assert.equal(result.schema.formalFieldCount, 17);
  assert.deepEqual(result.schema.missingFormalFields, []);
  assert.equal(result.schema.requiredWorkflowFieldCount, 3);
  assert.equal(result.schema.presentWorkflowFields.length, 0);
  assert.equal(result.schema.missingWorkflowFields.length, 3);
  assert.equal(result.schema.expectedPropertyCount, 20);
  assert.deepEqual(result.schema.wrongPropertyTypes, []);
  assert.equal(result.gates.formalReadBoundary, true);
  assert.equal(result.gates.canaryWriteReady, false);
  assert.equal(result.gates.formalWriteCredentialConsumed, false);
  assert.equal(result.writePerformed, false);
  assert.deepEqual(calls, [
    {
      url: `https://api.notion.com/v1/pages/${parsePageReference(PAGE_ID)}`,
      method: 'GET',
      authorization: 'Bearer notion-test-key',
    },
  ]);
});

test('production preflight accepts the current 20-property formal schema', async () => {
  const formalPage = page();
  formalPage.parent.data_source_id = FORMAL_DATA_SOURCE_ID;
  formalPage.properties.Status = select('Published');
  for (const field of [
    'Branch Group',
    'Coordinates Approx',
    'Origin',
    'Candidate Summary',
    'Candidate Maps URL',
    'Coordinate Type',
    'Review Decision',
    'Candidate Payload',
    'Apply Metadata',
    'Rejected Place IDs',
    'Place ID Checked At',
  ]) {
    delete formalPage.properties[field];
  }

  const result = await productionPreflightPage({
    pageReference: PAGE_ID,
    notionApiKey: 'notion-test-key',
    fetchImpl: async () => jsonResponse(formalPage),
  });

  assert.deepEqual(result.proposedPatch, {});
  assert.deepEqual(result.schema, {
    formalFieldCount: 17,
    missingFormalFields: [],
    requiredWorkflowFieldCount: 3,
    presentWorkflowFields: [
      'Review Needed',
      'Verification Note',
      'Last Verified',
    ],
    missingWorkflowFields: [],
    expectedPropertyCount: 20,
    wrongPropertyTypes: [],
    unexpectedProperties: [],
    statusOptions: {
      checked: false,
      ok: true,
      missing: [],
      unexpected: [],
      wrongColors: [],
    },
    typeOptions: {
      checked: false,
      ok: true,
      missing: [],
      unexpected: [],
      wrongColors: [],
    },
    countryOptions: {
      checked: false,
      ok: true,
      missing: [],
      unexpected: [],
      wrongColors: [],
    },
    destinationOptions: {
      checked: false,
      ok: true,
      missing: [],
      unexpected: [],
      wrongColors: [],
    },
  });
  assert.equal(result.gates.canaryWriteReady, true);
  assert.equal(result.writePerformed, false);
});

test('production preflight fails closed before reading without NOTION_API_KEY', async () => {
  let called = false;
  await assert.rejects(
    () =>
      productionPreflightPage({
        pageReference: PAGE_ID,
        fetchImpl: async () => {
          called = true;
          throw new Error('must not fetch');
        },
      }),
    /Missing NOTION_API_KEY/
  );
  assert.equal(called, false);
});

test('production preflight rejects a page outside the allowlisted Locations database and never writes', async () => {
  const calls = [];
  const outsidePage = page();
  outsidePage.parent.data_source_id = OTHER_DATA_SOURCE_ID;
  await assert.rejects(
    () =>
      productionPreflightPage({
        pageReference: PAGE_ID,
        notionApiKey: 'notion-test-key',
        fetchImpl: async (url, options = {}) => {
          calls.push({ method: options.method || 'GET', url: String(url) });
          return jsonResponse(outsidePage);
        },
      }),
    /not formal allowlist/
  );
  assert.deepEqual(
    calls.map(({ method }) => method),
    ['GET']
  );
});

test('validate data-source reader paginates with POST and never writes', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const body = JSON.parse(options.body);
    calls.push({
      url: String(url),
      method: options.method,
      body,
    });
    if (!body.start_cursor) {
      return jsonResponse({
        results: [{ id: 'page-1' }],
        has_more: true,
        next_cursor: 'cursor-2',
      });
    }
    return jsonResponse({
      results: [{ id: 'page-2' }],
      has_more: false,
      next_cursor: null,
    });
  };
  const pages = await queryAllNotionDataSourcePages({
    dataSourceId: FORMAL_DATA_SOURCE_ID,
    notionApiKey: 'notion-test-key',
    fetchImpl,
  });
  assert.deepEqual(
    pages.map(({ id }) => id),
    ['page-1', 'page-2']
  );
  assert.deepEqual(
    calls.map(({ method }) => method),
    ['POST', 'POST']
  );
  assert.equal(calls[0].body.page_size, 100);
  assert.equal(calls[1].body.start_cursor, 'cursor-2');
  assert.equal(calls.some(({ method }) => method === 'PATCH'), false);
});

test('validate all fails closed without NOTION_API_KEY', async () => {
  let called = false;
  await assert.rejects(
    () =>
      validateAllLocations({
        fetchImpl: async () => {
          called = true;
          throw new Error('must not query without a credential');
        },
      }),
    /Missing NOTION_API_KEY/
  );
  assert.equal(called, false);
});

test('validate all queries only the single formal Locations database with NOTION_API_KEY', async () => {
  const calls = [];
  const formalPage = page();
  formalPage.properties.Status = select('Published');
  formalPage.properties['Review Needed'] = {
    type: 'checkbox',
    checkbox: false,
  };
  formalPage.properties['Last Verified'] = {
    type: 'date',
    date: { start: '2026-07-29T10:00:00.000Z' },
  };
  const schemaProperties = Object.fromEntries(
    CURRENT_FORMAL_LOCATION_PROPERTIES.map((name) => [
      name,
      { type: CURRENT_FORMAL_LOCATION_PROPERTY_TYPES[name] },
    ])
  );
  schemaProperties.Status.select = {
    options: CURRENT_FORMAL_STATUS_OPTIONS.map((option) => ({ ...option })),
  };
  schemaProperties.Type.select = {
    options: CURRENT_FORMAL_TYPE_OPTIONS.map((option) => ({ ...option })),
  };
  schemaProperties['Country Code'].select = {
    options: CURRENT_FORMAL_COUNTRY_OPTIONS.map((option) => ({ ...option })),
  };
  schemaProperties['Destination Key'].select = {
    options: CURRENT_FORMAL_DESTINATION_OPTIONS.map((option) => ({
      ...option,
    })),
  };
  const fetchImpl = async (url, options = {}) => {
    calls.push({
      url: String(url),
      method: options.method || 'GET',
      authorization: options.headers.Authorization,
    });
    if (!options.method) {
      return jsonResponse({ properties: schemaProperties });
    }
    return jsonResponse({
      results: [formalPage],
      has_more: false,
      next_cursor: null,
    });
  };
  const result = await validateAllLocations({
    notionApiKey: 'notion-test-key',
    fetchImpl,
    snapshotPolicy: {
      policyId: 'test-policy',
      minimumRowCount: 1,
      protectedSlugs: ['han-wang-miao'],
      deletionManifest: [],
    },
    committedSnapshotCsv: buildSnapshotCsv([formalPage]),
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url.includes(FORMAL_DATA_SOURCE_ID), true);
  assert.equal(calls[0].authorization, 'Bearer notion-test-key');
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].url.includes(FORMAL_DATA_SOURCE_ID), true);
  assert.equal(result.mode, 'live');
  assert.equal(result.writePerformed, false);
  assert.equal(result.dataSource, FORMAL_DATA_SOURCE_ID);
  assert.equal(result.rowCount, 1);
  assert.equal(result.schema.propertyCount, 20);
  assert.deepEqual(result.typeCounts, { LingOrm: 1 });
  assert.equal(result.checks.policy.ok, true);
  assert.equal(result.checks.live.ok, true);
  assert.equal(result.checks.snapshot.ok, true);
});

test('validation report exposes all four layers, Type counts, and warnings', () => {
  const report = formatValidationReport({
    ok: true,
    dataSource: FORMAL_DATA_SOURCE_ID,
    rowCount: 2,
    schema: { propertyCount: 20, expectedPropertyCount: 20 },
    checks: {
      schema: { ok: true },
      policy: {
        ok: true,
        minimumRowCount: 1,
        protectedSlugCount: 1,
      },
      live: { ok: true, issueCount: 0, warningCount: 1 },
      snapshot: {
        ok: true,
        liveRowCount: 2,
        committedRowCount: 2,
        changedSlugCount: 0,
        changedFieldCount: 0,
        addedSlugCount: 0,
        removedSlugCount: 0,
      },
    },
    statusCounts: { Published: 1, Paused: 1 },
    typeCounts: { LingOrm: 1, '(blank)': 1 },
    warnings: [{
      layer: 'live',
      code: 'TYPE_MISSING',
      slug: 'paused',
      field: 'Type',
      message: 'Type is blank',
    }],
    issues: [],
  });
  assert.match(report, /Schema: PASS/);
  assert.match(report, /Committed snapshot: PASS/);
  assert.match(report, /Type distribution/);
  assert.match(report, /Warnings: 1/);
  assert.match(report, /\[live:TYPE_MISSING\]/);
});
