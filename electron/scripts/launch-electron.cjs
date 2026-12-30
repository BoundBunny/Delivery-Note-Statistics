'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const electron = require('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (process.argv.includes('--dev')) {
  const log = path.join(__dirname, '..', 'dev-startup.log');
  env.DNS_DEV_LOG_FILE = log;
  try { fs.writeFileSync(log, `送货宝开发启动 ${new Date().toISOString()}\r\n`, 'utf8'); }
  catch (error) { console.error('无法创建开发日志:', error.message); }
}
const child = spawn(electron, process.argv.slice(2), { cwd: path.resolve(__dirname, '..'), env, stdio: 'inherit', windowsHide: false });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
child.on('error', error => { console.error(error); process.exit(1); });
