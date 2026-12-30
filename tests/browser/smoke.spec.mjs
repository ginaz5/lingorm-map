import { expect, test } from './app.mjs';

// Exchange branches are hidden until asked for.
const ALL = ['壁花咖啡', '暹羅百麗宮', '牛肉麵店', '東京麵包'];

test('loads public places in the list and on the map', async ({ page, app }) => {
  await app.open();
  await expect(page.locator('.loc-card')).toHaveCount(ALL.length);
  expect(await app.names()).toEqual(ALL);
  await expect(page.locator('#map-loading')).toHaveClass(/is-hidden/);
  await expect.poll(() => page.evaluate(() => window.__markers().length)).toBeGreaterThan(0);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('a shared favorites link is offered, survives a reload, and adds without replacing', async ({ page, app }) => {
  await app.open({
    path: '/?favs=siam-paragon,tokyo-bakery,closed-place',
    // A saved destination must not hide the shared Tokyo place.
    storage: { favorites: '["noodle-shop"]', destinationFilters: '["bangkok"]' },
  });
  const banner = page.locator('#shared-favorites');
  await expect(banner).toBeInViewport({ ratio: 1 });
  expect(await app.names()).toEqual(['暹羅百麗宮', '東京麵包']);
  expect(await app.favorites()).toEqual(['noodle-shop']);

  await page.reload();
  await expect(banner).toBeVisible();
  expect(await app.favorites()).toEqual(['noodle-shop']);

  await page.locator('#shared-favorites-add').click();
  await expect(banner).toBeHidden();
  await expect(page.locator('#snackbar')).toContainText('已加入 2 個地點');
  expect(await app.favorites()).toEqual(['noodle-shop', 'siam-paragon', 'tokyo-bakery']);
  expect(app.favsInUrl()).toBe('noodle-shop,siam-paragon,tokyo-bakery');
  await expect(page.locator('#loc-list')).toBeFocused();
  // The saved destination filter applies again.
  expect(await app.names()).toEqual(['壁花咖啡', '暹羅百麗宮', '牛肉麵店']);

  await page.reload();
  await expect(page.locator('.loc-card').first()).toBeVisible();
  await expect(banner).toBeHidden();
});

test('skipping a shared favorites link keeps only your own favorites', async ({ page, app }) => {
  await app.open({ path: '/?favs=siam-paragon', storage: { favorites: '["noodle-shop"]' } });
  await page.locator('#shared-favorites-skip').click();
  await expect(page.locator('#shared-favorites')).toBeHidden();
  expect(await app.names()).toEqual(ALL);
  expect(await app.favorites()).toEqual(['noodle-shop']);
  expect(app.favsInUrl()).toBe('noodle-shop');
});

test('a place link that also carries favorites opens the place first', async ({ page, app }) => {
  await app.open({ path: '/?place=noodle-shop&favs=siam-paragon', storage: { favorites: '["tokyo-bakery"]' } });
  await expect(page.locator('#place-detail-title')).toHaveText('牛肉麵店');
  await page.locator('#place-detail-back').click();
  await expect(page.locator('#shared-favorites')).toBeVisible();
  expect(await app.names()).toEqual(['暹羅百麗宮']);

  // The LingOrm Map title resets the view, which also skips the shared list.
  await page.locator('#menu-btn').click();
  await page.locator('#home-btn').click();
  await expect(page.locator('#shared-favorites')).toBeHidden();
  await expect(page.locator('.loc-card')).toHaveCount(ALL.length);
  expect(await app.favorites()).toEqual(['tokyo-bakery']);
  expect(app.favsInUrl()).toBe('tokyo-bakery');
});

test('search handles accents, word order, categories, and Simplified Chinese', async ({ page, app }) => {
  await app.open();
  await expect(page.locator('.loc-card')).toHaveCount(ALL.length);
  const search = page.locator('#search');
  for (const [query, expected] of [
    ['wallflowers cafe', ['壁花咖啡']],
    ['paragon siam', ['暹羅百麗宮']],
    ['bangkok restaurant', ['牛肉麵店']],
    ['日本', ['東京麵包']],
    ['餐厅', ['牛肉麵店']],
    ['牛肉面', ['牛肉麵店']],
  ]) {
    await search.fill(query);
    await expect.poll(app.names, query).toEqual(expected);
  }
});

test('a Google Maps script that never answers falls back to HERE', async ({ page, app }) => {
  await page.clock.install();
  await app.open({ google: 'hangs' });
  await expect(page.locator('.loc-card')).toHaveCount(ALL.length);
  await expect(page.locator('#map-loading')).not.toHaveClass(/is-hidden/);
  expect(app.requests).not.toContain('js.api.here.com');
  await page.clock.fastForward(12_000);
  await expect(page.locator('#provider-label')).toHaveText('HERE Maps');
  await expect(page.locator('#map-loading')).toHaveClass(/is-hidden/);
});

test('filtering leaves no stray markers when places arrive during clusterer loading', async ({ page, app, context }) => {
  const hold = () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    return { gate, release };
  };
  const clusterer = hold();
  const places = hold();
  let held = 0;
  await app.open({ path: 'about:blank' });
  // Hold back the lazily imported clusterer: the one script loaded before any
  // Chinese search that index.html does not reference.
  const html = await (await context.request.get('/')).text();
  await context.route('**/assets/*.js', async route => {
    if (!html.includes(new URL(route.request().url()).pathname)) {
      held += 1;
      await clusterer.gate;
    }
    await route.continue();
  });
  await context.route('**/api/locations', async route => {
    await places.gate;
    await route.fallback();
  });
  await page.goto('/');
  // The map starts its first marker build with no places yet...
  await expect(page.locator('#map-loading')).toHaveClass(/is-hidden/);
  await expect.poll(() => held).toBe(1);
  // ...and the places start a second one before the clusterer is ready.
  places.release();
  await expect(page.locator('.loc-card')).toHaveCount(ALL.length);
  clusterer.release();
  await expect.poll(() => page.evaluate(() => window.__markers().length)).toBeGreaterThan(0);
  await page.locator('#search').fill('paragon');
  await expect(page.locator('.loc-card')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__markers().length)).toBe(1);
});

