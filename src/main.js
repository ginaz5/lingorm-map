import { initPlaceHistory, backToResults } from './services/place-history.js';
import { setLang, t } from './core/i18n.js';
import { state } from './core/state.js';
import {
  updateLangUI, buildCatFilter, buildTypeFilter,
  applyFilters, activateCard, isPublicLocation, renderRouteExplanation,
} from './ui/render.js';
import {
  getEffectiveTheme,
  showSnackbar, locateMe, openNavigation, openInGoogleMaps, sharePlace,
} from './ui/ui.js';
import {
  openIssueModal, closeIssueModal, submitIssueReport,
  loadLocations,
} from './features/forms.js';
import {
  loadMapScript,
  updateMapTheme,
  buildMarkers,
  clearActiveLocation,
  fitMapToVisibleLocations,
} from './map/map.js';
import {
  applyFiltersAndSyncMap,
  showListFromTop,
  setAppLanguage,
} from './app/app-coordinator.js';
import {
  favoritesForUrl,
  loadFavorites,
  releasePointerFocus,
  toggleFavoriteWithNotice,
} from './features/favorites.js';
import {
  closeSharedFavorites,
  initSharedFavorites,
  offerSharedFavorites,
} from './features/shared-favorites.js';
import { loadChineseVariantsFor } from './data/location-search.js';
import { heartSVG } from './ui/render.js';
import { checkWhatsNew, closeWhatsNew, LAST_VISIT_KEY } from './features/whats-new.js';
import { initGuide } from './features/guide.js';
import {
  trackFavoriteToggle,
  trackFilterApply,
  trackHomeReset,
  trackSearchComplete,
  trackSheetView,
} from './services/analytics.js';
import {
  closeDestinationFilter,
  openDestinationFilter,
  initDestinationFilter,
  reconcileDestinationFilter,
  renderDestinationFilter,
  saveDestinationFilter,
} from './features/destination-filter.js';
import { initFilterSheet } from './features/filter-sheet.js';
import { initHomeReset } from './features/home-reset.js';
import { initCollectionInfo } from './features/collection-info.js';
import { initFanResources } from './features/fan-resources.js';
import {
  EXCHANGE_TYPE,
  initExchangeRates,
  isExchangeLocation,
  syncExchangeControls,
} from './features/exchange-rates.js';
import { initBranchQueries } from './features/exchange-rates-1965-branch.js';
import {
  initRouteExplanation, initUsdCostDialog, openRouteExplanation, openUsdCostDialog, refreshRouteExplanation,
} from './features/fx-route-compare.js';
import { initFilterChips } from './features/filter-chips.js';
import { initFxAnalytics } from './services/fx-analytics.js';
import { initInstallApp } from './features/install-app.js';
import { initBottomSheet, setSheetSnap } from './ui/bottom-sheet.js';
import { closeOnBackdrop } from './ui/modal-dialog.js';
import { initSidePanel } from './ui/side-panel.js';
import { initSideMenu, initMenuSettings, syncMenuSettings } from './ui/side-menu.js';
import {
  initPlaceDetail,
  isPlaceDetailOpen,
  refreshPlaceDetail,
} from './ui/place-detail.js';
import { isMobileLayout } from './ui/layout.js';
import { resizeMap, shiftCenterByPixels } from './map/viewport.js';

// ═══════════════════════════════════════════════════
// REBUILD — called after data loads or changes
// ═══════════════════════════════════════════════════
function applyCoordinateJitter() {
  if (state.jitterApplied || !state.locationsLoaded) return;
  state.jitterApplied = true;

  const coordMap = {};
  state.data.forEach(row => {
    if (!row.lat || !row.lng) return;
    const key = `${row.lat},${row.lng}`;
    if (!coordMap[key]) coordMap[key] = [];
    coordMap[key].push(row);
  });
  
  Object.values(coordMap).forEach(rows => {
    if (rows.length > 1) {
      const radius = 0.00008; // ~8 meters offset
      rows.forEach((row, idx) => {
        const angle = (idx / rows.length) * Math.PI * 2;
        const lat = parseFloat(row.lat) + radius * Math.cos(angle);
        const lng = parseFloat(row.lng) + radius * Math.sin(angle);
        row.lat = lat.toFixed(6);
        row.lng = lng.toFixed(6);
      });
    }
  });
}

