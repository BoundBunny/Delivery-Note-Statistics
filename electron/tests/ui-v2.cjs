'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dns-ui-v2-'));
for (const [key, folder] of Object.entries({ DNS_TEST_USER_DATA:'profile', DNS_TEST_DATA_DIR:'data', DNS_TEST_BACKUP_DIR:'backup', DNS_TEST_IMAGE_DIR:'images' })) process.env[key] = path.join(profile, folder);
app.setPath('userData', process.env.DNS_TEST_USER_DATA);
app.disableHardwareAcceleration();
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (_e, level, message) => { if (level >= 3) console.error(message); });
});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const deadline = setTimeout(() => app.exit(1), 60000);
require(path.join(root, 'main.js'));
app.whenReady().then(async () => {
  let win;
  for (let i=0; i<200; i++) { win=BrowserWindow.getAllWindows()[0]; if(win)break; await pause(30); }
  const js = async code => {
    try { return await win.webContents.executeJavaScript(code, true); }
    catch (error) { throw Error(code + '\n' + error.message); }
  };
  const wait = async code => { for(let i=0;i<150;i++){ if(await js(code).catch(()=>false))return; await pause(50); } throw Error('Timeout: '+code); };
  await wait('!!window.DNSDesktop?.ready');
  win.show(); win.setContentSize(1024, 680);
  await js(`Store.clearAll();DNSDesktop.setSceneEnabled(false);const p=Store.upsertProduct({name:'V2验证水',barcode:'0012345678901',unit:'瓶',price:2});window.v2Order=Store.addOrder({no:'V2-UI-001',date:todayStr(),items:[{pid:p.id,name:p.name,unit:'瓶',qty:2,price:2,amount:4}],total:4});DNSDesktop.refresh();void 0`);
  await js(`window.__orderDraft={date:todayStr(),items:[{name:'V2超长商品名称用于验证窄窗口换行且不会遮挡金额和删除按钮',spec:'大包装规格',unit:'瓶',qty:12,price:2}],note:''};DNSDesktop.navigate("#/order/new");void 0`);
  await wait('!!document.querySelector(".order-editor-footer")');
  assert.equal(await js(`(()=>{const footer=document.querySelector('.order-editor-footer'),host=footer.closest('.module-window-body');host.scrollTop=host.scrollHeight;const r=footer.getBoundingClientRect(),b=host.getBoundingClientRect();return getComputedStyle(footer).position==='sticky'&&r.bottom<=b.bottom+1&&r.top>=b.top;})()`),true);
  console.log('PASS editor footer fits minimum-size window');
  assert.equal(await js(`(()=>{const footer=document.querySelector('.order-editor-footer');return !footer.querySelector('textarea')&&!!footer.querySelector('[data-act=save]')&&getComputedStyle(footer.querySelector('[data-act=save]')).backgroundColor==='rgb(36, 54, 75)';})()`),true);
  console.log('PASS footer excludes notes and uses navy save action');
  assert.equal(await js(`(()=>{const row=document.querySelector('.oi-card'),r=row.getBoundingClientRect(),host=row.closest('.module-window-body').getBoundingClientRect();return getComputedStyle(row).display==='grid'&&r.left>=host.left&&r.right<=host.right&&row.scrollWidth<=row.clientWidth;})()`),true);
  await js(`document.querySelector('.oi-card [data-act=qty-inc]').click();void 0`);
  assert.equal(await js(`document.querySelector('.order-editor-view').__draft.items[0].qty`),'13');
  console.log('PASS compact long-name order row fits and preserves quantity controls');
  const shots=path.join(root,'.shots','ui-v2');fs.mkdirSync(shots,{recursive:true});
  await js(`document.querySelector('.oi-card').scrollIntoView({block:'center',behavior:'instant'});void 0`);await pause(120);
  assert.equal(await js(`(()=>{const b=document.querySelector('.oi-card [data-act=qty-inc]'),r=b.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('button')===b;})()`),true);
  fs.writeFileSync(path.join(shots,'compact-order-1024.png'),(await win.webContents.capturePage()).toPNG());
  await js('document.querySelector(".order-editor-view").__saved=true;DNSDesktop.navigate("#/orders");void 0');
  await pause(100);
  // A deliberately wide source pane exhausts the adjacent space at minimum width.
  await js(`document.querySelector('#desktop-app .fixed-workspace').style.setProperty('--fixed-left','700px');document.querySelector('#dispatch-body [data-order-id]').click();void 0`);
  await pause(200);
  assert.equal(await js(`(()=>{const p=document.querySelector('#context-panel'),r=p.getBoundingClientRect();return !p.hidden&&p.classList.contains('selection-docked')&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;})()`),true);
  console.log('PASS selected order docks rather than disappearing without adjacent space');
  await js(`document.querySelector('#desktop-app .fixed-workspace').style.removeProperty('--fixed-left');DNSDesktop.navigate('#/order/scan');void 0`);
  await wait('!!document.querySelector("[data-scan-input]")');
  await js(`const input=document.querySelector('[data-scan-input]');input.value='0012345678901';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));void 0`);
  await wait('!!document.querySelector("[data-scan-receipt]")');
  assert.equal(await js(`document.querySelector('[data-scan-receipt]').textContent.includes('0012345678901')`),true);
  console.log('PASS latest scan receipt remains next to entry');
  await js(`document.querySelector('[data-scan-action=undo]').click();void 0`);
  assert.equal(await js(`!!document.querySelector('[data-scan-receipt]')`),false);
  console.log('PASS undo removes stale scan receipt');
  await js(`DNSDesktop.navigate('#/products');void 0`);
  await wait('!!document.querySelector(".pm-create")');
  assert.equal(await js(`(()=>{const b=document.querySelector('.pm-create'),r=b.getBoundingClientRect();return r.width>0&&r.right<=innerWidth&&r.top>=78&&b.dataset.act==='new';})()`),true);
  await js(`document.querySelector('.pm-create').click();void 0`);
  assert.equal(await js(`!document.querySelector('.products-view [data-role=form]').classList.contains('hidden') && document.querySelector('.pm-create').hidden`),true);
  console.log('PASS product header create action opens existing product form');
  await js(`document.querySelector('.products-view [data-act=form-cancel]').click();DNSDesktop.navigate('#/print?id='+window.v2Order.id);void 0`);
  await wait('!!document.querySelector("#print-toolbar")');
  assert.equal(await js(`(()=>{const bar=document.querySelector('#print-toolbar');return getComputedStyle(bar).position==='sticky'&&bar.querySelector('[data-act=print]').classList.contains('btn-primary')&&!bar.querySelector('[data-act=save-img]').classList.contains('btn-primary');})()`),true);
  console.log('PASS print toolbar stays sticky with print as primary action');
  await js(`DNSDesktop.navigate('#/orders');void 0`); await pause(150);
  for (const [w,h] of [[1440,1000],[1024,680]]) {
    win.setContentSize(w,h); await pause(250);
    assert.equal(await js(`(()=>{const p=document.querySelector('#statistics-panel').getBoundingClientRect(),s=document.querySelector('#statistics-summary'),c=document.querySelector('#statistics-summary .sales-chart').getBoundingClientRect();return p.height>=490&&p.bottom<=innerHeight&&s.scrollHeight<=s.clientHeight+1&&c.height>=150;})()`),true);
  }
  console.log('PASS statistics overview stretches to fill the right column without overflow');
  clearTimeout(deadline); win.destroy(); app.exit(0);
}).catch(error => { console.error(error.stack); clearTimeout(deadline); app.exit(1); });
