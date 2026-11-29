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
    get innerHTML() { return html; },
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
