// ═══════════════════════════════════════════════════
// BOTTOM SHEET — the mobile results / place panel
// ═══════════════════════════════════════════════════
// Below 701px #panel is a sheet over the full-bleed map with three snap
// points, like a maps app: peek (header only), half and full (just under the
// floating search bar). The sheet is moved with a transform; heights live in
// CSS custom properties so the locate button and snackbar can follow it.
//
// Gestures:
// - the grip, results header and place header always drag the sheet (pointer
//   events, `touch-action: none` in CSS);
// - the content drags the sheet while it is below full (touch events, so the
//   first move can still be cancelled). At full height the list scrolls
//   natively; once it reaches the top, the rest of the same pull lowers the
//   sheet, so nobody has to lift the finger and pull again.
// Above 700px every handler is inert and the panel is a normal side panel.

import { t } from '../core/i18n.js';
import { MOBILE_QUERY } from './layout.js';

/** @typedef {'peek'|'half'|'full'} SheetSnap */
/** @typedef {'drag'|'handle'|'map'|'program'} SheetChangeSource */
/** @typedef {Record<SheetSnap, number>} SheetHeights */

/** @type {readonly SheetSnap[]} */
export const SHEET_SNAPS = Object.freeze(['peek', 'half', 'full']);
export const SHEET_PEEK_PX = 112;
const HALF_RATIO = 0.45;
const DRAG_SLOP_PX = 8;
const FLING_PX_PER_MS = 0.3;
/** Finger speed is averaged over this long; a longer pause means no fling. */
const FLING_WINDOW_MS = 100;
/** Share of the way to the next snap a slow drag must cover to go there. */
const COMMIT_RATIO = 0.2;
const DRAG_ZONE_SELECTOR = '#sheet-grip, #panel-head, #result-meta, #place-detail-bar';

/**
 * Visible sheet height for each snap point.
 * @param {number} viewportHeight
 * @param {number} topReserve px kept clear above the full sheet (search + chips)
 * @returns {SheetHeights}
 */
export function sheetSnapHeights(viewportHeight, topReserve) {
  const full = Math.max(SHEET_PEEK_PX, Math.round(viewportHeight - topReserve));
  const half = Math.min(full, Math.max(SHEET_PEEK_PX, Math.round(viewportHeight * HALF_RATIO)));
  const peek = Math.min(half, SHEET_PEEK_PX);
  return { peek, half, full };
}

/**
 * Pick the snap a released drag settles on. A fling moves to the next snap in
 * its direction. A slow release goes on in the direction it was dragged once
 * it covered COMMIT_RATIO of a step: waiting for the halfway point would need
 * about 175px of travel on a phone, and shorter drags would spring back.
 * @param {number} visible visible height at release, px
 * @param {number} velocity px/ms; positive means the sheet was growing
 * @param {SheetHeights} heights
 * @param {SheetSnap} from snap the drag started at
 * @returns {SheetSnap}
 */
export function resolveSheetSnap(visible, velocity, heights, from) {
  if (velocity >= FLING_PX_PER_MS) {
    return SHEET_SNAPS.find(snap => heights[snap] > visible + 1) ?? 'full';
  }
  if (velocity <= -FLING_PX_PER_MS) {
    return [...SHEET_SNAPS].reverse().find(snap => heights[snap] < visible - 1) ?? 'peek';
  }
  const step = visible < heights[from] ? -1 : 1;
  let index = SHEET_SNAPS.indexOf(from);
  while (SHEET_SNAPS[index + step]) {
    const here = heights[SHEET_SNAPS[index]];
    const gap = Math.abs(heights[SHEET_SNAPS[index + step]] - here);
    if ((visible - here) * step < Math.max(1, gap * COMMIT_RATIO)) break;
    index += step;
  }
  return SHEET_SNAPS[index];
}

/** @param {number} value @param {number} min @param {number} max */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * @typedef {Object} SheetController
 * @property {(snap: SheetSnap, source?: SheetChangeSource) => void} setSnap
 * @property {() => SheetSnap} getSnap
 * @property {() => number} getVisibleHeight
 * @property {() => boolean} isActive
 * @property {() => void} measure
 */

/** @type {SheetController|null} */
let controller = null;

/**
 * Move the sheet to a snap point. A no-op until the sheet is initialized or
 * above the mobile breakpoint, so shared callers need no layout checks.
 * @param {SheetSnap} snap
 * @param {SheetChangeSource} [source]
 */
export function setSheetSnap(snap, source = 'program') {
  controller?.setSnap(snap, source);
}

