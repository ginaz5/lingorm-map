import { lang } from '../core/i18n.js';
import { getExchangeBrand } from '../features/exchange-rates.js';
import { trackEvent } from './analytics.js';

/**
 * Only mapped branch IDs and fixed labels may leave the panel. Never read
 * inputs, quote values, comparison text, URLs or the user's saved settings.
 * @param {Element|null|undefined} target
 */
export function branchContext(target) {
  const panel = target?.closest?.('[data-fx-branch]');
  const slug = panel?.getAttribute?.('data-fx-branch');
  if (!slug || !panel) return null;
  const brand = getExchangeBrand(slug);
  if (!brand) return null;
  return {
    location_id: slug,
    fx_brand: brand,
    interaction_source: panel.closest('.loc-card') ? 'list_card' : 'popup',
  };
}

/**
 * @param {'fx_rate_view'|'fx_rate_unavailable'|'fx_compare_open'|'fx_compare_save'|'fx_explanation_open'|'fx_official_click'} event
 * @param {ReturnType<typeof branchContext>} context
 */
export function trackBranch(event, context) {
  if (context) trackEvent(event, { ...context, ui_language: lang });
}

/** @param {Document} root */
export function initFxAnalytics(root) {
  const panel = root.getElementById('panel');
  if (!panel) return;
  /** @param {MouseEvent} event */
  function officialClick(event) {
    if (event.defaultPrevented || event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
    const link = /** @type {Element|null} */ (event.target)?.closest?.('.fx-meta a');
    if (link) trackBranch('fx_official_click', branchContext(link));
  }
  // The link stops propagation at the target to avoid activating a card.
  panel.addEventListener('click', officialClick, true);
  panel.addEventListener('auxclick', officialClick, true);

  if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
  const seen = new Set();
  /** @type {Map<Element, ReturnType<typeof setTimeout>>} */
  const timers = new Map();
  const blocked = () => root.hidden || !!root.querySelector('dialog[open], .modal-overlay.open');
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting, intersectionRatio } of entries) {
      clearTimeout(timers.get(target));
      timers.delete(target);
      if (!isIntersecting || intersectionRatio < 0.5 || blocked() || !target.isConnected) continue;
      const context = branchContext(target);
      if (!context) continue;
      const event = target.hasAttribute('data-fx-available') ? 'fx_rate_view' : 'fx_rate_unavailable';
      const key = event + ':' + context.location_id;
      if (seen.has(key)) continue;
      timers.set(target, setTimeout(() => {
        timers.delete(target);
        if (!target.isConnected || blocked() || seen.has(key)) return;
        seen.add(key);
        trackBranch(event, context);
      }, 1000));
    }
  }, { threshold: 0.5 });

  // Rendering replaces whole lists/detail bodies. Release detached nodes,
  // but keep deduplication across sorting, language and quote refreshes.
  function sync() {
    observer.disconnect();
    timers.forEach(timer => clearTimeout(timer));
    timers.clear();
    if (blocked()) return;
    panel?.querySelectorAll('[data-fx-available], [data-fx-unavailable]')
      .forEach(node => observer.observe(node));
  }
  const changes = new MutationObserver(sync);
  for (const id of ['loc-list', 'place-detail-body']) {
    const body = root.getElementById(id);
    if (body) changes.observe(body, { childList: true });
  }
  root.querySelectorAll('dialog, .modal-overlay').forEach(node =>
    changes.observe(node, { attributes: true, attributeFilter: ['open', 'class'] }));
  root.addEventListener('visibilitychange', sync);
  sync();
}
