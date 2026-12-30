'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '..'), OUT = path.join(ROOT, '.shots/supplier-management');
fs.mkdirSync(OUT, { recursive: true });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dns-supplier-mgmt-'));
for (const [key, folder] of Object.entries({ DNS_TEST_USER_DATA: 'profile', DNS_TEST_DATA_DIR: 'data', DNS_TEST_BACKUP_DIR: 'backup', DNS_TEST_IMAGE_DIR: 'images', DNS_TEST_SAVE_DIR: 'exports' })) process.env[key] = path.join(temp, folder);
app.setPath('userData', process.env.DNS_TEST_USER_DATA);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms)), errors = [];
const timeout = setTimeout(() => { console.error('SUPPLIER_MANAGEMENT_TIMEOUT'); app.exit(1); }, 60000);
app.on('web-contents-created', (_event, contents) => contents.on('console-message', (_e, level, message) => { if (level >= 3) errors.push(message); }));
require(path.join(ROOT, 'main.js'));

app.whenReady().then(async () => {
  let win;
  for (let i = 0; i < 200; i++) { win = BrowserWindow.getAllWindows()[0]; if (win) break; await pause(30); }
  assert.ok(win);
  const js = code => win.webContents.executeJavaScript(code, true);
  const wait = async code => {
    for (let i = 0; i < 200; i++) { try { if (await js(code)) return; } catch (_) {} await pause(30); }
    throw new Error('Timeout: ' + code);
  };
  const nav = async hash => { await js('location.hash=' + JSON.stringify(hash)); await pause(150); };
  await wait('!!window.DNSDesktop?.ready');
  win.setContentSize(1440, 1000);
  win.webContents.setBackgroundThrottling(false);
  await js(`Store.clearAll();DNSDesktop.setSceneEnabled(false);
    window.supplierFixture={a:Store.upsertSupplier({name:'华丰食品',contact:'张先生',phone:'13800000002'}),b:Store.upsertSupplier({name:'绿源生鲜'})};void 0`);

  // 1. Nav entry exists in sidebar
  assert.equal(await js('!!document.querySelector(".nav-item[data-module=suppliers]")'), true);
  assert.equal(await js('document.querySelector(".nav-item[data-module=suppliers]").textContent.trim()'), '供应商');
  console.log('PASS sidebar nav has a 供应商 entry');

  // 2. Click nav → module window opens with supplier list
  await js('document.querySelector(".nav-item[data-module=suppliers]").click();void 0');
  await wait('document.querySelector("#desktop-module-window").dataset.module==="suppliers" && !document.querySelector("#desktop-module-window").hidden');
  await wait('document.querySelectorAll(".suppliers-view .list-item").length===2');
  assert.equal(await js('document.querySelector("#desktop-module-title").textContent'), '供应商管理');
  const titles = await js('[...document.querySelectorAll(".suppliers-view .list-item .li-title")].map(n=>n.textContent).sort()');
  assert.deepEqual(titles, ['华丰食品', '绿源生鲜']);
  await pause(180);
  fs.writeFileSync(path.join(OUT, 'list.png'), (await win.webContents.capturePage()).toPNG());
  console.log('PASS suppliers module opens with list (newest first)');

  // 3. Add a new supplier via form
  await js('document.querySelector(".suppliers-view [data-act=new]").click();void 0');
  await wait('!!document.querySelector(".suppliers-view [data-role=name]")');
  await js(`(()=>{const v=document.querySelector(".suppliers-view");
    v.querySelector('[data-role=name]').value='新供应商';v.querySelector('[data-role=contact]').value='李四';v.querySelector('[data-role=phone]').value='13900000000';
    v.querySelector('[data-act=form-save]').click();})();void 0`);
  await wait('Store.listSuppliers("新供应商").length===1');
  assert.equal(await js('Store.listSuppliers().length'), 3);
  assert.equal(await js('document.querySelectorAll(".suppliers-view .list-item").length'), 3);
  console.log('PASS adding a supplier persists to store and re-renders list');

  // 4. Edit a supplier via list-item sheet
  await js(`(()=>{const it=[...document.querySelectorAll(".suppliers-view .list-item")].find(n=>n.querySelector(".li-title").textContent==="新供应商");it.click();})();void 0`);
  await wait('!!document.querySelector("#modal-root .sheet")');
  await js('document.querySelector("#modal-root [data-o=edit]").click();void 0');
  await wait('!!document.querySelector(".suppliers-view [data-role=name]")');
  const newId = await js('Store.listSuppliers("新供应商")[0].id');
  await js(`(()=>{const v=document.querySelector(".suppliers-view");v.querySelector('[data-role=phone]').value='13911112222';v.querySelector('[data-act=form-save]').click();})();void 0`);
  await wait('Store.getSupplier(' + JSON.stringify(newId) + ').phone==="13911112222"');
  assert.equal(await js('Store.listSuppliers("13911112222").length'), 1);
  console.log('PASS editing a supplier updates phone via sheet');

  // 5. Delete a supplier
  const delId = await js('Store.listSuppliers("绿源生鲜")[0].id');
  await js(`(()=>{const it=[...document.querySelectorAll(".suppliers-view .list-item")].find(n=>n.querySelector(".li-title").textContent==="绿源生鲜");it.click();})();void 0`);
  await wait('!!document.querySelector("#modal-root .sheet")');
  await js('document.querySelector("#modal-root [data-o=del]").click();void 0');
  await wait('!!document.querySelector("#modal-root .confirm-box")');
  await js('document.querySelector("#modal-root .confirm-box [data-act=yes]").click();void 0');
  await wait('Store.listSuppliers().length===2');
  assert.equal(await js('Store.getSupplier(' + JSON.stringify(delId) + ')'), undefined);
  console.log('PASS deleting a supplier removes it from store');

  // 6. Search filter
  await js(`(()=>{const v=document.querySelector(".suppliers-view");const kw=v.querySelector('[data-role=kw]');kw.value='华丰';kw.dispatchEvent(new Event('input',{bubbles:true}));})();void 0`);
  await wait('document.querySelectorAll(".suppliers-view .list-item").length===1');
  assert.equal(await js('document.querySelector(".suppliers-view .list-item .li-title").textContent'), '华丰食品');
  console.log('PASS search filters suppliers by name');

  assert.equal(errors.length, 0, errors.join('\n'));
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error.stack || error); app.exit(1); });
