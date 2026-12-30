import { expect, test } from './app.mjs';

// Real touch input: a finger is captured by the element it touches and may be
// scrolling the list, neither of which a mouse or synthetic event reproduces.
test.skip(({ isMobile }) => !isMobile, 'the panel is a draggable sheet only on phones');

const FRAME_MS = 16;

test.beforeEach(async ({ page, app }) => {
  await app.open();
  await expect(page.locator('.loc-card').first()).toBeAttached();
  for (const snap of ['half', 'full']) {
    await page.locator('#sheet-handle').click();
    await expect(page.locator('#panel')).toHaveAttribute('data-sheet', snap);
  }
  await settled(page);
});

/** Wait out the snap animation, so positions measured next are final. */
const settled = page => page.locator('#panel').evaluate(panel =>
  Promise.all(panel.getAnimations().map(animation => animation.finished)).then(() => {}));

/** Move one finger through `ys`, one frame apart on the event clock. */
async function drag(page, ys, whileDown = async () => {}) {
  const client = await page.context().newCDPSession(page);
  const start = Date.now();
  const send = (type, frame, y) => client.send('Input.dispatchTouchEvent', {
    type, timestamp: (start + frame * FRAME_MS) / 1000, touchPoints: y === undefined ? [] : [{ x: 200, y }],
  });
  await send('touchStart', 0, ys[0]);
  for (let i = 1; i < ys.length; i++) await send('touchMove', i, ys[i]);
  await whileDown();
  await send('touchEnd', ys.length);
}

/** `count` even steps from `from` to `to`. */
const steps = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + (to - from) * i / count);
const centerY = async locator => { const box = await locator.boundingBox(); return box.y + box.height / 2; };
const sheetTop = async page => (await page.locator('#panel').boundingBox()).y;

for (const zone of ['#sheet-handle', '#result-meta']) {
  test(`a finger on ${zone} moves the sheet and a slow 120px pull lowers it`, async ({ page }) => {
    const y = await centerY(page.locator(zone));
    const top = await sheetTop(page);
    await drag(page, steps(y, y + 120, 45), async () => {
      await expect.poll(() => sheetTop(page)).toBeGreaterThan(top + 100);
    });
    await expect(page.locator('#panel')).toHaveAttribute('data-sheet', 'half');
  });
}

test('a short flick on the handle lowers the sheet', async ({ page }) => {
  const y = await centerY(page.locator('#sheet-handle'));
  await drag(page, steps(y, y + 40, 5));
  await expect(page.locator('#panel')).toHaveAttribute('data-sheet', 'half');
});

test('pulling a scrolled list past its top lowers the sheet in the same pull', async ({ page }) => {
  const list = page.locator('#loc-list');
  // The small snapshot barely fills the sheet; make the list worth scrolling.
  await list.evaluate(node => {
    const spacer = document.createElement('div');
    spacer.style.flex = '0 0 1500px';
    node.append(spacer);
    node.scrollTop = 900;
  });
  await drag(page, steps(300, 500, 40));
  expect(await list.evaluate(node => node.scrollTop)).toBeGreaterThan(500);
  await expect(page.locator('#panel')).toHaveAttribute('data-sheet', 'full');

  await list.evaluate(node => { node.scrollTop = 60; });
  await drag(page, steps(300, 560, 50));
  await expect(page.locator('#panel')).toHaveAttribute('data-sheet', 'half');
});
