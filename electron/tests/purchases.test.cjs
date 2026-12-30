'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function setup(initial = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {fail:false,getItem:key=>values.get(key) ?? null,removeItem:key=>values.delete(key),setItem(key,value){if(this.fail)throw new Error('write failed');values.set(key,String(value));}};
  const context = vm.createContext({localStorage:storage,TextDecoder,TextEncoder,Intl,window:{addEventListener(){}},document:{addEventListener(){}},requestAnimationFrame(){}});
  for(const file of ['util.js','store.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../webapp/js',file),'utf8'),context);
  return {store:vm.runInContext('Store',context),storage,values};
}
const purchase = (changes={}) => ({no:'JH-20261228-001',date:'2026-12-28',supplier:null,items:[{name:'商品',qty:2,price:1.25,amount:2.5,productionDate:'2026-12-01',expiryDate:'2027-12-01'}],total:2.5,...changes});
test('purchase CRUD and portable backup preserve supplier snapshots and dates',()=>{
  const {store}=setup();
  const supplier=store.upsertSupplier({name:'供应商',contact:'张先生',phone:'00123'});
  const p=store.addPurchase(purchase({supplier:{...supplier}}));
  assert.equal(store.listPurchases({supplierId:supplier.id}).length,1);
  store.deleteSupplier(supplier.id);
  assert.equal(store.getPurchase(p.id).supplier.name,'供应商');
  const other=setup().store;other.importJSON(store.exportJSON());
  assert.equal(other.getPurchase(p.id).items[0].expiryDate,'2027-12-01');
  assert.equal(other.purchasesSheet().rows[0][11],2.5);
  other.updatePurchase(p.id,{note:'更新'});assert.equal(other.getPurchase(p.id).note,'更新');
  other.deletePurchase(p.id);assert.equal(other.listPurchases().length,0);
});
test('purchase numbers are independent and preview does not consume sequence',()=>{
  const {store}=setup();
  assert.equal(store.peekPurchaseNo('2026-12-28'),'JH-20261228-001');
  assert.equal(store.peekPurchaseNo('2026-12-28'),'JH-20261228-001');
  store.addPurchase(purchase());
  assert.equal(store.nextPurchaseNo('2026-12-28'),'JH-20261228-002');
  assert.match(store.peekOrderNo('2026-12-28'),/-001$/);
});
test('invalid purchase amounts, dates and duplicate numbers cannot change data',()=>{
  const {store}=setup();store.addPurchase(purchase());
  const before=store.exportJSON();
  assert.throws(()=>store.addPurchase(purchase()),/已存在/);
  assert.throws(()=>store.addPurchase(purchase({no:'bad',total:3})),/金额/);
  assert.throws(()=>store.addPurchase(purchase({no:'bad',date:'2026-02-30'})),/记录/);
  assert.throws(()=>store.addPurchase(purchase({no:'bad',items:[{name:'商品',qty:2,price:1.25,amount:2.5,productionDate:'2026-12-28',expiryDate:'2026-12-01'}]})),/保质期/);
  assert.deepEqual(JSON.parse(store.exportJSON()).data,JSON.parse(before).data);
});
test('purchase transaction write failure rolls back number and records',()=>{
  const {store,storage}=setup();storage.fail=true;
  assert.throws(()=>store.transaction(()=>store.addPurchase(purchase({no:store.nextPurchaseNo('2026-12-28')}))));
  storage.fail=false;
  assert.equal(store.listPurchases().length,0);
  assert.equal(store.peekPurchaseNo('2026-12-28'),'JH-20261228-001');
});
test('stock posting, append-only reversal, negative-stock protection and backup round trip',()=>{
  const {store}=setup();
  const product=store.upsertProduct({name:'库存商品',unit:'件',price:10,cost:5});
  const item={pid:product.id,name:product.name,unit:'件',qty:3,price:5,amount:15};
  const p=store.addPurchase(purchase({items:[item],total:15}));
  assert.equal(store.stockOnHand(product.id),0);
  store.confirmStock('purchase',p.id,'in');
  assert.equal(store.stockOnHand(product.id),3);
  assert.throws(()=>store.confirmStock('purchase',p.id,'in'),/已确认入库/);
  const o=store.addOrder({no:'XS-20261228-001',date:'2026-12-28',customer:null,items:[item],total:15});
  store.confirmStock('order',o.id,'out');
  assert.equal(store.stockOnHand(product.id),0);
  assert.throws(()=>store.adjustStock(product.id,-1,'盘亏'),/不能低于零/);
  const incoming=store.listStockMoves({sourceType:'purchase'})[0];
  assert.throws(()=>store.reverseStockMove(incoming.id),/库存不足/);
  store.reverseStockMove(store.listStockMoves({sourceType:'order'})[0].id);
  assert.equal(store.stockOnHand(product.id),3);
  store.reverseStockMove(incoming.id);
  assert.equal(store.stockOnHand(product.id),0);
  assert.throws(()=>store.reverseStockMove(incoming.id),/已冲销/);
  const restored=setup().store;restored.importJSON(store.exportJSON());
  assert.equal(restored.stockOnHand(product.id),store.stockOnHand(product.id));
});
