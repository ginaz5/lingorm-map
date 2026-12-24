import { t } from '../core/i18n.js';
import { state } from '../core/state.js';
import { heartSVG, isPublicLocation } from '../ui/render.js';
import { applyFiltersAndSyncMap } from '../app/app-coordinator.js';
import { replaceFavoritesUrl } from '../services/place-history.js';

const LS_KEY = 'favorites';
const STORAGE_NOTICE_KEY = 'favorites-storage-notice-seen-v1';

/** @typedef {Event & {detail?: number}} FavoriteToggleEvent */

// ═══════════════════════════════════════════════════
// PERSIST — write to both localStorage and URL
// ═══════════════════════════════════════════════════
/**
 * Ids mirrored in `?favs=`. An undecided shared list stays in the address, so
 * reloading the page offers it again instead of losing it.
 * @returns {Set<string>}
 */
export function favoritesForUrl() {
  return state.sharedFavorites ?? state.favorites;
}

export function saveFavorites() {
  const ids = [...state.favorites];

  // localStorage — survives browser close
  localStorage.setItem(LS_KEY, JSON.stringify(ids));

  // URL — retain place navigation metadata and unrelated URL information.
  replaceFavoritesUrl(favoritesForUrl());
}

// ═══════════════════════════════════════════════════
// LOAD — called once on boot
// localStorage is always this browser's own list. A `?favs=` link only offers
// places (features/shared-favorites.js); it never replaces stored favorites.
// ═══════════════════════════════════════════════════
/** @returns {string[]} */
function readStoredFavorites() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string' && id) : [];
  } catch {
    return [];
  }
}

export function loadFavorites() {
  state.favorites = new Set(readStoredFavorites());
  const linked = (new URLSearchParams(window.location.search).get('favs') ?? '').split(',').filter(Boolean);
  // The address bar always carries favorites, so a reload or an old bookmark
  // usually lists places that are already saved. Those need no decision.
  state.sharedFavorites = linked.some(id => !state.favorites.has(id)) ? new Set(linked) : null;
  if (!state.sharedFavorites && state.favorites.size > 0) replaceFavoritesUrl(state.favorites);
}

// ═══════════════════════════════════════════════════
// SHARED LINK — add or skip the places from `?favs=`
// ═══════════════════════════════════════════════════
/**
 * Keep only the shared ids that are public places, once locations are known.
 * @returns {boolean} whether any of them is new to this browser
 */
export function resolveSharedFavorites() {
  if (!state.sharedFavorites) return false;
  const shared = state.sharedFavorites;
  const ids = state.data.filter(row => shared.has(row.id) && isPublicLocation(row)).map(row => row.id);
  if (!ids.some(id => !state.favorites.has(id))) {
    dismissSharedFavorites();
    return false;
  }
  state.sharedFavorites = new Set(ids);
  return true;
}

/** @returns {number} how many places were added */
export function acceptSharedFavorites() {
  const before = state.favorites.size;
  state.sharedFavorites?.forEach(id => state.favorites.add(id));
  state.sharedFavorites = null;
  saveFavorites();
  return state.favorites.size - before;
}

export function dismissSharedFavorites() {
  if (!state.sharedFavorites) return;
  state.sharedFavorites = null;
  replaceFavoritesUrl(state.favorites);
}

// ═══════════════════════════════════════════════════
// TOGGLE — add or remove a location from favorites
// ═══════════════════════════════════════════════════
/**
 * @param {string} id
 * @param {FavoriteToggleEvent} [event]
 * @returns {boolean} Whether the location is now favorited.
 */
export function toggleFavorite(id, event) {
  if (event) event.stopPropagation();

  if (state.favorites.has(id)) {
    state.favorites.delete(id);
  } else {
    state.favorites.add(id);
  }

  saveFavorites();

  // Update all fav buttons that reference this id (list card + place detail)
  const isFav = state.favorites.has(id);
  document.querySelectorAll(`[data-fav-id="${id}"]`).forEach(btn => {
    btn.classList.toggle('fav-active', isFav);
    btn.setAttribute('aria-pressed', String(isFav));
    // Labelled place-detail actions keep their visible text as the name and
    // swap only the icon; icon-only card hearts carry an aria-label.
    const icon = typeof btn.querySelector === 'function' ? btn.querySelector('.place-action-icon') : null;
    if (icon) {
      icon.innerHTML = heartSVG(isFav);
      return;
    }
    btn.setAttribute('aria-label', t(isFav ? 'favorite_remove' : 'favorite_add'));
    btn.innerHTML = heartSVG(isFav);
  });

  // If "show favorites only" is active, re-run filters so removed items disappear
  if (state.favFilterOn) applyFiltersAndSyncMap({ userInitiated: true });

  return isFav;
}

/** @param {FavoriteToggleEvent|undefined} event */
export function releasePointerFocus(event) {
  if (!event || (event.detail ?? 0) <= 0) return;

  const target = /** @type {(EventTarget & {blur?: () => void})|null} */ (event.currentTarget);
  target?.blur?.();
}

/**
 * Handle a user-initiated favorite toggle and show the storage notice only
 * after the first manual addition in this browser.
 *
 * @param {string} id
 * @param {FavoriteToggleEvent|undefined} event
 * @param {() => void} showStorageNotice
 */
export function toggleFavoriteWithNotice(id, event, showStorageNotice) {
  const isFav = toggleFavorite(id, event);
  if (isFav && localStorage.getItem(STORAGE_NOTICE_KEY) !== '1') {
    localStorage.setItem(STORAGE_NOTICE_KEY, '1');
    showStorageNotice();
  }
  releasePointerFocus(event);
}