/**
 * The user started panning the map: lower the sheet to peek so the map is
 * free to explore, like a maps app. The open place or list stays in the
 * sheet and comes back with a tap or drag. No-op on desktop.
 * @returns {boolean} whether the sheet moved
 */
export function collapseSheetForMapGesture() {
  if (!controller?.isActive() || controller.getSnap() === 'peek') return false;
  controller.setSnap('peek', 'map');
  return true;
}

/** @returns {SheetSnap} */
export function getSheetSnap() {
  return controller?.getSnap() ?? 'half';
}

/**
 * Visible sheet height at its target snap (not mid-animation), or 0 when the
 * sheet is inactive (desktop or not initialized).
 * @returns {number}
 */
export function getSheetVisibleHeight() {
  return controller?.isActive() ? controller.getVisibleHeight() : 0;
}

/**
 * @param {{
 *   documentRoot?: Document,
 *   initialSnap?: SheetSnap,
 *   onSnapChange?: (snap: SheetSnap, source: SheetChangeSource) => void,
 * }} [options]
 * @returns {SheetController|null}
 */
export function initBottomSheet({ documentRoot = document, initialSnap = 'half', onSnapChange } = {}) {
  const panelElement = documentRoot.getElementById('panel');
  const handleElement = documentRoot.getElementById('sheet-handle');
  const view = documentRoot.defaultView;
  if (!panelElement || !handleElement || !view) return null;
  const panel = panelElement;
  const handle = handleElement;
  const win = view;
  const root = documentRoot.documentElement;
  const appBody = documentRoot.getElementById('app-body');
  const mapTop = documentRoot.getElementById('map-top');
  const mediaQuery = win.matchMedia?.(MOBILE_QUERY) ?? null;

  /** @type {SheetSnap} */
  let snap = initialSnap;
  /** @type {SheetHeights} */
  let heights = sheetSnapHeights(win.innerHeight, 120);
  let active = !!mediaQuery?.matches;
  let suppressHandleClick = false;
  let keyboardNavigation = false;
  /**
   * @type {null | {
   *   startY: number, startX: number, startVisible: number,
   *   samples: { y: number, time: number }[], visible: number,
   *   dragging: boolean, decided: boolean, scrolling: boolean,
   *   content: boolean, scroller: HTMLElement|null,
   *   pointerId: number|null, touchTarget: EventTarget|null,
   * }}
   * `scrolling`: the list is scrolling natively and may still hand over.
   */
  let drag = null;

  function measure() {
    active = !!mediaQuery?.matches;
    const reserve = mapTop ? mapTop.getBoundingClientRect().bottom + 8 : 120;
    heights = sheetSnapHeights(win.innerHeight, reserve);
    panel.style.setProperty('--sheet-h', `${heights.full}px`);
    syncAttributes();
    applyVisible(heights[snap], true);
  }

  /** @param {number} visible @param {boolean} animate */
  function applyVisible(visible, animate) {
    panel.classList.toggle('is-dragging', !animate);
    root.classList.toggle('sheet-dragging', !animate);
    panel.style.setProperty('--sheet-y', `${Math.max(0, Math.round(heights.full - visible))}px`);
    root.style.setProperty('--sheet-visible', active ? `${Math.round(visible)}px` : '0px');
  }

  function syncAttributes() {
    panel.dataset.sheet = snap;
    if (appBody) appBody.dataset.sheet = snap;
    const expanded = snap === 'full';
    const key = expanded ? 'sheet_collapse' : 'sheet_expand';
    handle.setAttribute('aria-expanded', String(expanded));
    handle.dataset.i18nAria = key;
    handle.setAttribute('aria-label', t(key));
    const fabs = documentRoot.getElementById('map-fabs');
    if (fabs) {
      const hidden = active && snap === 'full';
      if (hidden && fabs.contains(documentRoot.activeElement)) handle.focus({ preventScroll: true });
      fabs.inert = hidden;
    }
  }

  /** @param {SheetSnap} next @param {SheetChangeSource} [source] */
  function setSnap(next, source = 'program') {
    // A programmatic snap wins over any gesture still in progress.
    if (drag) release();
    const changed = next !== snap;
    snap = next;
    syncAttributes();
    applyVisible(heights[snap], true);
    if (changed && active) onSnapChange?.(snap, source);
  }

  /** @returns {HTMLElement|null} */
  function activeScroller() {
    const id = panel.dataset.view === 'place' ? 'place-detail-body' : 'loc-list';
    return documentRoot.getElementById(id);
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} time
   * @param {boolean} content
   * @param {EventTarget|null} [target]
   */
  function begin(x, y, time, content, target = null) {
    // Rows above the list (active filters, a shared-favorites offer) do not
    // scroll with it, so a scrolled list must not stop them from dragging.
    const scroller = content ? activeScroller() : null;
    const inScroller = !!scroller?.contains(/** @type {Node|null} */ (target));
    drag = {
      startY: y, startX: x, startVisible: heights[snap], samples: [{ y, time }],
      visible: heights[snap], dragging: false, decided: !content, scrolling: false,
      content, scroller: inScroller ? scroller : null, pointerId: null, touchTarget: null,
    };
  }

  /**
   * Finger speed over the last FLING_WINDOW_MS, positive when the sheet grows.
   * One pair of events is too noisy to tell a flick from a slow drag.
   * @param {{ y: number, time: number }[]} samples
   * @param {number} time when the finger lifted
   */
  function releaseVelocity(samples, time) {
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (time - last.time > FLING_WINDOW_MS || last.time <= first.time) return 0;
    return (first.y - last.y) / (last.time - first.time);
  }

  /** Forget the current gesture and its per-target touch listeners. */
  function release() {
    const target = drag?.touchTarget;
    if (target) {
      target.removeEventListener('touchmove', onTouchMove);
      target.removeEventListener('touchend', onTouchEnd);
      target.removeEventListener('touchcancel', onTouchEnd);
    }
    panel.classList.remove('is-list-locked');
    drag = null;
  }

  /** @param {number} y @param {number} time @returns {boolean} whether the sheet moved */
  function move(y, time) {
    if (!drag) return false;
    const rise = drag.startY - y;
    if (!drag.dragging) {
      if (Math.abs(rise) < DRAG_SLOP_PX) return false;
      drag.dragging = true;
    }
    drag.samples.push({ y, time });
    while (drag.samples.length > 2 && time - drag.samples[0].time > FLING_WINDOW_MS) drag.samples.shift();
    drag.visible = clamp(drag.startVisible + rise, heights.peek, heights.full);
    applyVisible(drag.visible, false);
    return true;
  }

  /** @param {number} time when the finger lifted, on the event clock */
  function end(time) {
    if (!drag) return;
    const finished = drag;
    release();
    if (!finished.dragging) return;
    suppressHandleClick = true;
    setTimeout(() => { suppressHandleClick = false; }, 0);
    const velocity = releaseVelocity(finished.samples, time);
    setSnap(resolveSheetSnap(finished.visible, velocity, heights, snap), 'drag');
  }

  /** @param {HTMLElement|null} scroller */
  function atListTop(scroller) {
    return (scroller?.scrollTop ?? 0) <= 0;
  }

  /** @param {EventTarget|null} target */
  function inDragZone(target) {
    const element = /** @type {Element|null} */ (target);
    return typeof element?.closest === 'function' && !!element.closest(DRAG_ZONE_SELECTOR);
  }

  // Header zones: pointer events cover touch, pen and mouse alike.
  panel.addEventListener('pointerdown', event => {
    if (!active || !event.isPrimary || !inDragZone(event.target)) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    begin(event.clientX, event.clientY, event.timeStamp, false);
    if (drag) drag.pointerId = event.pointerId;
  });
  panel.addEventListener('pointermove', event => {
    if (!drag || drag.content || drag.pointerId !== event.pointerId) return;
    // A mouse release outside the window can be missed: no button, no drag.
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      end(event.timeStamp);
      return;
    }
    if (move(event.clientY, event.timeStamp) && !panel.hasPointerCapture?.(event.pointerId)) {
      panel.setPointerCapture?.(event.pointerId);
    }
  });
  panel.addEventListener('pointerup', event => {
    if (drag && !drag.content && drag.pointerId === event.pointerId) end(event.timeStamp);
  });
  panel.addEventListener('pointercancel', event => {
    if (drag && !drag.content && drag.pointerId === event.pointerId) end(event.timeStamp);
  });
  panel.addEventListener('lostpointercapture', event => {
    // A finger is captured by the element it touched. When the panel takes the
    // capture over, that element reports the loss and the event bubbles here;
    // only the panel losing it ends the drag.
    if (event.target !== panel) return;
    if (drag && !drag.content && drag.pointerId === event.pointerId) end(event.timeStamp);
  });

  // Scrollable content: touch events so a sheet drag can cancel scrolling.
  // Touch events keep targeting the element the finger first touched, even
  // after a re-render (exchange-rate refreshes replace list and detail HTML)
  // detaches it, so they would stop reaching #panel and the drag would never
  // end. Listen on that target for the rest of the gesture instead.
  /** @param {Event} rawEvent */
  function onTouchMove(rawEvent) {
    const event = /** @type {TouchEvent} */ (rawEvent);
    if (!drag || !drag.content) return;
    const touch = event.touches[0];
    if (!touch) return;
    if (!drag.decided) {
      const rise = drag.startY - touch.clientY;
      const sideways = touch.clientX - drag.startX;
      if (Math.max(Math.abs(rise), Math.abs(sideways)) < DRAG_SLOP_PX) return;
      drag.decided = true;
      if (Math.abs(rise) <= Math.abs(sideways)) {
        release();
        return;
      }
      drag.scrolling = snap === 'full' && (rise > 0 || !atListTop(drag.scroller));
    }
    if (drag.scrolling) {
      const previous = drag.samples[drag.samples.length - 1];
      drag.samples = [{ y: touch.clientY, time: event.timeStamp }];
      if (touch.clientY <= previous.y || !atListTop(drag.scroller)) return;
      // The list has nothing left to scroll: the sheet follows from here.
      drag.scrolling = false;
      drag.dragging = true;
      drag.startY = previous.y;
      drag.samples = [previous];
    }
    const rising = touch.clientY < drag.samples[drag.samples.length - 1].y;
    if (!move(touch.clientY, event.timeStamp)) return;
    if (event.cancelable) event.preventDefault();
    // After a handover the browser still owns the scroll, so pulling back up
    // would scroll the list while the sheet rises. Hold the list still.
    else if (rising) panel.classList.add('is-list-locked');
  }

  /** @param {Event} event */
  function onTouchEnd(event) {
    if (drag?.content) end(event.timeStamp);
  }

  panel.addEventListener('touchstart', event => {
    if (!active || event.touches.length !== 1 || inDragZone(event.target)) return;
    if (drag) release(); // a gesture whose end was never delivered
    const touch = event.touches[0];
    const target = event.target;
    begin(touch.clientX, touch.clientY, event.timeStamp, true, target);
    if (drag && target) {
      drag.touchTarget = target;
      target.addEventListener('touchmove', onTouchMove, { passive: false });
      target.addEventListener('touchend', onTouchEnd);
      target.addEventListener('touchcancel', onTouchEnd);
    }
  }, { passive: true });

  // Tap steps up from peek to half to full; from full it returns to half.
  handle.addEventListener('click', () => {
    if (suppressHandleClick || !active) return;
    setSnap(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'half', 'handle');
  });

  // At peek the results header is all that shows, so a tap anywhere on it opens
  // the list. Its "View list" button gives the same tap a visible, focusable name.
  for (const id of ['panel-head', 'result-meta']) {
    documentRoot.getElementById(id)?.addEventListener('click', () => {
      if (suppressHandleClick || !active || snap !== 'peek') return;
      setSnap('half', 'handle');
      // The button is hidden above peek; do not drop its focus on the body.
      activeScroller()?.focus({ preventScroll: true });
    });
  }

  // Only keyboard navigation reveals clipped controls. Programmatic focus on
  // a place heading (tabindex=-1) must preserve its half-height map view.
  documentRoot.addEventListener?.('keydown', event => {
    if (event.key === 'Tab' || event.key.startsWith('Arrow')) keyboardNavigation = true;
  }, true);
  const usePointer = () => { keyboardNavigation = false; };
  documentRoot.addEventListener?.('pointerdown', usePointer, true);
  documentRoot.addEventListener?.('touchstart', usePointer, { capture: true, passive: true });
  panel.addEventListener('focusin', event => {
    if (!active || !keyboardNavigation || snap === 'full') return;
    const target = /** @type {HTMLElement|null} */ (event.target);
    const scroller = activeScroller();
    if (!target || target.tabIndex < 0 || !scroller?.contains?.(target)) return;
    setSnap('full', 'program');
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  // Safety net for browsers without overflow:clip (styles.css): the app shell
  // must never keep a scroll offset.
  appBody?.addEventListener('scroll', () => {
    if (appBody.scrollTop || appBody.scrollLeft) appBody.scrollTo(0, 0);
  });

  win.addEventListener('resize', measure);
  mediaQuery?.addEventListener?.('change', measure);

  controller = {
    setSnap,
    getSnap: () => snap,
    getVisibleHeight: () => heights[snap],
    isActive: () => active,
    measure,
  };
  syncAttributes();
  measure();
  return controller;
}
