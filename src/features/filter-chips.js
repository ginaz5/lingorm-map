// ═══════════════════════════════════════════════════
// FILTER CHIPS — one-tap collection and category filters
// ═══════════════════════════════════════════════════
// The chip row under the search bar mirrors the #label-filter (collection)
// and #cat-filter (category) selects in the filter sheet. The selects stay the
// single source of truth: a chip sets its select's value and dispatches a
// `change` event, so filtering and analytics run through the same listeners
// as the sheet. Chips are single-select per group, like the selects.

import { lang, t } from '../core/i18n.js';
import { state } from '../core/state.js';
import { LOCATION_TYPES, locationTypeLabel } from '../data/location-types.js';
import { isPublicLocation } from '../ui/render.js';
import { locationCategoryLabel } from '../data/location-categories.js';
import { EXCHANGE_TYPE } from './exchange-rates.js';

/** @typedef {import('../data/csv-parser.js').LocationRow} LocationRow */
/** @typedef {'type'|'category'} ChipFilter */
/**
 * @typedef {Object} FilterChip
 * @property {ChipFilter} filter
 * @property {string} value select option value
 * @property {string} label
 * @property {string} icon
 * @property {number} count
 * @property {boolean} selected
 * @property {'everyday'|'collection'|'more'} group a divider separates groups
 */

/** Categories shown before the collections; phones only fit about two. */
const EVERYDAY_CATEGORIES = 2;

const SELECT_IDS = Object.freeze({ type: 'label-filter', category: 'cat-filter' });

/**
 * Build the chip list. Chips a new visitor understands come first: the two
 * largest categories and currency exchange. The collections follow in their
 * canonical order (their names are fan terms), then the other categories by
 * size. A collection whose label repeats a category label (e.g. currency
 * exchange) is left to the category chip so the row never shows two identical
 * chips.
 * @param {readonly LocationRow[]} rows public rows only
 * @param {'zh'|'en'} language
 * @param {{ category: string, type: string }} selected current select values
 * @returns {FilterChip[]}
 */
