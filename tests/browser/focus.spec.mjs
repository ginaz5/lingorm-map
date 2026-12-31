import { expect, test } from './app.mjs';

/** Safari matches :focus-visible on an element focused by script, even after a tap; Chromium has to be told to. */
async function outlineLikeSafari(page, selector) {
  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('CSS.enable');
  const { root } = await client.send('DOM.getDocument');
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  await client.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] });
  return page.locator(selector).first().evaluate(element => getComputedStyle(element).outlineStyle);
}

test('a tapped place has no focus outline around its name, and a keyboard still gets one', async ({ page, app }) => {
  await app.open();
  await page.locator('.card-open').first().click();
  await expect(page.locator('#place-detail-title')).toBeFocused();
  expect(await outlineLikeSafari(page, '#place-detail-title')).toBe('none');

  await page.locator('#place-detail-back').click();
  await expect(page.locator('.card-open').first()).toBeFocused();
  expect(await outlineLikeSafari(page, '.card-open')).toBe('none');

  await page.keyboard.press('Shift');
  expect(await outlineLikeSafari(page, '.card-open')).toBe('solid');
});
