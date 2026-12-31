import assert from 'node:assert/strict';
import test from 'node:test';
import { setLang } from '../src/core/i18n.js';

import {
  checkWhatsNew,
  closeWhatsNew,
  updateWhatsNewLangUI,
  WHATS_NEW_PREVIEW_LIMIT,
} from '../src/features/whats-new.js';
import {
  CHANGELOG,
  CURRENT_CHANGELOG_RELEASE_ID,
} from '../src/features/changelog-data.js';

function makeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    api: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  };
}

function installWhatsNewDom() {
  const dialog = {
    open: false,
    showModal() { this.open = true; },
    focus() {},
    close() { this.open = false; },
  };
  const elements = {
    'whats-new-modal': dialog,
    'wn-title': { textContent: '' },
    'wn-desc': { textContent: '' },
    'wn-got-it-btn': { textContent: '' },
    'wn-changelog-link': { textContent: '' },
    'wn-list': { innerHTML: '' },
  };
  globalThis.document = { getElementById: id => elements[id] ?? null };
  return { elements, dialog };
}

function installEnvironment({ lastVisit, seenRelease, shown } = {}) {
  const local = makeStorage({
    ...(lastVisit ? { last_visit_time: lastVisit } : {}),
    ...(seenRelease ? { last_seen_changelog_release: seenRelease } : {}),
  });
  const session = makeStorage(shown ? { whats_new_shown: shown } : {});
  globalThis.localStorage = local.api;
  globalThis.sessionStorage = session.api;
  const dom = installWhatsNewDom();
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = callback => { callback(); return 1; };
  return { local, session, dom, originalSetTimeout };
}

function cleanupEnvironment(originalSetTimeout) {
  globalThis.setTimeout = originalSetTimeout;
  delete globalThis.localStorage;
  delete globalThis.sessionStorage;
  delete globalThis.document;
}

test('checkWhatsNew records a first visit without opening the modal', () => {
  const env = installEnvironment();
  try {
    checkWhatsNew();

    assert.ok(Number(env.local.values.get('last_visit_time')) > 0);
    assert.equal(
      env.local.values.get('last_seen_changelog_release'),
      CURRENT_CHANGELOG_RELEASE_ID,
    );
    assert.equal(env.dom.dialog.open, false);
    assert.equal(env.dom.elements['wn-list'].innerHTML, '');
  } finally {
    cleanupEnvironment(env.originalSetTimeout);
  }
});

test('checkWhatsNew previews the current release with general update copy', () => {
  const env = installEnvironment({
    lastVisit: String(Date.parse('2026-07-30T12:00:00+08:00')),
  });
  try {
    checkWhatsNew();

    const currentReleaseItems = CHANGELOG.filter(
      item => item.releaseId === CURRENT_CHANGELOG_RELEASE_ID,
    );
    assert.equal(env.dom.dialog.open, true);
    assert.equal(WHATS_NEW_PREVIEW_LIMIT, 3);
    assert.equal(currentReleaseItems.length, 2);
    assert.equal(env.dom.elements['wn-title'].textContent, '✨ 最近更新');
    assert.equal(env.dom.elements['wn-desc'].textContent, '來看看上次造訪後的更新。');
    assert.equal(
      env.dom.elements['wn-list'].innerHTML.match(/class="wn-feat"/g)?.length,
      2,
    );
    assert.match(env.dom.elements['wn-list'].innerHTML, /找你附近的地點/);
    assert.match(env.dom.elements['wn-list'].innerHTML, /粉絲資源更好找、更好讀/);
    assert.match(env.dom.elements['wn-list'].innerHTML, /藍點是你的位置/);
    // Earlier releases are only in the full changelog.
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /新增使用說明/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /換匯店改為選了才顯示/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /更容易找到換匯和清單/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /手機上更容易拖曳清單/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /地圖不再一直停在載入中/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /帶美金還是台幣？/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /設定一次，每家分店都能比/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /像地圖 App 一樣瀏覽/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /加到主畫面/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /分享單一地點/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /拖曳地圖時，清單自動收合/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /選單與深色地圖更清楚/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /新增橘標分店與匯率/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /點標題回到完整地圖/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /新增杜拜與佛統府目的地支援/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /手機版新增篩選面板/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /手機地圖彈窗置中，地點筆記更好讀/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /新增東京目的地與更多踩點/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /新增 SuperRich Thailand 換匯地圖/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /手機版篩選與卡片定位更順手/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /更注重隱私的互動分析/);
    assert.doesNotMatch(env.dom.elements['wn-list'].innerHTML, /篩選新增「標籤」與「目的地」/);
    assert.equal(env.dom.elements['wn-changelog-link'].textContent, '查看完整更新紀錄');
  } finally {
    cleanupEnvironment(env.originalSetTimeout);
  }
});

