/* ============================================================
 * preload.js — 隔离桥接层（支持 contextIsolation: true + sandbox: true）
 * ------------------------------------------------------------
 * 在隔离世界中通过 contextBridge 向页面暴露受控的 __DNSBridge，
 * 由前端首屏 util.js 装配同签名的 window.Android 与 window.__DNSStorage；
 * 在非隔离的单元测试环境（如 Node vm）则直接挂载到 window 以保持兼容。
 * ============================================================ */
'use strict';

const { ipcRenderer, contextBridge } = require('electron');

const isDev = typeof process !== 'undefined' && Array.isArray(process.argv) && process.argv.includes('--dns-dev');
// `process.contextIsolated` is not exposed consistently in sandboxed Electron
// dev windows. The presence of contextBridge is the reliable capability check.
const isIsolated = !!contextBridge;

const storageCache = new Map();
let initialStorageInfo = {};

function storageRequest(channel, ...args) {
  try { return ipcRenderer.sendSync(channel, ...args); }
  catch (_) { return null; }
}

function storageInit() {
  const res = storageRequest('sd:storage:snapshot');
  if (!res || !res.ok) return null;
  const data = res.data || {};
  Object.keys(data).forEach(key => storageCache.set(key, data[key]));
  initialStorageInfo = res.info || {};
  return initialStorageInfo;
}

const DNSStorage = {
  getItem(key) {
    const name = String(key);
    if (storageCache.has(name)) return storageCache.get(name);
    const value = storageRequest('sd:storage:get', name);
    if (value == null) return null;
    storageCache.set(name, value);
    return value;
  },
  setItem(key, value) {
    const name = String(key);
    const text = value == null ? null : String(value);
    const res = storageRequest('sd:storage:set', name, text);
    if (!res || res.ok !== true) {
      const err = new Error((res && res.error) || '数据保存失败');
      err.code = 'SD_STORAGE_WRITE_FAILED';
      throw err;
    }
    if (text == null) storageCache.delete(name); else storageCache.set(name, text);
    return name;
  },
  removeItem(key) {
    const name = String(key);
    const res = storageRequest('sd:storage:remove', name);
    if (!res || res.ok !== true) {
      const err = new Error((res && res.error) || '数据删除失败');
      err.code = 'SD_STORAGE_WRITE_FAILED';
      throw err;
    }
    storageCache.delete(name);
  },
  key(index) {
    const keys = Array.from(storageCache.keys());
    const i = Number(index);
    return (i >= 0 && i < keys.length) ? keys[i] : null;
  },
  get length() { return storageCache.size; },
  clear() {
    Array.from(storageCache.keys()).forEach(key => DNSStorage.removeItem(key));
  },
};

storageInit();

function formatImageUrl(absPath) {
  if (!absPath) return '';
  const s = String(absPath);
  if (s.startsWith('bundle:')) {
    return 'sdimg://bundle/?p=' + encodeURIComponent(s.slice(7));
  }
  return 'sdimg://local/?p=' + encodeURIComponent(s);
}

