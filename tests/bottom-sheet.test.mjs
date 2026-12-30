import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  SHEET_PEEK_PX,
  getSheetSnap,
  getSheetVisibleHeight,
  initBottomSheet,
  resolveSheetSnap,
  setSheetSnap,
  sheetSnapHeights,
} from '../src/ui/bottom-sheet.js';
import { element, makeMapFirstDom } from './helpers/map-first-dom.mjs';

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
afterEach(() => {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else delete globalThis.window;
});

test('snap heights keep the full sheet under the search bar and half near 45%', () => {
  assert.deepEqual(sheetSnapHeights(800, 120), { peek: SHEET_PEEK_PX, half: 360, full: 680 });
  // Short landscape phones: half never exceeds full, peek never exceeds half.
  assert.deepEqual(sheetSnapHeights(300, 120), { peek: 112, half: 135, full: 180 });
  assert.equal(SHEET_PEEK_PX, 112, 'keep in sync with --sheet-peek in styles.css');
});

test('a slow release goes on in its direction after a fifth of a step; a fling moves one step', () => {
  const heights = { peek: 112, half: 360, full: 680 };
  // full → half is 320px, so 64px commits; less springs back.
  assert.equal(resolveSheetSnap(620, 0, heights, 'full'), 'full');
  assert.equal(resolveSheetSnap(610, 0, heights, 'full'), 'half');
  assert.equal(resolveSheetSnap(330, 0, heights, 'full'), 'half');
  assert.equal(resolveSheetSnap(200, 0, heights, 'full'), 'peek');
  assert.equal(resolveSheetSnap(420, 0, heights, 'half'), 'half');
  assert.equal(resolveSheetSnap(430, 0.1, heights, 'half'), 'full');
  assert.equal(resolveSheetSnap(300, -0.1, heights, 'half'), 'peek');
  assert.equal(resolveSheetSnap(360, 0, heights, 'half'), 'half');
  assert.equal(resolveSheetSnap(380, 0.6, heights, 'half'), 'full');
  assert.equal(resolveSheetSnap(660, -0.35, heights, 'full'), 'half');
  assert.equal(resolveSheetSnap(340, -0.6, heights, 'half'), 'peek');
  assert.equal(resolveSheetSnap(680, 1, heights, 'full'), 'full');
  assert.equal(resolveSheetSnap(112, -1, heights, 'peek'), 'peek');
});

function initSheet(options) {
  const dom = makeMapFirstDom(options);
  globalThis.window = dom.view;
  const changes = [];
  const controller = initBottomSheet({
    documentRoot: dom.documentRoot,
    onSnapChange: (snap, source) => changes.push([snap, source]),
  });
  return { ...dom, controller, changes };
}

test('the sheet starts at half and exposes its geometry through CSS variables', () => {
  const { elements, documentRoot } = initSheet();
  assert.equal(getSheetSnap(), 'half');
  assert.equal(getSheetVisibleHeight(), 360);
  assert.equal(elements.panel.dataset.sheet, 'half');
  assert.equal(elements['app-body'].dataset.sheet, 'half');
  assert.equal(elements.panel.style.values['--sheet-h'], '680px');
  assert.equal(elements.panel.style.values['--sheet-y'], '320px');
  assert.equal(documentRoot.documentElement.style.values['--sheet-visible'], '360px');
});

test('the handle toggles between half and full and labels its next action', () => {
  const { elements, changes } = initSheet();
  const handle = elements['sheet-handle'];
  assert.equal(handle.getAttribute('aria-expanded'), 'false');
  assert.equal(handle.dataset.i18nAria, 'sheet_expand');

  handle.dispatchEvent(new Event('click'));
  assert.equal(getSheetSnap(), 'full');
  assert.equal(handle.getAttribute('aria-expanded'), 'true');
  assert.equal(handle.dataset.i18nAria, 'sheet_collapse');
  assert.equal(elements.panel.style.values['--sheet-y'], '0px');

  handle.dispatchEvent(new Event('click'));
  assert.equal(getSheetSnap(), 'half');
  setSheetSnap('peek');
  assert.deepEqual(changes, [['full', 'handle'], ['half', 'handle'], ['peek', 'program']]);
});

