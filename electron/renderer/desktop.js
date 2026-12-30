'use strict';
/* Workspace: fixed summaries, row-attached order previews, explicit task editors. */
window.DNSDesktop = (() => {
  const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const e = value => esc(value);
  const amount = value => fmtMoney(Number(value) || 0);
  const sum = list => list.reduce((n,o)=>n+Math.round((Number(o.total)||0)*100),0)/100;
  const categories = {all:'全部',snack:'休闲零食',drink:'酒水饮料',candy:'糖果巧克力',grain:'粮油副食',daily:'日用百货',tobacco:'香烟烟草'};
  const names = {orders:'送货单',purchases:'进货单',products:'商品管理',customers:'客户管理',suppliers:'供应商管理',stats:'统计对账',settings:'本机设置'};
  const state = {panel:'orders',selectedId:null,selectionOpen:false,orderRange:'today',immersive:false,collapsed:false};
  const data = {orders:[],products:[],customers:[],suppliers:[],settings:{}};
  let overview={today:[],month:[],todayAmount:0,monthAmount:0,groups:[],categoryCounts:{},trend:[]};
  let root,page,reader,container,originalApp,scene,currentView,ordersView,originalBack,oldBackground;
  let winControlsBar=null,winStateUnsub=null;

  /* 右上角自绘窗控：三个圆形按钮（最小化/最大化/关闭），融入背景板 */
  function mountWindowControls(root){
    const bridge=window.__DNSBridge||window.Android;
    if(!bridge?.customWindowControls)return;
    const old=document.getElementById('desktop-win-controls');
    if(old)old.remove();
    winStateUnsub?.();
    winStateUnsub=null;
    const bar=document.createElement('div');bar.className='win-controls';bar.id='desktop-win-controls';
    bar.innerHTML=
      '<button type="button" class="win-btn" data-win="minimize" title="最小化" aria-label="最小化">'+
        '<svg viewBox="0 0 12 12" width="12" height="12"><line x1="2.5" y1="6" x2="9.5" y2="6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>'+
      '</button>'+
      '<button type="button" class="win-btn" data-win="maximize" title="最大化" aria-label="最大化">'+
        '<svg class="ic-max" viewBox="0 0 12 12" width="12" height="12"><rect x="3" y="3" width="6" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>'+
        '<svg class="ic-restore" viewBox="0 0 12 12" width="12" height="12"><rect x="3.5" y="1.8" width="6.2" height="6.2" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="2.2" y="4" width="6.2" height="6.2" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>'+
      '</button>'+
      '<button type="button" class="win-btn win-close" data-win="close" title="关闭" aria-label="关闭">'+
        '<svg viewBox="0 0 12 12" width="12" height="12"><line x1="3" y1="3" x2="9" y2="9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><line x1="9" y1="3" x2="3" y2="9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>'+
      '</button>';
    const activateWindowControl=(btn,e)=>{
      e.preventDefault();e.stopPropagation();
       const wc=(window.__DNSBridge||window.Android)?.winControls;if(!wc)return;
      if(btn.dataset.win==='minimize')return wc.minimize();
      if(btn.dataset.win==='maximize')return wc.toggleMaximize();
      if(btn.dataset.win==='close')return wc.close();
    };
    bar.querySelectorAll('.win-btn').forEach(btn=>{
      // One click event per complete physical press; do not bind toggles to both
      // pointerdown and mousedown (they are emitted for the same press).
      btn.addEventListener('click',e=>{activateWindowControl(btn,e);},true);
    });
    // Stop workspace handlers only after the target button receives the event.
    // Capture-phase stopPropagation here prevents every child click handler.
    bar.addEventListener('pointerdown',(e)=>{e.stopPropagation();});
    bar.addEventListener('click',(e)=>{e.preventDefault();e.stopPropagation();});
    winStateUnsub=(window.__DNSBridge||window.Android)?.winControls?.onState((state)=>{
      const maximized=!!state?.maximized;
      bar.classList.toggle('is-max',maximized);
      bar.classList.toggle('is-min',!!state?.minimized);
      const m=bar.querySelector('[data-win="maximize"]');
      if(m)m.title=maximized?'还原':'最大化';
    });
    root.appendChild(bar);winControlsBar=bar;
    root.classList.add('winc');
  }
  function unmountWindowControls(){
    winStateUnsub?.();winStateUnsub=null;
    winControlsBar?.remove();winControlsBar=null;
  }
  let started=false,ready=false,sceneLoading=false,generation=0,routeKey='',mode='orders';
  let storeRevision=-1,snapshotDay='',renderedRevision=-1,renderedDay='',ordersRevision=-1,ordersDay='';
  let refreshTimer,unsubscribeStore,moduleResizeObserver,metricResizeObserver,metricFrame=0;
  let selectionFrame=0;
  let moduleLaunch=null,moduleOpener=null,moduleNoticeTimer=null,moduleCollapse=null;
  const moduleAnimations=[];
  let draftBaseline='',moduleDirty=false,pendingNavigation=null,drag=null;
  let formAnchor=null,formBaseline='',approvedHash=null;
  let workspaceReturn='#/orders',taskReturn='#/orders',readerReturn='#/orders',detailReturn='#/orders';
  const scrollPositions=new Map(),scriptLoads=new Map();
  const moduleWindow={rect:null,restore:null,maximized:false};
  const assets=window.Android.desktopAssetsUrl;
  // 界面偏好同样落到「安装目录相对路径」的文件后端，浏览器环境回退 localStorage
  const prefStore=(typeof window!=='undefined'&&window.__DNSStorage)||(typeof localStorage!=='undefined'?localStorage:null);
  // Retain old preferences verbatim; the former focused flag no longer hides panels.
  const prefs={scene:true,motion:true,night:false,focused:false};
  try{const saved=JSON.parse((prefStore&&prefStore.getItem('sd_desktop_ui'))||'null');if(saved&&typeof saved==='object')for(const k of Object.keys(prefs))if(typeof saved[k]==='boolean')prefs[k]=saved[k];}catch(_){}
  const today=()=>todayStr();
  const ym=()=>today().slice(0,7);
  const selected=()=>data.orders.find(o=>o.id===state.selectedId)||null;
  // 单据行商品缩略图：按 pid 或 name+spec 找到商品图片（同一张图无需重复，走同一套缩略图缓存）
  const itemImage=it=>{let p=null;if(it&&it.pid)p=Store.getProduct(it.pid);if(!p&&it&&it.name){const list=Store.listProducts(it.name)||[];p=list.find(x=>x.name===it.name&&(x.spec||'')===(it.spec||''));}return p&&p.image?p.image:'';};
  const monoChar=name=>{const s=String(name||'').trim();if(!s)return '＋';const first=Array.from(s)[0];return /[\u4e00-\u9fff]/.test(first)?first:s.replace(/\s+/g,'').slice(0,2).toUpperCase();};
  const categoryOf=p=>({wine:'drink',other:'daily'}[p.category]||p.category||'');
  function savePrefs(){try{if(prefStore)prefStore.setItem('sd_desktop_ui',JSON.stringify(prefs));}catch(_){toast('界面偏好未能保存，请检查存储空间',true);}}
  function editableForm(){return mode==='task'&&!!currentView?.querySelector('[data-role="name"],[data-s="company"]');}
  function formSnapshot(){return JSON.stringify({fields:Array.from(currentView?.querySelectorAll('input,textarea,select')||[]).map(el=>[el.dataset.role||el.dataset.s||el.name,el.value,el.checked]),image:currentView?.querySelector('.pm-img-preview img')?.getAttribute('src')||''});}
  function captureFormBaseline(){formAnchor=currentView?.querySelector('[data-role="name"],[data-s="company"]')||null;formBaseline=formSnapshot();}
  function isDirty(){if(mode!=='task'||!currentView||currentView.__saved)return false;if(Array.from(document.querySelectorAll('#modal-root .mask')).some(mask=>mask.__isDirty?.()))return true;if(currentView.__draft)return JSON.stringify(currentView.__draft)!==draftBaseline;if(!editableForm())return false;if(currentView.querySelector('[data-role="name"],[data-s="company"]')!==formAnchor)captureFormBaseline();return formSnapshot()!==formBaseline;}
  function canonicalRoute(hash){
    const alias=/^#\/(?:home)?(\?.*)?$/.exec(hash||'#/');
    return alias?'#/orders'+(alias[1]||''):hash;
  }
  function go(hash){
    hash=canonicalRoute(hash);
    if(window.ScanOrders?.blocksNavigation(hash)){toast('请先保存当前扫码单，或选择继续本单',true);return Promise.resolve(false);}
    if(location.hash===hash){if(mode==='task'){if(['products','customers','suppliers'].includes(page.dataset.module))revealModuleWindow(true);else page.focus({preventScroll:true});}return Promise.resolve(true);}
    if(pendingNavigation)return pendingNavigation;
    if(isDirty()){
      pendingNavigation=confirmDialog({title:'当前修改尚未保存',text:'切换或关闭任务会放弃本次未保存的修改，是否继续？',okText:'放弃修改并继续',danger:true})
        .then(ok=>{if(ok){approvedHash=hash;location.hash=hash;}else moduleLaunch=null;return ok;}).finally(()=>{pendingNavigation=null;});
      return pendingNavigation;
    }
    location.hash=hash;return Promise.resolve(true);
  }
  function readStore(){
    if(storeRevision!==Store.revision||snapshotDay!==today()){
      data.orders=Store.listOrders();data.products=Store.listProducts();data.customers=Store.listCustomers();data.suppliers=Store.listSuppliers();data.settings=Store.getSettings();
      const daily=[],monthly=[],counts=Object.fromEntries(Object.keys(categories).filter(k=>k!=='all').map(k=>[k,0]));
      const dailyAmounts=new Map(),dailyCounts=new Map();
      for(const order of data.orders){if(order.date===today())daily.push(order);if(String(order.date||'').slice(0,7)===ym())monthly.push(order);dailyAmounts.set(order.date,(dailyAmounts.get(order.date)||0)+Math.round((Number(order.total)||0)*100));dailyCounts.set(order.date,(dailyCounts.get(order.date)||0)+1);}
      for(const product of data.products){const key=categoryOf(product);if(Object.hasOwn(counts,key))counts[key]++;}
      const trend=Array.from({length:7},(_,i)=>{const day=addDays(today(),i-6);return {day,total:(dailyAmounts.get(day)||0)/100,count:dailyCounts.get(day)||0};});
      overview={today:daily,month:monthly,todayAmount:sum(daily),monthAmount:sum(monthly),groups:Store.billGroups(ym()),categoryCounts:counts,trend};
      // 往来客户：只统计“有单据”的客户，与「数据统计」页口径一致
      // （按 customer.id 去重；散客没有 customer.id，不计入）。
      // 统计范围与同面板的「本月销售额 / 本月单据数」保持一致 → 本月。
      const activeCustomerIds=new Set();
      for(const order of monthly){if(order.customer&&order.customer.id)activeCustomerIds.add(order.customer.id);}
      overview.activeCustomerCount=activeCustomerIds.size;
      storeRevision=Store.revision;snapshotDay=today();
    }
    if(!data.orders.some(o=>o.id===state.selectedId)){if(state.selectionOpen)closeSelection();state.selectedId=data.orders[0]?.id||null;}
  }
  function renderDispatch(){
    ensureOrdersView();
  }
  function renderStatistics(){
    const statisticsPanel=root.querySelector('#statistics-panel');
    if(statisticsPanel)statisticsPanel.hidden=mode!=='stats';
    if(Store.recoveryState().blocked){root.querySelector('#statistics-summary').innerHTML='<div class="fixed-empty"><p>统计暂不可用</p><p>数据恢复后重新计算。</p></div>';return;}
    root.querySelector('#statistics-summary').innerHTML=`
      <div class="metric money"><div class="value" data-month-amount title="¥ ${amount(overview.monthAmount)}">${amount(overview.monthAmount)}</div></div>
      <div class="fixed-stat-foot"><span>本月单据 ${overview.month.length} 张</span><div class="metric"><span class="label">本月有单客户</span><span class="value">${overview.activeCustomerCount||0}<span class="unit">位</span></span></div></div>
      <div class="fixed-trend-section"><div class="fixed-trend-heading"><b>近7天每日销售额</b><span>${overview.trend[0].day.slice(5).replace('-', '/')}—${today().slice(5).replace('-', '/')}</span></div>
      ${salesTrendChart(overview.trend,{compact:true})}
      <div class="fixed-trend-today">今日销售额 <strong>¥${amount(overview.todayAmount)}</strong></div></div>`;
    scheduleMetrics();
  }
  function renderSelection(){
    const host=root.querySelector('#selection-summary'),scroll=host.scrollTop,order=selected();
    const actions=root.querySelector('#selection-actions');
    if(Store.recoveryState().blocked){actions.replaceChildren();actions.hidden=true;host.innerHTML='<div class="fixed-empty"><p>单据读取已进入保护模式</p><p>原始记录已保留，恢复有效备份前不能保存或删除。</p><button class="fixed-text-button" data-route="#/settings">打开设置恢复</button></div>';return;}
    if(!order){actions.replaceChildren();actions.hidden=true;host.innerHTML=`<div class="fixed-empty first-order"><span class="section-icon">${icon('file')}</span><h3>从第一张送货单开始</h3><p>选择客户、填写货品并保存，<br>今日汇总和月度统计会自动更新。</p><button class="primary-button" data-route="#/order/new">${icon('plus')}新建送货单</button><button class="fixed-text-button" data-route="#/settings">从备份恢复已有数据</button></div>`;return;}
    host.innerHTML=`<div class="fixed-order-meta"><span title="${e(order.no)}">${e(order.no)}</span><span>${e(order.date)}</span></div>
      <button class="fixed-customer" ${order.customer?.id?'data-customer-id="'+e(order.customer.id)+'"':'data-route="#/customers"'}>${icon('people')}<span>${e(order.customer?.name||'散客')}</span>${icon('chevron')}</button>
      ${order.customer&&(order.customer.contact||order.customer.phone||order.customer.address)?`<div class="fixed-receiver"><b>收货信息</b>${order.customer.contact?`<p>${e(order.customer.contact)}${order.customer.phone?' · '+e(order.customer.phone):''}</p>`:order.customer.phone?`<p>${e(order.customer.phone)}</p>`:''}${order.customer.address?`<p>${e(order.customer.address)}</p>`:''}</div>`:''}
      <div class="fixed-selection-caption">货品明细 · ${(order.items||[]).length} 种商品</div>
      <div class="fixed-selection-items">${(order.items||[]).map(item=>{const img=itemImage(item);return `<div class="fixed-selection-item"><span class="fixed-selection-thumb">${img?`<img src="${e(productImageUrl(img))}" alt="" loading="lazy" decoding="async" data-img-fallback="next-flex">`:''}<i class="fixed-selection-mono"${img?' style="display:none"':''}>${e(monoChar(item.name))}</i></span><span class="fixed-selection-text"><b>${e(item.name)}</b><small>${e([item.spec,fmtNum(item.qty)+' '+(item.unit||'件'),'× ¥'+fmtPrice(item.price)].filter(Boolean).join(' · '))}</small></span><strong>¥${amount(item.amount)}</strong></div>`;}).join('')}</div>
      <div class="order-total"><span>共 ${fmtNum((order.items||[]).reduce((n,i)=>n+(Number(i.qty)||0),0))} 件 · 合计</span><strong title="¥ ${amount(order.total)}"><small>¥</small>${amount(order.total)}</strong></div>
      ${order.note?`<p class="fixed-order-note">备注：${e(order.note)}</p>`:''}`;
    const stockState=Store.stockStatus('order',order.id);
    actions.innerHTML=`<button class="primary-button" data-route="#/print?id=${encodeURIComponent(order.id)}">${icon('print')}打印 / 导出</button>${stockState.delivered?'<span class="hint">已确认出库</span>':'<button class="secondary-button" data-action="stock-out" aria-label="确认送货出库" title="确认送货出库">确认出库</button>'}<button class="secondary-button" data-route="#/order/edit?id=${encodeURIComponent(order.id)}" aria-label="编辑送货单" title="编辑送货单">${icon('file')}</button><button class="secondary-button" data-action="copy-order" aria-label="复制新增" title="复制新增">${icon('plus')}</button>`;
    actions.hidden=false;
    host.scrollTop=scroll;
  }
  function selectionSource(){return Array.from(root.querySelectorAll('#dispatch-body [data-order-id]')).find(row=>row.dataset.orderId===state.selectedId)||null;}
  function updateSelectionSource(){
    const preview=state.selectionOpen&&['orders','stats','task'].includes(mode);
    const rows=root.querySelectorAll('#dispatch-body [data-order-id]');
    rows.forEach(row=>{
      const expanded=preview&&row.dataset.orderId===state.selectedId,on=expanded;
      row.classList.toggle('selected',on);row.classList.toggle('selection-source',expanded);row.setAttribute('aria-pressed',String(on));row.setAttribute('aria-expanded',String(expanded));
    });
  }
  function closeSelection(restoreFocus=false){
    const source=selectionSource();state.selectionOpen=false;
    const panel=root.querySelector('#context-panel');panel.classList.remove('is-visible');panel.hidden=true;
    root.querySelector('#right-column')?.classList.remove('has-selection');
    root.querySelector('#dispatch-panel')?.classList.remove('has-selection');
    root.querySelector('.fixed-workspace')?.classList.remove('has-selection');
    updateSelectionSource();
    if(restoreFocus&&source?.isConnected)source.focus({preventScroll:true});
  }
  function scheduleSelectionPosition(){
    if(!selectionFrame)selectionFrame=requestAnimationFrame(()=>{selectionFrame=0;if(started)positionSelection();});
  }
  function positionSelection(){
    const panel=root.querySelector('#context-panel');
    const col=root.querySelector('#right-column');
    if(!state.selectionOpen||!['orders','stats','task'].includes(mode)||Store.recoveryState().blocked){panel.hidden=true;panel.classList.remove('is-visible');panel.style.display='none';col?.classList.remove('has-selection');root.querySelector('#dispatch-panel')?.classList.remove('has-selection');root.querySelector('.fixed-workspace')?.classList.remove('has-selection');updateSelectionSource();return;}
    const row=selectionSource(),list=root.querySelector('#dispatch-body');
    if(!row||list.hidden){closeSelection();return;}
    const r=row.getBoundingClientRect(),l=list.getBoundingClientRect();
    const anchorTop=Math.max(r.top,l.top),anchorBottom=Math.min(r.bottom,l.bottom);
    if(anchorBottom-anchorTop<12||r.width<=0){closeSelection();return;}
    // Reveal the detail pane from the right only on first open; keep it stable while repositioning.
    const opening=panel.hidden;
    if(opening)panel.classList.remove('is-visible');
    panel.hidden=false;panel.style.display='flex';
    col?.classList.add('has-selection');
    root.querySelector('.fixed-workspace')?.classList.add('has-selection');
    root.querySelector('#dispatch-panel')?.classList.add('has-selection');
    if(opening)requestAnimationFrame(()=>{if(state.selectionOpen&&panel.isConnected&&!panel.hidden)panel.classList.add('is-visible');});
    else panel.classList.add('is-visible');
    updateSelectionSource();
  }
  function dismissSelection(event){
    if(!state.selectionOpen||!['orders','stats','task'].includes(mode))return;
    if(event.target.closest('#context-panel,#dispatch-body [data-order-id]'))return;
    closeSelection();
  }
  function scheduleMetrics(){if(!metricFrame)metricFrame=requestAnimationFrame(()=>{metricFrame=0;if(started)fitMetrics();});}
  function fitMetrics(){
    for(const value of root.querySelectorAll('.metric.money .value')){
      value.style.fontSize='';let size=parseFloat(getComputedStyle(value).fontSize);const width=value.parentElement.clientWidth;
      while(size>12&&width>0&&value.scrollWidth>width){size--;value.style.fontSize=size+'px';}
      value.style.overflowWrap='anywhere';
    }
  }
  function updateSceneData(){
    if(!scene)return;
    scene.setCatalogCount(data.products.length);
    scene.setBusinessData({todayCount:overview.today.length,todayAmount:overview.todayAmount,monthCount:overview.month.length,monthAmount:overview.monthAmount,month:ym(),customerCount:overview.activeCustomerCount||0,company:data.settings.company||'',operator:data.settings.operator||'',categoryCounts:overview.categoryCounts,topCustomers:overview.groups.slice(0,3).map(g=>({name:g.name,total:g.total}))});
  }
  function ensureOrdersView(){
    const host=root.querySelector('#dispatch-collection');
    if(Store.recoveryState().blocked){ordersView?.dispose?.();ordersView=null;host.innerHTML='<div class="fixed-empty"><p>单据汇总暂不可用</p><p>请先导出原始数据并恢复有效备份。</p></div>';return;}
    const scroll=root.querySelector('#dispatch-body').scrollTop;
    if(!ordersView){
      host.replaceChildren();
      ordersView=Views.orders.render({desktop:true,onOpen:id=>{if(state.selectionOpen&&state.selectedId===id)closeSelection(true);else selectOrder(id);},onChange:list=>{
        state.orderRange=Views.orders.state.range;
        if(state.selectionOpen&&!list.some(order=>order.id===state.selectedId))closeSelection();
        updateSelectionSource();scheduleMetrics();scheduleSelectionPosition();
      }});
      host.appendChild(ordersView);ordersRevision=storeRevision;ordersDay=snapshotDay;
    }else if(ordersRevision!==storeRevision||ordersDay!==snapshotDay){
      ordersView.update();ordersRevision=storeRevision;ordersDay=snapshotDay;
    }
    root.querySelector('#dispatch-body').scrollTop=scroll;
    updateSelectionSource();scheduleSelectionPosition();
  }
  function refresh(){
    if(!started)return;readStore();syncRecoveryNotice();
    if(renderedRevision===storeRevision&&renderedDay===snapshotDay)return;
    renderDispatch();renderStatistics();renderSelection();ensureOrdersView();updateSceneData();
    root.querySelector('#today-label').textContent=new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
    root.querySelector('.local-account b').textContent=data.settings.company||'本机设置';
    renderedRevision=storeRevision;renderedDay=snapshotDay;
  }
  function applyLayout(){
    const work=root.querySelector('.workspace');
    work.classList.toggle('statistics-expanded',mode==='stats');work.classList.toggle('module-open',mode==='task');
    // Module windows are non-modal overlays: keep the order workspace interactive
    // so its dispatch list can still be used while products/customers are open.
    work.inert=mode==='reader';
    root.querySelector('#statistics-panel').hidden=mode!=='stats';root.querySelector('#statistics-summary').hidden=mode==='stats';root.querySelector('#statistics-view').hidden=mode!=='stats';root.querySelector('#statistics-title').textContent='统计对账';root.querySelector('[data-action=statistics-expand]').textContent='返回工作台';
    root.querySelector('#selection-actions').hidden=!selected();
    positionSelection();
    document.body.classList.toggle('desktop-business-mode',mode==='task');document.body.classList.toggle('desktop-reader-mode',mode==='reader'||mode==='detail');
    scene?.setImmersive(true);syncControls();
  }
  function selectOrder(id){
    if(!Store.getOrder(id)||Store.recoveryState().blocked)return;
    state.selectedId=id;
    if(!['orders','stats','task'].includes(mode))return;
    state.selectionOpen=true;renderSelection();ensureOrdersView();positionSelection();
  }
  function openSceneModule(kind,category){
    if(kind==='new'){go('#/order/new');return;}
    if(kind==='orders'){
      if(location.hash==='#/orders'||location.hash===''){
        // 已在工作台首页：点击「当前送货单」选中最近一张单据，打开右侧详情面板。
        const latest=data.orders&&data.orders[0];
        if(latest&&Store.getOrder(latest.id)){selectOrder(latest.id);}
        else toast('还没有送货单，点击「开单工作台」新建');
        return;
      }
      go('#/orders');return;
    }
    if(names[kind])go('#/'+kind+(category?'?cat='+encodeURIComponent(category):''));
  }
  function setPanel(kind,category,customerId){
    if(kind==='home'){restoreWorkspace();return;}
    if(kind==='customers'&&customerId){go('#/customers?edit='+encodeURIComponent(customerId));return;}
    openSceneModule(kind,category);
  }
  function setNavigation(module){root.querySelectorAll('.nav-item').forEach(button=>{const on=button.dataset.module===module;button.classList.toggle('active',on);if(on)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');});}
  function rememberScroll(){if(!currentView||!routeKey)return;const host=container.closest('[data-desktop-scroll]');if(host)scrollPositions.set(routeKey,host.scrollTop);}
  function clearView(){rememberScroll();currentView?.dispose?.();currentView=null;container.replaceChildren();originalApp.prepend(container);}
  function mountView(view,host,params,hash){
    currentView=Views[view].render(params);
    if(canonicalRoute(location.hash)!==hash){currentView?.dispose?.();currentView=null;return false;}
    host.appendChild(container);if(currentView)container.appendChild(currentView);
    host.scrollTop=scrollPositions.get(hash)||0;moduleDirty=false;draftBaseline=currentView?.__draft?JSON.stringify(currentView.__draft):'';captureFormBaseline();return true;
  }
  function route(){
    if(!started)return;
    const hash=canonicalRoute(location.hash),url=new URL(hash.replace(/^#/,''),'https://desktop.invalid'),path=url.pathname,params=Object.fromEntries(url.searchParams);
    if(window.ScanOrders?.blocksNavigation(hash)){history.replaceState(null,'',location.pathname+location.search+(routeKey||'#/order/scan'));toast('请先确认当前扫码单',true);return;}
    if(location.hash!==hash)history.replaceState(null,'',location.pathname+location.search+hash);
    if(routeKey===hash)return;
    if(isDirty()&&hash!==approvedHash){history.replaceState(null,'',location.pathname+location.search+(routeKey||'#/orders'));go(hash);return;}
    approvedHash=null;
    if(Store.recoveryState().blocked&&/^\/order(?:\/new|\/edit|\/scan)?$/.test(path)){toast('数据处于只读保护，请先恢复备份',true);location.hash='#/settings';return;}
    const previousMode=mode,previousHash=routeKey,previousOpener=moduleOpener;
    const pendingModuleLaunch=moduleLaunch;
    clearModuleNotice();
    clearView();
    // 任务窗口内切换任务：保留收回动画；离开任务路由立即隐藏（immediate 取反：目标不是任务路由就立即隐藏）。
     if(mode==='task'&&!page.hidden){collapseModuleWindow(!/^\/(?:order\/(?:new|edit|scan|view)|purchases?\/(?:new|edit)?|products|customers|suppliers|stock|settings(?:\/company)?)$/.test(path));}else{page.hidden=true;}
    reader.hidden=true;moduleDirty=false;draftBaseline='';readStore();
    const detail=path==='/order/view';
    if(detail&&params.id&&Store.getOrder(params.id))state.selectedId=params.id;
    if(path==='/print'&&params.id&&Store.getOrder(params.id))state.selectedId=params.id;
      const tasks={'/order/scan':['scanOrder','orders','扫码送货单'],'/order/new':['order','orders','新建送货单'],'/order':['order','orders','新建送货单'],'/order/edit':['order','orders','编辑送货单'],'/purchases':['purchases','purchases','进货单'],'/purchase/new':['purchases','purchases','新建进货单'],'/purchase/edit':['purchases','purchases','编辑进货单'],'/products':['products','products','商品管理'],'/customers':['customers','customers','客户管理'],'/suppliers':['suppliers','suppliers','供应商管理'],'/settings':['settings','settings','本机设置'],'/settings/company':['companyInfo','settings','公司 / 店铺信息']};
      if(path==='/stock'){go('#/products');return;}
    if(path==='/orders'){mode='orders';state.panel='orders';if(params.order&&Store.getOrder(params.order))state.selectedId=params.order;const customerId=params.customer||'';if((Views.orders.state.customerId||'')!==customerId){Views.orders.state.customerId=customerId;if(customerId){Views.orders.state.range='all';Views.orders.state.kw='';}ordersRevision=-1;}setNavigation('orders');}
    else if(detail){
      if(previousMode!=='detail'&&previousMode!=='reader'&&!(previousMode==='task'&&taskReturn.startsWith('#/order/view')))detailReturn=previousMode==='task'?taskReturn:previousHash||'#/orders';
      mode='detail';state.panel='orders';setNavigation('orders');reader.hidden=false;reader.classList.add('reader-solo');
      reader.querySelector('#desktop-reader-title').textContent='单据详情';
      if(!mountView('order',reader.querySelector('.desktop-reader-body'),params,hash))return;
    }
    else if(path==='/stats'){mode='stats';state.panel='stats';setNavigation('stats');}
    else if(path==='/print'||path==='/bill'){
      mode='reader';state.panel=path==='/bill'?'stats':'orders';setNavigation(state.panel);
      if(previousMode!=='reader')readerReturn=previousMode==='task'?taskReturn:previousHash||workspaceReturn;
      reader.hidden=false;reader.classList.add('reader-solo');reader.querySelector('#desktop-reader-title').textContent=path==='/bill'?'客户月度账单':'打印与导出';
      if(!mountView(path==='/bill'?'bill':'print',reader.querySelector('.desktop-reader-body'),params,hash))return;
    }else if(tasks[path]){
      const [view,module,title]=tasks[path];
      if(previousMode!=='task')taskReturn=previousMode==='reader'?readerReturn:previousHash||workspaceReturn;
      mode='task';state.panel=module;setNavigation(module);showModuleWindow(title,module);
      if(!mountView(view,page.querySelector('.module-window-body'),params,hash))return;
    }else{go('#/orders');return;}
    if(mode==='stats'&&!mountView('stats',root.querySelector('#statistics-view'),params,hash))return;
    if(mode!=='task'&&mode!=='reader')workspaceReturn=hash;
    refresh();renderDispatch();renderSelection();ensureOrdersView();
    applyLayout();if(currentView){const host=container.closest('[data-desktop-scroll]');if(host)host.scrollTop=scrollPositions.get(hash)||0;}updateSceneData();updateScene();routeKey=hash;updateModuleGeometry();
    syncModuleButtons();
    if(mode==='task'&&['products','customers','suppliers'].includes(page.dataset.module)){if(pendingModuleLaunch?.module===page.dataset.module)moduleLaunch=pendingModuleLaunch;revealModuleWindow();}
    else {
      moduleLaunch=null;
      if(previousMode==='task'&&previousOpener&&mode==='orders'){
        const source=previousOpener.element?.isConnected&&previousOpener.element.checkVisibility()?previousOpener.element:root.querySelector('.nav-item[data-module="'+previousOpener.module+'"]');
        source?.focus({preventScroll:true});
      }
      moduleOpener=null;
    }
  }
  function restoreWorkspace(){if(root)closeSelection();return go('#/orders');}
  function setFocused(){scene?.focus('home');return true;}
  function moduleBounds(){
    const workspace=root?.querySelector('.fixed-workspace');
    const dispatch=root?.querySelector('#dispatch-panel');
    const right=root?.querySelector('#right-column');
    const area=workspace?.isConnected?workspace.getBoundingClientRect():null;
    const list=dispatch?.isConnected?dispatch.getBoundingClientRect():null;
    if(area?.width>0&&area.height>0){
      const left=Math.min(area.right-420,Math.max(area.left+12,(list?.width>0?list.right+10:area.left+12)));
      const top=list?.height>0?list.top:area.top+12;
      const bottom=list?.height>0?area.bottom:area.bottom-12;
      return {left,top,right:area.right-12,bottom};
    }
    const s=getComputedStyle(document.body);return {left:12,top:(parseFloat(s.getPropertyValue('--dns-header-height'))||78)+12,right:innerWidth-12,bottom:innerHeight-14};
  }
  function constrainRect(r){const b=moduleBounds(),width=Math.min(b.right-b.left,Math.max(420,r.width)),height=Math.min(b.bottom-b.top,Math.max(300,r.height));return {left:Math.min(Math.max(r.left,b.left),b.right-width),top:Math.min(Math.max(r.top,b.top),b.bottom-height),width,height};}
  function setModuleRect(rect){const r=constrainRect(rect);for(const key of ['left','top','width','height'])page.style[key]=r[key]+'px';moduleWindow.rect=r;updateModuleGeometry();}
   function updateModuleGeometry(){if(!page||page.hidden||matchMedia('print').matches)return;const r=page.getBoundingClientRect();page.style.setProperty('--module-top',r.top+'px');page.style.setProperty('--module-right',innerWidth-r.right+'px');page.style.setProperty('--module-bottom',innerHeight-r.bottom+'px');page.classList.toggle('module-compact',r.width<790);if(!moduleWindow.maximized)moduleWindow.rect={left:page.offsetLeft,top:page.offsetTop,width:page.offsetWidth,height:page.offsetHeight};}
  function showModuleWindow(title,module){
    moduleCollapseCleanup();page.classList.remove('module-collapsing');page.style.transform='';page.style.opacity='';
    page.hidden=false;page.querySelector('#desktop-module-title').textContent=title;page.dataset.module=module;
    page.querySelector('.module-icon').innerHTML=icon(module==='purchases'?'inbound':module==='products'?'box':module==='customers'?'people':module==='suppliers'?'truck':module==='settings'?'settings':'file');
     if(!moduleWindow.rect){const b=moduleBounds(),width=b.right-b.left,height=b.bottom-b.top;setModuleRect({left:b.left,top:b.top,width,height});}else setModuleRect(moduleWindow.rect);
    if(moduleWindow.maximized){const b=moduleBounds();setModuleRect({left:b.left,top:b.top,width:b.right-b.left,height:b.bottom-b.top});}
  }
  function syncModuleButtons(){
     root.querySelectorAll('.nav-item[data-module="products"],.nav-item[data-module="purchases"],.nav-item[data-module="customers"],.nav-item[data-module="suppliers"],.scene-marker[data-scene-module="products"],.scene-marker[data-scene-module="purchases"],.scene-marker[data-scene-module="customers"],.scene-marker[data-scene-module="suppliers"]').forEach(button=>{
      const module=button.dataset.module||button.dataset.sceneModule;
      button.setAttribute('aria-controls','desktop-module-window');
      button.setAttribute('aria-expanded',String(mode==='task'&&!page.hidden&&page.dataset.module===module));
    });
  }
  function rememberModuleLaunch(event){
    const element=event.target.closest?.('.nav-item[data-module],.scene-marker[data-scene-module]');
    if(!element||!root.contains(element))return;
    const module=element.dataset.module||element.dataset.sceneModule;
     if(!['products','purchases','customers','suppliers'].includes(module))return;
    const r=element.getBoundingClientRect();
    moduleLaunch={module,element,rect:{left:r.left,top:r.top,width:r.width,height:r.height}};
  }
  function clearModuleNotice(){
    clearTimeout(moduleNoticeTimer);moduleNoticeTimer=null;
    for(const animation of moduleAnimations.splice(0))animation.cancel();
  }
  function moduleCollapseCleanup(){
    if(!moduleCollapse)return;
    for(const a of moduleCollapse.animations)a.cancel();
    page.classList.remove('module-collapsing');moduleCollapse=null;
  }
  function collapseModuleWindow(immediate=false){
    // 关闭：窗口从当前位置缩放/淡出，收回到触发它的按钮矩形，再真正隐藏。
    if(immediate||!page||page.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches){page.hidden=true;return;}
    const module=page.dataset.module;
    const source=moduleOpener?.element?.isConnected&&moduleOpener.element.checkVisibility()?moduleOpener.element:root.querySelector('.nav-item[data-module="'+module+'"]');
    const target=page.getBoundingClientRect(),r=source?.getBoundingClientRect();
    moduleCollapse={animations:[]};
    if(r&&r.width>0&&r.height>0){
      const to=`translate(${r.left-target.left}px,${r.top-target.top}px) scale(${r.width/target.width},${r.height/target.height})`;
      const anim=page.animate([
        {transform:'translate(0px,0px) scale(1,1)',opacity:1},
        {transform:to,opacity:0}
      ],{duration:460,easing:'cubic-bezier(.55,0,.55,.2)',fill:'forwards'});
      moduleCollapse.animations.push(anim);
    } else {
      const anim=page.animate([{opacity:1},{opacity:0}],{duration:260,easing:'ease',fill:'forwards'});
      moduleCollapse.animations.push(anim);
    }
    page.classList.add('module-collapsing');
    const finish=()=>{if(moduleCollapse){moduleCollapseCleanup();page.hidden=true;page.style.transform='';page.style.opacity='';}};
    const last=moduleCollapse.animations[moduleCollapse.animations.length-1];
    last.onfinish=finish;last.oncancel=finish;
  }
  function revealModuleWindow(replay=false){
     if(mode!=='task'||page.hidden||!['products','purchases','customers','suppliers'].includes(page.dataset.module))return;
    clearModuleNotice();
    moduleCollapseCleanup();
    const module=page.dataset.module;
    const source=moduleLaunch?.module===module?moduleLaunch:null;
    const element=source?.element||root.querySelector('.nav-item[data-module="'+module+'"]');
    const r=source?.rect||element?.getBoundingClientRect();
    moduleLaunch=null;moduleOpener={module,element};
    page.classList.remove('module-collapsing');page.style.transform='';page.style.opacity='';
    page.focus({preventScroll:true});
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&!replay){
      if(r&&r.width>0&&r.height>0){
        const target=page.getBoundingClientRect();
        // 打开：窗口本体从按钮矩形缩放长出来，丝滑不急促。
        const from=`translate(${r.left-target.left}px,${r.top-target.top}px) scale(${r.width/target.width},${r.height/target.height})`;
        moduleAnimations.push(page.animate([
          {transform:from,opacity:0},
          {transform:'translate(0px,0px) scale(1,1)',opacity:1}
        ],{duration:520,easing:'cubic-bezier(.22,1,.36,1)'}));
      } else {
        moduleAnimations.push(page.animate([{opacity:0},{opacity:1}],{duration:260,easing:'cubic-bezier(.22,1,.36,1)'}));
      }
    }
    syncModuleButtons();
  }
  function maximizeModule(){
    if(page.hidden)return;
    clearModuleNotice();
    if(!moduleWindow.maximized){moduleWindow.restore={...moduleWindow.rect};moduleWindow.maximized=true;const b=moduleBounds();setModuleRect({left:b.left,top:b.top,width:b.right-b.left,height:b.bottom-b.top});}
    else{moduleWindow.maximized=false;setModuleRect(moduleWindow.restore||moduleWindow.rect);}
    page.classList.toggle('module-maximized',moduleWindow.maximized);const button=page.querySelector('[data-window-action=maximize]');button.title=moduleWindow.maximized?'还原任务窗口':'最大化任务窗口';button.setAttribute('aria-label',button.title);button.setAttribute('aria-pressed',String(moduleWindow.maximized));
  }
  function viewportChanged(){clearModuleNotice();scheduleMetrics();scheduleSelectionPosition();scene?.repaint?.();if(!page||page.hidden)return;if(moduleWindow.maximized){const b=moduleBounds();setModuleRect({left:b.left,top:b.top,width:b.right-b.left,height:b.bottom-b.top});}else if(moduleWindow.rect)setModuleRect(moduleWindow.rect);}
  function dragStart(event){if(event.button!==0||event.target.closest('button')||moduleWindow.maximized)return;clearModuleNotice();const r=page.getBoundingClientRect();drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:r.left,top:r.top,width:r.width,height:r.height};event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();}
  function dragMove(event){if(drag&&drag.id===event.pointerId)setModuleRect({...drag,left:drag.left+event.clientX-drag.x,top:drag.top+event.clientY-drag.y});}
  function dragEnd(){drag=null;}
  function loadScript(src){if(!scriptLoads.has(src))scriptLoads.set(src,new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=()=>{scriptLoads.delete(src);s.remove();reject(new Error('Asset load failed: '+src));};document.head.appendChild(s);}));return scriptLoads.get(src);}
  function sceneMessage(message,enable){const el=root.querySelector('#scene-loading');el.hidden=false;el.classList.add('is-fallback');el.innerHTML=e(message)+(enable?'<button data-action="toggle-scene">开启 3D 场景</button>':'');if(scene)scene.setFallback(true);}
  function hideSceneMessage(){const el=root.querySelector('#scene-loading');if(el.classList.contains('is-fallback')){el.hidden=true;el.classList.remove('is-fallback');el.innerHTML='';}if(scene)scene.setFallback(false);}
  function syncControls(){
    root.querySelectorAll('[data-action=lighting]').forEach(b=>b.setAttribute('aria-pressed',String(prefs.night)));
  }
  function updateScene(){
    if(!root)return;syncControls();
    const inactive=mode!=='orders'||document.hidden||window.__dnsWindowActive===false;
    root.classList.toggle('scene-paused',!prefs.scene||inactive||!prefs.motion||matchMedia('(prefers-reduced-motion: reduce)').matches);
    root.querySelector('#warehouse').style.visibility=prefs.scene?'visible':'hidden';root.querySelector('#scene-markers').hidden=!prefs.scene||mode==='reader'||mode==='detail';
    const toolRow=root.querySelector('.scene-tool-row');if(toolRow)toolRow.hidden=!prefs.scene||mode==='reader'||mode==='detail';
    if(!prefs.scene){scene?.pause();sceneMessage('3D 场景已关闭，固定分区和业务操作仍可使用。',true);return;}
    if(scene){hideSceneMessage();scene.setMotion(prefs.motion);scene.setNight(prefs.night);if(inactive)scene.pause();else scene.resume();return;}
    if(inactive||sceneLoading)return;sceneLoading=true;const token=generation;
    (async()=>{
      if(!window.THREE)await loadScript(new URL('vendor/three.min.js',location.href).href);
      if(!window.createDNSWorkspaceScene)await loadScript(assets+'warehouse-scene.js');
      if(!started||token!==generation)return;
      if(!prefs.scene||mode!=='orders'||document.hidden||window.__dnsWindowActive===false){sceneLoading=false;return;}
      scene=window.createDNSWorkspaceScene({onSelect:openSceneModule,pixelRatioCap:1.25,shadowSize:1024,maxFPS:30,motion:prefs.motion,fixedPanels:true});
      scene.setImmersive(true);updateSceneData();sceneLoading=false;updateScene();
    })().catch(err=>{scene=null;if(started&&token===generation){sceneLoading=false;sceneMessage('3D 场景暂不可用，固定分区和业务操作仍可正常使用。',false);}console.error('[3D] 场景初始化失败：',err);});
  }
  function setSceneEnabled(value){prefs.scene=!!value;savePrefs();updateScene();}
  function search(value){
    const host=root.querySelector('#search-results'),keyword=value.trim().toLowerCase();
    const kbd=root.querySelector('.hs-kbd');if(kbd)kbd.hidden=!!value;
    if(!keyword){host.hidden=true;return;}readStore();
    const matches=[...data.orders.filter(o=>[o.no,o.customer?.name].join(' ').toLowerCase().includes(keyword)).slice(0,4).map(o=>({icon:'file',title:o.no,sub:(o.customer?.name||'散客')+' · ¥'+amount(o.total),attribute:'data-search-order',id:o.id,type:'送货单'})),...data.customers.filter(c=>[c.name,c.phone,c.address].join(' ').toLowerCase().includes(keyword)).slice(0,3).map(c=>({icon:'people',title:c.name,sub:c.address||c.phone||'',attribute:'data-search-customer',id:c.id,type:'客户'})),...data.suppliers.filter(c=>[c.name,c.contact,c.phone].join(' ').toLowerCase().includes(keyword)).slice(0,3).map(c=>({icon:'truck',title:c.name,sub:c.contact||c.phone||'',attribute:'data-search-supplier',id:c.id,type:'供应商'})),...data.products.filter(p=>[p.name,p.spec,p.barcode].join(' ').toLowerCase().includes(keyword)).slice(0,3).map(p=>({icon:'box',title:p.name,sub:p.spec||'',attribute:'data-search-product',id:p.id,type:'商品'}))];
    host.innerHTML=matches.length?matches.map((m,i)=>`<button class="search-result${i===0?' active':''}" ${m.attribute}="${e(m.id)}">${icon(m.icon)}<span><b>${e(m.title)}</b><small>${e(m.sub)}</small></span><span class="search-type">${m.type}</span></button>`).join(''):'<p class="empty-note">没有找到相关资料</p>';host.hidden=false;
  }
  function clicked(event){
    const button=event.target.closest('button,[data-route],[data-module]');if(!button||!root.contains(button))return;
    const v=button.dataset;
    if(v.route){if(v.route.indexOf('#/stats')===0&&Views.stats&&Views.stats.state)Views.stats.state.range='month';go(v.route);return;}
    if(v.searchOrder){root.querySelector('#search-results').hidden=true;go('#/order/view?id='+encodeURIComponent(v.searchOrder));return;}
    if(v.searchCustomer){root.querySelector('#search-results').hidden=true;go('#/customers?edit='+encodeURIComponent(v.searchCustomer));return;}
    if(v.searchProduct){root.querySelector('#search-results').hidden=true;go('#/products?edit='+encodeURIComponent(v.searchProduct));return;}
    if(v.searchSupplier){root.querySelector('#search-results').hidden=true;go('#/suppliers?edit='+encodeURIComponent(v.searchSupplier));return;}
    if(v.orderId){if(state.selectionOpen&&state.selectedId===v.orderId&&['orders','stats'].includes(mode))closeSelection(true);else selectOrder(v.orderId);return;}
    if(v.customerId){go('#/customers?edit='+encodeURIComponent(v.customerId));return;}
    if(v.module){if(v.module==='stats'&&Views.stats&&Views.stats.state)Views.stats.state.range='month';go('#/'+v.module);return;}
    const action=v.action;
    if(action==='selection-close'){closeSelection(true);return;}
    if(action==='clear-search'){const inp=root.querySelector('#global-search');if(inp){inp.value='';inp.focus();}const cb=root.querySelector('.hs-clear');if(cb)cb.hidden=true;const kbd=root.querySelector('.hs-kbd');if(kbd)kbd.hidden=false;root.querySelector('#search-results').hidden=true;return;}
    if(action==='export-recovery'){downloadBlob('送货单原始数据_'+today()+'.json',new Blob([Store.exportRecoveryJSON()],{type:'application/json'}));return;}
    if(action==='new'){go('#/order/new');}
    if(action==='new-purchase'){go('#/purchase/new');}
    if(action==='statistics-expand'){if(mode!=='stats'&&Views.stats&&Views.stats.state)Views.stats.state.range='month';go(mode==='stats'?'#/orders':'#/stats');}
    if(action==='copy-order'){const o=selected();if(o){window.__orderDraft={...o,id:null,customer:o.customer?{...o.customer}:null,items:o.items.map(i=>({...i})),_copy:true};go('#/order/new');}}
    if(action==='stock-out'){const order=selected();if(order){try{Store.confirmStock('order',order.id,'out');toast('送货已确认出库');refresh();renderSelection();}catch(error){toast(error.message,true);}}}
    if(action==='lighting'){prefs.night=!prefs.night;savePrefs();scene?.setNight(prefs.night);syncControls();}
    if(action==='toggle-scene')setSceneEnabled(!prefs.scene);
  }
  function keydown(event){
    if(document.activeElement?.id==='global-search'){
      const host=root.querySelector('#search-results');
      if(!host.hidden&&['ArrowDown','ArrowUp','Enter'].includes(event.key)){
        const items=Array.from(host.querySelectorAll('.search-result'));
        if(items.length){
          const cur=items.findIndex(el=>el.classList.contains('active'));
          if(event.key==='ArrowDown'||event.key==='ArrowUp'){
            event.preventDefault();
            const next=event.key==='ArrowDown'?(cur+1)%items.length:(cur<=0?items.length-1:cur-1);
            items.forEach((el,i)=>el.classList.toggle('active',i===next));
            items[next].scrollIntoView({block:'nearest'});
            return;
          }
          if(event.key==='Enter'){
            event.preventDefault();
            (items[cur>=0?cur:0])?.click();
            return;
          }
        }
      }
    }
    const source=event.target.closest?.('#dispatch-body [data-order-id]');
    if(event.key==='ArrowRight'&&source&&['orders','stats'].includes(mode)){event.preventDefault();selectOrder(source.dataset.orderId);root.querySelector('#context-panel [data-action=selection-close]')?.focus({preventScroll:true});return;}
    if(event.key==='Escape'){
      if(!root.querySelector('#search-results').hidden){root.querySelector('#search-results').hidden=true;return;}
      if(document.activeElement&&document.activeElement.id==='global-search'){document.activeElement.blur();return;}
      if(document.querySelector('#modal-root .mask'))return;
      if(state.selectionOpen&&['orders','stats','task'].includes(mode)){event.preventDefault();closeSelection(true);return;}
      event.preventDefault();if(mode==='task'){if(moduleWindow.maximized)maximizeModule();else go(taskReturn);}else if(mode==='reader')go(readerReturn);else if(mode==='detail')go(detailReturn);else if(mode!=='orders')go('#/orders');return;
    }
    if(((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k')||(event.key==='/'&&!/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)&&!document.querySelector('#modal-root .mask'))){event.preventDefault();const inp=root.querySelector('#global-search');inp.focus();inp.select();}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='n'){event.preventDefault();go('#/order/new');}
  }
  function printCurrent(){
    if(!ensureExportable())return true; // handled: the native menu must not fall back to printing
    const url=new URL(canonicalRoute(location.hash).replace(/^#/,''),'https://desktop.invalid');
    if(url.pathname==='/print'||url.pathname==='/bill'){window.Android.printPdf(url.pathname==='/bill'?'客户账单':'送货单');return true;}
    if(mode!=='task'&&selected()){go('#/print?id='+encodeURIComponent(selected().id));return true;}
    toast('请先保存并选择一张送货单，或打开客户账单后打印',true);return true;
  }
  function dismissSearch(event){if(!event.target.closest('.header-search'))root.querySelector('#search-results').hidden=true;}
  function beforeUnload(event){if(isDirty()){event.preventDefault();event.returnValue='';}}
  function syncRecoveryNotice(){
    const blocked=Store.recoveryState().blocked;let notice=root.querySelector('#storage-recovery-notice');
    if(blocked&&!notice){notice=document.createElement('section');notice.id='storage-recovery-notice';notice.setAttribute('role','alert');notice.innerHTML='<span>本地数据异常，已启用只读保护。请先导出原始数据，再恢复有效备份。</span><button data-action="export-recovery">导出原始数据</button><button data-route="#/settings">打开设置恢复</button>';root.appendChild(notice);}
    if(notice)notice.hidden=!blocked;
  }
  function start(){
    if(started)return;started=true;originalApp=document.getElementById('app');container=document.getElementById('view-container');
    root=document.createElement('div');root.id='desktop-app';root.innerHTML=window.DNSDesktopMarkup;
    // Windows 原生窗控被隐藏，右上角三个圆形窗控按钮为界面自绘；
    // 标记 wco 仅为头部避让（padding-right），按钮本体见 mountWindowControls。
    try { if (navigator.windowControlsOverlay && navigator.windowControlsOverlay.visible) root.classList.add('wco'); } catch (_) {}
    mountWindowControls(root);
    page=document.createElement('section');page.id='desktop-module-window';page.className='desktop-business-page';page.hidden=true;page.tabIndex=-1;page.setAttribute('role','dialog');page.setAttribute('aria-modal','false');page.setAttribute('aria-labelledby','desktop-module-title');
    page.innerHTML='<header class="module-window-header"><div class="module-window-title"><span class="module-icon">'+icon('grid')+'</span><span><strong id="desktop-module-title"></strong></span></div><div class="module-window-controls"><button data-window-action="maximize" title="最大化任务窗口" aria-label="最大化任务窗口" aria-pressed="false">'+icon('expand')+'</button><button data-window-action="close" title="关闭" aria-label="关闭">'+icon('close')+'</button></div></header><div class="module-window-body" data-desktop-scroll></div>';
    reader=document.createElement('section');reader.id='desktop-reader';reader.className='desktop-reading-page';reader.hidden=true;reader.setAttribute('role','region');reader.setAttribute('aria-labelledby','desktop-reader-title');
    reader.innerHTML='<header class="desktop-reader-header"><strong id="desktop-reader-title"></strong><button data-close-reader>返回原位置 '+icon('arrow')+'</button></header><div class="desktop-reader-body" data-desktop-scroll></div>';
    document.body.classList.add('dns-desktop');document.body.append(root,page,reader);
    root.querySelector('.brand').addEventListener('click',event=>{event.preventDefault();restoreWorkspace();});
    const handle=page.querySelector('.module-window-header');handle.addEventListener('pointerdown',dragStart);handle.addEventListener('pointermove',dragMove);handle.addEventListener('pointerup',dragEnd);handle.addEventListener('pointercancel',dragEnd);handle.addEventListener('dblclick',event=>{if(!event.target.closest('button'))maximizeModule();});
    page.addEventListener('click',event=>{const a=event.target.closest('[data-window-action]')?.dataset.windowAction;if(a==='close'){if(location.hash==='#/order/scan'&&window.ScanOrders?.promptClose){window.ScanOrders.promptClose().then(choice=>{if(choice)go(taskReturn);});}else{go(taskReturn);}}if(a==='maximize')maximizeModule();});
    reader.addEventListener('click',event=>{if(event.target.closest('[data-close-reader]'))go(readerReturn);});
    page.addEventListener('input',()=>{if(editableForm())moduleDirty=true;});page.addEventListener('change',()=>{if(editableForm())moduleDirty=true;});
    page.addEventListener('click',()=>{if(currentView?.querySelector('[data-role="name"],[data-s="company"]')!==formAnchor)captureFormBaseline();});
    page.addEventListener('dns-form-committed',()=>{moduleDirty=false;captureFormBaseline();});
    root.addEventListener('input',event=>{if(event.target.id==='global-search'){search(event.target.value);const cb=root.querySelector('.hs-clear');if(cb)cb.hidden=!event.target.value;}});
    document.addEventListener('click',rememberModuleLaunch,true);document.addEventListener('click',clicked);document.addEventListener('click',dismissSearch);document.addEventListener('keydown',keydown);document.addEventListener('pointerdown',dismissSelection);
    root.querySelector('#dispatch-body').addEventListener('scroll',scheduleSelectionPosition,{passive:true});
    // 送货单浮层滚动条：随滚动同步位置，内容溢出时才显示（配合 desktop.css 的 hover 显隐）
    const dispatchBody=root.querySelector('#dispatch-body');
    const dispatchThumb=document.createElement('div');dispatchThumb.className='dispatch-scroll-thumb';dispatchThumb.setAttribute('aria-hidden','true');
    root.querySelector('#dispatch-panel').appendChild(dispatchThumb);
    const syncDispatchThumb=()=>{
      const st=dispatchBody.scrollTop,sh=dispatchBody.scrollHeight,ch=dispatchBody.clientHeight;
      if(sh<=ch){dispatchThumb.style.height='0';return;}
      const track=ch,thumb=Math.max(24,ch*ch/sh);
      const max=ch-thumb,pos=sh/(sh-ch)*max;
      dispatchThumb.style.height=thumb+'px';dispatchThumb.style.transform='translateY('+pos+'px)';
    };
    dispatchBody.addEventListener('scroll',syncDispatchThumb,{passive:true});
    new ResizeObserver(syncDispatchThumb).observe(dispatchBody);
    syncDispatchThumb();
    const selectionBody=root.querySelector('#selection-summary');
    const selectionThumb=document.createElement('div');selectionThumb.className='selection-scroll-thumb';selectionThumb.setAttribute('aria-hidden','true');
    root.querySelector('#context-panel').appendChild(selectionThumb);
    const syncSelectionThumb=()=>{
      const ch=selectionBody.clientHeight,sh=selectionBody.scrollHeight;
      const height=sh>ch?Math.max(24,ch*ch/sh):0;
      selectionThumb.style.height=height+'px';
      selectionThumb.style.top=(selectionBody.offsetTop+(sh>ch?(ch-height)*selectionBody.scrollTop/(sh-ch):0))+'px';
    };
    selectionBody.addEventListener('scroll',syncSelectionThumb,{passive:true});
    new ResizeObserver(syncSelectionThumb).observe(selectionBody);
    new MutationObserver(syncSelectionThumb).observe(selectionBody,{childList:true,subtree:true,characterData:true});
    selectionBody.addEventListener('load',syncSelectionThumb,true);
    window.addEventListener('hashchange',route);window.addEventListener('resize',viewportChanged);window.addEventListener('dns-window-activity',updateScene);document.addEventListener('visibilitychange',updateScene);
    window.addEventListener('beforeunload',beforeUnload);
    oldBackground=window.DNSBackground;originalBack=window.__appBack;
    window.DNSBackground={isEnabled:()=>prefs.scene,setEnabled:setSceneEnabled,refresh,stats:()=>({state:!prefs.scene?'off':mode!=='orders'?'skip':scene?'ready':sceneLoading?'loading':'fallback',fps:scene?.stats()?.fps||0,tier:'送货单首页',reducedMotion:!!(scene&&!scene.stats().motion),level:0})};
    window.__appBack=()=>{if(state.selectionOpen&&['orders','stats'].includes(mode))closeSelection(true);else if(mode==='task')go(taskReturn);else if(mode==='reader')go(readerReturn);else if(mode==='detail')go(detailReturn);else go('#/orders');return true;};
    route();ready=true;
    if(window.__DNSStorageInfo?.repaired?.length)toast('发现数据文件丢失或损坏，已从本机备份回填，请核对最近的单据',true);
    moduleResizeObserver=new ResizeObserver(updateModuleGeometry);moduleResizeObserver.observe(page);
    metricResizeObserver=new ResizeObserver(scheduleMetrics);metricResizeObserver.observe(root.querySelector('#dispatch-panel'));metricResizeObserver.observe(root.querySelector('#statistics-panel'));
    document.fonts?.ready?.then(()=>{if(started)scheduleMetrics();}).catch(()=>{});
    unsubscribeStore=Store.subscribe(()=>{if(started){if(!currentView?.__draft&&!editableForm())moduleDirty=false;refresh();}});
    refreshTimer=setInterval(()=>{if(!document.hidden&&snapshotDay!==today())refresh();},60000);
    window.ScanOrders?.start();
  }
  function destroy(){
    window.ScanOrders?.stop();
    if(!started)return;started=false;ready=false;generation++;clearInterval(refreshTimer);cancelAnimationFrame(metricFrame);metricFrame=0;cancelAnimationFrame(selectionFrame);selectionFrame=0;state.selectionOpen=false;
    clearModuleNotice();moduleLaunch=null;moduleOpener=null;
    unsubscribeStore?.();moduleResizeObserver?.disconnect();metricResizeObserver?.disconnect();currentView?.dispose?.();ordersView?.dispose?.();scene?.dispose();
    window.removeEventListener('hashchange',route);window.removeEventListener('resize',viewportChanged);window.removeEventListener('dns-window-activity',updateScene);document.removeEventListener('visibilitychange',updateScene);document.removeEventListener('click',rememberModuleLaunch,true);document.removeEventListener('click',clicked);document.removeEventListener('click',dismissSearch);document.removeEventListener('keydown',keydown);document.removeEventListener('pointerdown',dismissSelection);
    window.removeEventListener('beforeunload',beforeUnload);
    unmountWindowControls();
    if(originalApp&&container){container.replaceChildren();originalApp.prepend(container);}root?.remove();page?.remove();reader?.remove();document.body.classList.remove('dns-desktop','desktop-business-mode','desktop-reader-mode','is-night');
    window.DNSBackground=oldBackground;window.__appBack=originalBack;scene=null;currentView=null;ordersView=null;ordersRevision=-1;sceneLoading=false;routeKey='';renderedRevision=-1;
  }
  return {start,destroy,refresh,setPanel,selectOrder,printCurrent,navigate:go,restoreWorkspace,setFocused,maximizeModule,sceneEnabled:()=>prefs.scene,setSceneEnabled,get ready(){return ready;},get scene(){return scene;},get state(){return state;},get moduleWindow(){return moduleWindow;},get mode(){return mode;}};
})();
