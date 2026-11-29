// ═══════════════════════════════════════════════════
// PLACE DETAIL — the selected location, shown inside #panel
// ═══════════════════════════════════════════════════
// Selecting a marker or a list card swaps the panel from the results list to
// a detail view (name, collection, actions, notes, exchange rates, sources).
// This replaces the provider InfoWindow / InfoBubble popups, so Google and
// HERE share one place UI and only map panning stays provider-specific.

import { state } from '../core/state.js';
import { buildPlaceDetailContent } from './render.js';
import { getSheetSnap, setSheetSnap } from './bottom-sheet.js';
import { setPanelCollapsed } from './side-panel.js';
import { isMobileLayout } from './layout.js';

let savedListScroll = 0;
let returnCardIndex = -1;

/** @param {string} id @returns {HTMLElement|null} */
function byId(id) {
  return typeof document === 'undefined' ? null : document.getElementById(id);
}

function hasOpenDialog() {
  return typeof document !== 'undefined' &&
    !!document.querySelector?.('dialog[open], .modal-overlay.open');
}

/** @param {HTMLElement|null} target @param {HTMLElement|null} list */
function visibleReturnTarget(target, list) {
  if (!target || target.hidden || target.inert || target.closest?.('[hidden], [inert]') ||
      target.getClientRects?.().length === 0) return null;
  const rect = target.getBoundingClientRect?.();
  const listRect = list?.getBoundingClientRect?.();
  if (rect && listRect && (rect.top < Math.max(0, listRect.top) ||
      rect.bottom > Math.min(listRect.bottom, typeof window === 'undefined' ? Infinity : window.innerHeight))) return null;
  return target;
}

/** @returns {boolean} */
export function isPlaceDetailOpen() {
  const detail = byId('place-detail');
  return !!detail && detail.hidden === false;
}

/** @param {boolean} showPlace */
function setView(showPlace) {
  const panel = byId('panel');
  const results = byId('panel-results');
  const detail = byId('place-detail');
  if (panel) panel.dataset.view = showPlace ? 'place' : 'results';
  if (results) results.hidden = showPlace;
  if (detail) detail.hidden = !showPlace;
}

/**
 * Render location `i` into the panel and reveal it: half-height sheet on
 * mobile, expanded side panel on desktop. Call before panning the map so the
 * map insets already reflect the final panel size.
 * @param {number} i
 * @returns {boolean} whether the detail view exists and was rendered
 */
export function openPlaceDetail(i) {
  const body = byId('place-detail-body');
  if (!body || !state.data[i]) return false;
  const list = byId('loc-list');
  if (!isPlaceDetailOpen()) {
    if (list) savedListScroll = list.scrollTop;
    returnCardIndex = i;
  }
  body.innerHTML = buildPlaceDetailContent(i);
  body.scrollTop = 0;
  setView(true);
  if (isMobileLayout()) {
    // Always snap (idempotent): also settles a gesture still in progress.
    setSheetSnap('half');
  } else {
    setPanelCollapsed(false);
  }
  if (!hasOpenDialog()) byId('place-detail-title')?.focus({ preventScroll: true });
  return true;
}

/**
 * Return the panel to the results list at its previous scroll position.
 * Does not clear the selection; map.clearActiveLocation owns that.
 */
/** @param {{restoreFocus?: boolean}} [options] */
export function closePlaceDetail({ restoreFocus = true } = {}) {
  if (!isPlaceDetailOpen()) return;
  setView(false);
  const body = byId('place-detail-body');
  if (body) body.innerHTML = '';
  const list = byId('loc-list');
  if (list) list.scrollTop = savedListScroll;
  if (restoreFocus && !hasOpenDialog()) {
    if (isMobileLayout() && getSheetSnap() === 'peek') setSheetSnap('half');
    const target = visibleReturnTarget(byId(`card-open-${returnCardIndex}`), list)
      ?? visibleReturnTarget(byId(`card-${returnCardIndex}`), list) ?? list;
    target?.focus({ preventScroll: true });
    if (list) list.scrollTop = savedListScroll;
  }
}

/** Forget the saved list position, e.g. when the list is reset to its top. */
export function resetSavedListScroll() {
  savedListScroll = 0;
}

/**
 * Re-render the open detail, e.g. after a language or exchange-rate change.
 * @returns {boolean} whether an open detail was updated
 */
export function refreshPlaceDetail() {
  if (state.activeIdx < 0 || !isPlaceDetailOpen()) return false;
  const body = byId('place-detail-body');
  if (!body || !state.data[state.activeIdx]) return false;
  const scrollTop = body.scrollTop;
  const focused = /** @type {HTMLElement|null} */ (document.activeElement);
  const restoreFocused = focused && body.contains?.(focused) && !hasOpenDialog();
  const focusIdentity = restoreFocused ? ['id', 'data-fav-id', 'href', 'onclick']
    .map(attribute => ({ attribute, value: focused.getAttribute(attribute) }))
    .find(identity => identity.value !== null) : null;
  const candidates = '[id], button, a, input, select, textarea, [tabindex]';
  const focusMatchIndex = focusIdentity
    ? Math.max(0, [...(body.querySelectorAll?.(candidates) ?? [])]
      .filter(element => element.getAttribute(focusIdentity.attribute) === focusIdentity.value)
      .indexOf(/** @type {HTMLElement} */ (focused))) : 0;
  body.innerHTML = buildPlaceDetailContent(state.activeIdx);
  if (focusIdentity) {
    const { attribute, value } = focusIdentity;
    const replacement = [...(body.querySelectorAll?.(candidates) ?? [])]
      .filter(element => element.getAttribute(attribute) === value)[focusMatchIndex];
    /** @type {HTMLElement|undefined} */ (replacement)?.focus({ preventScroll: true });
  }
  body.scrollTop = scrollTop;
  return true;
}

/**
 * Wire the back button.
 * @param {{ onClose: () => void }} options
 */
export function initPlaceDetail({ onClose }) {
  byId('place-detail-back')?.addEventListener('click', onClose);
}