test('a tap on the results header opens the list from peek only', () => {
  for (const id of ['panel-head', 'result-meta']) {
    const { elements, documentRoot, changes } = initSheet();
    setSheetSnap('peek');
    changes.length = 0;
    elements[id].dispatchEvent(new Event('click'));
    assert.deepEqual(changes, [['half', 'handle']], id);
    // The View list button is gone above peek, so focus moves on to the list.
    assert.equal(documentRoot.activeElement, elements['loc-list']);
    elements[id].dispatchEvent(new Event('click'));
    assert.equal(getSheetSnap(), 'half', 'a header tap must not resize an open list');
  }
});

test('dragging the header follows the finger and snaps on release', () => {
  const { elements, changes } = initSheet();
  const panel = elements.panel;
  const grip = { closest: selector => selector.includes('#sheet-grip') ? grip : null };
  const pointer = (type, clientY, timeStamp) => {
    const event = Object.assign(new Event(type), {
      isPrimary: true, pointerType: 'touch', pointerId: 7, button: 0, clientX: 100, clientY,
    });
    Object.defineProperty(event, 'target', { value: grip });
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    return event;
  };
  panel.dispatchEvent(pointer('pointerdown', 440, 0));
  panel.dispatchEvent(pointer('pointermove', 436, 16)); // inside the slop: no move
  assert.equal(panel.style.values['--sheet-y'], '320px');
  panel.dispatchEvent(pointer('pointermove', 300, 400));
  assert.equal(panel.style.values['--sheet-y'], '180px');
  assert.ok(panel.classList.contains('is-dragging'));
  panel.dispatchEvent(pointer('pointermove', 200, 800));
  panel.dispatchEvent(pointer('pointerup', 200, 1600));
  // 600px visible at a slow release: nearest snap is full.
  assert.equal(getSheetSnap(), 'full');
  assert.equal(panel.classList.contains('is-dragging'), false);
  assert.deepEqual(changes, [['full', 'drag']]);
});

test('taking the finger over from the touched element does not end the drag', () => {
  const { elements } = initSheet();
  const panel = elements.panel;
  const grip = { closest: selector => selector.includes('#sheet-grip') ? grip : null };
  const pointer = (type, clientY, timeStamp, target = grip) => {
    const event = Object.assign(new Event(type), {
      isPrimary: true, pointerType: 'touch', pointerId: 7, button: 0, clientX: 100, clientY,
    });
    Object.defineProperty(event, 'target', { value: target });
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    return event;
  };
  panel.dispatchEvent(pointer('pointerdown', 440, 0));
  panel.dispatchEvent(pointer('pointermove', 460, 100));
  // The grip loses its implicit capture to the panel, and the event bubbles.
  panel.dispatchEvent(pointer('lostpointercapture', 460, 101));
  panel.dispatchEvent(pointer('pointermove', 540, 500));
  assert.equal(panel.style.values['--sheet-y'], '420px');
  // The panel itself losing the finger does end it.
  panel.dispatchEvent(pointer('lostpointercapture', 540, 900, panel));
  assert.equal(panel.classList.contains('is-dragging'), false);
  assert.equal(getSheetSnap(), 'peek');
});

test('desktop leaves the panel alone', () => {
  const { elements, documentRoot } = initSheet({ width: 1280 });
  elements['sheet-handle'].dispatchEvent(new Event('click'));
  assert.equal(getSheetSnap(), 'half');
  assert.equal(getSheetVisibleHeight(), 0);
  assert.equal(documentRoot.documentElement.style.values['--sheet-visible'], '0px');
});

test('init returns null without the panel markup', () => {
  assert.equal(initBottomSheet({ documentRoot: { getElementById: () => null, defaultView: {} } }), null);
});

/** A touch event aimed at `target`, as browsers keep aiming the whole gesture. */
function touchEvent(type, target, clientY, timeStamp) {
  const event = Object.assign(new Event(type, { cancelable: true }), {
    touches: type === 'touchend' ? [] : [{ clientX: 100, clientY }],
  });
  Object.defineProperty(event, 'target', { value: target });
  Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  return event;
}

