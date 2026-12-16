import { lang, t } from '../core/i18n.js';
import { state } from '../core/state.js';
import { DESTINATIONS, destinationLabel } from '../data/destinations.js';
import { locationTypeLabel } from '../data/location-types.js';
import { locationCategoryLabel } from '../data/location-categories.js';

/** @typedef {'zh'|'en'} Language */
/** @typedef {{ filter: 'category'|'type'|'destination', value: string, label: string }} ActiveFilter */

/**
 * List the sheet-owned filters that are currently narrowing results, in the
 * same order the controls appear. Search and favorites stay visible in the
 * search bar, so they are not counted on the Filters chip badge.
 * @param {{ category: string, type: string, destinations: Iterable<string> }} input
 * @param {Language} language
 * @returns {ActiveFilter[]}
 */
export function listActiveFilters({ category, type, destinations }, language) {
  /** @type {ActiveFilter[]} */
  const filters = [];
  if (category) filters.push({ filter: 'category', value: category, label: locationCategoryLabel(category, language) });
  if (type) filters.push({ filter: 'type', value: type, label: locationTypeLabel(type, language) });
  const selected = new Set(destinations);
  for (const destination of DESTINATIONS) {
    if (selected.has(destination.key)) {
      filters.push({
        filter: 'destination',
        value: destination.key,
        label: destinationLabel(destination, language),
      });
    }
  }
  return filters;
}

/** @param {Document} documentRoot @param {string} id @returns {HTMLSelectElement|null} */
function selectById(documentRoot, id) {
  return /** @type {HTMLSelectElement|null} */ (documentRoot.getElementById(id) ?? null);
}

/**
 * The active exchange-rate sort as its control currently names it (the USD
 * option reads "50/100" while the two rankings are combined), or null for the
 * default order. Sorting is not a filter, but it lives in the sheet, so a chip
 * keeps it visible after the sheet closes.
 * @param {Document} documentRoot
 * @returns {{ value: string, label: string }|null}
 */
function activeSort(documentRoot) {
  const value = state.exchangeSort;
  if (!value || value === 'default') return null;
  const select = selectById(documentRoot, 'exchange-sort');
  const shown = select?.value === value ? select.selectedOptions?.[0]?.textContent?.trim() : '';
  return { value, label: shown || t(`fx_sort_${value.toLowerCase()}`) };
}

/** @type {WeakMap<HTMLElement, string>} */
const activeFilterSignatures = new WeakMap();

/**
 * @param {Document} documentRoot
 * @param {ActiveFilter[]} filters
 * @param {{ value: string, label: string }|null} sort
 */
function renderActiveFilterChips(documentRoot, filters, sort) {
  const container = documentRoot.getElementById('active-filters');
  if (!container) return;
  container.hidden = filters.length === 0 && !sort;
  const signature = JSON.stringify([lang, filters, sort]);
  if (activeFilterSignatures.get(container) === signature) return;
  activeFilterSignatures.set(container, signature);

  const focused = /** @type {HTMLElement|null} */ (documentRoot.activeElement);
  const focusKey = focused && container.contains(focused)
    ? `${focused.dataset.filter}|${focused.dataset.value}` : null;
  const chips = [
    ...filters.map(filter => ({
      filter: filter.filter, value: filter.value, text: filter.label, aria: t('remove_filter', filter.label),
    })),
    ...(sort ? [{ filter: 'sort', value: sort.value, text: t('sort_chip', sort.label), aria: t('clear_sort', sort.label) }] : []),
  ];
  const buttons = chips.map(chip => {
    const button = documentRoot.createElement('button');
    button.type = 'button';
    button.className = 'active-chip';
    button.dataset.filter = chip.filter;
    button.dataset.value = chip.value;
    button.setAttribute('aria-label', chip.aria);
    const label = documentRoot.createElement('span');
    label.textContent = chip.text;
    const remove = documentRoot.createElement('span');
    remove.setAttribute('aria-hidden', 'true');
    remove.textContent = '×';
    button.append(label, remove);
    return button;
  });
  container.replaceChildren(...buttons);
  if (focusKey) {
    const target = buttons.find(button => `${button.dataset.filter}|${button.dataset.value}` === focusKey)
      ?? buttons[0] ?? documentRoot.getElementById('filter-open-btn');
    target?.focus();
  }
}

