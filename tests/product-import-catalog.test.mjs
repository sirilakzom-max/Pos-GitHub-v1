import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProductCsv } from '../src/features/product-import.js';

test('ready-to-import catalog has unique SKUs and internal EAN-13 barcodes', () => {
  const csv = readFileSync(new URL('../hardware_autosku_products_ready.csv', import.meta.url), 'utf8');
  const result = parseProductCsv(csv, [], () => 'test-id', value => Math.round(value * 100) / 100);
  const products = result.products;
  const variants = products.flatMap(product => product.variants.map(variant => ({ product, variant })));
  assert.equal(products.length, 2117);
  assert.equal(variants.length, 2117);
  assert.equal(new Set(products.map(product => product.code)).size, 2117);
  assert.equal(new Set(variants.map(item => item.variant.barcode)).size, 2117);
  assert.ok(variants.every(item => /^29\d{11}$/.test(item.variant.barcode)));
  assert.ok(products.some(product => product.name === 'แปรงทาวานิช 4cm'));
  assert.ok(variants.some(item => item.variant.name === '4cm'));
  assert.equal(result.zeroPriceCount, 7);
});
