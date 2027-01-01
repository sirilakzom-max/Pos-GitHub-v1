import test from 'node:test';
import assert from 'node:assert/strict';
import { pullDirectProductCatalog } from '../src/data/product-direct-repository.js';

const product = { id:'p1', sku:'A1', barcode:'123', name:'สินค้า', price:20, cost_price:10, stock_quantity:9, stock_seeded:true, min_stock_alert:2, is_active:true };

function mockClient(tables, pageSizeExpected = 2) {
  const calls = [];
  return {
    calls,
    from(table) {
      calls.push(table);
      let offset = 0;
      return {
        select() { return this; },
        order() { return this; },
        range(from, to) {
          offset = from;
          assert.equal(to - from + 1, pageSizeExpected);
          return Promise.resolve({ data: (tables[table] || []).slice(offset, to + 1), error: null });
        }
      };
    }
  };
}

test('pulls direct products, category links and product fractions only', async () => {
  const client = mockClient({
    products:[product],
    product_categories:[{product_id:'p1',category_id:'c1'}],
    product_fractions:[{id:'f1',product_id:'p1',fraction_name:'ครึ่ง',quantity_ratio:0.5,price:10}]
  });
  const result = await pullDirectProductCatalog(client, { pageSize:2 });
  assert.deepEqual(client.calls.sort(), ['product_categories','product_fractions','products']);
  assert.equal(result.catalog[0].id, 'p1');
  assert.deepEqual(result.catalog[0].categoryIds, ['c1']);
  assert.equal(result.catalog[0].fractions[0].id, 'f1');
});

test('does not overwrite local stock while a sale is pending', async () => {
  const client = mockClient({ products:[product], product_categories:[], product_fractions:[] });
  const result = await pullDirectProductCatalog(client, {
    pageSize:2,
    locals:[{id:'p1',stock:7,dirty:false}],
    queue:[{type:'sale',args:{p_items:[{product_id:'p1'}]}}]
  });
  assert.equal(result.catalog[0].stock, 7);
  assert.deepEqual(result.pendingProductIds, ['p1']);
});

test('rejects legacy fraction rows and preserves the caller from partial catalog results', async () => {
  const client = mockClient({ products:[product], product_categories:[], product_fractions:[{id:'f1',variant_id:'v1'}] });
  await assert.rejects(() => pullDirectProductCatalog(client, { pageSize:2 }), /product_id/);
});

test('propagates table errors instead of returning an empty catalog', async () => {
  const client = { from(table) { return { select() { return this; }, order() { return this; }, range() { return Promise.resolve({data:null,error:{message:'permission denied'}}); } }; } };
  await assert.rejects(() => pullDirectProductCatalog(client, { pageSize:2 }), /permission denied/);
});