test('a content drag still ends when a re-render detached the touched element', () => {
  const { elements } = initSheet();
  // A card that is no longer inside #panel: its events never bubble there.
  const detachedCard = new EventTarget();
  detachedCard.closest = () => null;
  elements.panel.dispatchEvent(touchEvent('touchstart', detachedCard, 600, 0));
  const moves = [560, 500, 420, 340, 260, 200].map((y, k) => touchEvent('touchmove', detachedCard, y, 40 * (k + 1)));
  for (const move of moves) detachedCard.dispatchEvent(move);
  assert.ok(elements.panel.classList.contains('is-dragging'));
  assert.equal(moves.at(-1).defaultPrevented, true, 'sheet drag cancels native scrolling');
  detachedCard.dispatchEvent(touchEvent('touchend', detachedCard, 200, 280));
  assert.equal(elements.panel.classList.contains('is-dragging'), false);
  assert.equal(getSheetSnap(), 'full');
});

test('at full height the list scrolls first, then the same pull lowers the sheet', () => {
  const { elements } = initSheet();
  const { panel, 'loc-list': list } = elements;
  const card = element({ closest: () => null });
  list.append(card);
  setSheetSnap('full');
  list.scrollTop = 50;
  const send = (type, y, time) => {
    const event = touchEvent(type, card, y, time);
    (type === 'touchstart' ? panel : card).dispatchEvent(event);
    return event;
  };
  send('touchstart', 300, 0);
  assert.equal(send('touchmove', 330, 100).defaultPrevented, false, 'the browser scrolls the list');
  assert.equal(panel.style.values['--sheet-y'], '0px');
  list.scrollTop = 0;
  send('touchmove', 350, 200);
  send('touchmove', 430, 600);
  assert.equal(panel.style.values['--sheet-y'], '100px', 'follows from where the list ran out');
  send('touchend', 430, 900);
  assert.equal(getSheetSnap(), 'half');

  // Scrolling the list back to its top without reaching it changes nothing.
  setSheetSnap('full');
  list.scrollTop = 900;
  send('touchstart', 300, 1000);
  send('touchmove', 500, 1100);
  send('touchend', 500, 1110);
  assert.equal(getSheetSnap(), 'full');
});

test('rows above a scrolled list still drag the sheet', () => {
  const { elements } = initSheet();
  setSheetSnap('full');
  elements['loc-list'].scrollTop = 900;
  const chip = new EventTarget(); // e.g. an active filter, outside #loc-list
  chip.closest = () => null;
  elements.panel.dispatchEvent(touchEvent('touchstart', chip, 200, 0));
  chip.dispatchEvent(touchEvent('touchmove', chip, 320, 500));
  assert.equal(elements.panel.style.values['--sheet-y'], '120px');
  chip.dispatchEvent(touchEvent('touchend', chip, 320, 900));
  assert.equal(getSheetSnap(), 'half');
});

test('a programmatic snap settles a gesture whose end never arrived', () => {
  const { elements } = initSheet();
  const card = new EventTarget();
  card.closest = () => null;
  elements.panel.dispatchEvent(touchEvent('touchstart', card, 600, 0));
  card.dispatchEvent(touchEvent('touchmove', card, 450, 50));
  assert.ok(elements.panel.classList.contains('is-dragging'));
  setSheetSnap('half'); // e.g. opening a place
  assert.equal(elements.panel.classList.contains('is-dragging'), false);
  assert.equal(elements.panel.style.values['--sheet-y'], '320px');
  // Late events from the abandoned gesture are ignored.
  card.dispatchEvent(touchEvent('touchmove', card, 200, 90));
  assert.equal(elements.panel.style.values['--sheet-y'], '320px');
});

test('the app shell never keeps a scroll offset', async () => {
  const { elements } = initSheet();
  const appBody = elements['app-body'];
  const resets = [];
  appBody.scrollTo = (x, y) => { resets.push([x, y]); appBody.scrollTop = y; };
  appBody.scrollTop = 103; // e.g. focus scrolled content of the off-screen sheet into view
  appBody.dispatchEvent(new Event('scroll'));
  assert.deepEqual(resets, [[0, 0]]);
  assert.equal(appBody.scrollTop, 0);

  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.app-body\{position:fixed;inset:0;overflow:hidden;overflow:clip\}/);
});

