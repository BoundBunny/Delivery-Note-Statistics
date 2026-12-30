'use strict';
window.Views = window.Views || {};
Views.stock = {
  render() {
    const el = document.createElement('div');
    el.className = 'view active stock-view';
    let keyword = '';
    const render = () => {
      const allRows = Store.productStockRows();
      const matches = text => !keyword || String(text || '').toLocaleLowerCase().includes(keyword.toLocaleLowerCase());
      const rows = allRows.filter(({product}) => matches([product.name, product.spec, product.unit, product.barcode].join(' ')));
      const allMoves = Store.listStockMoves().reverse();
      const moves = allMoves.filter(move => matches([move.name, move.spec, move.unit, move.sourceNo, move.note].join(' ')));
      el.innerHTML = `<div class="topbar"><h1>库存</h1></div><div class="pad"><div class="hint">库存由已确认的进货入库、送货出库和冲销流水计算；未确认单据不改变库存。历史单据不会自动补记；请先盘点录入期初库存。数量按商品基本单位记录，不自动换算。</div><input data-stock-search type="search" value="${esc(keyword)}" placeholder="搜索商品名称 / 规格 / 单位 / 条码" aria-label="搜索库存商品和流水"><form data-adjust><h2>期初 / 盘点调整</h2><select name="pid" required>${allRows.map(({product})=>`<option value="${esc(product.id)}">${esc(product.name)} / ${esc(product.unit || '')}</option>`).join('')}</select><input name="qty" type="number" step="any" placeholder="增减数量，如 10 或 -2" required><input name="note" placeholder="调整原因（必填）" required><button class="btn" type="submit">记录调整</button></form><div class="list">${rows.length ? rows.map(({product,qty}) => `<div class="list-item"><div class="li-main"><b>${esc(product.name)}</b><small>${esc([product.spec,product.unit].filter(Boolean).join(' / '))}</small></div><strong>${esc(fmtNum(qty))}</strong></div>`).join('') : `<div class="empty"><div class="em-t">${allRows.length ? '没有匹配的商品' : '暂无商品'}</div></div>`}</div><h2>库存流水</h2><div class="list">${moves.map(move=>`<div class="list-item"><div class="li-main"><b>${esc(move.name)} · ${esc(move.sourceNo)}</b><small>${esc(move.date)} / ${esc(move.note || '')} / ${move.type === 'reverse' ? '冲销' : move.type === 'in' ? '入库' : '出库'} ${esc(fmtNum(move.qty))} ${esc(move.unit)}</small></div>${move.type !== 'reverse' && !allMoves.some(row=>row.reverseOf === move.id) ? `<button class="btn btn-ghost" data-reverse="${esc(move.id)}">冲销</button>` : '<span class="hint">已记账</span>'}</div>`).join('') || `<p>${keyword ? '没有匹配的库存流水' : '暂无流水'}</p>`}</div></div>`;
    };
    render();
    el.addEventListener('input', event => {
      if (!event.target.matches('[data-stock-search]')) return;
      const cursor = event.target.selectionStart;
      keyword = event.target.value.trim(); render();
      const input = el.querySelector('[data-stock-search]'); input.focus(); input.setSelectionRange(cursor, cursor);
    });
    el.addEventListener('submit', event => {
      if (!event.target.matches('[data-adjust]')) return;
      event.preventDefault();
      const form = event.target;
      try { Store.adjustStock(form.elements.pid.value, form.elements.qty.value, form.elements.note.value); render(); toast('库存调整已记录'); }
      catch (error) { toast(error.message, true); }
    });
    el.addEventListener('click', async event => {
      const button = event.target.closest('[data-reverse]');
      if (!button || !await confirmDialog({title:'冲销这条库存流水？',text:'将新增反向记录，原始流水保留。单据仍锁定，修正业务请另开新单。'})) return;
      try { Store.reverseStockMove(button.dataset.reverse); render(); toast('已冲销'); }
      catch (error) { toast(error.message, true); }
    });
    return el;
  }
};
