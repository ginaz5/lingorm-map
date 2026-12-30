import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { state } from '../src/core/state.js';
import { initFilterChips, listFilterChips, renderFilterChips } from '../src/features/filter-chips.js';
import { element } from './helpers/map-first-dom.mjs';

const row = (catEn, catZh, type, icon) => ({
  catEn, catZh, type, icon, status: 'Published', id: `${catEn}-${type}-${icon}`,
  nameEn: '', nameZh: '', lat: '13.7', lng: '100.5',
});
const ROWS = [
  row('Cafe', '咖啡廳', 'LingOrm', '☕'),
  row('Cafe', '咖啡廳', 'JKR Picks', '🧋'),
  row('Cafe', '咖啡廳', 'LingOrm', '☕'),
  row('Restaurant', '餐廳', 'LingOrm', '🍜'),
  row('Currency Exchange', '換匯', 'Currency Exchange', '💱'),
  row('', '', '', '📍'),
];

const previousState = { ...state };
afterEach(() => Object.assign(state, previousState));

test('familiar chips come first, then collections in canonical order, then the other categories', () => {
  const rows = [...ROWS, row('Restaurant', '餐廳', 'LingOrm', '🍜'), row('Hotel', '飯店', 'LingOrm', '🏨')];
  const chips = listFilterChips(rows, 'zh', { category: 'Restaurant', type: '' });
  assert.deepEqual(chips.map(chip => [chip.group, chip.filter, chip.value, chip.label, chip.count]), [
    ['everyday', 'category', 'Cafe', '咖啡廳', 3],
    ['everyday', 'category', 'Restaurant', '餐廳', 2],
    // The "Currency Exchange" collection repeats the 換匯 category label, so
    // only the category chip is shown.
    ['everyday', 'category', 'Currency Exchange', '換匯', 1],
    ['collection', 'type', 'LingOrm', 'LingOrm', 5],
    ['collection', 'type', 'JKR Picks', 'JKR 推薦', 1],
    ['more', 'category', 'Hotel', '飯店', 1],
  ]);
  assert.equal(chips.find(chip => chip.value === 'Cafe')?.icon, '☕', 'most common icon');
  assert.deepEqual(chips.filter(chip => chip.selected).map(chip => chip.value), ['Restaurant']);
});

test('currency exchange stays with the familiar chips when it is only a label, as in the real data', () => {
  const rows = [row('Cafe', '咖啡廳', 'LingOrm', '☕'), row('', '', 'Currency Exchange', '💱')];
  const chips = listFilterChips(rows, 'zh', { category: '', type: 'Currency Exchange' });
  assert.deepEqual(chips.map(chip => [chip.group, chip.filter, chip.value, chip.icon, chip.selected]), [
    ['everyday', 'category', 'Cafe', '☕', false],
    ['everyday', 'type', 'Currency Exchange', '💱', true],
    ['collection', 'type', 'LingOrm', '', false],
  ]);
});

test('category chip values stay stable while their labels follow the UI language', () => {
  const chips = listFilterChips(ROWS, 'en', { category: '', type: 'JKR Picks' });
  assert.ok(chips.some(chip => chip.filter === 'category' && chip.value === 'Cafe'));
  assert.deepEqual(chips.filter(chip => chip.selected).map(chip => chip.value), ['JKR Picks']);
  const zhCafe = listFilterChips(ROWS, 'zh', { category: 'Cafe', type: '' }).find(chip => chip.value === 'Cafe');
  assert.equal(zhCafe.label, '咖啡廳');
  assert.equal(zhCafe.selected, true);
});

function makeChipDocument() {
  const nodes = [];
  const container = element({
    childElementCount: 0,
    replaceChildren(...children) { nodes.splice(0, nodes.length, ...children); this.childElementCount = children.length; },
    contains: node => nodes.includes(node),
  });
  const elements = {
    'filter-chips': container,
    'cat-filter': element({ value: '' }),
    'label-filter': element({ value: '' }),
    'dest-chip': element(),
    'dest-chip-label': element(),
  };
  const documentRoot = {
    activeElement: null,
    getElementById: id => elements[id] ?? null,
    createElement: () => {
      const child = element({ children: [], append(...items) { this.children.push(...items); } });
      child.focus = () => { documentRoot.activeElement = child; };
      return child;
    },
  };
  return { documentRoot, elements, nodes };
}

test('chips mirror the selects and a tap toggles the select through a change event', () => {
  const { documentRoot, elements, nodes } = makeChipDocument();
  state.data = ROWS;
  state.selectedDestinations = new Set(['bangkok', 'pattaya']);
  initFilterChips({ documentRoot });
  renderFilterChips(documentRoot);

  const chips = nodes.filter(node => node.dataset.filter);
  assert.equal(nodes.filter(node => node.className === 'chip-divider').length, 1);
  assert.equal(elements['dest-chip-label'].textContent, '目的地（2）');
  assert.ok(elements['dest-chip'].classList.contains('is-selected'));

  const changes = [];
  elements['cat-filter'].addEventListener('change', () => changes.push(elements['cat-filter'].value));
  const cafe = chips.find(chip => chip.dataset.value === 'Cafe');
  const tap = target => {
    const click = new Event('click');
    Object.defineProperty(click, 'target', { value: { closest: () => target } });
    elements['filter-chips'].dispatchEvent(click);
  };
  tap(cafe);
  assert.deepEqual(changes, ['Cafe']);

  // Re-render shows it selected; tapping a selected chip clears the filter.
  renderFilterChips(documentRoot);
  const selected = nodes.find(node => node.dataset.value === 'Cafe');
  assert.equal(selected.getAttribute('aria-pressed'), 'true');
  tap(selected);
  assert.deepEqual(changes, ['Cafe', '']);
});

test('rendering is a no-op without the chip row markup', () => {
  assert.doesNotThrow(() => renderFilterChips({ getElementById: () => null }));
  assert.equal(initFilterChips({ documentRoot: { getElementById: () => null } }), null);
});

test('the destination chip keeps its click from the outside-click closer', () => {
  const { documentRoot, elements } = makeChipDocument();
  let opened = 0;
  initFilterChips({ documentRoot, onDestinationClick: () => { opened += 1; } });
  const click = new Event('click', { bubbles: true });
  elements['dest-chip'].dispatchEvent(click);
  assert.equal(opened, 1);
  // A bubbling click reaching document would run closeDestinationFilter and
  // close the list this chip just opened.
  assert.equal(click.cancelBubble, true);
});