function rebuild() {
  applyCoordinateJitter();
  buildCatFilter();
  buildTypeFilter();
  const sharedFavoritesOffered = offerSharedFavorites();
  reconcileDestinationFilter();
  renderDestinationFilter();
  applyFilters();
  if (sharedFavoritesOffered) showListFromTop();
  if (state.locationLoadFailed && !state.locationsLoaded) setSheetSnap('half');
  // Intentionally do not await: fitting reads only data/visIdx, not markers.
  if (state.map) void buildMarkers();
  if (state.selectedDestinations.size > 0 || sharedFavoritesOffered) fitMapToVisibleLocations();
  initPlaceNavigation();
  if (pendingGuidePick && state.locationsLoaded) startFromGuide(pendingGuidePick.filter, pendingGuidePick.value);
}

// ═══════════════════════════════════════════════════
// SHARED PLACE LINK — ?place=<slug>
// ═══════════════════════════════════════════════════
let placeNavigationInitialized = false;

/** Set up URL navigation after locations are available. Favorites are loaded only at boot. */
function initPlaceNavigation() {
  if (placeNavigationInitialized || state.isLoading || !state.locationsLoaded) return;
  placeNavigationInitialized = true;
  initPlaceHistory({
    resolvePlace: slug => state.data.some(row => row.id === slug && isPublicLocation(row)),
    getFavorites: favoritesForUrl,
    onPlace: (slug, source) => {
      const index = state.data.findIndex(row => row.id === slug && isPublicLocation(row));
      if (index < 0) return;
      activateCard(index, { source: 'shared_link', track: source === 'initial' });
      // A shared favorites list explains itself with its own banner.
      if (!state.visIdx.includes(index) && !state.sharedFavorites) {
        showSnackbar(t(isExchangeLocation(state.data[index])
          ? 'shared_exchange_outside_list' : 'shared_place_outside_filters'), 6000);
      }
    },
    onResults: () => clearActiveLocation(),
    onInvalidPlace: () => showSnackbar(t('place_not_found'), 5000),
  });
}

/** Close a place through the local history chain, or directly before navigation initializes. */
function returnToResults() {
  if (!backToResults()) clearActiveLocation();
}

// ═══════════════════════════════════════════════════
// THEME
// ═══════════════════════════════════════════════════
function setAppTheme(/** @type {'light'|'dark'} */ theme) {
  if (theme === getEffectiveTheme()) return;
  localStorage.setItem('theme', theme);
  applyTheme();
}

const THEME_COLORS = Object.freeze({ light: '#ffffff', dark: '#111214' });

function applyTheme() {
  const theme = getEffectiveTheme();
  document.documentElement.dataset.theme = theme;

  syncMenuSettings();
  // Browser / installed-app chrome follows the in-app theme, not the OS one.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);

  updateMapTheme();
}

/**
 * @param {string} id
 * @param {Event & {detail?: number}} [event]
 * @param {'list_card'|'popup'|'unknown'} [source]
 */
function handleFavoriteClick(id, event, source = 'unknown') {
  toggleFavoriteWithNotice(id, event, () => {
    showSnackbar(t('favorite_storage_notice'), 6000);
  });
  const row = state.data.find(location => location.id === id);
  if (row) {
    trackFavoriteToggle(row, state.favorites.has(id) ? 'add' : 'remove', source);
  }
}

/** @type {ReturnType<typeof setTimeout>|null} */
let searchAnalyticsTimer = null;