test('checkWhatsNew shows earlier visitors only the current release and refreshes it in English', () => {
  const env = installEnvironment({
    lastVisit: String(Date.parse('2026-11-01T12:00:00Z')),
    seenRelease: '2026-10-31-orange-rates-home-and-resources',
  });
  try {
    checkWhatsNew();
    assert.equal(env.dom.dialog.open, true);

    setLang('en');
    updateWhatsNewLangUI();
    const html = env.dom.elements['wn-list'].innerHTML;
    assert.equal(html.match(/class="wn-feat"/g)?.length, 2);
    assert.match(html, /Find places near you/);
    assert.match(html, /Fan Resources are easier to find and read/);
    assert.match(html, /The blue dot is you/);
    assert.doesNotMatch(html, /New: how to use the map/);
    assert.doesNotMatch(html, /Exchange branches show when you choose them/);
    assert.doesNotMatch(html, /Exchange and the list are easier to find/);
    assert.doesNotMatch(html, /The list is easier to drag on phones/);
    assert.doesNotMatch(html, /Bring USD or TWD\?/);
    assert.doesNotMatch(html, /Set it once for every branch/);
    assert.doesNotMatch(html, /Browse like a maps app/);
    assert.doesNotMatch(html, /Add it to your home screen/);
    assert.doesNotMatch(html, /Share a place/);
    assert.doesNotMatch(html, /More room when you move the map/);
    assert.doesNotMatch(html, /Clearer menus and dark-mode markers/);
    assert.doesNotMatch(html, /SuperRich 1965 joins the map/);
    assert.doesNotMatch(html, /Destination support for Dubai and Nakhon Pathom/);
    assert.doesNotMatch(html, /A new filter sheet on mobile/);
    assert.doesNotMatch(html, /Tokyo and more locations added/);
    assert.equal(env.dom.elements['wn-title'].textContent, '✨ Latest updates');
    assert.equal(env.dom.elements['wn-changelog-link'].textContent, 'View full changelog');
  } finally {
    setLang('zh');
    cleanupEnvironment(env.originalSetTimeout);
  }
});

test('checkWhatsNew shows the new release to visitors who saw the previous release', () => {
  const env = installEnvironment({
    lastVisit: String(Date.parse('2026-12-16T12:00:00Z')),
    seenRelease: '2026-12-15-usd-twd-compare',
  });
  try {
    checkWhatsNew();

    assert.equal(env.dom.dialog.open, true);
    closeWhatsNew();
    assert.equal(env.local.values.get('last_seen_changelog_release'), CURRENT_CHANGELOG_RELEASE_ID);
  } finally {
    cleanupEnvironment(env.originalSetTimeout);
  }
});

test('checkWhatsNew does not repeat a release that was already seen', () => {
  const env = installEnvironment({
    lastVisit: String(Date.parse('2026-07-29T00:00:00+08:00')),
    seenRelease: CURRENT_CHANGELOG_RELEASE_ID,
  });
  try {
    checkWhatsNew();

    assert.equal(env.dom.dialog.open, false);
    assert.equal(env.dom.elements['wn-list'].innerHTML, '');
  } finally {
    cleanupEnvironment(env.originalSetTimeout);
  }
});

test('checkWhatsNew respects the per-session display guard', () => {
  const env = installEnvironment({
    lastVisit: String(Date.parse('2026-06-18T00:00:00Z')),
    shown: '1',
  });
  try {
    checkWhatsNew();

    assert.equal(env.dom.dialog.open, false);
    assert.equal(env.dom.elements['wn-list'].innerHTML, '');
  } finally {
    cleanupEnvironment(env.originalSetTimeout);
  }
});

test('closeWhatsNew records the visit, marks the session, and closes the modal', () => {
  const env = installEnvironment();
  env.dom.dialog.open = true;
  try {
    closeWhatsNew();

    assert.ok(Number(env.local.values.get('last_visit_time')) > 0);
    assert.equal(
      env.local.values.get('last_seen_changelog_release'),
      CURRENT_CHANGELOG_RELEASE_ID,
    );
    assert.equal(env.session.values.get('whats_new_shown'), '1');
    assert.equal(env.dom.dialog.open, false);
  } finally {
    cleanupEnvironment(env.originalSetTimeout);
  }
});
