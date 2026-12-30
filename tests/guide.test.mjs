import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { afterEach, test } from 'node:test';
import { T } from '../src/core/i18n.js';
import { LOCATION_TYPES } from '../src/data/location-types.js';
import { GUIDE_SEEN_KEY, initGuide } from '../src/features/guide.js';
import { element } from './helpers/map-first-dom.mjs';

const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => {
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
  else delete globalThis.localStorage;
});

function setup(stored = {}) {
  const storage = new Map(Object.entries(stored));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  } });
  const documentRoot = { activeElement: null };
  const focusable = extra => {
    const node = element(extra);
    node.focus = () => { documentRoot.activeElement = node; };
    return node;
  };
  const dialog = focusable({
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; this.dispatchEvent(new Event('close')); },
  });
  const elements = {
    'guide-modal': dialog, 'guide-close-btn': element(), 'guide-start-btn': element(), 'guide-picks': element(),
  };
  documentRoot.getElementById = id => elements[id] ?? null;
  const picks = [];
  const guide = initGuide({ documentRoot, onPick: (filter, value) => picks.push([filter, value]) });
  return { storage, documentRoot, dialog, elements, picks, guide, focusable };
}

test('everyone sees the guide until it is closed once, whether or not the map is new to them', () => {
  for (const stored of [{}, { last_visit_time: '1' }]) {
    const { dialog, documentRoot, elements, guide } = setup(stored);
    assert.equal(guide.openOnce(), true);
    assert.equal(dialog.open, true);
    assert.equal(documentRoot.activeElement, dialog, 'focus starts on the card, not its close button');

    dialog.open = false; // Reloading before closing it.
    assert.equal(guide.openOnce(), true);

    elements['guide-start-btn'].dispatchEvent(new Event('click'));
    assert.equal(dialog.open, false);
    assert.equal(guide.openOnce(), false);
  }
});

test('Escape and the backdrop count as seen', () => {
  const { storage, dialog, guide } = setup();
  guide.openOnce();
  dialog.close(); // Native dismissal only fires the close event.
  assert.equal(storage.get(GUIDE_SEEN_KEY), '1');
  assert.equal(guide.openOnce(), false);
});

test('a shared link shows its content first and the guide on the next plain visit', () => {
  const { storage, dialog, guide } = setup();
  assert.equal(guide.openOnce({ sharedLink: true }), false);
  assert.equal(dialog.open, false);
  assert.equal(storage.has(GUIDE_SEEN_KEY), false);
  assert.equal(guide.openOnce(), true);
});

test('a starting point reports its filter; other ways out return focus', () => {
  const { documentRoot, elements, dialog, picks, guide, focusable } = setup({ last_visit_time: '1' });
  const menuButton = focusable();
  const tapPick = target => {
    const click = new Event('click');
    Object.defineProperty(click, 'target', { value: { closest: () => target } });
    elements['guide-picks'].dispatchEvent(click);
  };

  guide.open(menuButton);
  elements['guide-close-btn'].dispatchEvent(new Event('click'));
  assert.equal(documentRoot.activeElement, menuButton);
  assert.deepEqual(picks, []);

  guide.open(menuButton);
  tapPick(null);
  assert.equal(dialog.open, true, 'a tap between the buttons does nothing');
  tapPick({ dataset: { guideFilter: 'category', guideValue: 'Cafe' } });
  assert.equal(dialog.open, false);
  assert.deepEqual(picks, [['category', 'Cafe']]);
  assert.equal(documentRoot.activeElement, dialog, 'the results list takes focus instead of the menu button');
});

test('the guide markup is bilingual and its starting points use real filter values', async () => {
  const [html, csv] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../data/locations.csv', import.meta.url), 'utf8'),
  ]);
  const guide = html.match(/<dialog class="modal guide"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  const keys = [...guide.matchAll(/data-i18n(?:-aria)?="([^"]+)"/g)].map(match => match[1]);
  assert.ok(keys.length > 15);
  for (const key of [...keys, 'guide_menu', 'sheet_open_list']) {
    assert.equal(typeof T.zh[key], 'string', `zh ${key}`);
    assert.equal(typeof T.en[key], 'string', `en ${key}`);
  }
  const picks = [...guide.matchAll(/data-guide-filter="([^"]+)" data-guide-value="([^"]+)"/g)];
  assert.equal(picks.length, 4);
  for (const [, filter, value] of picks) {
    if (filter === 'type') assert.ok(LOCATION_TYPES.includes(value), value);
    else assert.ok(csv.includes(`,${value},`) || csv.includes(`"${value}"`), value);
  }
  assert.equal(initGuide({ documentRoot: { getElementById: () => null }, onPick() {} }), null);
});