test('an exchange-rate refresh without changes keeps the list as it is', async ({ page, app }) => {
  await page.clock.install();
  await app.open();
  await page.locator('#filter-chips [data-value="Currency Exchange"]').click();
  await expect(page.locator('.loc-card .fx-panel, .loc-card [data-fx-available]').first()).toBeAttached();
  await page.locator('.loc-card').first().evaluate(card => { card.dataset.sameNode = 'yes'; });
  const polls = () => app.requests.filter(path => path === '/api/exchange-rates').length;
  const before = polls();
  await page.clock.runFor(130_000);
  await expect.poll(polls).toBeGreaterThan(before);
  await expect(page.locator('.loc-card').first()).toHaveAttribute('data-same-node', 'yes');
});

test('the issue dialog works from the keyboard and keeps an unsent draft', async ({ page, app }) => {
  await app.open();
  await page.locator('#menu-btn').click();
  await page.locator('#issue-btn').click();
  const dialog = page.getByRole('dialog', { name: '問題回報' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '關閉' })).toBeFocused();
  await dialog.getByLabel('問題描述').fill('地點座標不對');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#menu-btn')).toBeFocused();

  await page.locator('#menu-btn').click();
  await page.locator('#issue-btn').click();
  await expect(dialog.getByLabel('問題描述')).toHaveValue('地點座標不對');
});

test("What's New closes with Escape and counts as seen", async ({ page, app }) => {
  await app.open({ returning: false, storage: { last_visit_time: '1', guide_seen: '1' } });
  const dialog = page.locator('#whats-new-modal');
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('last_seen_changelog_release'))).toBeTruthy();
});

test('favorite buttons are named in the selected language', async ({ page, app }) => {
  await app.open({ storage: { lang: 'en' } });
  const heart = page.locator('.loc-card [data-fav-id="siam-paragon"]');
  await expect(heart).toHaveAttribute('aria-label', 'Add to favorites');
  await heart.evaluate(button => button.click());
  await expect(heart).toHaveAttribute('aria-label', 'Remove from favorites');
});
