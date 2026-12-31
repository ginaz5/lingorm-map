import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const PRODUCTION_ORIGIN = 'https://lingorm-map.netlify.app';

/** @param {string} html */
function metaContent(html) {
  /** @type {Map<string, string>} */
  const values = new Map();
  for (const [, key, content] of html.matchAll(/<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"\s*\/?>/g)) {
    assert.equal(values.has(key), false, `${key} is declared once`);
    values.set(key, content);
  }
  return values;
}

test('the map page carries a link preview with an absolute image that ships in public/', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const meta = metaContent(html);

  assert.equal(meta.get('og:type'), 'website');
  assert.equal(meta.get('og:title'), 'LingOrm 踩點地圖');
  assert.equal(meta.get('og:description'), meta.get('description'), 'the preview repeats the page description');
  assert.equal(meta.get('twitter:card'), 'summary_large_image');

  const image = new URL(meta.get('og:image') ?? '');
  assert.equal(image.origin, PRODUCTION_ORIGIN, 'crawlers need an absolute production URL');
  const file = await readFile(new URL(`../public${image.pathname}`, import.meta.url));
  // PNG IHDR: width and height are big-endian at bytes 16 and 20.
  assert.equal(String(file.readUInt32BE(16)), meta.get('og:image:width'));
  assert.equal(String(file.readUInt32BE(20)), meta.get('og:image:height'));

  // The large picture shape, and small enough to load quickly in a chat.
  assert.deepEqual([file.readUInt32BE(16), file.readUInt32BE(20)], [1200, 630]);
  assert.ok(file.length < 300_000, `${file.length} bytes`);

  // Platforms that follow og:url would send ?place= share links to the home page.
  assert.equal(meta.has('og:url'), false);
});
