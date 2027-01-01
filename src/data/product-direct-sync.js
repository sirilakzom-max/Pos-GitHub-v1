// SMART-POS v1.0.0 — ตัวช่วยซิงก์สินค้าโดยใช้ product_id โดยตรง
// เป็น pure functions เพื่อให้ repository ใช้ได้โดยไม่แก้ state ระหว่างคำนวณ
import { mapDirectProduct, validateDirectProduct } from './product-direct.js';

export function directPendingProducts(queue = []) {
  const stock = new Set();
  const cost = new Set();
  const deleted = new Set();
  for (const op of queue) {
    const args = op?.args || {};
    if (op?.type === 'delete-entity' && args.p_kind === 'product') deleted.add(args.p_id);
    if (op?.type === 'sale' || op?.type === 'return' || op?.type === 'receive-goods') {
      for (const item of args.p_items || []) if (item.product_id) {
        stock.add(item.product_id);
        if (op.type === 'receive-goods') cost.add(item.product_id);
      }
    }
    if (op?.type === 'adjust-stock' && args.p_product_id) stock.add(args.p_product_id);
  }
  return { stock, cost, deleted };
}

export function mergeDirectProduct(row, local, categoryIds = [], fractionRows = [], pending = {stock:new Set(), cost:new Set()}) {
  const remote = mapDirectProduct(row, categoryIds, fractionRows);
  if (pending.deleted?.has(row.id)) return null;
  if (!local) return remote;
  // ธุรกรรมที่ยังไม่ส่งต้องไม่ถูก snapshot จาก server เขียนทับ
  if (pending.stock?.has(row.id)) remote.stock = Number(local.stock ?? remote.stock);
  if (pending.cost?.has(row.id)) remote.costPrice = Number(local.costPrice ?? remote.costPrice);
  // รูปเป็นข้อมูลเฉพาะเครื่อง จึงคงไว้เมื่อ pull จาก server
  remote.imageUrl = local.imageUrl || '';
  remote.imageLocalData = local.imageLocalData || '';
  remote.imageRemoteUrl = local.imageRemoteUrl || '';
  if (local.dirty) {
    remote.dirty = true;
    remote.serverSynced = local.serverSynced === true;
    remote.syncConflict = local.syncConflict || null;
    for (const field of ['name','code','barcode','price','costPrice','stock','minStockAlert','active','parentProductId','categoryIds','fractions']) {
      if (local[field] !== undefined) remote[field] = local[field];
    }
  }
  validateDirectProduct(remote);
  return remote;
}

export function groupDirectFractions(rows = []) {
  const grouped = new Map();
  for (const row of rows) {
    if (!row.product_id) throw new Error('หน่วยย่อยไม่มี product_id');
    if (!grouped.has(row.product_id)) grouped.set(row.product_id, []);
    grouped.get(row.product_id).push(row);
  }
  return grouped;
}

// ตรวจ snapshot ก่อนนำข้อมูลตรงจาก Supabase เข้า IndexedDB
// ป้องกันการเขียนทับข้อมูลเดิม หาก query คืน schema เก่าหรือข้อมูลไม่ครบ
export function validateDirectCatalogSnapshot(products = [], links = [], fractions = []) {
  if (!Array.isArray(products) || !Array.isArray(links) || !Array.isArray(fractions)) {
    throw new Error('ข้อมูลแค็ตตาล็อกไม่อยู่ในรูปแบบรายการ');
  }
  const ids = new Set();
  for (const product of products) {
    if (!product?.id || ids.has(product.id)) throw new Error('พบสินค้าไม่มี id หรือ id ซ้ำ');
    ids.add(product.id);
    if (!Object.hasOwn(product, 'stock_quantity') || !Object.hasOwn(product, 'price') || !Object.hasOwn(product, 'cost_price')) {
      throw new Error('ข้อมูลสินค้าไม่ครบตามโครงสร้าง product-direct');
    }
  }
  for (const link of links) {
    if (!ids.has(link?.product_id) || !link?.category_id) throw new Error('ความสัมพันธ์หมวดหมู่สินค้าไม่ถูกต้อง');
  }
  for (const fraction of fractions) {
    if (!ids.has(fraction?.product_id) || fraction?.variant_id) throw new Error('หน่วยย่อยต้องผูกกับ product_id โดยตรง');
  }
  return true;
}

export function buildDirectCatalog(products = [], links = [], fractions = [], locals = [], pending = directPendingProducts()) {
  validateDirectCatalogSnapshot(products, links, fractions);
  const categoryMap = new Map();
  for (const link of links) {
    if (!categoryMap.has(link.product_id)) categoryMap.set(link.product_id, []);
    categoryMap.get(link.product_id).push(link.category_id);
  }
  const fractionMap = groupDirectFractions(fractions);
  const localMap = new Map(locals.map(product => [product.id, product]));
  // ฐานข้อมูลไม่มีคอลัมน์ is_group: สินค้าที่มีลูกคือกลุ่ม
  const parents = new Set(products.map(row => row.parent_product_id).filter(Boolean));
  return products.map(row => mergeDirectProduct(
    parents.has(row.id) ? { ...row, is_group:true } : row,
    localMap.get(row.id),
    categoryMap.get(row.id) || [],
    fractionMap.get(row.id) || [],
    pending
  )).filter(Boolean);
}
