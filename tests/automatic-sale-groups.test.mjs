import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAutomaticSaleGroups } from '../src/features/auto-sale-groups.js';

test('automatic sales cards group consecutive SKUs and sort sizes without merging stock records', () => {
  const products = [
    { id:'a', code:'PVC-PIP-0001', name:'ท่อ PVC' },
    { id:'b', code:'PVC-PIP-0002', name:'ท่อ PVC 3/4 นิ้ว' },
    { id:'c', code:'PVC-PIP-0003', name:'ท่อ PVC 1 นิ้ว' },
  ];
  const entries = products.map((product,index) => ({
    product, variant:{ id:`v${index}`, name:'ปกติ', price:10+index, stock:20-index }
  }));
  const groups = buildAutomaticSaleGroups(entries);
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].entries.map(entry=>entry.product.id),['a','b','c']);
  assert.equal(new Set(groups[0].entries.map(entry=>entry.product.id)).size,3);
  assert.equal(groups[0].entries.reduce((sum,entry)=>sum+entry.variant.stock,0),57);
});

test('automatic sales cards do not group non-consecutive SKU codes', () => {
  const entries = [
    { product:{id:'a',code:'PVC-PIP-0001',name:'ท่อ PVC'}, variant:{name:'ปกติ'} },
    { product:{id:'b',code:'PVC-PIP-0003',name:'ท่อ PVC 1 นิ้ว'}, variant:{name:'ปกติ'} },
  ];
  assert.equal(buildAutomaticSaleGroups(entries).length,0);
});
