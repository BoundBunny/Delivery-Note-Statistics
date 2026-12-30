'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDataStore, BACKUP_LATEST } = require('../lib/data-store');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dns-recovery-'));
  const dataDir = path.join(root, 'data'), backupDir = path.join(root, 'backup');
  fs.mkdirSync(backupDir);
  const store = createDataStore({ dataDir, backupDir });
  t.after(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { store, backupDir, dataDir, latest: path.join(backupDir, BACKUP_LATEST) };
}

const orders = '[{"id":"saved"}]';
test('整库恢复时损坏镜像不能覆盖有效的最新快照', t => {
  const { store, backupDir, latest } = fixture(t);
  fs.writeFileSync(path.join(backupDir, 'sd_v1_orders.json'), '{broken');
  fs.writeFileSync(latest, JSON.stringify({ data: { sd_v1_orders: orders } }));
  store.load();
  assert.equal(store.get('sd_v1_orders'), orders);
  assert.equal(JSON.parse(fs.readFileSync(latest)).data.sd_v1_orders, orders);
});

test('仅剩历史快照时按新旧顺序恢复，每份快照只读一次', t => {
  const { store, backupDir } = fixture(t);
  const earlier = path.join(backupDir, 'data-20250101-000000.json');
  const later = path.join(backupDir, 'data-20250102-000000.json');
  fs.writeFileSync(earlier, JSON.stringify({ data: { sd_v1_orders: '[]', sd_v1_customers: '[]' } }));
  fs.writeFileSync(later, JSON.stringify({ data: { sd_v1_orders: orders } }));
  const reads = t.mock.method(fs, 'readFileSync');
  assert.equal(store.load().restored, true);
  assert.equal(store.get('sd_v1_orders'), orders);
  assert.equal(store.get('sd_v1_customers'), '[]');
  for (const file of [earlier, later]) {
    assert.equal(reads.mock.calls.filter(c => c.arguments[0] === file).length, 1);
  }
});

test('旧数据迁移后立即生成有效备份，损坏的核心键保留原文但不进入备份', t => {
  const { store, latest } = fixture(t);
  store.load();
  store.migrateLegacy({ sd_v1_orders: orders, sd_v1_products: '{bad' });
  const { data } = JSON.parse(fs.readFileSync(latest));
  assert.equal(data.sd_v1_orders, orders);
  assert.equal(data.sd_v1_products, undefined);
  assert.equal(store.get('sd_v1_products'), '{bad');
});

test('改名失败时保留最后成功写入的主文件和备份', t => {
  const { store, dataDir, latest } = fixture(t);
  store.load();
  store.set('sd_v1_orders', orders);
  store.flushBackup();
  const target = path.join(dataDir, 'sd_v1_orders.json');
  const rename = fs.renameSync;
  let blocked = target;
  const mock = t.mock.method(fs, 'renameSync', (src, dst) => {
    if (dst === blocked) throw new Error('locked');
    return rename(src, dst);
  });
  assert.throws(() => store.set('sd_v1_orders', '[]'), /locked/);
  assert.equal(fs.readFileSync(target, 'utf8'), orders);
  assert.equal(store.get('sd_v1_orders'), orders);
  blocked = latest;
  store.set('sd_v1_orders', '[]');
  assert.equal(store.flushBackup(), false);
  assert.equal(JSON.parse(fs.readFileSync(latest)).data.sd_v1_orders, orders);
  mock.mock.restore();
  assert.equal(store.flushBackup(), true);
});
