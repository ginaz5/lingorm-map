// ═══════════════════════════════════════════════════
// GUIDE — "How to use" card
// ═══════════════════════════════════════════════════
// Says what this map is, what its symbols mean, and offers a few places to
// start. It opens by itself for a new visitor and from the side menu later.
//
// Shared links (`?place=`, `?favs=`) already answer "what am I looking at", so
// the card does not cover them. It stays pending and shows on the next plain
// visit. People who used the map before this card existed never see it pop up.

import { LAST_VISIT_KEY } from './whats-new.js';
import { closeOnBackdrop } from '../ui/modal-dialog.js';

export const GUIDE_PENDING_KEY = 'guide_pending';

/** @typedef {'type'|'category'} GuideFilter */
/**
 * @typedef {Object} Guide
 * @property {(returnFocus?: HTMLElement|null) => void} open
 * @property {(search: string) => boolean} openForNewVisitor
 */

/** @param {string} search `location.search` */
function isSharedLink(search) {
  const params = new URLSearchParams(search);
  return params.has('place') || params.has('favs');
}

/**
 * @param {{
 *   documentRoot?: Document,
 *   onPick: (filter: GuideFilter, value: string) => void,
 * }} options
 * @returns {Guide|null}
 */
export function initGuide({ documentRoot = document, onPick }) {
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('guide-modal'));
  if (!dialogElement) return null;
  const dialog = dialogElement;
  /** @type {HTMLElement|null} */
  let returnFocusTo = null;
  /** @type {{ filter: GuideFilter, value: string }|null} */
  let picked = null;

  /** @param {HTMLElement|null} [returnFocus] element that gets focus back on close */
  function open(returnFocus = null) {
    if (dialog.open) return;
    returnFocusTo = returnFocus;
    picked = null;
    dialog.showModal();
    // Start on the card itself rather than ringing its × button.
    dialog.focus();
  }

  /**
   * Call before What's New records the visit: a missing last visit is what
   * makes this a new visitor.
   * @param {string} search `location.search`
   * @returns {boolean} whether the guide opened
   */
  function openForNewVisitor(search) {
    if (!localStorage.getItem(LAST_VISIT_KEY)) localStorage.setItem(GUIDE_PENDING_KEY, '1');
    if (localStorage.getItem(GUIDE_PENDING_KEY) === null || isSharedLink(search)) return false;
    open();
    return true;
  }

  function markSeen() {
    localStorage.removeItem(GUIDE_PENDING_KEY);
  }

  // The native close event comes a moment later; a reload in between would
  // bring the card back, so the buttons record it themselves.
  function close() {
    markSeen();
    dialog.close();
  }

  closeOnBackdrop(dialog);
  documentRoot.getElementById('guide-close-btn')?.addEventListener('click', close);
  documentRoot.getElementById('guide-start-btn')?.addEventListener('click', close);
  documentRoot.getElementById('guide-picks')?.addEventListener('click', event => {
    const target = /** @type {Element|null} */ (event.target);
    const button = /** @type {HTMLElement|null} */ (target?.closest?.('[data-guide-filter]') ?? null);
    const filter = button?.dataset.guideFilter;
    const value = button?.dataset.guideValue;
    if (!value || (filter !== 'type' && filter !== 'category')) return;
    picked = { filter, value };
    close();
  });
  // The card may already fill the screen, and nothing would show that the
  // explanations continue below its edge.
  const labels = /** @type {HTMLDetailsElement|null} */ (documentRoot.getElementById('guide-labels'));
  labels?.addEventListener('toggle', () => {
    if (labels.open) labels.scrollIntoView({ block: 'nearest' });
  });
  // Escape and the backdrop only reach this event; they count as seen too.
  dialog.addEventListener('close', () => {
    markSeen();
    if (picked) onPick(picked.filter, picked.value);
    else returnFocusTo?.focus();
  });

  return { open, openForNewVisitor };
}