function handleSearchInput() {
  applyFiltersAndSyncMap({ userInitiated: true });
  const query = /** @type {HTMLInputElement} */ (document.getElementById('search')).value;
  void loadChineseVariantsFor(query).then(loaded => { if (loaded) applyFiltersAndSyncMap(); });
  if (searchAnalyticsTimer !== null) clearTimeout(searchAnalyticsTimer);

  const queryLength = query.trim().length;
  if (queryLength === 0 || state.isLoading) {
    searchAnalyticsTimer = null;
    return;
  }
  searchAnalyticsTimer = setTimeout(() => {
    trackSearchComplete(queryLength, state.visIdx.length);
    searchAnalyticsTimer = null;
  }, 700);
}

/** Empty the search box without a rebuild, dropping any pending search event. */
function clearSearch() {
  if (searchAnalyticsTimer !== null) clearTimeout(searchAnalyticsTimer);
  searchAnalyticsTimer = null;
  /** @type {HTMLInputElement} */ (document.getElementById('search')).value = '';
  syncSearchClear();
}

/** The clear (×) button shows only while the search box has text. */
function syncSearchClear() {
  const input = /** @type {HTMLInputElement} */ (document.getElementById('search'));
  const clearBtn = document.getElementById('search-clear-btn');
  if (clearBtn) clearBtn.hidden = input.value.length === 0;
}

// A rate sort only ranks exchange branches, so it always comes with their
// label: choosing a sort selects the label, and leaving the label drops the sort.
function selectExchangeLabel() {
  clearSelectFilter('category', { silent: true });
  /** @type {HTMLSelectElement} */ (document.getElementById('label-filter')).value = EXCHANGE_TYPE;
}

function resetExchangeSort() {
  if (state.exchangeSort === 'default') return;
  state.exchangeSort = 'default';
  syncExchangeControls();
}

/** @param {'category'|'type'} filterType @param {HTMLSelectElement} select */
function handleSelectFilter(filterType, select) {
  if (filterType === 'type' && select.value !== EXCHANGE_TYPE) resetExchangeSort();
  applyFiltersAndSyncMap({ userInitiated: true });
  const value = select.value || 'all';
  trackFilterApply(
    filterType,
    value,
    state.visIdx.length,
    value === 'all' ? 'clear' : 'set',
  );
}

// ═══════════════════════════════════════════════════
// EXPOSE FUNCTIONS USED IN TEMPLATE onclick STRINGS
// (inside JS template literals in renderList / buildPlaceDetailContent)
// ═══════════════════════════════════════════════════
window.activateCard = activateCard;
window.openNavigation = openNavigation;
window.openInGoogleMaps = openInGoogleMaps;
window.sharePlace = sharePlace;
window.toggleFavorite = handleFavoriteClick;
window.openUsdCostDialog = openUsdCostDialog;
window.openRouteExplanation = openRouteExplanation;


// ═══════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════
// Restore language preference
setLang(localStorage.getItem('lang') || 'zh');

// Restore this browser's favorites; a shared `?favs=` link is only offered
loadFavorites();
/** @param {{filterValue: string, filterAction: 'select'|'deselect'|'clear'}} change */
function handleDestinationChange(change) {
  applyFiltersAndSyncMap({ fitMap: true, userInitiated: true });
  trackFilterApply(
    'destination',
    change.filterValue,
    state.visIdx.length,
    change.filterAction,
    state.selectedDestinations.size,
  );
}

/**
 * @param {'category'|'type'} filterType
 * @param {{silent?: boolean}} [options] silent skips the rebuild and analytics
 */
function clearSelectFilter(filterType, { silent = false } = {}) {
  const select = /** @type {HTMLSelectElement|null} */ (
    document.getElementById(filterType === 'category' ? 'cat-filter' : 'label-filter')
  );
  if (!select || !select.value) return;
  select.value = '';
  if (!silent) handleSelectFilter(filterType, select);
  else if (filterType === 'type') resetExchangeSort();
}

