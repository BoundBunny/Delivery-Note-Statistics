'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');

function renderEditor(items = []) {
  const nodes = new Map(), listeners = new Map();
  const element = {
    innerHTML: '',
    querySelector(selector) {
      if (selector.startsWith('.oi-card')) return null;
      if (!nodes.has(selector)) nodes.set(selector, { innerHTML: '', textContent: '', querySelector: () => null });
      return nodes.get(selector);
    },
    addEventListener(type, listener) { listeners.set(type, listener); },
  };
  const Views = {}, window = { Views, addEventListener() {} };
  const context = vm.createContext({ Intl, Views, window,
    document: { createElement: () => element, addEventListener() {} }, requestAnimationFrame() {},
    Store: { getSettings: () => ({}), listProducts: () => [], getProduct: () => null },
  });
  for (const file of ['util.js', 'views/order.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'webapp/js', file), 'utf8'), context);
  window.__orderDraft = { id: null, no: 'UI-001', date: '2026-12-28', operator: '', customer: null, items, note: '送达前电话联系' };
  const view = Views.order.renderNew();
  return { view, nodes, listeners };
}

// Read just the balanced div block rather than assuming a particular child count.
function divBlock(html, className) {
  const start = html.search(new RegExp('<div\\b[^>]*class="[^"]*\\b' + className + '\\b[^"]*"'));
  assert.notEqual(start, -1, 'Missing ' + className);
  const tags = /<div\b[^>]*>|<\/div>/g;
  tags.lastIndex = start;
  let depth = 0, match;
  while ((match = tags.exec(html))) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return html.slice(start, tags.lastIndex);
  }
  assert.fail('Unclosed ' + className);
}

test('sticky-ready editor footer contains totals and actions but leaves notes in normal flow', () => {
  const { view } = renderEditor();
  const footer = divBlock(view.innerHTML, 'order-editor-footer');
  for (const role of ['qtySum', 'total', 'upper']) {
    assert.equal((footer.match(new RegExp('data-role="' + role + '"', 'g')) || []).length, 1);
  }
  assert.match(footer, /class="order-editor-summary"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  assert.match(footer, /class="btn-row order-editor-actions"[^>]*role="group"/);
  assert.match(footer, /<button type="button"[^>]*data-act="save"[^>]*>保存单据<\/button>/);
  assert.match(footer, /<button type="button"[^>]*data-act="back"[^>]*>取消<\/button>/);
  assert.doesNotMatch(footer, /textarea|data-f="note"|style=/);
  assert.ok(view.innerHTML.indexOf('class="order-editor-note"') < view.innerHTML.indexOf('class="order-editor-footer"'));
  assert.match(view.innerHTML, /<textarea[^>]*data-f="note"[^>]*aria-label="整单备注/);
});

test('footer selectors still receive exact totals and update through existing quantity actions', () => {
  const { view, nodes, listeners } = renderEditor([{ name: '测试水', qty: '0.1', price: '2.50', unit: '瓶' }]);
  assert.equal(nodes.get('[data-role="qtySum"]').textContent, '0.1');
  assert.equal(nodes.get('[data-role="total"]').textContent, '¥0.25');
  assert.equal(nodes.get('[data-role="upper"]').textContent, '大写：零元贰角伍分');
  listeners.get('click')({ target: { closest: selector => selector === '[data-act]' ? { dataset: { act: 'qty-inc', idx: '0' } } : null } });
  assert.equal(view.__draft.items[0].qty, '1.1');
  assert.equal(nodes.get('[data-role="qtySum"]').textContent, '1.1');
  assert.equal(nodes.get('[data-role="total"]').textContent, '¥2.75');
});

test('item card controls retain action selectors and use escaped product-specific accessible names', () => {
  const { nodes } = renderEditor([{ name: '水"<A>', qty: '2', price: '1', unit: '瓶' }]);
  const cards = nodes.get('[data-role="items"]').innerHTML;
  assert.match(cards, /data-act="del-item" data-idx="0" aria-label="删除货品 水&quot;&lt;A&gt;"/);
  assert.match(cards, /data-act="qty-input" data-idx="0"[^>]*aria-label="水&quot;&lt;A&gt;数量"/);
  for (const action of ['qty-dec', 'qty-inc', 'add-item']) assert.match(cards, new RegExp('<button type="button"[^>]*data-act="' + action + '"'));
});