export function listFilterChips(rows, language, selected) {
  /** @type {Map<string, { count: number, icons: Map<string, number> }>} */
  const categories = new Map();
  /** @type {Map<string, number>} */
  const types = new Map();
  for (const row of rows) {
    const category = row.catEn;
    if (category) {
      const entry = categories.get(category) ?? { count: 0, icons: new Map() };
      entry.count += 1;
      if (row.icon) entry.icons.set(row.icon, (entry.icons.get(row.icon) ?? 0) + 1);
      categories.set(category, entry);
    }
    if (row.type) types.set(row.type, (types.get(row.type) ?? 0) + 1);
  }

  /** @type {Omit<FilterChip, 'group'>[]} */
  const categoryChips = [...categories.entries()]
    .sort(([leftLabel, left], [rightLabel, right]) =>
      right.count - left.count || locationCategoryLabel(leftLabel, language).localeCompare(locationCategoryLabel(rightLabel, language)))
    .map(([value, entry]) => ({
      filter: /** @type {const} */ ('category'),
      value,
      label: locationCategoryLabel(value, language),
      icon: [...entry.icons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
      count: entry.count,
      selected: selected.category === value,
    }));
  const categoryLabels = new Set(categoryChips.map(chip => chip.label.toLowerCase()));

  /** @type {Omit<FilterChip, 'group'>[]} */
  const typeChips = LOCATION_TYPES
    .filter(type => types.has(type))
    .map(type => ({
      filter: /** @type {const} */ ('type'),
      value: type,
      label: locationTypeLabel(type, language),
      icon: type === EXCHANGE_TYPE ? '💱' : '',
      count: types.get(type) ?? 0,
      selected: selected.type === type,
    }))
    .filter(chip => !categoryLabels.has(chip.label.toLowerCase()));

  /** @param {{ value: string }} chip */
  const isExchange = chip => chip.value === EXCHANGE_TYPE;
  const places = categoryChips.filter(chip => !isExchange(chip));
  const everyday = [...places.slice(0, EVERYDAY_CATEGORIES), ...[...typeChips, ...categoryChips].filter(isExchange)];
  return [
    ...everyday.map(chip => ({ ...chip, group: /** @type {const} */ ('everyday') })),
    ...typeChips.filter(chip => !isExchange(chip)).map(chip => ({ ...chip, group: /** @type {const} */ ('collection') })),
    ...places.slice(EVERYDAY_CATEGORIES).map(chip => ({ ...chip, group: /** @type {const} */ ('more') })),
  ];
}

/** @param {Document} documentRoot @param {string} id @returns {HTMLSelectElement|null} */
function selectById(documentRoot, id) {
  return /** @type {HTMLSelectElement|null} */ (documentRoot.getElementById(id) ?? null);
}

/** @param {Document} documentRoot @param {FilterChip} chip */
function createChipButton(documentRoot, chip) {
  const button = documentRoot.createElement('button');
  button.type = 'button';
  button.className = `chip${chip.selected ? ' is-selected' : ''}`;
  button.dataset.filter = chip.filter;
  button.dataset.value = chip.value;
  button.setAttribute('aria-pressed', String(chip.selected));
  if (chip.icon) {
    const icon = documentRoot.createElement('span');
    icon.className = 'chip-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = chip.icon;
    button.append(icon);
  }
  const label = documentRoot.createElement('span');
  label.textContent = chip.label;
  button.append(label);
  return button;
}

let lastSignature = '';

/** @param {Document} [documentRoot] */
export function syncChipOverflow(documentRoot = document) {
  const row = documentRoot.getElementById('chip-row');
  const more = documentRoot.getElementById('chip-more-btn');
  if (row && more) {
    // Hiding the focused control can synchronously return focus to the body.
    const moreWasFocused = documentRoot.activeElement === more;
    more.hidden = row.scrollWidth - row.clientWidth - row.scrollLeft <= 2;
    if (more.hidden && moreWasFocused) {
      const target = /** @type {HTMLElement|null} */ (row.querySelector('.chip-list .chip:last-child'))
        ?? documentRoot.getElementById('dest-chip') ?? documentRoot.getElementById('filter-open-btn');
      target?.focus({ preventScroll: true });
    }
  }
}

/**
 * Sync the chip row (and the destination chip label) with the selects and
 * loaded data. Cheap to call on every filter pass: it skips unchanged rows.
 * @param {Document} [documentRoot]
 */
export function renderFilterChips(documentRoot = document) {
  const container = documentRoot.getElementById('filter-chips');
  const category = selectById(documentRoot, SELECT_IDS.category);
  const type = selectById(documentRoot, SELECT_IDS.type);
  if (!container || !category || !type) return;

  const destinationCount = state.selectedDestinations.size;
  const destinationLabel = documentRoot.getElementById('dest-chip-label');
  if (destinationLabel) {
    destinationLabel.textContent = destinationCount
      ? t('dest_filter_count', destinationCount)
      : t('dest_filter');
  }
  documentRoot.getElementById('dest-chip')?.classList.toggle('is-selected', destinationCount > 0);

  const chips = listFilterChips(state.data.filter(isPublicLocation), lang, {
    category: category.value || '',
    type: type.value || '',
  });
  const signature = JSON.stringify(chips);
  if (signature === lastSignature && container.childElementCount > 0) {
    syncChipOverflow(documentRoot);
    return;
  }
  lastSignature = signature;

  // Keep keyboard focus on the same chip across the re-render.
  const focused = /** @type {HTMLElement|null} */ (documentRoot.activeElement);
  const focusKey = focused && container.contains(focused)
    ? `${focused.dataset.filter}|${focused.dataset.value}` : null;

  const buttons = chips.map(chip => createChipButton(documentRoot, chip));
  const nodes = buttons.flatMap((button, index) => {
    if (index === 0 || chips[index].group === chips[index - 1].group) return [button];
    const divider = documentRoot.createElement('span');
    divider.className = 'chip-divider';
    divider.setAttribute('aria-hidden', 'true');
    return [divider, button];
  });
  container.replaceChildren(...nodes);
  syncChipOverflow(documentRoot);

  if (focusKey) {
    buttons.find(button => `${button.dataset.filter}|${button.dataset.value}` === focusKey)?.focus();
  }
}

/**
 * @param {{ documentRoot?: Document, onDestinationClick?: () => void }} [options]
 */
export function initFilterChips({ documentRoot = document, onDestinationClick } = {}) {
  const container = documentRoot.getElementById('filter-chips');
  if (!container) return null;
  const row = documentRoot.getElementById('chip-row');
  const syncOverflow = () => syncChipOverflow(documentRoot);
  row?.addEventListener('scroll', syncOverflow, { passive: true });
  documentRoot.defaultView?.addEventListener('resize', syncOverflow);
  if (typeof ResizeObserver !== 'undefined' && row) {
    const observer = new ResizeObserver(syncOverflow);
    observer.observe(row);
    observer.observe(container);
  }
  documentRoot.getElementById('chip-more-btn')?.addEventListener('click', () => {
    const reducedMotion = documentRoot.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row?.scrollBy({ left: Math.max(160, row.clientWidth * 0.7), behavior: reducedMotion ? 'auto' : 'smooth' });
  });
  syncOverflow();

  container.addEventListener('click', event => {
    const target = /** @type {Element|null} */ (event.target);
    const chip = /** @type {HTMLElement|null} */ (
      typeof target?.closest === 'function' ? target.closest('.chip[data-filter]') : null
    );
    const filter = chip?.dataset.filter;
    const value = chip?.dataset.value;
    if (!chip || value === undefined || (filter !== 'type' && filter !== 'category')) return;
    const select = selectById(documentRoot, SELECT_IDS[filter]);
    if (!select) return;
    select.value = chip.getAttribute('aria-pressed') === 'true' ? '' : value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

  documentRoot.getElementById('dest-chip')?.addEventListener('click', event => {
    // The document-level outside-click listener in destination-filter.js
    // would otherwise close the menu this click is about to open.
    event.stopPropagation();
    onDestinationClick?.();
  });
  return { render: () => renderFilterChips(documentRoot) };
}