const RawBridge = {
  isDev,
  desktopAssetsUrl: initialStorageInfo.desktopAssetsUrl || '',
  storageInfo() { return initialStorageInfo; },
  storageGet(key) { return DNSStorage.getItem(key); },
  storageSet(key, value) { return DNSStorage.setItem(key, value); },
  storageRemove(key) { return DNSStorage.removeItem(key); },
  storageKey(index) { return DNSStorage.key(index); },
  storageLength() { return DNSStorage.length; },
  storageClear() { return DNSStorage.clear(); },

  onWindowActivity(handler) {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, active) => { try { handler(!!active); } catch (_) { /* ignore */ } };
    ipcRenderer.on('sd:windowActivity', listener);
    return () => { try { ipcRenderer.removeListener('sd:windowActivity', listener); } catch (_) { /* ignore */ } };
  },
  onClosePrompt(handler) {
    if (typeof handler !== 'function') return () => {};
    const listener = () => { try { handler(); } catch (_) { /* ignore */ } };
    ipcRenderer.on('sd:showClosePrompt', listener);
    return () => { try { ipcRenderer.removeListener('sd:showClosePrompt', listener); } catch (_) { /* ignore */ } };
  },
  respondClosePrompt(result) {
    try { ipcRenderer.send('sd:closePromptResult', result || {}); } catch (_) { /* ignore */ }
  },

  // 自绘窗控（Windows 隐藏原生标题栏后的圆形最小化/最大化/关闭按钮）
  winControls: {
    minimize() { return ipcRenderer.invoke('sd:win:minimize').catch(error => ({ ok: false, error: String(error?.message || error) })); },
    toggleMaximize() { return ipcRenderer.invoke('sd:win:maximize').catch(error => ({ ok: false, error: String(error?.message || error) })); },
    close() { return ipcRenderer.invoke('sd:win:close').catch(error => ({ ok: false, error: String(error?.message || error) })); },
    onState(handler) {
      if (typeof handler !== 'function') return () => {};
      const listener = (_e, state) => { try { handler(state || {}); } catch (_) { /* ignore */ } };
      ipcRenderer.on('sd:winState', listener);
      return () => { try { ipcRenderer.removeListener('sd:winState', listener); } catch (_) { /* ignore */ } };
    }
  },
  customWindowControls: typeof process !== 'undefined' && process.platform === 'win32',

  saveFile(fileName, mime, base64) {
    return ipcRenderer.invoke('sd:saveFile', { fileName, mime, base64 });
  },
  exportBackup(json, fileName) {
    return ipcRenderer.invoke('sd:exportBackup', { json, fileName });
  },
  pickBackup() {
    return ipcRenderer.invoke('sd:pickBackup').catch(error => ({ ok: false, error: String(error.message || error) }));
  },
  finishBackupImport(token, keep) {
    return ipcRenderer.invoke('sd:finishBackupImport', { token, keep }).catch(error => ({ ok: false, error: String(error.message || error) }));
  },
  pickDataFile() {
    return ipcRenderer.invoke('sd:pickDataFile').catch(error => ({ ok: false, error: String(error.message || error) }));
  },
  pickFile(accept) {
    return ipcRenderer.invoke('sd:pickFile', { accept: accept || '*/*' });
  },
  printPdf(jobName) {
    return ipcRenderer.invoke('sd:printPdf', { jobName });
  },
  shareFile(fileName, mime, base64) {
    return ipcRenderer.invoke('sd:shareFile', { fileName, mime, base64 });
  },
  getDefaultImageDir() {
    return ipcRenderer.invoke('sd:getDefaultImageDir')
      .catch(err => Promise.reject(err && err.message || err));
  },
  chooseImageDir() {
    return ipcRenderer.invoke('sd:chooseImageDir')
      .catch(err => Promise.reject(err && err.message || err));
  },
  openImageDir(dir) {
    return ipcRenderer.invoke('sd:openImageDir', dir);
  },
  pickProductImage(destDir) {
    return ipcRenderer.invoke('sd:pickProductImage', destDir)
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  imageUrl: formatImageUrl,
  getStorageInfo() {
    return ipcRenderer.invoke('sd:getStorageInfo')
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  openDataDir(which) {
    return ipcRenderer.invoke('sd:openDataDir', which)
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  backupNow() {
    return ipcRenderer.invoke('sd:backupNow')
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  getClosePrefs() {
    return ipcRenderer.invoke('sd:getClosePrefs')
      .catch(err => ({ ok: false, error: String(err && err.message || err), action: 'minimize', prompt: true }));
  },
  setClosePrefs(prefs) {
    return ipcRenderer.invoke('sd:setClosePrefs', prefs)
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  getCloseAction() {
    return ipcRenderer.invoke('sd:getCloseAction')
      .catch(err => ({ ok: false, error: String(err && err.message || err), action: '' }));
  },
  setCloseAction(action) {
    return ipcRenderer.invoke('sd:setCloseAction', action)
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  getAppVersion() {
    return ipcRenderer.invoke('sd:getAppVersion')
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  checkForUpdates() {
    return ipcRenderer.invoke('sd:checkForUpdates')
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  downloadUpdate() {
    return ipcRenderer.invoke('sd:downloadUpdate')
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  installUpdate() {
    return ipcRenderer.invoke('sd:installUpdate')
      .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  },
  onUpdateEvent(handler) {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => { try { handler(payload || {}); } catch (_) { /* ignore */ } };
    ipcRenderer.on('sd:update', listener);
    return () => { try { ipcRenderer.removeListener('sd:update', listener); } catch (_) { /* ignore */ } };
  },
};

if (isIsolated) {
  contextBridge.exposeInMainWorld('__DNSBridge', RawBridge);
} else if (typeof window !== 'undefined') {
  window.__dnsWindowActive = true;
  window.__DNS_DEV = isDev;
  RawBridge.onWindowActivity(active => {
    window.__dnsWindowActive = !!active;
    window.dispatchEvent(new Event('dns-window-activity'));
  });
  RawBridge.onClosePrompt(() => {
    window.dispatchEvent(new Event('dns-close-prompt'));
  });
  window.__dnsRespondClosePrompt = result => RawBridge.respondClosePrompt(result || {});
  window.__DNSStorageInfo = initialStorageInfo;
  window.__DNSStorage = DNSStorage;
  const notify = (msg, isErr) => {
    try { if (typeof window.toast === 'function') window.toast(msg, isErr); } catch (_) { /* ignore */ }
  };
  window.Android = {
    isDesktop: true,
    // Some Electron sandbox/dev combinations expose the legacy fallback object
    // instead of contextBridge; keep window controls available through it too.
    winControls: RawBridge.winControls,
    customWindowControls: RawBridge.customWindowControls,
    desktopAssetsUrl: RawBridge.desktopAssetsUrl,
    saveFile(fileName, mime, base64) {
      return RawBridge.saveFile(fileName, mime, base64)
        .then(res => { if (res && res.ok) notify('已保存到 ' + res.path); else if (res && res.error) notify('保存失败：' + res.error, true); return res; })
        .catch(err => { notify('保存失败：' + (err && err.message || err), true); return { ok: false, error: String(err && err.message || err) }; });
    },
    exportBackup(json, fileName) {
      return RawBridge.exportBackup(json, fileName)
        .then(res => { if (res?.ok) notify('已保存到 ' + res.path); return res; })
        .catch(error => ({ ok: false, error: String(error.message || error) }));
    },
    pickBackup: RawBridge.pickBackup,
    finishBackupImport: RawBridge.finishBackupImport,
    pickDataFile: RawBridge.pickDataFile,
    pickFile(callbackId, accept) {
      RawBridge.pickFile(accept)
        .then(res => {
          const cbs = window.__fileCallbacks || {};
          const cb = cbs[callbackId];
          try {
            if (res && res.ok) { if (cb) cb(null, res.text); }
            else if (res && res.canceled) { if (cb) cb('canceled', null); }
            else { if (cb) cb((res && res.error) || 'read_error', null); }
          } finally { if (cb) delete cbs[callbackId]; }
        })
        .catch(err => {
          const cbs = window.__fileCallbacks || {};
          const cb = cbs[callbackId];
          if (cb) { cb(String(err && err.message || err), null); delete cbs[callbackId]; }
        });
    },
    printPdf(jobName) {
      return RawBridge.printPdf(jobName)
        .then(res => { if (res && !res.ok && res.error && !/cancel/i.test(res.error)) notify('打印失败：' + res.error, true); return res; })
        .catch(err => { notify('打印失败：' + (err && err.message || err), true); return { ok: false, error: String(err && err.message || err) }; });
    },
    shareFile(fileName, mime, base64) {
      return RawBridge.shareFile(fileName, mime, base64)
        .then(res => { if (res && res.ok) notify('已保存到 ' + res.path); else if (res && res.error) notify('分享失败：' + res.error, true); return res; })
        .catch(err => { notify('分享失败：' + (err && err.message || err), true); return { ok: false, error: String(err && err.message || err) }; });
    },
    tapFeedback() {},
    getDefaultImageDir: RawBridge.getDefaultImageDir,
    chooseImageDir: RawBridge.chooseImageDir,
    openImageDir(dir) {
      return RawBridge.openImageDir(dir)
        .then(res => { if (res && res.ok === false && res.error) notify('打开文件夹失败：' + res.error, true); return res; })
        .catch(err => { notify('打开文件夹失败：' + (err && err.message || err), true); return { ok: false }; });
    },
    pickProductImage: RawBridge.pickProductImage,
    imageUrl: RawBridge.imageUrl,
    exitApp() { window.close(); },
    getStorageInfo: RawBridge.getStorageInfo,
    openDataDir: RawBridge.openDataDir,
    backupNow: RawBridge.backupNow,
    getClosePrefs: RawBridge.getClosePrefs,
    setClosePrefs: RawBridge.setClosePrefs,
    getCloseAction: RawBridge.getCloseAction,
    setCloseAction: RawBridge.setCloseAction,
    getAppVersion: RawBridge.getAppVersion,
    checkForUpdates: RawBridge.checkForUpdates,
    downloadUpdate: RawBridge.downloadUpdate,
    installUpdate: RawBridge.installUpdate,
    onUpdateEvent: RawBridge.onUpdateEvent,
  };
}
