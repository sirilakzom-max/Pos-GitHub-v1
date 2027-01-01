// SMART-POS v1.0.0 — รับผลยืนยันการขายจาก Supabase กลับเข้าเครื่อง
// Pure mapping + atomic persistence adapter; ไม่เรียก RPC และไม่แก้ state โดยตรง

const text = value => String(value ?? '').trim();
const roundStock = value => Math.round((Number(value) + Number.EPSILON) * 1_000_000) / 1_000_000;

function fractionRatio(product, fractionId) {
  if (!fractionId) return 1;
  const fractions = product?.fractions || product?.product_fractions || [];
  const fraction = fractions.find(row => row.id === fractionId);
  const ratio = Number(fraction?.quantity_ratio ?? fraction?.ratio);
  if (!fraction || !Number.isFinite(ratio) || ratio <= 0) {
    throw new Error(`ไม่พบอัตราหน่วยย่อย: ${fractionId}`);
  }
  return ratio;
}

/**
 * สร้าง snapshot หลัง RPC ยืนยันสำเร็จ โดยอ้างอิง bill_items.index จาก RPC
 * products ต้องเป็น snapshot ก่อนขาย เพื่อหักสต็อกในเครื่องเพียงครั้งเดียว
 */
export function buildDirectSaleReconciliation({ saleRequest, rpcResult, products = [], createdAt }) {
  if (saleRequest?.rpc !== 'create_sale' || !saleRequest.args) throw new Error('คำขอขายไม่ถูกต้อง');
  const billId = text(rpcResult?.bill_id);
  if (!billId) throw new Error('ผล RPC ไม่มี bill_id');
  const requestedItems = saleRequest.args.p_items;
  const returnedItems = rpcResult.bill_items;
  if (!Array.isArray(requestedItems) || !requestedItems.length || !Array.isArray(returnedItems)) {
    throw new Error('ผล RPC ไม่มีรายการใบเสร็จที่ครบถ้วน');
  }

  const serverIds = new Map();
  for (const row of returnedItems) {
    const index = Number(row?.index);
    if (!Number.isInteger(index) || index < 0 || index >= requestedItems.length || !text(row?.id) || serverIds.has(index)) {
      throw new Error('รายการรหัสใบเสร็จจาก RPC ไม่ถูกต้อง');
    }
    serverIds.set(index, text(row.id));
  }
  if (serverIds.size !== requestedItems.length) throw new Error('จำนวนรายการจาก RPC ไม่ตรงกับตะกร้า');

  const productMap = new Map(products.map(product => [product.id, structuredClone(product)]));
  const requiredByProduct = new Map();
  const items = requestedItems.map((line, index) => {
    const product = productMap.get(line.product_id);
    if (!product) throw new Error(`ไม่พบสินค้าในเครื่อง: ${line.product_id}`);
    const quantity = Number(line.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('จำนวนขายในผลยืนยันไม่ถูกต้อง');
    const ratio = fractionRatio(product, line.fraction_id);
    requiredByProduct.set(product.id, (requiredByProduct.get(product.id) || 0) + quantity / ratio);
    return {
      productId: line.product_id,
      fractionId: line.fraction_id || null,
      itemName: line.item_name,
      quantity,
      unitPrice: Number(line.unit_price),
      serverItemId: serverIds.get(index),
      returnedQuantity: 0
    };
  });

  for (const [productId, required] of requiredByProduct) {
    const product = productMap.get(productId);
    const stock = Number(product.stock ?? product.stock_quantity);
    if (!Number.isFinite(stock)) throw new Error(`สต็อกสินค้าไม่ถูกต้อง: ${product.name || productId}`);
    const nextStock = roundStock(stock - required);
    if ('stock_quantity' in product) product.stock_quantity = nextStock;
    else product.stock = nextStock;
    product.dirty = false;
    product.serverSynced = true;
  }

  const bill = {
    id: billId,
    billNumber: saleRequest.args.p_bill_number,
    customerId: saleRequest.args.p_customer_id || null,
    userId: saleRequest.args.p_user_id,
    method: saleRequest.args.p_payment_method,
    subtotal: saleRequest.totals.subtotal,
    discountAmount: saleRequest.totals.discount,
    total: saleRequest.totals.total,
    items,
    createdAt: createdAt || saleRequest.args.p_sold_at,
    syncStatus: 'synced'
  };
  return { bill, products: [...requiredByProduct.keys()].map(id => productMap.get(id)) };
}

/**
 * บันทึกผลยืนยันลง IndexedDB ผ่าน callback ที่ผู้เรียกต้องทำเป็น transaction เดียว
 * จะเรียก applyToMemory เฉพาะเมื่อ persistAtomically สำเร็จเท่านั้น
 */
export async function persistDirectSaleReconciliation(snapshot, { persistAtomically, applyToMemory } = {}) {
  if (!snapshot?.bill?.id || !Array.isArray(snapshot.products)) throw new Error('ข้อมูลกู้คืนการขายไม่ถูกต้อง');
  if (typeof persistAtomically !== 'function') throw new Error('ต้องระบุ atomic persistence adapter');
  await persistAtomically({ bill: snapshot.bill, products: snapshot.products });
  if (typeof applyToMemory === 'function') applyToMemory(snapshot);
  return snapshot;
}
