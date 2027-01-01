import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectSaleRequest, commitDirectSale } from '../src/data/product-direct-sale.js';

const products = [
  { id:'p1', name:'สินค้า', is_active:true, stock_quantity:10,
    product_fractions:[{ id:'f1', quantity_ratio:0.5 }] }
];
const base = {
  cartLines:[
    { product_id:'p1', fraction_id:'f1', quantity:2, unit_price:30, item_name:'สินค้า (ครึ่ง)' },
    { product_id:'p1', fraction_id:null, quantity:1, unit_price:100, item_name:'สินค้า' }
  ],
  products, billNumber:'B001', userId:'u1', paymentMethod:'CASH'
};

test('creates RPC payload with exact create_sale argument names and calculated total', () => {
  const sale = buildDirectSaleRequest({ ...base, discountAmount:10 });
  assert.equal(sale.rpc, 'create_sale');
  assert.equal(sale.totals.subtotal, 160);
  assert.equal(sale.totals.total, 150);
  assert.equal(sale.args.p_expected_total, 150);
  assert.equal(sale.args.p_items[0].product_id, 'p1');
  assert.equal(sale.args.p_items[0].fraction_id, 'f1');
  assert.equal('variant_id' in sale.args.p_items[0], false);
});

test('rejects credit sale without customer and discount above subtotal', () => {
  assert.throws(() => buildDirectSaleRequest({ ...base, paymentMethod:'CREDIT' }), /ระบุลูกค้า/);
  assert.throws(() => buildDirectSaleRequest({ ...base, discountAmount:161 }), /ส่วนลด/);
});

test('rejects insufficient stock before producing a sale request', () => {
  const lowStock = [{ ...products[0], stock_quantity:1 }];
  assert.throws(() => buildDirectSaleRequest({ ...base, products:lowStock }), /สต็อกไม่เพียงพอ/);
});

test('does not report success or mutate state when RPC fails', async () => {
  const calls = [];
  const client = { rpc: async (name, args) => { calls.push({name,args}); return { data:null, error:{message:'denied'} }; } };
  const request = buildDirectSaleRequest(base);
  await assert.rejects(() => commitDirectSale(client, request), /denied/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'create_sale');
});

test('requires bill id from RPC before confirming commit', async () => {
  const client = { rpc: async () => ({ data:{ ok:true }, error:null }) };
  await assert.rejects(() => commitDirectSale(client, buildDirectSaleRequest(base)), /bill_id/);
});

test('returns confirmed RPC result when bill id exists', async () => {
  const expected = { bill_id:'bill-1', bill_items:[] };
  const client = { rpc: async (name) => ({ data:expected, error:null }) };
  assert.deepEqual(await commitDirectSale(client, buildDirectSaleRequest(base)), expected);
});
