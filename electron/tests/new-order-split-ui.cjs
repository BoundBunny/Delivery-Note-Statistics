'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dns-split-'));
for (const [key, folder] of Object.entries({ DNS_TEST_USER_DATA:'profile', DNS_TEST_DATA_DIR:'data', DNS_TEST_BACKUP_DIR:'backup', DNS_TEST_IMAGE_DIR:'images' })) process.env[key] = path.join(profile, folder);
app.setPath('userData', process.env.DNS_TEST_USER_DATA);
app.disableHardwareAcceleration();
const errors = [];
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', (_e, level, message) => { if (level >= 3) errors.push(message); });
});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => app.exit(1), 60000);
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
  await js(`DNSDesktop.navigate("#/orders");void 0`);
  await pause(120);

  // 1. two standalone header buttons render (no split/caret/menu anymore)
  assert.equal(await js(`!!document.querySelector('#desktop-app .header-order-btn[data-action="new"]')`), true);
  assert.equal(await js(`!!document.querySelector('#desktop-app .header-order-btn[data-action="new-purchase"]')`), true);
  assert.equal(await js(`!!document.querySelector('.new-order-split')`), false);
  assert.equal(await js(`!!document.querySelector('.new-order-caret')`), false);
  assert.equal(await js(`!!document.querySelector('.new-order-menu')`), false);
  assert.equal(await js(`document.querySelectorAll('#desktop-app .header-order-btn .nom-label')[0].textContent`), '送货单');
  assert.equal(await js(`document.querySelectorAll('#desktop-app .header-order-btn .nom-label')[1].textContent`), '进货单');
  console.log('PASS standalone delivery/purchase header buttons render');

  assert.equal(await js(`document.querySelectorAll('#desktop-app .header-nav > .header-order-btn').length`), 2);
  assert.equal(await js(`getComputedStyle(document.querySelector('#desktop-app .header-nav')).gap`), '4px');
  console.log('PASS all header navigation buttons share one gap container');

  // 2. 送货单 button navigates to new delivery order
  await js(`document.querySelector('#desktop-app .header-order-btn[data-action="new"]').click();void 0`);
  await wait(`location.hash==='#/order/new'`);
  console.log('PASS 送货单 button opens new delivery order');

  // 3. 进货单 button navigates to purchase/new
  await js(`DNSDesktop.navigate("#/orders");void 0`);await pause(80);
  await js(`document.querySelector('#desktop-app .header-order-btn[data-action="new-purchase"]').click();void 0`);
  await wait(`location.hash==='#/purchase/new'`);
  console.log('PASS 进货单 button opens new purchase order');

  // capture screenshot of header with the two buttons
  await js(`DNSDesktop.navigate("#/orders");void 0`);await pause(80);
  const shots = path.join(root, '.shots', 'new-order-split'); fs.mkdirSync(shots, { recursive: true });
  fs.writeFileSync(path.join(shots, 'standalone-buttons.png'), (await win.webContents.capturePage()).toPNG());

  // 4. scanner launch buttons (dev mode only) still anchor before the order buttons
  assert.equal(await js(`document.querySelector('[data-scanner-launch]')`), null, 'floating scanner launch button must be removed');
  console.log('PASS no floating scanner launch button');

  // 5. buttons are focusable and keyboard reachable
  await js(`document.querySelector('#desktop-app .header-order-btn[data-action="new"]').focus();void 0`);
  assert.equal(await js(`document.activeElement?.dataset?.action`), 'new');
  console.log('PASS header order buttons are keyboard focusable');

  assert.equal(errors.length, 0, errors.join('\n'));
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => { console.error(error.stack || error); app.exit(1); });
