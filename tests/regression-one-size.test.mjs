import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseProductCsv } from '../src/features/product-import.js';
import { buildAutomaticSaleGroups } from '../src/features/auto-sale-groups.js';
import { variantLabel } from '../src/features/product-names.js';

let n = 0;
const parse = (csv, existing = []) => parseProductCsv(`ชื่อสินค้า,รหัสสินค้า,ขนาด,ราคาขาย\n${csv}`, existing, () => `id${++n}`, v => v).products;

test('every source file parses', () => {
  const root = fileURLToPath(new URL('../src', import.meta.url));
  for (const file of readdirSync(root, { recursive:true }).filter(f => f.endsWith('.js'))) {
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: readFileSync(`${root}/${file}`) });
  }
});
test('sizes with their own codes keep those codes', () => {
  assert.deepEqual(parse('แปรง,P1,2 นิ้ว,10\nแปรง,P2,4 นิ้ว,20').map(p => [p.name, p.code]), [['แปรง 2 นิ้ว','P1'], ['แปรง 4 นิ้ว','P2']]);
});
test('reordered re-import of a shared code does not throw', () => {
  const first = parse('แปรง,P1,2 นิ้ว,10\nแปรง,P1,4 นิ้ว,20');
  assert.doesNotThrow(() => parse('แปรง,P1,4 นิ้ว,20\nแปรง,P1,2 นิ้ว,10', first));
});
test('all duplicate rows are reported together', () => {
  assert.throws(() => parse('ก,1,,10\nก,2,,10\nข,3,,10\nข,4,,10'), /2 แถว.*แถว 3.*แถว 5/);
});
test('manual groups appear on the sale page', () => {
  const entries = ['แดง','ฟ้า'].map((c, i) => ({ product:{ id:`p${i}`, code:'', name:`สี ${c}` }, variant:{ id:`v${i}`, name:'ปกติ' } }));
  assert.equal(buildAutomaticSaleGroups(entries, [{ id:'g', name:'สี', productIds:['p0','p1'] }])[0].id, 'g');
});
test('size already in the name is not repeated', () => {
  assert.equal(variantLabel('แปรง 2 นิ้ว', '2 นิ้ว'), '');
  assert.equal(variantLabel('ท่อ 12 นิ้ว', '2 นิ้ว'), '2 นิ้ว');
});
