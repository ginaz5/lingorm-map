import { lang, t } from '../core/i18n.js';
import {
  CHANGELOG,
  CURRENT_CHANGELOG_RELEASE_ID,
  localizeChangelogItem,
} from './changelog-data.js';

/** Set on every visitor's first load; missing means a new visitor. */
export const LAST_VISIT_KEY = 'last_visit_time';
const RELEASE_LS_KEY = 'last_seen_changelog_release';
const SS_KEY = 'whats_new_shown';
export const WHATS_NEW_PREVIEW_LIMIT = 3;

/** @returns {HTMLDialogElement|null} */
function whatsNewDialog() {
  return /** @type {HTMLDialogElement|null} */ (document.getElementById('whats-new-modal'));
}

// ═══════════════════════════════════════════════════
// CLOSE — also runs on the dialog's own close event (Escape, backdrop)
// ═══════════════════════════════════════════════════
export function closeWhatsNew() {
  localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
  localStorage.setItem(RELEASE_LS_KEY, CURRENT_CHANGELOG_RELEASE_ID);
  sessionStorage.setItem(SS_KEY, '1');
  const dialog = whatsNewDialog();
  if (dialog?.open) dialog.close();
}

// ═══════════════════════════════════════════════════
// CHECK & SHOW
// ═══════════════════════════════════════════════════
export function checkWhatsNew() {
  const lastVisit = localStorage.getItem(LAST_VISIT_KEY);

  // First visit: silently record time, don't show anything
  if (!lastVisit) {
    localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
    localStorage.setItem(RELEASE_LS_KEY, CURRENT_CHANGELOG_RELEASE_ID);
    return;
  }

  // Already shown this session (multi-tab guard)
  if (sessionStorage.getItem(SS_KEY)) return;

  if (localStorage.getItem(RELEASE_LS_KEY) === CURRENT_CHANGELOG_RELEASE_ID) return;

  const newItems = CHANGELOG
    .filter(item => item.releaseId === CURRENT_CHANGELOG_RELEASE_ID)
    .sort((a, b) => b.publishTime - a.publishTime);

  if (newItems.length === 0) return;

  _populateModal(newItems.slice(0, WHATS_NEW_PREVIEW_LIMIT));

  setTimeout(() => {
    const dialog = whatsNewDialog();
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // It opens by itself, so focus the dialog rather than ringing its × button.
    dialog.focus();
  }, 500);
}

// ═══════════════════════════════════════════════════
// DOM — populate feature list + static text
// ═══════════════════════════════════════════════════

/** @type {typeof CHANGELOG} */
let _lastItems = [];

/** Call this after lang changes to refresh static text in the modal */
export function updateWhatsNewLangUI() {
  const titleEl  = document.getElementById('wn-title');
  const descEl   = document.getElementById('wn-desc');
  const gotItBtn = document.getElementById('wn-got-it-btn');
  const viewAllLink = document.getElementById('wn-changelog-link');
  if (titleEl)  titleEl.textContent  = /** @type {string} */ (t('whats_new_title'));
  if (descEl)   descEl.textContent   = /** @type {string} */ (t('whats_new_desc'));
  if (gotItBtn) gotItBtn.textContent = /** @type {string} */ (t('whats_new_got_it'));
  if (viewAllLink) viewAllLink.textContent = /** @type {string} */ (t('whats_new_view_all'));
  _renderItems();
}

/** @param {typeof CHANGELOG} items */
function _populateModal(items) {
  _lastItems = items;
  updateWhatsNewLangUI();
}

function _renderItems() {
  const listEl = document.getElementById('wn-list');
  if (!listEl) return;

  listEl.innerHTML = _lastItems.map(rawItem => {
    const item = localizeChangelogItem(rawItem, lang);
    return `
    <div class="wn-feat">
      <div class="wn-dot"></div>
      <div>
        <span class="wn-badge">${item.badge}</span>
        <div class="wn-title">${item.title}</div>
        <div class="wn-desc">${item.description}</div>
      </div>
    </div>
  `;
  }).join('');
}
