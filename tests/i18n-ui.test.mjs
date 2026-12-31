// Updated for Option B modularisation: reads from src/ui/render.js instead of index.html.
// Helper functions use state.data (via state object) instead of bare data variable.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { T } from '../src/core/i18n.js';
import { locationCategoryLabel } from '../src/data/location-categories.js';

async function loadUiHelpers(deps) {
  const src = await readFile(new URL('../src/ui/render.js', import.meta.url), 'utf8');
  const helperMatch = src.match(
    /(?:export\s+)?function rebuildSelect\(sel,\s*html\)\s*\{[\s\S]*$/
  );
  assert.ok(helperMatch, 'i18n/select helper block should exist in src/ui/render.js');

  const code = helperMatch[0].replace(/\bexport\s+/g, '');
  return Function(
    'document',
    't',
    'state',
    'lang',
    'isPublicLocation',
    'isExchangeLocation',
    'locationCategoryLabel',
    `${code}; return { rebuildSelect, updateLangUI, buildCatFilter };`,
  )(
    deps.document,
    deps.t,
    deps.state,
    deps.lang,
    deps.isPublicLocation ?? ((row) => row.status === 'Published'),
    deps.isExchangeLocation ?? (() => false),
    locationCategoryLabel,
  );
}

function makeSelect(value = '') {
  return {
    value,
    innerHTML: '',
  };
}

test('updateLangUI updates text, HTML, and placeholders without status controls', async () => {
  const textEl = { dataset: { i18n: 'label' }, textContent: '' };
  const htmlEl = { dataset: { i18nHtml: 'markup' }, innerHTML: '' };
  const placeholderEl = { dataset: { i18nPh: 'hint' }, placeholder: '' };
  const ariaEl = {
    dataset: { i18nAria: 'accessible_name' },
    ariaLabel: '',
    setAttribute(name, value) {
      assert.equal(name, 'aria-label');
      this.ariaLabel = value;
    },
  };
  const langBtnLabel = { textContent: '' };
  const byId = new Map([
    ['lang-btn-label', langBtnLabel],
  ]);
  const { updateLangUI } = await loadUiHelpers({
    document: {
      querySelectorAll: (selector) => {
        assert.equal(selector, '[data-i18n],[data-i18n-html],[data-i18n-ph],[data-i18n-aria]');
        return [textEl, htmlEl, placeholderEl, ariaEl];
      },
      getElementById: (id) => byId.get(id),
    },
    t: (key) => ({
      label: 'Label',
      markup: '<strong>Markup</strong>',
      hint: 'Hint',
      accessible_name: 'Accessible name',
      lang_btn: 'Language',
    })[key],
    state: { data: [] },
    lang: 'en',
  });

  updateLangUI();

  assert.equal(textEl.textContent, 'Label');
  assert.equal(htmlEl.innerHTML, '<strong>Markup</strong>');
  assert.equal(placeholderEl.placeholder, 'Hint');
  assert.equal(ariaEl.ariaLabel, 'Accessible name');
  assert.equal(langBtnLabel.textContent, 'Language');
});

test('search placeholders explain that names, cities and notes are searchable', () => {
  assert.equal(T.zh.search_ph, '搜尋地點、城市或內文…');
  assert.equal(T.en.search_ph, 'Search names, cities, notes…');
});

test('type filter label is available in both supported languages', () => {
  assert.equal(T.zh.label_filter, '標籤');
  assert.equal(T.en.label_filter, 'Labels');
});

test('currency exchange category has bilingual labels', () => {
  assert.equal(T.zh.category_currency_exchange, '換匯');
  assert.equal(T.en.category_currency_exchange, 'Currency Exchange');
});

test('currency exchange rate panel notices are bilingual', () => {
  const keys = [
    'fx_loading', 'fx_unavailable',
    'fx_sort_default', 'fx_sort_usd_100', 'fx_sort_usd_50', 'fx_sort_twd',
    'fx_brand_green', 'fx_disclaimer', 'fx_source_note', 'fx_source_link', 'fx_sort_scope',
  ];
  for (const key of keys) {
    assert.equal(typeof T.zh[key], 'string', `missing zh ${key}`);
    assert.equal(typeof T.en[key], 'string', `missing en ${key}`);
    assert.notEqual(T.zh[key], T.en[key], `${key} should be translated`);
  }

  // Denomination labels are plain currency/amount strings (no "banknote"
  // wording in either language), so zh and en are identical by design.
  const denomKeys = ['fx_denom_usd_100', 'fx_denom_usd_50', 'fx_denom_usd_combined', 'fx_denom_twd'];
  for (const key of denomKeys) {
    assert.equal(typeof T.zh[key], 'string', `missing zh ${key}`);
    assert.equal(typeof T.en[key], 'string', `missing en ${key}`);
    assert.equal(T.zh[key], T.en[key], `${key} should match across languages`);
    assert.doesNotMatch(T.zh[key], /banknote|美元鈔|鈔票/);
  }

  assert.equal(T.zh.fx_rate_value('USD', '32.83'), '1 USD = 32.83 THB');
  assert.equal(T.zh.fx_disclaimer, '非即時匯率，以櫃檯為準');
  assert.equal(T.en.fx_disclaimer, 'Not real-time. Counter rates apply.');
  assert.equal(T.zh.fx_checked('9/9 18:30'), '更新 9/9 18:30（泰國時間）');
  assert.equal(T.en.fx_checked('09/09 10:30'), 'Updated 09/09 10:30 (Thailand time)');
});

test('exchange-rate sort menu exposes both brands without a separate toggle', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const select = html.match(/<select class="filter-sel exchange-sort"[\s\S]*?<\/select>/)?.[0];

  assert.ok(select, 'exchange-rate sort select should exist');
  assert.deepEqual(
    [...select.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]),
    ['default', 'USD_100', 'USD_50', 'TWD', 'USD_1965', 'TWD_1965'],
  );
  assert.doesNotMatch(html, /id="exchange-toggle"/);
  assert.match(select, /aria-describedby="exchange-sort-hint"/);
  assert.match(html, /id="exchange-sort-hint"[^>]*data-i18n="fx_sort_scope"[^>]*hidden/);
  for (const key of ['fx_brand_orange', 'fx_denom_usd_1965', 'fx_denom_twd_1965', 'fx_sort_usd_1965', 'fx_sort_twd_1965', 'fx_disclaimer_1965', 'fx_source_note_1965']) {
    assert.equal(typeof T.zh[key], 'string');
    assert.equal(typeof T.en[key], 'string');
  }
});

