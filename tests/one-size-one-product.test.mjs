import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProductCsv } from '../src/features/product-import.js';

test('each size becomes its own product, and re-import does not clash', () => {
  const csv = 'ชื่อสินค้า,รหัสสินค้า,ขนาด,ราคาขาย\nแปรง,P1,2 นิ้ว,10\nแปรง,P1,4 นิ้ว,20\nค้อน,H1,,90';
  let id = 0;
  const parse = existing => parseProductCsv(csv, existing, () => `id${++id}`, v => v);
  const { products } = parse([]);
  assert.deepEqual(products.map(p => [p.name, p.code, p.variants.length, p.groupName]),
    [['แปรง 2 นิ้ว', 'P1-1', 1, 'แปรง'], ['แปรง 4 นิ้ว', 'P1-2', 1, 'แปรง'], ['ค้อน', 'H1', 1, undefined]]);
  assert.doesNotThrow(() => parse(products));
});
