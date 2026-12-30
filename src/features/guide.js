// ═══════════════════════════════════════════════════
// GUIDE — "How to use" card
// ═══════════════════════════════════════════════════
// Says what this map is, what its symbols mean, and offers a few places to
// start. It opens by itself once in every browser, including for people who used
// the map before this card existed, and from the side menu after that.

import { closeOnBackdrop } from '../ui/modal-dialog.js';

/** Set once the card has been closed in this browser. */
export const GUIDE_SEEN_KEY = 'guide_seen';

/** @typedef {'type'|'category'} GuideFilter */
/**
 * @typedef {Object} Guide
 * @property {(returnFocus?: HTMLElement|null) => void} open
 * @property {(options?: { sharedLink?: boolean }) => boolean} openOnce
 */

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
   * Open the card unless it has been closed here before. A shared link already
   * answers "what am I looking at", so the card waits for the next plain visit.
   * @param {{ sharedLink?: boolean }} [options]
   * @returns {boolean} whether the guide opened
   */
  function openOnce({ sharedLink = false } = {}) {
    if (sharedLink || localStorage.getItem(GUIDE_SEEN_KEY) !== null) return false;
    open();
    return true;
  }

  function markSeen() {
    localStorage.setItem(GUIDE_SEEN_KEY, '1');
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

  return { open, openOnce };
}