/**
 * Sync the filter summary (count badge on the Filters chip, sheet footer)
 * with the current controls. Safe to call when the elements are absent.
 * @param {Document} [documentRoot]
 */
export function renderActiveFilters(documentRoot = document) {
  const category = selectById(documentRoot, 'cat-filter');
  const type = selectById(documentRoot, 'label-filter');
  if (!category || !type) return;

  const filters = listActiveFilters({
    category: category.value || '',
    type: type.value || '',
    destinations: state.selectedDestinations,
  }, lang);
  // The badge counts narrowing filters only; the sort chip does not add to it.
  const count = filters.length;
  renderActiveFilterChips(documentRoot, filters, activeSort(documentRoot));

  const badge = documentRoot.getElementById('filter-count-badge');
  if (badge) {
    badge.hidden = count === 0;
    badge.textContent = count ? String(count) : '';
  }
  documentRoot.getElementById('filter-open-btn')?.classList.toggle('is-active', count > 0);

  const done = documentRoot.getElementById('filter-sheet-done');
  if (done) {
    done.textContent = state.isLoading ? t('filter_done') : t('show_results', state.visIdx.length);
  }
}

/**
 * The "all filters" sheet: a native modal <dialog> that holds the category,
 * collection, destination and exchange-sort controls. It is a bottom sheet
 * below 701px and a centered dialog above (styles.css); the controls never
 * move, so their IDs and listeners stay stable.
 * @param {{
 *   onClearAll: () => void,
 *   onShowResults?: () => void,
 *   onRemoveFilter?: (filter: ActiveFilter['filter'], value: string) => void,
 *   beforeOpen?: () => void,
 *   documentRoot?: Document,
 * }} options
 */
export function initFilterSheet({ onClearAll, onRemoveFilter, onShowResults, beforeOpen, documentRoot = document }) {
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('filter-sheet'));
  const triggerElement = documentRoot.getElementById('filter-open-btn');
  if (!dialogElement || !triggerElement) return null;
  const dialog = dialogElement;
  const trigger = triggerElement;
  /** @type {HTMLElement} */
  let returnFocus = trigger;
  let startedOnBackdrop = false;
  let showResultsOnClose = false;

  /** @param {HTMLElement} [from] element that gets focus back on close */
  function open(from = trigger) {
    if (dialog.open) return;
    beforeOpen?.();
    returnFocus = from;
    dialog.showModal();
    trigger.setAttribute('aria-expanded', 'true');
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  /** @param {MouseEvent} event */
  function isBackdrop(event) {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
  }

  trigger.addEventListener('click', () => open(trigger));
  documentRoot.getElementById('filter-sheet-done')?.addEventListener('click', () => {
    showResultsOnClose = true;
    close();
  });
  documentRoot.getElementById('filter-sheet-reset')?.addEventListener('click', onClearAll);
  const activeFilters = documentRoot.getElementById('active-filters');
  activeFilters?.addEventListener('click', event => {
    const target = /** @type {Element|null} */ (event.target);
    const chip = /** @type {HTMLElement|null} */ (target?.closest?.('.active-chip') ?? null);
    const filter = chip?.dataset.filter;
    if (!chip || !activeFilters.contains(chip)) return;
    if (filter === 'sort') {
      // Go through the control's own change handler so state, analytics
      // (fx_sort_change) and the list refresh stay on one path.
      const sort = selectById(documentRoot, 'exchange-sort');
      if (sort && sort.value !== 'default') {
        sort.value = 'default';
        sort.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    if (filter !== 'category' && filter !== 'type' && filter !== 'destination') return;
    onRemoveFilter?.(filter, chip.dataset.value ?? '');
  });

  dialog.addEventListener('pointerdown', event => { startedOnBackdrop = isBackdrop(event); });
  dialog.addEventListener('click', event => {
    if (startedOnBackdrop && isBackdrop(event)) close();
    startedOnBackdrop = false;
  });
  // Native Escape dismissal also fires close.
  dialog.addEventListener('close', () => {
    trigger.setAttribute('aria-expanded', 'false');
    if (showResultsOnClose && onShowResults) {
      showResultsOnClose = false;
      onShowResults();
      return;
    }
    showResultsOnClose = false;
    const target = returnFocus.getClientRects().length > 0 ? returnFocus : trigger;
    target.focus();
  });

  return { open, close };
}
