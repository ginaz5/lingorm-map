import assert from 'node:assert/strict';
import { test } from 'node:test';
import { state } from '../src/core/state.js';
import { renderList } from '../src/ui/render.js';

test('a list refresh retains the focused action and scroll, and unchanged markup keeps nodes', () => {
  const original = { ...state };
  let html = '', replacements = 0, currentAction;
  const documentRoot = { activeElement: null };
  function action() {
    const node = {
      getAttribute: name => name === 'id' ? 'card-open-0' : null,
      focus: () => { documentRoot.activeElement = node; },
    };
    return node;
  }
  const list = {
    scrollTop: 275,
    contains: node => node === currentAction,
    querySelectorAll: () => [currentAction],
    // Browsers re-serialize markup, so it never reads back as it was written.
    get innerHTML() { return `${html}<!-- serialized -->`; },
    set innerHTML(value) { html = value; replacements++; currentAction = action(); },
  };
  documentRoot.getElementById = id => id === 'loc-list' ? list : null;
  globalThis.document = documentRoot;
  Object.assign(state, { isLoading: false, activeIdx: -1, visIdx: [0], favorites: new Set(),
    data: [{ id: 'one', nameZh: '地點', nameEn: 'Place', notesZh: 'old', notesEn: '',
      catZh: '咖啡廳', catEn: 'Cafe', type: 'LingOrm', status: 'Published', lat: '13.7', lng: '100.5' }],
  });
  try {
    renderList();
    currentAction.focus();
    const old = currentAction;
    renderList();
    assert.equal(replacements, 1);
    assert.equal(documentRoot.activeElement, old);
    state.data[0].notesZh = 'updated';
    renderList();
    assert.equal(replacements, 2);
    assert.notEqual(currentAction, old);
    assert.equal(documentRoot.activeElement, currentAction);
    assert.equal(list.scrollTop, 275);
  } finally {
    Object.assign(state, original);
    delete globalThis.document;
  }
});

test('a refreshed source link stays in its original card even when other cards share its URL and click handler', () => {
  const original = { ...state };
  let html = '', scopes = [];
  const doc = { activeElement: null };
  const createScope = id => {
    const scope = { id, querySelectorAll: () => [link] };
    const link = {
      getAttribute: name => ({ href: 'https://example.test/shared', onclick: 'event.stopPropagation()' })[name] ?? null,
      closest: () => scope,
      focus: () => { doc.activeElement = link; },
    };
    return scope;
  };
  const list = {
    scrollTop: 400,
    contains: node => scopes.some(scope => scope.querySelectorAll().includes(node)),
    querySelectorAll: () => scopes.flatMap(scope => scope.querySelectorAll()),
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; scopes = [createScope('card-0'), createScope('card-1')]; },
  };
  doc.getElementById = id => id === 'loc-list' ? list : scopes.find(scope => scope.id === id) ?? null;
  globalThis.document = doc;
  Object.assign(state, { isLoading: false, activeIdx: -1, visIdx: [0, 1], favorites: new Set(),
    data: [0, 1].map(i => ({ id: `place-${i}`, nameZh: `地點 ${i}`, nameEn: 'Place', notesZh: 'old', notesEn: '',
      type: 'LingOrm', status: 'Published', lat: '13.7', lng: '100.5' })),
  });
  try {
    renderList();
    scopes[1].querySelectorAll()[0].focus();
    state.data[0].notesZh = 'updated';
    renderList();
    assert.equal(doc.activeElement, scopes[1].querySelectorAll()[0]);
    assert.notEqual(doc.activeElement, scopes[0].querySelectorAll()[0]);
    assert.equal(list.scrollTop, 400);
  } finally {
    Object.assign(state, original);
    delete globalThis.document;
  }
});
