import assert from 'node:assert/strict';
import test from 'node:test';

import { setLang } from '../src/core/i18n.js';
import { state } from '../src/core/state.js';
import {
  trackEvent,
  trackFanResourcesOpen,
  trackFavoriteToggle,
  trackFilterApply,
  trackLanguageChange,
  trackLocateResult,
  trackLocationAction,
  trackLocationOpen,
  trackSearchComplete,
  trackSheetView,
} from '../src/services/analytics.js';

const location = {
  id: 'sample-cafe',
  nameEn: 'Sample Cafe',
  nameZh: '範例咖啡廳',
  alt: '',
  catEn: 'Cafe',
  catZh: '咖啡廳',
  notesEn: '',
  notesZh: '',
  icon: '☕',
  lat: '13.7',
  lng: '100.5',
  maps: '',
  status: 'Published',
  src: '',
  approx: '',
  sourceUrl: '',
  countryCode: 'TH',
  destinationKey: 'bangkok',
  type: 'JKR Picks',
};

test('trackEvent is a no-op outside a browser context', () => {
  const previousWindow = globalThis.window;
  delete globalThis.window;

  try {
    assert.equal(trackEvent('test_event'), false);
  } finally {
    globalThis.window = previousWindow;
  }
});

test('location analytics queue stable dimensions and interaction details', () => {
  const previousWindow = globalThis.window;
  const previousLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );
  globalThis.window = { dataLayer: [] };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { setItem() {} },
  });

  try {
    setLang('en');
    state.provider = 'google';

    trackLocationOpen(location, 'map_marker');
    trackLocationAction(location, 'directions', 'popup');
    trackFavoriteToggle(location, 'add', 'list_card');

    const common = {
      location_id: 'sample-cafe',
      location_name: 'Sample Cafe',
      location_category: 'Cafe',
      location_type: 'JKR Picks',
      destination: 'bangkok',
      map_provider: 'google',
      ui_language: 'en',
    };
    assert.deepEqual(globalThis.window.dataLayer, [
      { ...common, interaction_source: 'map_marker', event: 'location_open' },
      {
        ...common,
        action: 'directions',
        interaction_source: 'popup',
        event: 'location_action',
      },
      {
        ...common,
        favorite_action: 'add',
        interaction_source: 'list_card',
        event: 'favorite_toggle',
      },
    ]);
  } finally {
    setLang('zh');
    state.provider = null;
    globalThis.window = previousWindow;
    if (previousLocalStorageDescriptor) {
      Object.defineProperty(
        globalThis,
        'localStorage',
        previousLocalStorageDescriptor,
      );
    } else {
      delete globalThis.localStorage;
    }
  }
});

test('trackEvent creates the GTM queue when it does not exist yet', () => {
  const previousWindow = globalThis.window;
  globalThis.window = {};

  try {
    assert.equal(trackEvent('early_event', { ready: true }), true);
    assert.deepEqual(globalThis.window.dataLayer, [
      { ready: true, event: 'early_event' },
    ]);
  } finally {
    globalThis.window = previousWindow;
  }
});

test('discovery and preference analytics exclude raw search and location data', () => {
  const previousWindow = globalThis.window;
  globalThis.window = { dataLayer: [] };
  state.provider = 'here';

  try {
    trackFilterApply('destination', 'destination:bangkok', 12, 'select', 2);
    trackSearchComplete(7, 0);
    trackLocateResult('denied');
    trackSheetView('peek', 'drag');
    trackLanguageChange('zh', 'en');
    trackFanResourcesOpen('side_menu');

    assert.deepEqual(globalThis.window.dataLayer, [
      {
        map_provider: 'here', ui_language: 'zh',
        filter_type: 'destination', filter_value: 'destination:bangkok',
        filter_action: 'select', selected_count: 2, result_count: 12,
        event: 'filter_apply',
      },
      {
        map_provider: 'here', ui_language: 'zh', query_length: 7,
        result_count: 0, has_results: false, event: 'search_complete',
      },
      {
        map_provider: 'here', ui_language: 'zh', result: 'denied',
        event: 'locate_result',
      },
      {
        map_provider: 'here', ui_language: 'zh', sheet_state: 'peek',
        interaction_source: 'drag', event: 'sheet_view',
      },
      {
        map_provider: 'here', ui_language: 'zh', from_language: 'zh',
        to_language: 'en', event: 'language_change',
      },
      {
        ui_language: 'zh', interaction_source: 'side_menu', event: 'fan_resources_open',
      },
    ]);

    const serialized = JSON.stringify(globalThis.window.dataLayer);
    assert.doesNotMatch(serialized, /latitude|longitude|query_text|search_term/);
  } finally {
    state.provider = null;
    globalThis.window = previousWindow;
  }
});

test('issue analytics record only opening and successful submission, never contact or message', async t => {
  const { openIssueModal, submitIssueReport } = await import('../src/features/forms.js');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const elements = {
    'issue-modal': { open: false, showModal() { this.open = true; }, close() { this.open = false; } }, 'issue-submit-btn': {}, 'issue-feedback': {},
    'issue-message': { value: '' }, 'issue-contact': { value: '' },
  };
  let ok = false;
  for (const [key, value] of Object.entries({
    document: { getElementById: id => elements[id] }, window: { dataLayer: [] },
    location: { hostname: 'example.org', href: 'https://example.org/' }, fetch: async () => ({ ok }),
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  openIssueModal();
  await submitIssueReport();
  elements['issue-message'].value = 'private message';
  elements['issue-contact'].value = 'private contact';
  await submitIssueReport();
  assert.deepEqual(window.dataLayer, [{ event: 'issue_report_open' }]);
  // Reopening after a failed send or an accidental Escape keeps the draft.
  elements['issue-modal'].open = false;
  openIssueModal();
  assert.equal(elements['issue-message'].value, 'private message');
  window.dataLayer.pop();
  ok = true;
  await submitIssueReport();
  assert.equal(elements['issue-message'].value, '');
  assert.equal(elements['issue-contact'].value, '');
  assert.deepEqual(window.dataLayer, [{ event: 'issue_report_open' }, { event: 'issue_report_submit' }]);
});
