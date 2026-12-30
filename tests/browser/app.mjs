import { expect, test as base } from '@playwright/test';
import { fixtureCache } from '../../scripts/exchange-rates-local.mjs';
import { CURRENT_CHANGELOG_RELEASE_ID } from '../../src/features/changelog-data.js';
import { FAKE_GOOGLE_MAPS, FAKE_HERE_MAPS } from './fake-maps.mjs';

const COLUMNS = ['Location Name', 'Location Name ZH', 'Thai / Alt Name', 'Google Maps URL', 'Category',
  'Notes', 'Notes ZH', 'Source URL', 'Source Tags', 'Verification Status', 'Lat', 'Lng', 'Icon',
  'Country Code', 'Destination Key', 'Type', 'Slug'];

/** A small fixed snapshot, so location updates never break these tests. */
const PLACES = [
  { slug: 'wallflowers-cafe', en: 'Wallflowers Café', zh: '壁花咖啡', category: 'Cafe', lat: 13.737, lng: 100.514 },
  { slug: 'siam-paragon', en: 'Siam Paragon', zh: '暹羅百麗宮', category: 'Mall', lat: 13.746, lng: 100.535 },
  { slug: 'noodle-shop', en: 'Noodle Shop', zh: '牛肉麵店', category: 'Restaurant', lat: 13.803, lng: 100.606 },
  { slug: 'tokyo-bakery', en: 'Tokyo Bakery', zh: '東京麵包', category: 'Bakery', lat: 35.681, lng: 139.767, country: 'JP', city: 'tokyo' },
  { slug: 'closed-place', en: 'Closed Place', zh: '已停業', category: 'Cafe', lat: 13.75, lng: 100.52, status: 'Paused' },
  { slug: 'superrich-thailand-10', en: 'SuperRich Test Branch', zh: '綠標測試分店', category: '', lat: 13.748, lng: 100.54, type: 'Currency Exchange' },
];

export const SNAPSHOT = [COLUMNS, ...PLACES.map(place => [
  place.en, place.zh, '', '', place.category, '', '', '', '', place.status ?? 'Published', place.lat, place.lng, '📍',
  place.country ?? 'TH', place.city ?? 'bangkok', place.type ?? 'LingOrm', place.slug,
])].map(row => row.map(cell => `"${cell}"`).join(',')).join('\n');

/**
 * `open()` loads the app with every API and map SDK replaced, and `app` records
 * what it asked for. A test fails if the page throws or reaches any other host.
 */
export const test = base.extend({
  app: async ({ page, context }, use) => {
    const errors = [];
    const unexpected = [];
    const requests = [];
    page.on('pageerror', error => errors.push(error.message));

    const app = {
      requests,
      /**
       * Opens as someone who has seen the guide and the latest update, so no
       * dialog covers the page. `returning: false` starts from empty storage.
       * @param {{ path?: string, storage?: Record<string, string>, google?: 'ready'|'hangs', returning?: boolean }} [options]
       */
      async open({ path = '/', storage = {}, google = 'ready', returning = true } = {}) {
        const seen = returning ? {
          last_visit_time: '1', last_seen_changelog_release: CURRENT_CHANGELOG_RELEASE_ID, guide_seen: '1',
        } : {};
        await context.addInitScript(entries => {
          if (window.origin === 'null') return; // about:blank has no storage
          for (const [key, value] of entries) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
        }, Object.entries({ ...seen, ...storage }));
        const rates = fixtureCache();
        const api = {
          '/api/config': () => ({ googleMapsKey: 'fake', googleMapId: 'fake', hereApiKey: 'fake' }),
          '/api/exchange-rates': () => ({ schemaVersion: 1, checkedAt: new Date().toISOString(), enabled: true,
            controlVersion: rates.greenControl.controlVersion, snapshot: rates.snapshot }),
          '/api/exchange-rates-1965-cache': () => ({ schemaVersion: 1, checkedAt: new Date().toISOString(),
            enabled: true, controlVersion: rates.orangeControl.controlVersion, quotes: rates.quotes }),
        };
        await context.route('**/*', async route => {
          const url = new URL(route.request().url());
          requests.push(url.host === 'localhost:4173' ? url.pathname : url.host);
          if (url.host === 'localhost:4173') {
            if (url.pathname === '/api/locations') return route.fulfill({ contentType: 'text/csv', body: SNAPSHOT });
            if (api[url.pathname]) return route.fulfill({ json: api[url.pathname]() });
            return route.fallback();
          }
          if (url.host === 'maps.googleapis.com') {
            // A hanging request is simply never answered.
            return google === 'hangs' ? undefined : route.fulfill({ contentType: 'text/javascript', body: FAKE_GOOGLE_MAPS });
          }
          if (url.host === 'js.api.here.com') {
            return url.pathname.endsWith('.css') ? route.fulfill({ contentType: 'text/css', body: '' })
              : route.fulfill({ contentType: 'text/javascript', body: url.pathname.endsWith('mapsjs-core.js') ? FAKE_HERE_MAPS : '' });
          }
          // Analytics and web fonts are not needed; anything else is a mistake.
          if (!/(^|\.)(googletagmanager|google-analytics|googleapis|gstatic)\.com$/.test(url.host)) unexpected.push(url.href);
          return route.abort();
        });
        // A map script that never answers would also hold back the load event.
        await page.goto(path, { waitUntil: 'domcontentloaded' });
      },
      names: () => page.locator('.loc-card .card-name').allTextContents(),
      favorites: () => page.evaluate(() => JSON.parse(localStorage.getItem('favorites') ?? '[]')),
      favsInUrl: () => new URL(page.url()).searchParams.get('favs'),
    };
    await use(app);
    expect(errors, 'uncaught page errors').toEqual([]);
    expect(unexpected, 'requests to hosts these tests do not stub').toEqual([]);
  },
});

export { expect };
