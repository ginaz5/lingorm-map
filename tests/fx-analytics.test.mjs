import assert from 'node:assert/strict';
import test from 'node:test';
import { initFxAnalytics, branchContext } from '../src/services/fx-analytics.js';
import { trackEvent } from '../src/services/analytics.js';

function harness(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  const listeners = {};
  const observers = {};
  const panel = {
    addEventListener(name, fn) { listeners[name] = fn; },
    querySelectorAll() { return []; },
  };
  const root = {
    getElementById: () => panel,
    addEventListener: panel.addEventListener,
    querySelector: () => root.modal,
    querySelectorAll: () => [],
  };
  for (const [key, value] of Object.entries({
    window: { dataLayer: events },
    IntersectionObserver: class {
      constructor(fn, opts) { observers.visible = fn; assert.equal(opts.threshold, 0.5); }
      disconnect() {}
    },
    MutationObserver: class {
      constructor(fn) { observers.refresh = fn; }
      observe() {}
    },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  initFxAnalytics(root);
  const show = (target, ratio = 1) => observers.visible([{ target, intersectionRatio: ratio, isIntersecting: ratio > 0 }]);
  return { root, listeners, observers, events, show, tick: ms => t.mock.timers.tick(ms) };
}

function node(slug = 'superrich1965-56', available = true) {
  const panel = { getAttribute: () => slug, closest: () => true };
  return {
    isConnected: true,
    hasAttribute: name => name === 'data-fx-available' && available,
    closest(selector) { return selector === '.fx-meta a' ? this : panel; },
  };
}

test('a visible quote needs one continuous second, deduplicated across remounts per branch and status', t => {
  const { show, events, tick, observers } = harness(t);
  const target = node();
  show(target, 0.49);
  tick(1200);
  show(target);
  tick(999);
  show(target, 0);
  tick(1000);
  assert.deepEqual(events, []);
  show(target, 0.5);
  tick(1000);
  observers.refresh();
  show(node());
  show(node('superrich1965-56', false));
  show(node('superrich-thailand-10'));
  tick(1200);
  assert.deepEqual(events.map(e => [e.event, e.fx_brand]), [
    ['fx_rate_view', 'orange'], ['fx_rate_unavailable', 'orange'], ['fx_rate_view', 'green'],
  ]);
  assert.equal(events[0].interaction_source, 'list_card');
});

test('background, modal, removed and unmapped targets cannot produce a view', t => {
  const { show, root, listeners, events, tick } = harness(t);
  const target = node();
  show(target);
  root.hidden = true;
  listeners.visibilitychange();
  tick(1000);
  root.hidden = false;
  show(target);
  root.modal = true;
  tick(1000);
  root.modal = false;
  show(target);
  target.isConnected = false;
  show(node('private text'));
  tick(1000);
  assert.equal(branchContext(null), null);
  assert.deepEqual(events, []);
});

test('official link counts primary and middle activation once and excludes text and URLs', t => {
  const { listeners, events } = harness(t);
  const target = node();
  listeners.click({ target, type: 'click', button: 0 });
  listeners.auxclick({ target, type: 'auxclick', button: 1 });
  listeners.auxclick({ target, type: 'auxclick', button: 2 });
  listeners.click({ target, type: 'click', button: 0, defaultPrevented: true });
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { event: 'fx_official_click', location_id: 'superrich1965-56',
    fx_brand: 'orange', interaction_source: 'list_card', ui_language: 'zh' });
  Object.freeze(events);
  assert.equal(trackEvent('issue_report_open'), false);
});
