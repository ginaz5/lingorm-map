import { expect, test } from './app.mjs';

const button = page => page.getByRole('button', { name: '附近地點' });

test('Near me zooms to the places around the user, or says there are none', async ({ page, context, app }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 13.7463, longitude: 100.5347 });
  await app.open();
  await expect(page.locator('#map-loading')).toHaveClass(/is-hidden/);

  await expect(button(page)).toHaveText('附近地點');
  await button(page).click();
  await expect(page.locator('#snackbar')).toHaveText('✓ 藍點是你的位置');
  // Three of the listed places are in Bangkok; the farthest is 10 km away.
  const zoom = await page.evaluate(() => window.__zoom);
  expect(zoom).toBeGreaterThanOrEqual(11);
  expect(zoom).toBeLessThan(15);

  // With exchange chosen, only the branch 600 m away counts.
  await page.locator('#filter-chips').getByRole('button', { name: /換匯/ }).click();
  await button(page).click();
  await expect.poll(() => page.evaluate(() => window.__zoom)).toBeGreaterThan(zoom);

  await context.setGeolocation({ latitude: 7.88, longitude: 98.39 });
  await button(page).click();
  await expect(page.locator('#snackbar')).toHaveText('✓ 已定位，但 30 公里內沒有清單上的地點');
});

test('the message does not cover the Near me button on phones', async ({ page, context, app, isMobile }) => {
  test.skip(!isMobile, 'phone layout only');
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 7.88, longitude: 98.39 });
  await app.open({ storage: { lang: 'en' } });
  await expect(page.locator('#map-loading')).toHaveClass(/is-hidden/);
  await page.locator('#locate-btn').click();
  await expect(page.locator('#snackbar')).toHaveClass(/show/);
  await expect.poll(async () => {
    const [message, near] = [await page.locator('#snackbar').boundingBox(), await page.locator('#locate-btn').boundingBox()];
    return message.y + message.height <= near.y;
  }).toBe(true);
});
