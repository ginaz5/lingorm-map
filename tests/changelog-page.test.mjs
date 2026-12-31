import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { T } from '../src/core/i18n.js';
import {
  CHANGELOG,
  CURRENT_CHANGELOG_RELEASE_ID,
  formatChangelogDate,
  groupChangelogByDate,
  localizeChangelogItem,
} from '../src/features/changelog-data.js';

test('changelog data is newest-first and has bilingual copy', () => {
  assert.ok(CHANGELOG.length > 3);
  for (let index = 1; index < CHANGELOG.length; index += 1) {
    assert.ok(CHANGELOG[index - 1].publishTime >= CHANGELOG[index].publishTime);
  }

  const latest = CHANGELOG[0];
  assert.equal(new Date(latest.publishTime).getUTCFullYear(), 2026);
  assert.equal(localizeChangelogItem(latest, 'zh').title, '找你附近的地點');
  assert.equal(localizeChangelogItem(latest, 'en').title, 'Find places near you');
  assert.equal(new Set(CHANGELOG.map(item => item.id)).size, CHANGELOG.length);
  for (const item of CHANGELOG) {
    for (const language of ['zh', 'en']) {
      const localized = localizeChangelogItem(item, language);
      assert.ok(localized.title && localized.description && localized.badge);
    }
  }

  const currentReleaseItems = CHANGELOG.filter(
    item => item.releaseId === CURRENT_CHANGELOG_RELEASE_ID,
  );
  assert.equal(CURRENT_CHANGELOG_RELEASE_ID, '2026-12-31-nearby-places');
  assert.deepEqual(currentReleaseItems.map(item => item.id), ['fix-014', 'feat-031']);
  assert.deepEqual(
    CHANGELOG.filter(item => item.releaseId === '2026-12-30-first-visit-guide').map(item => item.id),
    ['feat-029', 'feat-030', 'fix-013'],
  );
  assert.deepEqual(
    CHANGELOG.filter(item => item.releaseId === '2026-12-27-list-drag-favorites-and-search').map(item => item.id),
    ['fix-011', 'fix-009', 'fix-010', 'fix-012'],
  );
  assert.deepEqual(
    CHANGELOG.filter(item => item.releaseId === '2026-12-15-usd-twd-compare').map(item => item.id),
    ['feat-027', 'feat-028'],
  );
  assert.ok(currentReleaseItems.every(item => item.publishTime === latest.publishTime));
  assert.ok(currentReleaseItems.every(item =>
    item.title.zh && item.title.en && item.description.zh && item.description.en));
  assert.deepEqual(
    CHANGELOG.filter(item => item.releaseId === '2026-11-28-map-first-layout')
      .map(item => item.id),
    ['feat-024', 'feat-025', 'feat-026', 'fix-007', 'fix-008'],
  );
  assert.deepEqual(
    CHANGELOG.filter(item => item.releaseId === '2026-10-31-orange-rates-home-and-resources')
      .map(item => item.id),
    ['feat-020', 'feat-021', 'feat-022', 'feat-023'],
  );
  assert.deepEqual(
    CHANGELOG.filter(item => item.releaseId === '2026-09-28-mobile-filters-and-map-updates')
      .map(item => item.id),
    ['feat-016', 'feat-017', 'feat-018', 'fix-006', 'feat-019'],
  );
  assert.equal(
    CHANGELOG.filter(item => item.releaseId === '2026-09-25-exchange-and-resources').length,
    3,
  );
  assert.equal(
    CHANGELOG.filter(item => item.releaseId === '2026-07-30-pr-2').length,
    7,
  );
});

test('changelog entries with the same UTC date share one group', () => {
  const groups = groupChangelogByDate(CHANGELOG);

  assert.equal(groups[0].dateKey, '2026-12-31');
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[1].dateKey, '2026-12-30');
  assert.equal(groups[1].items.length, 3);
  assert.equal(groups[2].dateKey, '2026-12-27');
  assert.equal(groups[2].items.length, 4);
  assert.equal(groups[3].dateKey, '2026-12-15');
  assert.equal(groups[3].items.length, 2);
  assert.equal(groups[4].dateKey, '2026-11-28');
  assert.equal(groups[4].items.length, 5);
  assert.equal(groups[5].dateKey, '2026-10-31');
  assert.equal(groups[5].items.length, 4);
  assert.equal(groups[6].dateKey, '2026-09-28');
  assert.equal(groups[6].items.length, 5);
  assert.equal(groups[7].dateKey, '2026-09-25');
  assert.equal(groups[7].items.length, 3);
  assert.equal(groups[8].dateKey, '2026-08-09');
  assert.equal(groups[8].items.length, 3);
  assert.equal(groups[9].dateKey, '2026-07-30');
  assert.equal(groups[9].items.length, 7);
  assert.equal(groups.length < CHANGELOG.length, true);
});

test('changelog dates render in the selected language and UTC calendar day', () => {
  const publishTime = Date.parse('2026-07-21T00:00:00Z');
  assert.equal(formatChangelogDate(publishTime, 'zh'), '2026年7月21日');
  assert.equal(formatChangelogDate(publishTime, 'en'), 'July 21, 2026');
});

test('modal links to a dedicated changelog page with language and theme controls', async () => {
  const [indexHtml, changelogHtml, mainSrc, changelogSrc] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../changelog.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/changelog-page.js', import.meta.url), 'utf8'),
  ]);

  assert.match(indexHtml, /id="wn-changelog-link"[^>]+href="\.\/changelog\.html"/);
  assert.match(indexHtml, /id="changelog-btn"[^>]+href="\.\/changelog\.html"/);
  assert.doesNotMatch(mainSrc, /wn-changelog-link.+closeWhatsNew/);
  assert.match(changelogHtml, /id="changelog-list"/);
  assert.match(changelogHtml, /src="\/src\/changelog-page\.js"/);
  assert.match(changelogHtml, /id="changelog-lang-btn"/);
  assert.match(changelogHtml, /id="changelog-theme-btn"/);
  assert.match(changelogHtml, /href="\.\/index\.html"/);
  assert.match(changelogHtml, /LingOrm Map/);
  assert.doesNotMatch(changelogHtml, /Lingorm Map/);
  assert.match(T.zh.changelog_intro, /LingOrm Map/);
  assert.match(T.zh.changelog_page_title, /LingOrm Map/);
  assert.match(T.en.changelog_intro, /LingOrm Map/);
  assert.match(T.en.changelog_page_title, /LingOrm Map/);
  assert.match(changelogSrc, /changelog-lang-btn.+setAttribute\('aria-label'/);
  assert.match(changelogSrc, /changelog-theme-btn.+setAttribute\('aria-label'/);
  assert.match(changelogSrc, /groupChangelogByDate\(CHANGELOG\)/);
  assert.match(changelogSrc, /class="changelog-entry-items"/);
});
