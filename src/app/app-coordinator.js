import { syncMenuSettings } from '../ui/side-menu.js';
import { lang, setLang } from '../core/i18n.js';
import {
  applyFilters,
  buildCatFilter,
  buildTypeFilter,
  updateLangUI,
} from '../ui/render.js';
import {
  clearActiveLocation,
  fitMapToVisibleLocations,
  syncVisibleMarkers,
} from '../map/map.js';
import { renderDestinationFilter } from '../features/destination-filter.js';
import { updateWhatsNewLangUI } from '../features/whats-new.js';
import { trackLanguageChange } from '../services/analytics.js';
import { syncExchangeControls } from '../features/exchange-rates.js';
import { DENOMS } from '../data/exchange-rates.js';
import { state } from '../core/state.js';
import { isMobileLayout } from '../ui/layout.js';
import { getSheetSnap, setSheetSnap } from '../ui/bottom-sheet.js';
import { setPanelCollapsed } from '../ui/side-panel.js';
import { refreshPlaceDetail, resetSavedListScroll } from '../ui/place-detail.js';

/**
 * Apply list filters, synchronize provider markers, and optionally fit the
 * active map to the resulting locations.
 * @param {{ fitMap?: boolean, exchangeSortChanged?: boolean, userInitiated?: boolean }} [options]
 */
export function applyFiltersAndSyncMap(options = {}) {
  const detail = document.getElementById('place-detail');
  const focusWasInDetail = !!detail?.contains?.(document.activeElement);
  applyFilters();
  if (options.userInitiated && state.activeIdx >= 0 && !state.visIdx.includes(state.activeIdx)) {
    clearActiveLocation({ restoreFocus: false });
    if (focusWasInDetail) showListFromTop({ focusResults: true });
  }
  syncVisibleMarkers();
  if (options.fitMap) fitMapToVisibleLocations();
  if (options.exchangeSortChanged && DENOMS.includes(/** @type {any} */ (state.exchangeSort))) {
    showListFromTop();
  }
}

/**
 * Deselect any open place and show the results list from its first card: the
 * half-height sheet on mobile (unless already expanded), the expanded side
 * panel on desktop.
 */
export function showListFromTop({ focusResults = false } = {}) {
  clearActiveLocation({ restoreFocus: false });
  resetSavedListScroll();
  if (isMobileLayout()) {
    if (getSheetSnap() === 'peek') setSheetSnap('half');
  } else {
    setPanelCollapsed(false);
  }
  const list = document.getElementById('loc-list');
  if (list) {
    list.scrollTop = 0;
    if (focusResults) list.focus({ preventScroll: true });
  }
}

export function toggleLang() {
  setAppLanguage(lang === 'zh' ? 'en' : 'zh');
}

/** @param {'zh'|'en'} nextLang */
export function setAppLanguage(nextLang) {
  const previousLang = lang;
  if (previousLang === nextLang) return;
  setLang(nextLang);
  updateLangUI();
  syncMenuSettings();
  updateWhatsNewLangUI();
  syncExchangeControls();
  buildCatFilter();
  buildTypeFilter();
  renderDestinationFilter();
  applyFiltersAndSyncMap();
  refreshPlaceDetail();
  trackLanguageChange(previousLang, nextLang);
}