/**
 * @param {string} [key] Remove one destination, or all when omitted.
 * @param {{silent?: boolean}} [options] silent skips the rebuild and analytics
 */
function clearDestinationFilter(key, { silent = false } = {}) {
  if (key === undefined) {
    if (state.selectedDestinations.size === 0) return;
    state.selectedDestinations.clear();
  } else if (!state.selectedDestinations.delete(key)) {
    return;
  }
  saveDestinationFilter();
  renderDestinationFilter();
  if (silent) return;
  handleDestinationChange(key === undefined
    ? { filterValue: 'all', filterAction: 'clear' }
    : { filterValue: `destination:${key}`, filterAction: 'deselect' });
}

function clearAllFilters() {
  clearSelectFilter('category');
  clearSelectFilter('type');
  clearDestinationFilter();
}

/** Home reset: every narrowing control back to default, without rebuilding. */
function clearAllFiltersSilently() {
  const silent = { silent: true };
  clearSelectFilter('category', silent);
  clearSelectFilter('type', silent);
  clearDestinationFilter(undefined, silent);
  setFavoritesFilter(false, silent);
  closeSharedFavorites();
  state.exchangeSort = 'default';
  syncExchangeControls();
}

/**
 * Single owner of the favorites-only control, shared by its button and the
 * header reset, so the class, aria-pressed, icon and analytics stay in step.
 * @param {boolean} on
 * @param {{silent?: boolean}} [options] silent skips the rebuild and analytics
 */
function setFavoritesFilter(on, { silent = false } = {}) {
  if (state.favFilterOn === on) return;
  state.favFilterOn = on;
  const favBtn = document.getElementById('fav-filter-btn');
  favBtn.classList.toggle('active', on);
  favBtn.setAttribute('aria-pressed', String(on));
  favBtn.innerHTML = heartSVG(on);
  if (silent) return;
  applyFiltersAndSyncMap({ userInitiated: true });
  trackFilterApply(
    'favorites',
    on ? 'on' : 'off',
    state.visIdx.length,
    on ? 'enable' : 'disable',
    on ? state.favorites.size : 0,
  );
}

/** @type {{ filter: 'category'|'type', value: string }|null} */
let pendingGuidePick = null;

/**
 * "Where would you like to start?" in the guide: one filter on an otherwise
 * clean view. A quick visitor can choose before the places arrive; rebuild()
 * then applies the choice.
 * @param {'category'|'type'} filterType
 * @param {string} value
 */
function startFromGuide(filterType, value) {
  if (!state.locationsLoaded) {
    pendingGuidePick = { filter: filterType, value };
    return;
  }
  pendingGuidePick = null;
  clearSearch();
  clearAllFiltersSilently();
  const select = /** @type {HTMLSelectElement} */ (
    document.getElementById(filterType === 'category' ? 'cat-filter' : 'label-filter')
  );
  select.value = value;
  handleSelectFilter(filterType, select);
  showListFromTop({ focusResults: true });
}

