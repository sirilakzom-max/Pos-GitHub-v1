import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProductWritePayload, buildFractionWriteRows, buildDirectCartLine, validateProductIdentityUniqueness } from '../src/data/product-direct-operations.js';

test('builds a sellable product row with product-owned stock and price', () => {
  const out = buildProductWritePayload({name:'สีขาว 1 ลิตร',code:'P1',barcode:'111',price:120,costPrice:80,stock:5,categoryIds:['c1','c1']});
  assert.equal(out.product.price,120); assert.equal(out.product.stock_quantity,5);
  assert.deepEqual(out.categoryIds,['c1']); assert.equal('variant_id' in out.product,false);
});

test('group rows cannot carry sale stock or fractions', () => {
  const out = buildProductWritePayload({name:'สีกลุ่ม',isGroup:true,price:99,stock:10,fractions:[{name:'ครึ่ง',ratio:.5,price:50}]});
  assert.equal(out.product.price,0); assert.equal(out.product.stock_quantity,0); assert.deepEqual(out.fractions,[]);
});

test('fractions are saved against product_id', () => {
  const rows = buildFractionWriteRows('p1',[{name:'ครึ่ง',ratio:.5,price:60}]);
  assert.equal(rows[0].product_id,'p1'); assert.equal(rows[0].quantity_ratio,.5);
  assert.equal('variant_id' in rows[0],false);
});

test('rejects invalid fraction ratio and duplicate fraction names', () => {
  assert.throws(()=>buildProductWritePayload({name:'สินค้า',fractions:[{name:'ครึ่ง',ratio:0,price:1}]}),/อัตราส่วน/);
  assert.throws(()=>buildProductWritePayload({name:'สินค้า',fractions:[{name:'ครึ่ง',ratio:.5,price:1},{name:'ครึ่ง',ratio:.25,price:2}]}),/ชื่อหน่วยย่อยซ้ำ/);
});

test('cart payload uses product_id and fraction_id only', () => {
  const product={id:'p1',name:'สินค้า',price:100,costPrice:50,stock:5,parentProductId:null,isGroup:false,fractions:[{id:'f1',name:'ครึ่ง',ratio:.5,price:60}]};
  const line=buildDirectCartLine(product,2,'f1');
  assert.deepEqual(line,{product_id:'p1',fraction_id:'f1',quantity:2,unit_price:60,item_name:'สินค้า (ครึ่ง)'});
});

test('rejects duplicate product code or barcode', () => {
  assert.throws(()=>validateProductIdentityUniqueness({code:'A'},[{id:'old',code:'a'}]),/รหัสสินค้าซ้ำ/);
  assert.throws(()=>validateProductIdentityUniqueness({barcode:'123'},[{id:'old',barcode:'123'}]),/บาร์โค้ดซ้ำ/);
});

test('converts fraction quantities to base stock before checking availability', async () => {
  const { validateDirectCartStock } = await import('../src/data/product-direct-operations.js');
  const product={id:'p1',name:'สินค้า',stock:5,active:true,fractions:[{id:'f1',ratio:0.5}]};
  const required=validateDirectCartStock([{product_id:'p1',fraction_id:'f1',quantity:2}], [product]);
  assert.deepEqual(required,[{product_id:'p1',base_quantity:4}]);
  assert.throws(()=>validateDirectCartStock([{product_id:'p1',fraction_id:'f1',quantity:3}], [product]),/สต็อกไม่เพียงพอ/);
});

test('aggregates repeated cart lines for the same product', async () => {
  const { validateDirectCartStock } = await import('../src/data/product-direct-operations.js');
  const product={id:'p1',name:'สินค้า',stock:4,active:true,fractions:[]};
  assert.throws(()=>validateDirectCartStock([
    {product_id:'p1',quantity:2},{product_id:'p1',quantity:3}
  ],[product]),/สต็อกไม่เพียงพอ/);
});


test('accepts raw Supabase product and fraction column names during stock validation', async () => {
  const { validateDirectCartStock } = await import('../src/data/product-direct-operations.js');
  const product = {
    id: 'db-p1', name: 'สินค้า DB', is_active: true, is_group: false,
    stock_quantity: 6,
    product_fractions: [{ id: 'db-f1', quantity_ratio: 0.5 }]
  };
  const required = validateDirectCartStock([
    { product_id: 'db-p1', fraction_id: 'db-f1', quantity: 2 }
  ], [product]);
  assert.deepEqual(required, [{ product_id: 'db-p1', base_quantity: 4 }]);
});

test('rejects inactive Supabase products and honors allow-negative-stock setting', async () => {
  const { validateDirectCartStock } = await import('../src/data/product-direct-operations.js');
  assert.throws(() => validateDirectCartStock(
    [{ product_id: 'p1', quantity: 1 }],
    [{ id: 'p1', name: 'موقوف', is_active: false, stock_quantity: 10 }]
  ), /ไม่พบสินค้าพร้อมขาย/);
  assert.deepEqual(validateDirectCartStock(
    [{ product_id: 'p2', quantity: 20 }],
    [{ id: 'p2', name: 'สินค้า', is_active: true, stock_quantity: 1 }],
    { preventNegativeStock: false }
  ), [{ product_id: 'p2', base_quantity: 20 }]);
});