test('exchange-rate sort labels distinguish brands by color and text in both languages', () => {
  const labels = [
    ['fx_sort_usd_100', '🟢 綠標 USD 100', '🟢 Green USD 100'],
    ['fx_sort_usd_50', '🟢 綠標 USD 50', '🟢 Green USD 50'],
    ['fx_sort_usd_combined', '🟢 綠標 USD 50/100', '🟢 Green USD 50/100'],
    ['fx_sort_twd', '🟢 綠標 TWD', '🟢 Green TWD'],
    ['fx_sort_usd_1965', '🟠 橘標 USD 50/100', '🟠 Orange USD 50/100'],
    ['fx_sort_twd_1965', '🟠 橘標 TWD', '🟠 Orange TWD'],
  ];
  for (const [key, zh, en] of labels) {
    assert.equal(T.zh[key], zh);
    assert.equal(T.en[key], en);
  }
});

test('both brands use compact translated headings, denomination labels and common notices', () => {
  assert.equal(T.zh.fx_brand_orange, 'SuperRich 1965（橘標）');
  assert.equal(T.en.fx_brand_orange, 'SuperRich 1965 (orange)');
  assert.equal(T.zh.fx_denom_usd_1965, 'USD 50/100');
  assert.equal(T.en.fx_denom_usd_1965, 'USD 50/100');
  assert.equal(T.zh.fx_denom_usd_combined, 'USD 50/100');
  assert.equal(T.zh.fx_denom_twd_1965, 'TWD 100–1,000');
  assert.equal(T.en.fx_denom_twd_1965, 'TWD 100–1,000');
  assert.equal(T.zh.fx_source_link, '官網');
  assert.equal(T.en.fx_source_link, 'Official website');
  assert.equal(T.zh.fx_sort_scope, '僅比較所選品牌中有有效報價的分店。');
  assert.equal(T.en.fx_sort_scope, 'Compares only branches of the selected brand with valid quotes.');
  assert.match(T.zh.fx_source_note, /SuperRich Thailand/);
  assert.match(T.en.fx_source_note_1965, /SuperRich 1965/);
});

test('unrestricted filters show their category and label prompts', () => {
  assert.equal(T.zh.all_cat, '所有類別');
  assert.equal(T.en.all_cat, 'All categories');
  assert.equal(T.zh.all_labels, '所有標籤');
  assert.equal(T.en.all_labels, 'All labels');
});

