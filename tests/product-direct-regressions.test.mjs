import test from 'node:test';
import assert from 'node:assert/strict';
import { directSaleItem } from '../src/data/product-direct.js';
import { validateDirectCartStock } from '../src/data/product-direct-operations.js';
import { buildDirectCatalog } from '../src/data/product-direct-sync.js';

const row = (id, extra = {}) => ({ id, name:id, price:7, cost_price:5, stock_quantity:3, ...extra });

test('child sells, parent group does not', () => {
  const catalog = buildDirectCatalog([row('g'), row('c', { parent_product_id:'g' })]);
  const [group, child] = catalog;
  assert.equal(directSaleItem(child, 1).product_id, 'c');
  assert.throws(() => directSaleItem(group, 1));
  assert.throws(() => validateDirectCartStock([{ product_id:'g', quantity:1 }], catalog));
});

test('negative stock does not break catalog loading', () => {
  assert.equal(buildDirectCatalog([row('n', { stock_quantity:-2 })])[0].stock, -2);
});

test('product with negative stock can still be edited', async () => {
  const { buildProductWritePayload } = await import('../src/data/product-direct-operations.js');
  assert.equal(buildProductWritePayload({ name:'x', stock:-2 }).product.stock_quantity, -2);
});