test('panning the map lowers the sheet to peek; the handle steps back up', async () => {
  const { collapseSheetForMapGesture } = await import('../src/ui/bottom-sheet.js');
  const { elements, changes } = initSheet();
  assert.equal(getSheetSnap(), 'half');
  assert.equal(collapseSheetForMapGesture(), true);
  assert.equal(getSheetSnap(), 'peek');
  assert.equal(collapseSheetForMapGesture(), false, 'already at peek');
  elements['sheet-handle'].dispatchEvent(new Event('click'));
  assert.equal(getSheetSnap(), 'half', 'tap from peek returns to half, not full');
  // map gestures are not counted as user sheet views (main.js tracks drag/handle)
  assert.deepEqual(changes, [['peek', 'map'], ['half', 'handle']]);

  initSheet({ width: 1280 });
  assert.equal(collapseSheetForMapGesture(), false, 'desktop side panel is unaffected');
});

test('both map providers lower the sheet when the user starts panning', async () => {
  const { readFile } = await import('node:fs/promises');
  const mapSrc = await readFile(new URL('../src/map/map.js', import.meta.url), 'utf8');
  assert.match(mapSrc, /state\.map\.addListener\('dragstart', collapseSheetForMapGesture\)/);
  assert.match(mapSrc, /state\.map\.addEventListener\('dragstart', collapseSheetForMapGesture\)/);
});

test('keyboard focus reveals clipped list controls without changing pointer or title focus behavior', () => {
  const { elements, documentRoot, changes } = initSheet();
  const button = documentRoot.createElement();
  const focused = [];
  button.tabIndex = 0;
  button.focus = options => focused.push(options);
  button.scrollIntoView = options => focused.push(options);
  elements['loc-list'].append(button);
  const focus = target => {
    const event = new Event('focusin');
    Object.defineProperty(event, 'target', { value: target });
    elements.panel.dispatchEvent(event);
  };
  setSheetSnap('peek');
  documentRoot.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Tab' }));
  focus(button);
  assert.equal(getSheetSnap(), 'full');
  assert.deepEqual(focused, [{ preventScroll: true }, { block: 'nearest', inline: 'nearest' }]);
  assert.deepEqual(changes.at(-1), ['full', 'program']);

  setSheetSnap('half');
  elements.panel.dataset.view = 'place';
  focus(elements['place-detail-title']);
  assert.equal(getSheetSnap(), 'half', 'programmatic heading focus keeps the selected map view');
  elements.panel.dataset.view = 'results';
  documentRoot.dispatchEvent(new Event('pointerdown'));
  focus(button);
  assert.equal(getSheetSnap(), 'half', 'a pointer press does not unexpectedly expand the sheet');

  documentRoot.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Tab' }));
  focus(elements['sheet-handle']);
  assert.equal(getSheetSnap(), 'half', 'the always-visible handle keeps its own snap behavior');
});

test('desktop keyboard focus does not activate mobile sheet behavior', () => {
  const { documentRoot, elements } = initSheet({ width: 1280 });
  const button = documentRoot.createElement();
  elements['loc-list'].append(button);
  documentRoot.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Tab' }));
  const event = new Event('focusin');
  Object.defineProperty(event, 'target', { value: button });
  elements.panel.dispatchEvent(event);
  assert.equal(getSheetVisibleHeight(), 0);
  assert.equal(getSheetSnap(), 'half');
});

test('full mobile sheet removes the hidden locate controls from keyboard navigation', () => {
  const { documentRoot, elements, mediaQuery } = makeMapFirstDom();
  initBottomSheet({ documentRoot });
  setSheetSnap('full');
  assert.equal(elements['map-fabs'].inert, true);
  setSheetSnap('half');
  assert.equal(elements['map-fabs'].inert, false);
  setSheetSnap('full');
  mediaQuery.matches = false;
  mediaQuery.dispatchEvent(new Event('change'));
  assert.equal(elements['map-fabs'].inert, false, 'desktop controls remain available');
});