test('label guide explains every label in both supported languages', () => {
  assert.equal(T.zh.collection_info_btn, '了解標籤分類');
  assert.equal(T.zh.collection_info_close, '關閉標籤說明');
  assert.equal(T.zh.collection_info_title, '標籤怎麼分類？');
  assert.match(T.zh.collection_info_lingorm, /劇集、綜藝節目取景地/);
  assert.equal(T.zh.collection_info_jkr_picks, '同擔分享的地點，必須得存個！');
  assert.match(T.zh.collection_info_jkr_projects, /曾經或正在進行應援活動/);
  assert.match(T.zh.collection_info_admin, /特別留給她看的哈哈/);

  assert.equal(T.en.collection_info_btn, 'About labels');
  assert.equal(T.en.collection_info_close, 'Close label guide');
  assert.equal(T.en.collection_info_title, 'What are labels?');
  assert.match(T.en.collection_info_lingorm, /filming locations/);
  assert.match(T.en.collection_info_jkr_picks, /fellow fans/);
  assert.match(T.en.collection_info_jkr_projects, /fan support projects/);
  assert.match(T.en.collection_info_admin, /travel companion/);
});

test('filter option counts use language-appropriate spacing and parentheses', () => {
  assert.equal(T.zh.filter_option_count('Spa', 3), 'Spa（3）');
  assert.equal(T.en.filter_option_count('Spa', 3), 'Spa (3)');
});

test('favorite storage notice is available in both supported languages', () => {
  assert.equal(
    T.zh.favorite_storage_notice,
    '收藏僅儲存在此瀏覽器，不會跨裝置同步；清除瀏覽資料後可能遺失。',
  );
  assert.equal(
    T.en.favorite_storage_notice,
    'Favorites stay in this browser only. They aren’t synced across devices and may be lost if browsing data is cleared.',
  );
});

test('changelog navigation and page copy are available in both supported languages', () => {
  assert.equal(T.zh.whats_new_title, '✨ 最近更新');
  assert.equal(T.en.whats_new_title, '✨ Latest updates');
  assert.equal(T.zh.whats_new_desc, '來看看上次造訪後的更新。');
  assert.equal(T.en.whats_new_desc, "See what's changed since your last visit.");
  assert.equal(T.zh.whats_new_view_all, '查看完整更新紀錄');
  assert.equal(T.en.whats_new_view_all, 'View full changelog');
  assert.equal(T.zh.changelog_back, '返回地圖');
  assert.equal(T.en.changelog_back, 'Back to map');
});

test('every resources label and accessible link name is translated by updateLangUI', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const bindings = [...html.matchAll(/data-i18n(-aria)?="(fan_resources_[^"]+)"/g)];
  const keys = bindings.map(match => match[2]);
  assert.ok(keys.includes('fan_resources_fanpage_desc'));
  assert.ok(keys.includes('fan_resources_schedule_subtitle'));
  assert.ok(keys.includes('fan_resources_schedule_aria'));
  assert.equal(keys.filter(key => key.startsWith('fan_resources_group_')).length, 4);
  assert.ok(keys.includes('fan_resources_map_desc'));
  assert.ok(keys.includes('fan_resources_map_source'));
  assert.ok(keys.includes('fan_resources_map_source_aria'));
  assert.ok(keys.includes('fan_resources_map_aria'));
  assert.ok(keys.includes('fan_resources_news_desc'));
  assert.ok(keys.includes('fan_resources_news_aria'));
  assert.ok(keys.includes('fan_resources_pics_desc'));
  assert.ok(keys.includes('fan_resources_pics_aria'));
  assert.ok(keys.includes('fan_resources_music_subtitle'));
  assert.ok(keys.includes('fan_resources_music_desc'));
  assert.ok(keys.includes('fan_resources_music_source'));
  assert.ok(keys.includes('fan_resources_music_source_aria'));
  assert.ok(keys.includes('fan_resources_music_aria'));
  assert.ok(keys.includes('fan_resources_fym_subtitle'));
  assert.ok(keys.includes('fan_resources_fym_desc'));
  assert.ok(keys.includes('fan_resources_fym_source'));
  assert.ok(keys.includes('fan_resources_fym_source_aria'));
  assert.ok(keys.includes('fan_resources_fym_aria'));
  for (const language of ['zh', 'en']) {
    const elements = bindings.map(([, aria, key]) => ({
      dataset: aria ? { i18nAria: key } : { i18n: key },
      textContent: '',
      ariaLabel: '',
      setAttribute(name, value) { assert.equal(name, 'aria-label'); this.ariaLabel = value; },
    }));
    const { updateLangUI } = await loadUiHelpers({
      document: { querySelectorAll: () => elements, getElementById: () => ({ textContent: '' }) },
      t: key => T[language][key], state: { data: [] }, lang: language,
    });
    updateLangUI();
    for (const element of elements) {
      const key = element.dataset.i18n || element.dataset.i18nAria;
      const value = element.dataset.i18nAria ? element.ariaLabel : element.textContent;
      assert.equal(typeof value, 'string', key);
      assert.ok(value.length > 0, key);
      assert.notEqual(value, key);
    }
  }
});