initDestinationFilter(handleDestinationChange);
const filterSheet = initFilterSheet({
  beforeOpen: closeDestinationFilter,
  onClearAll: clearAllFilters,
  onShowResults: () => showListFromTop({ focusResults: true }),
  onRemoveFilter: (filter, value) => {
    if (filter === 'destination') clearDestinationFilter(value);
    else clearSelectFilter(filter);
  },
});
initFilterChips({
  onDestinationClick: () => {
    const destChip = document.getElementById('dest-chip');
    filterSheet?.open(destChip ?? undefined);
    openDestinationFilter();
    document.getElementById('dest-filter-btn')?.scrollIntoView({ block: 'nearest' });
  },
});
initBottomSheet({
  initialSnap: 'peek',
  onSnapChange: (snap, source) => {
    if (source === 'drag' || source === 'handle') trackSheetView(snap, source);
  },
});
// The map sits beside the open desktop panel, so toggling it resizes the map.
// Shift the centre by half the panel first so the map content stays put.
initSidePanel({
  beforeToggle: nextCollapsed => {
    if (isMobileLayout()) return;
    const half = (document.getElementById('panel')?.offsetWidth ?? 0) / 2;
    shiftCenterByPixels(nextCollapsed ? -half : half);
  },
  onToggle: () => {
    if (!isMobileLayout()) requestAnimationFrame(resizeMap);
  },
});
initPlaceDetail({ onClose: returnToResults });
const sideMenu = initSideMenu();
initHomeReset({
  clearSearch,
  clearFilters: clearAllFiltersSilently,
  clearActiveLocation: () => clearActiveLocation({ restoreFocus: false }),
  showListFromTop,
  applyFilters: () => applyFiltersAndSyncMap({ fitMap: true }),
  trackReset: () => trackHomeReset(state.visIdx.length),
});
initSharedFavorites();
initCollectionInfo();
const fanResources = initFanResources();
const guide = initGuide({ onPick: startFromGuide });
initInstallApp({
  showHint: message => showSnackbar(message, 9000),
  beforeOpen: () => sideMenu?.close(),
});
/** @param {{sortChanged?: boolean}} change */
const handleExchangeChange = change => {
  if (change.sortChanged && state.exchangeSort !== 'default') selectExchangeLabel();
  applyFiltersAndSyncMap({ exchangeSortChanged: change.sortChanged });
  refreshPlaceDetail();
  // An open "How is it calculated?" must follow quote updates and expiry.
  refreshRouteExplanation();
};
initUsdCostDialog(() => handleExchangeChange({}), document, {
  onSaved: ({ persisted }) => showSnackbar(t(persisted ? 'fx_cost_saved' : 'fx_cost_saved_session'), 5000),
});
initRouteExplanation(renderRouteExplanation);
initFxAnalytics(document);
initExchangeRates(handleExchangeChange);
initBranchQueries(() => {
  syncExchangeControls();
  handleExchangeChange({});
});

// Static event listeners
document.getElementById('fav-filter-btn').addEventListener('click', event => {
  setFavoritesFilter(!state.favFilterOn);
  releasePointerFocus(event);
});
const searchInput = /** @type {HTMLInputElement} */ (document.getElementById('search'));
searchInput.addEventListener('input', () => {
  syncSearchClear();
  handleSearchInput();
});
// Searching works like a maps app: typing shows the results list over the
// map (full sheet on mobile), and submitting returns to the half sheet.
searchInput.addEventListener('focus', () => {
  if (isPlaceDetailOpen()) clearActiveLocation({ restoreFocus: false });
  if (isMobileLayout()) setSheetSnap('full');
});
searchInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  searchInput.blur();
  if (isMobileLayout()) setSheetSnap('half');
});
document.getElementById('search-clear-btn')?.addEventListener('click', () => {
  clearSearch();
  applyFiltersAndSyncMap();
  searchInput.focus();
});
document.getElementById('cat-filter').addEventListener('change', event => {
  handleSelectFilter('category', /** @type {HTMLSelectElement} */ (event.currentTarget));
});
document.getElementById('label-filter').addEventListener('change', event => {
  handleSelectFilter('type', /** @type {HTMLSelectElement} */ (event.currentTarget));
});
document.getElementById('locate-btn').addEventListener('click', locateMe);
// Focus moves by script, for example to the name of an opened place. Safari
// outlines it even after a tap, so styles.css needs to know the last input.
document.addEventListener('pointerdown', () => { document.documentElement.dataset.input = 'pointer'; },
  { capture: true, passive: true });
