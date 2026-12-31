import { expect, test } from './app.mjs';

const PLACES = ['壁花咖啡', '暹羅百麗宮', '牛肉麵店', '東京麵包'];
const BRANCH = '綠標測試分店';
const exchangeChip = page => page.locator('#filter-chips [data-value="Currency Exchange"]');

test('a new visitor gets the guide once and can reopen it from the menu', async ({ page, app }) => {
  await app.open({ returning: false });
  const guide = page.getByRole('dialog', { name: 'LingOrm 踩點地圖' });
  await expect(guide).toBeVisible();
  await expect(guide).toBeFocused();
  // The way out and every starting point fit without scrolling.
  for (const name of ['LingOrm 的地點', '餐廳', '咖啡廳', '換匯', '直接看地圖']) {
    await expect(guide.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  await guide.getByRole('button', { name: '直接看地圖' }).click();
  await expect(guide).toBeHidden();

  await page.reload();
  await expect(page.locator('.loc-card')).toHaveCount(PLACES.length);
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.locator('#menu-btn').click();
  await page.getByRole('button', { name: '使用說明' }).click();
  await expect(guide).toBeVisible();
  await guide.getByText('標籤是什麼意思？').click();
  await expect(guide.getByText('JKR 是 LingOrm 的官方粉絲名。')).toBeVisible();
  await expect(guide.getByRole('link', { name: '看飯圈用語整理' })).toHaveAttribute('target', '_blank');
  await expect(guide.getByText('同擔分享的地點，必須得存個！')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu-btn')).toBeFocused();
});

test('the guide opens Fan Resources on top and gets the visitor back afterwards', async ({ page, app }) => {
  await app.open({ returning: false });
  const guide = page.locator('#guide-modal');
  const resources = page.getByRole('dialog', { name: '粉絲資源' });
  const entry = guide.getByRole('button', { name: '想更認識 LingOrm？' });
  await entry.click();
  await expect(resources).toBeVisible();
  await expect(resources.getByRole('heading', { name: 'LingOrm Fanpage' })).toBeVisible();
  expect(await page.evaluate(() => window.dataLayer.filter(entry => entry.event === 'fan_resources_open')
    .map(entry => entry.interaction_source))).toEqual(['guide']);

  await page.keyboard.press('Escape');
  await expect(resources).toBeHidden();
  await expect(guide).toBeVisible();
  await expect(entry).toBeFocused();
  await guide.getByRole('button', { name: '咖啡廳' }).click();
  await expect.poll(app.names).toEqual(['壁花咖啡']);
});

test('a whole Fan Resources row leads to the site, except the author link', async ({ page, app }) => {
  await app.open();
  await page.locator('#menu-btn').click();
  await page.locator('#fan-resources-btn').click();
  const row = page.locator('.fan-resource[data-resource-id="loism"]');
  const linkUnder = async selector => {
    const target = row.locator(selector);
    await target.scrollIntoViewIfNeeded();
    return target.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2)?.closest('a')?.href;
    });
  };
  await expect(row.locator('.fan-resource-description')).toContainText('從人物介紹、影劇作品到訪談');
  expect(await linkUnder('.fan-resource-description')).toBe('https://loism1127.com/');
  expect(await linkUnder('.fan-resource-source')).toBe('https://www.threads.com/share/P9Qe99Kfr/');
});

test('opening the label explanations brings all of them into view', async ({ page, app }) => {
  // English is the longer copy: it does not fit under the rest of the card.
  await app.open();
  await page.locator('#menu-btn').click();
  await page.getByRole('button', { name: 'English' }).click();
  await page.getByRole('button', { name: 'How to use' }).click();
  const guide = page.getByRole('dialog', { name: 'LingOrm Places Map' });
  await guide.getByText('What do the labels mean?').click();
  // Not 1: the scroll position rounds to whole pixels.
  await expect(guide.getByText('A purely personal pick')).toBeInViewport({ ratio: 0.95 });
  await expect(guide.getByText('What do the labels mean?')).toBeInViewport({ ratio: 1 });
});

test('a starting point opens the matching list, even when chosen before places load', async ({ page, app, context }) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await app.open({ path: 'about:blank', returning: false });
  await context.route('**/api/locations', async route => { await gate; await route.fallback(); });
  await page.goto('/');
  await page.locator('#guide-picks').getByRole('button', { name: '咖啡廳' }).click();
  await expect(page.locator('#guide-modal')).toBeHidden();
  release();
  await expect.poll(app.names).toEqual(['壁花咖啡']);
  await expect(page.locator('#active-filters')).toContainText('咖啡廳');
  await expect(page.locator('#loc-list')).toBeFocused();
  await expect(page.locator('.loc-card').first()).toBeInViewport({ ratio: 0.5 });
});

