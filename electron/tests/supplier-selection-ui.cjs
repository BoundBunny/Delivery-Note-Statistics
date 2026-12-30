'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '..'), OUT = path.join(ROOT, '.shots/supplier-selection');
fs.mkdirSync(OUT, { recursive: true });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dns-supplier-selection-'));
for (const [key, folder] of Object.entries({ DNS_TEST_USER_DATA: 'profile', DNS_TEST_DATA_DIR: 'data', DNS_TEST_BACKUP_DIR: 'backup', DNS_TEST_IMAGE_DIR: 'images', DNS_TEST_SAVE_DIR: 'exports' })) process.env[key] = path.join(temp, folder);
app.setPath('userData', process.env.DNS_TEST_USER_DATA);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms)), errors = [];
const timeout = setTimeout(() => { console.error('SUPPLIER_SELECTION_TIMEOUT'); app.exit(1); }, 60000);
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
  const open = async hash => {
    await nav(hash);
    await js('window.purchaseView=document.querySelector("#view-container .view");window.purchaseDraft=purchaseView.__draft;void 0');
  };
  const visible = () => js('!!purchaseView.querySelector("[data-act=clear-supplier]").getBoundingClientRect().width');
  await wait('!!window.DNSDesktop?.ready');
  win.setContentSize(1440, 1000);
  win.webContents.setBackgroundThrottling(false);
  await js(`Store.clearAll();DNSDesktop.setSceneEnabled(false);
    window.supplierFixture={a:Store.upsertSupplier({name:'华丰食品',contact:'张先生',phone:'13800000002'}),b:Store.upsertSupplier({name:'绿源生鲜'})};void 0`);
  await open('#/purchase/new');
  assert.equal(await visible(), false);
  assert.equal(await js('purchaseView.querySelector("[data-role=sname]").textContent'), '选择供应商（可选）');

  // Pick existing supplier via sheet
  await js(`purchaseView.querySelector('[data-act="pick-supplier"]').click();document.querySelector('[data-pick-supplier="'+supplierFixture.a.id+'"]').click();void 0`);
  assert.equal(await visible(), true);
  assert.equal(await js('purchaseDraft.supplier.id'), await js('supplierFixture.a.id'));
  assert.equal(await js('purchaseView.querySelector("[data-role=sname]").textContent'), '华丰食品');
  assert.equal(await js('purchaseView.querySelector("[data-role=ssub]").textContent'), '张先生 · 13800000002');
  assert.equal(await js('purchaseView.querySelector("[data-field=contact]").value'), '张先生');
  assert.equal(await js('purchaseView.querySelector("[data-field=phone]").value'), '13800000002');
  await pause(180);
  fs.writeFileSync(path.join(OUT, 'selected.png'), (await win.webContents.capturePage()).toPNG());
  console.log('PASS picking existing supplier via sheet fills name/sub/contact/phone');

  // Clear supplier without opening picker
  await js('purchaseView.querySelector("[data-act=clear-supplier]").click();void 0');
  assert.equal(await js('purchaseDraft.supplier'), null);
  assert.equal(await visible(), false);
  assert.equal(await js('purchaseView.querySelector("[data-role=sname]").textContent'), '选择供应商（可选）');
  assert.equal(await js('!!document.querySelector("#modal-root .sheet")'), false);
  assert.equal(await js('document.activeElement===purchaseView.querySelector("[data-act=pick-supplier]")'), true);
  console.log('PASS clearing supplier without opening picker, focusing pick field');

  // Add a new supplier via the sheet
  await js(`purchaseView.querySelector('[data-act="pick-supplier"]').click();void 0`);
  await wait('!!document.querySelector("#modal-root .sheet")');
  await js(`document.querySelector('[data-act="new-supplier"]').click();void 0`);
  await wait('!document.querySelector("[data-role=sform]").classList.contains("hidden")');
  await js(`document.querySelector('[data-role="n.name"]').value='新供应商';document.querySelector('[data-role="n.contact"]').value='李四';document.querySelector('[data-role="n.phone"]').value='13900000000';document.querySelector('[data-act="save-new-supplier"]').click();void 0`);
  await wait('!document.querySelector("#modal-root .sheet")');
  assert.equal(await js('purchaseDraft.supplier.name'), '新供应商');
  assert.equal(await js('purchaseDraft.supplier.contact'), '李四');
  assert.equal(await js('purchaseDraft.supplier.phone'), '13900000000');
  assert.equal(await js('purchaseView.querySelector("[data-role=sname]").textContent'), '新供应商');
  assert.equal(await js('Store.listSuppliers("新供应商").length'), 1);
  await pause(180);
  fs.writeFileSync(path.join(OUT, 'new-added.png'), (await win.webContents.capturePage()).toPNG());
  console.log('PASS adding a new supplier via sheet selects it and persists to store');

  assert.equal(errors.length, 0, errors.join('\n'));
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error.stack || error); app.exit(1); });
