'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {app,BrowserWindow}=require('electron');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'dns-window-controls-')));
const deadline=setTimeout(()=>{console.error('window-controls test timeout');app.exit(1)},60000);
require(path.join(process.cwd(),'main.js'));
app.whenReady().then(async()=>{
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let win;
  for(let i=0;i<200&&!win;i++){win=BrowserWindow.getAllWindows()[0];if(!win)await sleep(30);}
  assert.ok(win,'main BrowserWindow exists');
  const js=source=>win.webContents.executeJavaScript(source,true);
  for(let i=0;i<100;i++){if(await js('!!window.DNSDesktop?.ready').catch(()=>false))break;await sleep(50);}
  win.setContentSize(1280,860);await sleep(350);
  const controls=await js(`(()=>{const bar=document.querySelector('#desktop-win-controls');const rect=bar.getBoundingClientRect();return {count:bar.querySelectorAll('.win-btn').length,rect:{x:rect.x,y:rect.y,w:rect.width,h:rect.height}}})()`);
  assert.equal(controls.count,3,'three window control buttons render');
  const click=async selector=>{
    const p=await js(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    win.webContents.sendInputEvent({type:'mouseDown',x:p.x,y:p.y,button:'left',clickCount:1});
    win.webContents.sendInputEvent({type:'mouseUp',x:p.x,y:p.y,button:'left',clickCount:1});
    await sleep(450);
  };
  assert.equal(win.isMaximized(),false);
  await click('[data-win="maximize"]');assert.equal(win.isMaximized(),true,'maximize click maximizes native window');
  await click('[data-win="maximize"]');assert.equal(win.isMaximized(),false,'second maximize click restores native window');
  await click('[data-win="minimize"]');await sleep(250);assert.equal(win.isMinimized(),true,'minimize click minimizes native window');
  win.restore();await sleep(300);
  let closeEvents=0;
  win.on('close',event=>{closeEvents++;event.preventDefault();});
  await click('[data-win="close"]');
  assert.equal(closeEvents,1,'close click reaches native close exactly once');
  console.log('PASS close click reaches native close exactly once');
  console.log('PASS three controls render');
  console.log('PASS maximize click and restore click change native window state');
  console.log('PASS minimize click changes native window state');
  clearTimeout(deadline);app.exit(0);
}).catch(error=>{console.error(error);clearTimeout(deadline);app.exit(1)});