test('a starting point replaces the current search and filters', async ({ page, app }) => {
  await app.open();
  await expect(page.locator('.loc-card')).toHaveCount(PLACES.length);
  await page.locator('#search').fill('paragon');
  await expect.poll(app.names).toEqual(['暹羅百麗宮']);
  await page.locator('#menu-btn').click();
  await page.getByRole('button', { name: '使用說明' }).click();
  await page.locator('#guide-picks').getByRole('button', { name: '換匯' }).click();
  await expect.poll(app.names).toEqual([BRANCH]);
  await expect(page.locator('#search')).toHaveValue('');
});

test('a shared place opens without the guide, which waits for the next plain visit', async ({ page, app }) => {
  await app.open({ path: '/?place=noodle-shop', returning: false });
  await expect(page.locator('#place-detail-title')).toHaveText('牛肉麵店');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.goto('/');
  await expect(page.locator('#guide-modal')).toBeVisible();
});

test('someone who used the map before gets the guide once, then What\'s New', async ({ page, app }) => {
  // Their address also carries their own favorites, which is not a shared link.
  await app.open({ path: '/?favs=noodle-shop', returning: false, storage: { last_visit_time: '1', favorites: '["noodle-shop"]' } });
  await expect(page.locator('#guide-modal')).toBeVisible();
  await expect(page.locator('.loc-card')).toHaveCount(PLACES.length);
  await page.locator('#guide-start-btn').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.reload();
  await expect(page.locator('#whats-new-modal')).toBeVisible();
  await expect(page.locator('#guide-modal')).toBeHidden();
});

test('a shared favorites link opens without the guide', async ({ page, app }) => {
  await app.open({ path: '/?favs=siam-paragon', returning: false, storage: { last_visit_time: '1', last_seen_changelog_release: 'old' } });
  await expect(page.locator('.loc-card')).toHaveCount(1);
  await expect(page.locator('#guide-modal')).toBeHidden();
});

test('exchange branches appear in the list and on the map only when asked for', async ({ page, app }) => {
  await app.open();
  await expect.poll(app.names).toEqual(PLACES);
  await expect(page.locator('#result-info')).toHaveText('4 個地點');
  await exchangeChip(page).click();
  await expect.poll(app.names).toEqual([BRANCH]);
  await expect.poll(() => page.evaluate(() => window.__markers())).toHaveLength(1);
  await exchangeChip(page).click();
  await expect.poll(app.names).toEqual(PLACES);
  await page.locator('#search').fill('superrich');
  await expect.poll(app.names).toEqual([BRANCH]);
});

test('a rate sort comes with the exchange filter, and leaving the filter drops the sort', async ({ page, app }) => {
  await app.open();
  await expect(page.locator('.loc-card')).toHaveCount(PLACES.length);
  await page.locator('#filter-open-btn').click();
  await expect(page.locator('#exchange-sort')).toBeEnabled();
  await page.locator('#exchange-sort').selectOption('TWD');
  await expect(page.locator('#label-filter')).toHaveValue('Currency Exchange');
  await page.locator('#filter-sheet-done').click();
  expect(await app.names()).toEqual([BRANCH]);
  await expect(page.locator('#active-filters')).toContainText('排序');
  await page.locator('#active-filters [data-filter="type"]').click();
  await expect.poll(app.names).toEqual(PLACES);
  await expect(page.locator('#active-filters')).toBeHidden();
});

test('phones show what the map is and a named way into the list', async ({ page, app }, testInfo) => {
  await app.open();
  if (testInfo.project.name !== 'mobile') {
    // The desktop panel starts with the count, right under the search bar.
    await expect(page.locator('#panel-head')).toBeHidden();
    await expect(page.locator('#result-info')).toBeInViewport({ ratio: 1 });
    return;
  }
  await expect(page.getByText('LingOrm 踩點地圖').first()).toBeInViewport();
  const open = page.getByRole('button', { name: '查看清單' });
  await expect(open).toBeInViewport({ ratio: 1 });
  await open.click();
  await expect(page.locator('#panel')).toHaveAttribute('data-sheet', 'half');
  await expect(open).toBeHidden();
});

test('exchange sits beside Destinations, and the whole chip row can be reached', async ({ page, app }, testInfo) => {
  await app.open();
  const chips = page.locator('#chip-row .chip');
  await expect(chips.nth(1)).toHaveId('dest-chip');
  await expect(chips.nth(2)).toHaveText(/換匯/);
  await expect(chips.nth(3)).toHaveText('LingOrm');
  if (testInfo.project.name === 'mobile') {
    await expect(chips.nth(2)).toBeInViewport({ ratio: 1 });
    return;
  }
  // A plain wheel turns sideways here; there is no arrow button to click.
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(chips.last()).not.toBeInViewport({ ratio: 1 });
  await page.locator('#dest-chip').hover();
  await page.mouse.wheel(0, 2000);
  await expect(chips.last()).toBeInViewport({ ratio: 1 });
});
