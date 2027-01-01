import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectSaleRequest } from '../src/data/product-direct-sale.js';
import { buildDirectSaleReconciliation, persistDirectSaleReconciliation } from '../src/data/product-direct-sale-reconcile.js';

const products = [{ id:'p1', name:'สินค้า', stock_quantity:10, product_fractions:[{id:'f1', quantity_ratio:0.5}] }];
const request = buildDirectSaleRequest({
  cartLines:[
    {product_id:'p1', fraction_id:'f1', quantity:2, unit_price:20, item_name:'ครึ่งหน่วย'},
    {product_id:'p1', fraction_id:null, quantity:1, unit_price:50, item_name:'เต็มหน่วย'}
  ], products, billNumber:'B-100', userId:'u1', paymentMethod:'CASH'
});
const rpcResult = { bill_id:'bill-1', bill_items:[{index:0,id:'item-1'},{index:1,id:'item-2'}] };

test('maps confirmed server item ids to local receipt lines by index', () => {
  const result = buildDirectSaleReconciliation({saleRequest:request, rpcResult, products});
  assert.equal(result.bill.id, 'bill-1');
  assert.deepEqual(result.bill.items.map(x => x.serverItemId), ['item-1','item-2']);
  assert.equal(result.bill.syncStatus, 'synced');
});

test('subtracts combined base-unit stock once for fractions and full units', () => {
  const result = buildDirectSaleReconciliation({saleRequest:request, rpcResult, products});
  assert.equal(result.products[0].stock_quantity, 5);
  assert.equal(products[0].stock_quantity, 10, 'input snapshot must remain unchanged');
});

test('rejects missing or duplicate server line ids', () => {
  assert.throws(() => buildDirectSaleReconciliation({saleRequest:request, rpcResult:{...rpcResult,bill_items:[{index:0,id:'x'}]}, products}), /จำนวนรายการ/);
  assert.throws(() => buildDirectSaleReconciliation({saleRequest:request, rpcResult:{...rpcResult,bill_items:[{index:0,id:'x'},{index:0,id:'y'}]}, products}), /ไม่ถูกต้อง/);
});

test('rejects fraction not belonging to the product', () => {
  const bad = {...request, args:{...request.args,p_items:[{...request.args.p_items[0],fraction_id:'missing'},request.args.p_items[1]]}};
  assert.throws(() => buildDirectSaleReconciliation({saleRequest:bad,rpcResult,products}), /ไม่พบอัตราหน่วยย่อย/);
});

test('persists atomically before applying in-memory state', async () => {
  const snapshot = buildDirectSaleReconciliation({saleRequest:request,rpcResult,products});
  const order = [];
  await persistDirectSaleReconciliation(snapshot, {
    persistAtomically: async value => { order.push('persist'); assert.equal(value.bill.id,'bill-1'); },
    applyToMemory: () => order.push('memory')
  });
  assert.deepEqual(order, ['persist','memory']);
});

test('does not apply in-memory state if atomic persistence fails', async () => {
  const snapshot = buildDirectSaleReconciliation({saleRequest:request,rpcResult,products});
  let applied = false;
  await assert.rejects(() => persistDirectSaleReconciliation(snapshot, {
    persistAtomically: async () => { throw new Error('disk full'); },
    applyToMemory: () => { applied = true; }
  }), /disk full/);
  assert.equal(applied, false);
});