document.addEventListener('keydown', () => { delete document.documentElement.dataset.input; }, { capture: true });
document.getElementById('loc-list')?.addEventListener('click', event => {
  const target = /** @type {Element|null} */ (event.target);
  const action = target?.closest('[data-empty-action]')?.getAttribute('data-empty-action');
  if (!action) return;
  if (action === 'retry-load') {
    void loadLocations(rebuild);
    applyFilters();
    return;
  }
  clearSearch();
  clearSelectFilter('category', { silent: true });
  clearSelectFilter('type', { silent: true });
  clearDestinationFilter(undefined, { silent: true });
  if (action === 'browse-all') setFavoritesFilter(false, { silent: true });
  applyFiltersAndSyncMap({ fitMap: true });
  showListFromTop({ focusResults: true });
});

// Side menu items. Language and theme apply in place (the menu stays open to
// show the change); the others hand focus to a dialog or reset the view.
initMenuSettings({ onLanguageChange: setAppLanguage, onThemeChange: setAppTheme });
document.getElementById('guide-btn')?.addEventListener('click', () => {
  const open = () => guide?.open(document.getElementById('menu-btn'));
  if (sideMenu) sideMenu.closeThen(open);
  else open();
});
document.getElementById('issue-btn').addEventListener('click', () => {
  if (sideMenu) sideMenu.closeThen(openIssueModal);
  else openIssueModal();
});
document.getElementById('fan-resources-btn')?.addEventListener('click', () => {
  const open = () => fanResources?.open(document.getElementById('menu-btn'));
  if (sideMenu) sideMenu.closeThen(open);
  else open();
});
// Opens on top of the guide, so closing it returns to the guide.
document.getElementById('guide-resources-btn')?.addEventListener('click', event => {
  fanResources?.open(/** @type {HTMLElement} */ (event.currentTarget), 'guide');
});
document.getElementById('home-btn')?.addEventListener('click', () => sideMenu?.close());

// Escape closes an open place when no dialog or modal is in front of it.
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || !isPlaceDetailOpen()) return;
  if (document.querySelector('dialog[open]')) return;
  returnToResults();
});

// Issue report dialog. The side menu that opened it is closed by now, so focus
// returns to the menu button.
const issueDialog = /** @type {HTMLDialogElement} */ (document.getElementById('issue-modal'));
closeOnBackdrop(issueDialog);
issueDialog.addEventListener('close', () => document.getElementById('menu-btn')?.focus());
document.getElementById('issue-close-btn').addEventListener('click', closeIssueModal);
document.getElementById('issue-cancel-btn').addEventListener('click', closeIssueModal);
document.getElementById('issue-submit-btn').addEventListener('click', submitIssueReport);

// What's New dialog. Any way of closing it counts as seen.
const whatsNewDialog = /** @type {HTMLDialogElement} */ (document.getElementById('whats-new-modal'));
closeOnBackdrop(whatsNewDialog);
whatsNewDialog.addEventListener('close', closeWhatsNew);
document.getElementById('wn-close-btn').addEventListener('click', closeWhatsNew);
document.getElementById('wn-got-it-btn').addEventListener('click', closeWhatsNew);

// Map resize on window resize
window.addEventListener('resize', () => {
  if (!state.map) return;
  resizeMap();
  if (state.pendingDestinationFit) fitMapToVisibleLocations();
});

// ─── Boot sequence ───────────────────────────────
applyTheme();
updateLangUI();
buildCatFilter();
buildTypeFilter();
applyFilters();       // render initial (loading) state
loadLocations(rebuild);  // loads the location snapshot; rebuild() triggers buildMarkers + renderList
loadMapScript(); // tries Google Maps first, falls back to HERE if unavailable
// Everyone gets the guide once. To a new visitor everything is new, so What's New
// counts as seen; for others it waits for the next visit instead of opening a
// second dialog. `?favs=` alone does not mean a shared link, because the address
// also carries the visitor's own favorites.
const isNewVisitor = localStorage.getItem(LAST_VISIT_KEY) === null;
const sharedLink = state.sharedFavorites !== null || new URLSearchParams(window.location.search).has('place');
if (!guide?.openOnce({ sharedLink })) checkWhatsNew();
else if (isNewVisitor) closeWhatsNew();
