// ═══════════════════════════════════════════════════
// SHARED FAVORITES — a `?favs=` link waiting for a decision
// ═══════════════════════════════════════════════════
// Opening someone's favorites link lists only their places, under a banner
// that offers to add or skip them. Nothing is written to the visitor's own
// favorites until they choose, and adding never removes any.

import { applyFiltersAndSyncMap, showListFromTop } from '../app/app-coordinator.js';
import { t } from '../core/i18n.js';
import { state } from '../core/state.js';
import { showSnackbar } from '../ui/ui.js';
import { loadDestinationFilter, renderDestinationFilter } from './destination-filter.js';
import {
  acceptSharedFavorites,
  dismissSharedFavorites,
  resolveSharedFavorites,
} from './favorites.js';

function syncBanner() {
  const banner = document.getElementById('shared-favorites');
  if (banner) banner.hidden = !state.sharedFavorites || !state.locationsLoaded;
}

/**
 * Call once locations have loaded and before the first filtered render.
 * @returns {boolean} whether a shared list is waiting for a decision
 */
export function offerSharedFavorites() {
  if (!state.locationsLoaded) return false;
  const offered = resolveSharedFavorites();
  // The visitor's saved destinations could hide every shared place. Set them
  // aside in memory only; storage still holds them for decide() to restore.
  if (offered) state.selectedDestinations = new Set();
  syncBanner();
  return offered;
}

/** Drop the pending list without touching the view (used by the home reset). */
export function closeSharedFavorites() {
  dismissSharedFavorites();
  syncBanner();
}

/** @param {boolean} add */
function decide(add) {
  const added = add ? acceptSharedFavorites() : 0;
  if (!add) dismissSharedFavorites();
  syncBanner();
  loadDestinationFilter();
  renderDestinationFilter();
  // Without a saved destination, stay on the shared area instead of zooming
  // out to every place on the map.
  applyFiltersAndSyncMap({ fitMap: state.selectedDestinations.size > 0 });
  showListFromTop({ focusResults: true });
  if (add) showSnackbar(t('shared_fav_added', added), 5000);
}

export function initSharedFavorites() {
  document.getElementById('shared-favorites-add')?.addEventListener('click', () => decide(true));
  document.getElementById('shared-favorites-skip')?.addEventListener('click', () => decide(false));
}