test('the map resource credits its author and describes the Maps list and custom features in both languages', () => {
  for (const language of ['zh', 'en']) {
    assert.match(T[language].fan_resources_map_source, /@___epoh___/);
    assert.match(T[language].fan_resources_map_subtitle, /\bepoh$/);
    // What the link shows is part of its accessible name, so it can be spoken to.
    for (const [label, name] of [['map_open', 'map_aria'], ['terms_open', 'terms_aria']]) {
      assert.ok(T[language][`fan_resources_${name}`].startsWith(T[language][`fan_resources_${label}`]));
    }
  }
  assert.match(T.zh.fan_resources_map_desc, /地圖始祖/);
  assert.match(T.zh.fan_resources_map_desc, /google 清單/);
  assert.match(T.zh.fan_resources_map_desc, /客製化（玩）/);
  assert.match(T.en.fan_resources_map_desc, /original LingOrm location map/);
  assert.match(T.en.fan_resources_map_desc, /Google Maps list/);
  assert.match(T.en.fan_resources_map_desc, /customise \(and play around with\)/);
  for (const language of ['zh', 'en']) {
    assert.equal(T[language].fan_resources_map_desc.split('\n\n').length, 2);
  }
});

test('Chinese fan resources intro displays the requested line break', async () => {
  assert.equal(
    T.zh.fan_resources_intro,
    '剛認識 LingOrm，或想重溫喜歡的片段？\n這裡有粉絲用心整理的網站，陪你慢慢看、慢慢認識她們。',
  );
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.fan-resources-intro\{[^}]*white-space:pre-line/);
});

test('buildCatFilter preserves the selected category while rebuilding options', async () => {
  const catFilter = makeSelect('Cafe');
  const { buildCatFilter } = await loadUiHelpers({
    document: {
      querySelectorAll: () => [],
      getElementById: (id) => {
        assert.equal(id, 'cat-filter');
        return catFilter;
      },
    },
    t: (key, label, count) => key === 'filter_option_count'
      ? `${label} (${count})`
      : ({ all_cat: 'All categories' })[key],
    state: {
      data: [
        { catEn: 'Cafe', catZh: '咖啡廳', status: 'Published' },
        { catEn: 'Cafe', catZh: '咖啡廳', status: 'Published' },
        { catEn: 'Hotel', catZh: '飯店', status: 'Published' },
        { catEn: 'Internal', catZh: '內部分類', status: 'Paused' },
      ],
    },
    lang: 'en',
  });

  buildCatFilter();

  assert.equal(catFilter.value, 'Cafe');
  assert.match(catFilter.innerHTML, /<option value="">All categories<\/option>/);
  assert.match(catFilter.innerHTML, /<option value="Cafe">Cafe \(2\)<\/option>/);
  assert.match(catFilter.innerHTML, /<option value="Hotel">Hotel \(1\)<\/option>/);
  assert.doesNotMatch(catFilter.innerHTML, /Internal|內部分類/);
});

test('setLang normalizes unsupported stored languages to zh', async () => {
  let storedLanguage = '';
  globalThis.localStorage = {
    setItem(key, value) {
      assert.equal(key, 'lang');
      storedLanguage = value;
    },
  };

  try {
    const i18n = await import('../src/core/i18n.js?invalid-language-normalization');
    i18n.setLang('th');

    assert.equal(i18n.lang, 'zh');
    assert.equal(storedLanguage, 'zh');
  } finally {
    delete globalThis.localStorage;
  }
});

test('updateLangUI keeps the page language in sync for assistive tech and the menu switch', async () => {
  for (const language of ['zh', 'en']) {
    const root = { lang: '', dataset: {} };
    const { updateLangUI } = await loadUiHelpers({
      document: { querySelectorAll: () => [], getElementById: () => null, documentElement: root },
      t: key => key, state: { data: [] }, lang: language,
    });
    // The map page no longer has #lang-btn-label; its absence must not throw.
    assert.doesNotThrow(() => updateLangUI());
    assert.equal(root.lang, language === 'zh' ? 'zh-TW' : 'en');
    assert.equal(root.dataset.lang, language);
  }
});
