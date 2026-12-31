'use strict';
window.Views = window.Views || {};
Views.purchases = {
  render(params = {}) {
    const el = document.createElement('div');
    el.className = 'view active purchase-view';
    const existing = params.id && Store.getPurchase(params.id);
    if (params.id && !existing) {
      el.innerHTML = `<div class="pad" style="padding-top:32px"><div class="empty"><div class="em-t">进货单不存在</div><div class="em-s">该记录可能已被删除</div><button class="btn btn-primary" data-back>返回进货单列表</button></div></div>`;
      el.addEventListener('click', ev => { if (ev.target.closest('[data-back]')) location.hash = '#/purchases'; });
      return el;
    }
    const editing = location.hash.includes('/purchase/');
    const field = (label, key, value, type = 'text', placeholder = '') =>
      `<div class="field"><label class="lab">${label}<input data-field="${key}" type="${type}" value="${esc(value ?? '')}"${placeholder ? ` placeholder="${esc(placeholder)}"` : ''}></label></div>`;

    if (!editing) {
      el.innerHTML = `
        <div class="topbar"><h1>进货单</h1></div>
        <div class="pad purchase-list-wrap">
          <div class="purchase-toolbar">
            <div class="purchase-search-row">
              <div class="purchase-date-group">
                <label class="purchase-date-field"><span>开始</span><input data-field="from" type="date" value=""></label>
                <span class="purchase-date-sep">至</span>
                <label class="purchase-date-field"><span>结束</span><input data-field="to" type="date" value=""></label>
              </div>
              <input class="input purchase-kw" data-keyword placeholder="搜索单号 / 供应商 / 联系人">
          <button class="btn btn-ghost btn-sm" data-export>导出 Excel</button>
          <button class="btn btn-ghost btn-sm" data-action="stock">查看库存</button>
              <button class="btn btn-primary btn-sm" data-new>+ 新建进货单</button>
            </div>
            <div class="purchase-summary-bar" data-summary></div>
          </div>
          <div class="list purchase-list" data-list></div>
        </div>`;

      const filter = () => ({
        from: el.querySelector('[data-field=from]').value,
        to: el.querySelector('[data-field=to]').value,
        keyword: el.querySelector('[data-keyword]').value,
      });
      const apply = () => {
        const f = filter(), valid = validDateRange(f.from, f.to), list = valid ? Store.listPurchases(f) : [];
        const total = list.reduce((n, p) => n + (Number(p.total) || 0), 0);
        el.querySelector('[data-summary]').innerHTML = valid
          ? `<span>共 <b>${list.length}</b> 张进货单</span><span class="ps-total">合计 <strong>¥ ${fmtMoney(total)}</strong></span>`
          : '<span class="danger-text">日期范围无效，请修正后查询</span>';
        el.querySelector('[data-list]').innerHTML = list.length ? list.map(p => {
          const sname = p.supplier?.name || '未选供应商';
          const itemCnt = (p.items || []).length;
          const received = Store.stockStatus('purchase', p.id).received;
          return `
          <div class="list-item purchase-row" data-id="${esc(p.id)}" role="button" tabindex="0">
            <span class="purchase-avatar" aria-hidden="true">${esc(Array.from(sname)[0] || '进')}</span>
            <span class="li-main">
              <b class="purchase-title">${esc(sname)}</b>
              <small class="purchase-meta">${esc(p.no)} · ${esc(p.date)}${itemCnt ? ` · ${itemCnt} 项货品` : ''}${p.note ? ' · ' + esc(p.note) : ''}</small>
            </span>
            <span class="purchase-amount"><strong>¥ ${fmtMoney(p.total)}</strong><br>${received ? '<small>已入库</small>' : `<button type="button" data-receive="${esc(p.id)}" class="btn btn-ghost btn-sm">确认入库</button>`}<br><button type="button" data-print-purchase="${esc(p.id)}" class="btn btn-ghost btn-sm">打印</button></span>
            <span class="chevron" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span>
          </div>`;
        }).join('') : `
          <div class="empty">
            <div class="em-t">暂无进货单</div>
            <div class="em-s">点击上方「新建进货单」记录采购与入库明细</div>
          </div>`;
      };
      el.addEventListener('input', apply);
      el.addEventListener('click', async event => {
        const receive = event.target.closest('[data-receive]');
        if (receive) {
          const purchase = Store.getPurchase(receive.dataset.receive);
          if (!purchase || !await confirmDialog({title:'确认进货入库？',text:`将按已保存单据 ${purchase.no} 的商品明细一次性增加库存。`,okText:'确认入库'})) return;
          try { Store.confirmStock('purchase',purchase.id,'in'); apply(); toast('进货已确认入库'); } catch (error) { toast(error.message,true); }
          return;
        }
        const print = event.target.closest('[data-print-purchase]');
        if (print) { location.hash = '#/print?purchase=' + encodeURIComponent(print.dataset.printPurchase); return; }
        const row = event.target.closest('[data-id]');
        if (row) { location.hash = '#/purchase/edit?id=' + encodeURIComponent(row.dataset.id); return; }
        if (event.target.closest('[data-action="stock"]')) { location.hash = '#/products'; return; }
        if (event.target.closest('[data-new]')) { location.hash = '#/purchase/new'; return; }
        if (event.target.closest('[data-export]')) {
          if (!validDateRange(filter().from, filter().to) || !ensureExportable()) return;
          try {
            const sheet = Store.purchasesSheet(filter());
            if ((await downloadBlob('进货单.xlsx', xlsxBlob(Xlsx.build([{ name: '进货单', ...sheet }])))).ok) toast('已导出 Excel');
          } catch (error) { toast(error.message, true); }
        }
      });
      el.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const row = event.target.closest('.purchase-row');
        if (row && event.target === row) {
          event.preventDefault();
          location.hash = '#/purchase/edit?id=' + encodeURIComponent(row.dataset.id);
        }
      });
      apply();
      return el;
    }

    const draft = existing ? JSON.parse(JSON.stringify(existing)) : { date: todayStr(), supplier: null, contact: '', phone: '', deliverer: '', note: '', items: [] };
    el.__draft = draft;
    el.innerHTML = `
      <div class="topbar"><h1>${existing ? '编辑' : '新建'}进货单</h1></div>
      <div class="pad purchase-editor-wrap">
        <div class="section-title">单据与供应商信息</div>
        <div class="order-meta om-card">
          <div class="om-grid purchase-meta-grid">
            ${field('进货日期', 'date', draft.date, 'date')}
            <div class="field">
              <label class="lab">单据编号</label>
              <div class="purchase-no-badge" data-number>${esc(draft.no || Store.peekPurchaseNo(draft.date))}</div>
            </div>
            ${field('送货人', 'deliverer', draft.deliverer, 'text', '选填')}
            ${field('联系人', 'contact', draft.contact || draft.supplier?.contact, 'text', '选填')}
            ${field('联系电话', 'phone', draft.phone || draft.supplier?.phone, 'text', '选填')}
          </div>
          <div class="field om-cust-field">
            <div class="cust-field-head"><label class="lab">供应商</label></div>
            <div class="cust-pick" data-act="pick-supplier" role="button" tabindex="0" aria-label="选择供应商">
              <span class="cp-ic"><svg viewBox="0 0 24 24"><path d="M3 21V8l6 4 6-6 6 6v9H3Z"/><path d="M3 21h18"/></svg></span>
              <div class="cp-main">
                <div class="cp-name" data-role="sname">${draft.supplier ? esc(draft.supplier.name) : '选择供应商（可选）'}</div>
                <div class="cp-sub" data-role="ssub">${draft.supplier ? esc([draft.supplier.contact, draft.supplier.phone].filter(Boolean).join(' · ')) : ''}</div>
              </div>
              <button type="button" class="cust-clear${draft.supplier ? '' : ' hidden'}" data-act="clear-supplier" aria-label="取消选择供应商" title="取消选择供应商"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6"/><path d="M18.5 6l-1 13.2A1.8 1.8 0 0 1 15.7 21H8.3a1.8 1.8 0 0 1-1.8-1.8L5.5 6"/><path d="M10 10.5v6M14 10.5v6"/></svg></button>
              <span class="cp-arrow"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span>
            </div>
          </div>
        </div>

        <div class="section-title section-title-row">
          <span>货品明细</span>
          <button type="button" class="btn btn-ghost btn-sm" data-batch-pick>+ 批量选品</button>
          <button type="button" class="btn btn-ghost btn-sm" data-add>+ 手工添加</button>
        </div>

        <div class="purchase-items-box order-items-grid" data-items></div>

        <div class="section-title">整单备注</div>
        <div class="om-card">${field('', 'note', draft.note, 'text', '如：结算方式、入库批次说明（选填）')}</div>

        <div class="order-editor-footer purchase-editor-footer">
          <div class="order-sum" data-total>合计 ¥ 0.00</div>
          <div class="btn-row">
            <button type="button" class="btn btn-ghost" data-back>返回列表</button>
            ${existing ? `<button type="button" class="btn btn-ghost" data-print-purchase="${esc(existing.id)}">打印 / 存PDF</button>` : ''}
            ${existing ? '<button type="button" class="btn btn-danger-ghost" data-delete>删除</button>' : ''}
            <button type="button" class="btn btn-primary" data-save>保存进货单</button>
          </div>
        </div>
      </div>`;

    const fields = ['name', 'spec', 'unit', 'qty', 'price', 'productionDate', 'expiryDate', 'remark'];
    const labels = ['商品名称', '规格/型号', '单位', '数量', '单价(元)', '生产日期', '保质期至', '备注'];
    const dialogs = new Set();
    el.dispose = () => { dialogs.forEach(mask => mask.remove()); dialogs.clear(); };
    const addItemCard = `<button type="button" class="pm-add" data-pick-item aria-label="添加货品"><span class="pm-add-circle" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span><span class="pm-add-label">添加货品</span></button>`;
    const itemCardHtml = (it, index) => `
        <div class="om-card purchase-item-card" data-index="${index}">
          <div class="pic-head">
            <span class="pic-badge">第 ${index + 1} 项</span>
            <span class="pic-amount" data-line-amount></span>
            <button type="button" class="btn btn-ghost btn-sm pic-remove" data-remove="${index}">移除此行</button>
          </div>
          <div class="om-grid purchase-item-grid">
            ${fields.map((key, i) => field(labels[i], key, it[key], key.includes('Date') ? 'date' : ['qty', 'price'].includes(key) ? 'number' : 'text')).join('')}
          </div>
        </div>`;
    const renderItems = () => {
      const box = el.querySelector('[data-items]');
      if (!draft.items.length) {
        box.innerHTML = addItemCard;
        updateAmounts();
        return;
      }
      box.innerHTML = draft.items.map(itemCardHtml).join('') + addItemCard;
      updateAmounts();
    };
    const appendItems = (added, startIndex) => {
      const addBtn = el.querySelector('[data-items] [data-pick-item]');
      if (!addBtn) { renderItems(); return; }
      addBtn.insertAdjacentHTML('beforebegin', added.map((it, offset) => itemCardHtml(it, startIndex + offset)).join(''));
      updateAmounts();
    };
    const removeItemAt = index => {
      draft.items.splice(index, 1);
      const box = el.querySelector('[data-items]');
      const card = box.querySelector(`.purchase-item-card[data-index="${index}"]`);
      if (!card) { renderItems(); return; }
      card.remove();
      box.querySelectorAll('.purchase-item-card').forEach((node, i) => {
        node.dataset.index = String(i);
        const badge = node.querySelector('.pic-badge');
        if (badge) badge.textContent = `第 ${i + 1} 项`;
        const btn = node.querySelector('[data-remove]');
        if (btn) btn.dataset.remove = String(i);
      });
      updateAmounts();
    };
    const updateAmounts = (onlyIndex = -1) => {
      let cents = 0;
      draft.items.forEach((it, i) => {
        const amount = amountCents(it.qty, it.price);
        if (Number.isSafeInteger(amount)) cents += amount;
        if (onlyIndex < 0 || onlyIndex === i) {
          const cell = el.querySelector(`[data-index="${i}"] [data-line-amount]`);
          if (cell) cell.textContent = '小计 ¥ ' + fmtMoney(Number.isSafeInteger(amount) ? amount / 100 : 0);
        }
      });
      el.querySelector('[data-total]').innerHTML = `<span>共 <b>${draft.items.length}</b> 项货品</span><span class="sum-money">合计 ¥ ${fmtMoney(cents / 100)}</span>`;
    };
    function openProductPicker(batch = false) {
      const PAGE_SIZE = 40;
      const allProducts = Store.listProducts('').map(p => ({
        p,
        search: [p.name, p.code, p.barcode, p.spec].filter(Boolean).join(' ').toLowerCase(),
      }));
      const selected = new Map();
      const quantities = new Map();
      let keyword = '';
      let filtered = allProducts;
      let renderedCount = 0;
      let composing = false;
      const mask = document.createElement('div');
      dialogs.add(mask);
      mask.className = 'mask show center';
      mask.innerHTML = `<div class="item-dialog item-dialog-pick batch-pick-dialog" role="dialog" aria-modal="true" aria-label="${batch ? '批量选品' : '添加货品'}">
        <div class="id-hd id-hd-row"><span>${batch ? '批量选品' : '添加货品'}</span><button type="button" class="btn btn-ghost btn-sm" data-switch>${batch ? '单个选品' : '批量选品'}</button></div>
        <div class="batch-search-wrap"><input class="input" data-pick-search placeholder="搜索商品名称 / 规格 / 条码" autocomplete="off" aria-label="搜索商品"></div>
        <div class="batch-pick-list" data-pick-list></div>
        <div class="id-ft batch-ft"><div class="batch-summary" data-pick-summary></div><div class="batch-ft-btns"><button type="button" class="btn btn-ghost" data-cancel>取消</button><button type="button" class="btn btn-primary" data-confirm disabled>加入本单</button></div></div></div>`;
      $('#modal-root').appendChild(mask);
      const close = () => { mask.remove(); dialogs.delete(mask); };
      const listEl = mask.querySelector('[data-pick-list]');
      const searchInput = mask.querySelector('[data-pick-search]');
      const confirmBtn = mask.querySelector('[data-confirm]');
      const summaryEl = mask.querySelector('[data-pick-summary]');
      const sync = () => {
        confirmBtn.disabled = !selected.size;
        summaryEl.textContent = `已选 ${selected.size} 种`;
      };
      const itemHtml = p => {
        const isSel = selected.has(p.id);
        const qtyVal = quantities.has(p.id) ? quantities.get(p.id) : (isSel ? selected.get(p.id) : 1);
        return `<div class="list-item">
          <button type="button" class="id-pick-item${isSel ? ' on' : ''}" data-pick-pid="${esc(p.id)}" aria-pressed="${isSel}" style="flex:1;min-width:0">
            <span class="id-pick-thumb">${p.image ? `<img class="id-pick-img" src="${esc(productImageUrl(p.image))}" alt="" loading="lazy" decoding="async">` : `<span class="id-pick-mono">${esc(Array.from(p.name || '货')[0])}</span>`}</span>
            <span class="id-pick-info"><b>${esc(p.name)}</b><span>${esc([p.spec, p.unit].filter(Boolean).join(' / '))}</span></span><span class="id-pick-price">¥${fmtMoney(p.cost ?? 0)}</span>
          </button><input type="number" min="0" step="any" class="input" style="width:76px;margin-left:8px" data-pick-qty="${esc(p.id)}" aria-label="${esc(p.name)}数量" value="${esc(qtyVal)}"></div>`;
      };
      const appendNextPage = () => {
        if (renderedCount >= filtered.length) return;
        const oldMore = listEl.querySelector('[data-pick-more]');
        if (oldMore) oldMore.remove();
        const next = filtered.slice(renderedCount, renderedCount + PAGE_SIZE);
        renderedCount += next.length;
        const html = next.map(({ p }) => itemHtml(p)).join('')
          + (renderedCount < filtered.length
            ? `<button type="button" class="btn btn-ghost btn-sm" data-pick-more style="width:100%;margin-top:8px">加载更多（已显示 ${renderedCount} / ${filtered.length}）</button>`
            : '');
        listEl.insertAdjacentHTML('beforeend', html);
      };
      const render = () => {
        const kw = String(keyword || '').trim().toLowerCase();
        filtered = kw ? allProducts.filter(entry => entry.search.includes(kw)) : allProducts;
        renderedCount = 0;
        listEl.scrollTop = 0;
        if (!filtered.length) {
          listEl.innerHTML = '<div class="id-pick-empty">没有找到匹配的商品，可取消后使用手工添加</div>';
        } else {
          listEl.innerHTML = '';
          appendNextPage();
        }
        sync();
      };
      listEl.addEventListener('scroll', () => {
        if (renderedCount < filtered.length && listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 160) {
          appendNextPage();
        }
      }, { passive: true });
      searchInput.addEventListener('compositionstart', () => { composing = true; });
      searchInput.addEventListener('compositionend', () => {
        composing = false;
        if (keyword !== searchInput.value) { keyword = searchInput.value; render(); }
      });
      mask.addEventListener('input', event => {
        if (event.target === searchInput) {
          if (composing || event.isComposing) return;
          keyword = searchInput.value;
          render();
          return;
        }
        if (event.target.matches('[data-pick-qty]')) {
          const id = event.target.dataset.pickQty;
          quantities.set(id, event.target.value);
          if (selected.has(id)) selected.set(id, event.target.value);
        }
      });
      mask.addEventListener('click', event => {
        if (event.target.closest('[data-cancel]') || event.target === mask) { close(); return; }
        if (event.target.closest('[data-switch]')) { close(); openProductPicker(!batch); return; }
        if (event.target.closest('[data-pick-more]')) { appendNextPage(); return; }
        const pick = event.target.closest('[data-pick-pid]');
        if (pick) {
          const id = pick.dataset.pickPid;
          if (selected.has(id)) {
            selected.delete(id);
            pick.classList.remove('on');
            pick.setAttribute('aria-pressed', 'false');
          } else {
            if (!batch) {
              selected.clear();
              listEl.querySelectorAll('.id-pick-item.on').forEach(btn => {
                btn.classList.remove('on');
                btn.setAttribute('aria-pressed', 'false');
              });
            }
            const qtyInput = pick.parentElement.querySelector('[data-pick-qty]');
            const qtyVal = qtyInput ? qtyInput.value : (quantities.get(id) ?? 1);
            selected.set(id, qtyVal);
            pick.classList.add('on');
            pick.setAttribute('aria-pressed', 'true');
          }
          sync();
          return;
        }
        if (event.target.closest('[data-confirm]')) {
          const items = [];
          for (const [id, qty] of selected) {
            const p = Store.getProduct(id), price = p?.cost ?? 0;
            if (!p || !Number.isFinite(Number(qty)) || Number(qty) <= 0 || !isValidMoney(String(price)) || !Number.isSafeInteger(amountCents(qty, price))) { toast('请填写大于 0 的有效数量和有效进货单价', true); return; }
            items.push({ pid: p.id, name: p.name, spec: p.spec || '', unit: p.unit || '', qty: Number(qty), price, productionDate: '', expiryDate: '', remark: '' });
          }
          const startIndex = draft.items.length;
          draft.items.push(...items); close(); appendItems(items, startIndex);
        }
      });
      render();
      bindDialogA11y(mask, { onEscape: close, initialFocus: () => searchInput });
    }

    /* ----- 供应商选择弹层（与客户模块一致）----- */
    const syncSupplier = () => {
      const s = draft.supplier;
      $('[data-role="sname"]', el).textContent = s ? s.name : '选择供应商（可选）';
      $('[data-role="ssub"]', el).textContent = s ? [s.contact, s.phone].filter(Boolean).join(' · ') : '';
      $('[data-act="clear-supplier"]', el).classList.toggle('hidden', !s);
    };
    function openSupplierPicker() {
      let kw = '';
      const sheet = openSheet(`
        <div class="searchbar"><input placeholder="搜索供应商名称 / 联系人 / 电话" data-role="skw"></div>
        <div data-role="slist"></div>
        <button class="btn btn-blue btn-block mt12" data-act="new-supplier">+ 新增供应商</button>
        <div class="hidden" data-role="sform" style="margin-top:12px;background:var(--surface);border-radius:10px;padding:12px">
          <div class="field"><input data-role="n.name" placeholder="供应商名称 *"></div>
          <div class="field"><input data-role="n.contact" placeholder="联系人"></div>
          <div class="field"><input data-role="n.phone" placeholder="电话"></div>
          <button class="btn btn-primary btn-block" data-act="save-new-supplier">保存供应商并选用</button>
        </div>`, '选择供应商');
      const bd = $('.sheet-bd', sheet.mask);
      sheet.mask.__isDirty = () => Array.from(bd.querySelectorAll('[data-role^="n."]')).some(input => input.value.trim());
      const renderList = () => {
        const list = Store.listSuppliers(kw);
        bd.querySelector('[data-role="slist"]').innerHTML = list.length ? list.map(s => `
          <div class="list-item" data-pick-supplier="${esc(s.id)}">
            <div class="li-main">
              <div class="li-title">${esc(s.name)}</div>
              <div class="li-sub">${esc([s.contact, s.phone].filter(Boolean).join(' · ')) || '无联系方式'}</div>
            </div>
            <span class="chevron"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span>
          </div>`).join('') : `<div class="empty" style="padding:30px 0"><div class="em-s">没有匹配的供应商，可在下方新增</div></div>`;
      };
      renderList();
      $('[data-role="skw"]', bd).addEventListener('input', e => { kw = e.target.value; renderList(); });
      const applySupplier = s => {
        draft.supplier = { id: s.id, name: s.name, contact: s.contact || '', phone: s.phone || '' };
        for (const key of ['contact', 'phone']) { draft[key] = s[key] || ''; el.querySelector(`[data-field=${key}]`).value = draft[key]; }
        syncSupplier();
        sheet.mask.remove();
      };
      bd.addEventListener('click', e => {
        const pick = e.target.closest('[data-pick-supplier]');
        if (pick) {
          const s = Store.getSupplier(pick.dataset.pickSupplier);
          if (s) applySupplier(s); else sheet.mask.remove();
          return;
        }
        if (e.target.closest('[data-act="new-supplier"]')) { $('[data-role="sform"]', bd).classList.remove('hidden'); return; }
        if (e.target.closest('[data-act="save-new-supplier"]')) {
          const name = $('[data-role="n.name"]', bd).value.trim();
          if (!name) { toast('请填写供应商名称', true); return; }
          let s;
          try {
            s = Store.upsertSupplier({ name, contact: $('[data-role="n.contact"]', bd).value.trim(), phone: $('[data-role="n.phone"]', bd).value.trim() });
          } catch (error) { toast(error.message || '保存供应商失败', true); return; }
          applySupplier(s);
        }
      });
    }

    el.addEventListener('input', event => {
      const input = event.target, key = input.dataset.field, row = input.closest('[data-index]');
      if (row && key) {
        const idx = Number(row.dataset.index);
        draft.items[idx][key] = input.value;
        if (key === 'qty' || key === 'price') updateAmounts(idx);
      }
      else if (key && !key.startsWith('supplier')) {
        draft[key] = input.value;
        if (key === 'date' && !existing && validDateRange(draft.date, draft.date)) el.querySelector('[data-number]').textContent = Store.peekPurchaseNo(draft.date);
      }
    });
    el.addEventListener('click', async event => {
      const target = event.target;
      if (target.closest('[data-action="stock"]')) { location.hash = '#/stock'; return; }
      if (target.closest('[data-back]')) location.hash = '#/purchases';
      if (target.closest('[data-act="clear-supplier"]')) {
        draft.supplier = null;
        syncSupplier();
        $('[data-act="pick-supplier"]', el).focus({ preventScroll: true });
        return;
      }
      if (target.closest('[data-act="pick-supplier"]')) { openSupplierPicker(); return; }
      if (target.closest('[data-pick-item]')) { openProductPicker(); return; }
      if (target.closest('[data-batch-pick]')) { openProductPicker(true); return; }
      const print = target.closest('[data-print-purchase]');
      if (print) { location.hash = '#/print?purchase=' + encodeURIComponent(print.dataset.printPurchase); return; }
      if (target.closest('[data-add]')) {
        const item = { name: '', spec: '', unit: '', qty: 1, price: 0, productionDate: '', expiryDate: '', remark: '' };
        const startIndex = draft.items.length;
        draft.items.push(item);
        appendItems([item], startIndex);
      }
      const remove = target.closest('[data-remove]');
      if (remove) { removeItemAt(Number(remove.dataset.remove)); }
      if (target.closest('[data-delete]') && await confirmDialog({ title: '删除进货单', text: '确定删除此进货单？此操作不可撤销。', danger: true })) {
        try { Store.deletePurchase(existing.id); el.__saved = true; location.hash = '#/purchases'; } catch (error) { toast(error.message, true); }
      }
      if (target.closest('[data-save]')) {
        try {
          const items = draft.items.map(it => ({ ...it, qty: Number(it.qty), price: it.price === '' ? NaN : Number(it.price), amount: lineAmount(it.qty, it.price) }));
          const saved = Store.transaction(() => {
            const payload = { ...draft, items, total: items.reduce((n, it) => n + Math.round(it.amount * 100), 0) / 100, no: existing ? existing.no : Store.nextPurchaseNo(draft.date) };
            return existing ? Store.updatePurchase(existing.id, payload) : Store.addPurchase(payload);
          });
          if (!saved) throw new Error('进货单已不存在');
          el.__saved = true; toast('进货单已保存'); location.hash = '#/purchases';
        } catch (error) { toast(error.message, true); }
      }
    });
    renderItems();
    return el;
  }
};
