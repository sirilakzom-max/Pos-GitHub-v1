// SMART-POS v1.0.0 — อ่านแค็ตตาล็อกแบบ Product-direct จาก Supabase
// โมดูลนี้ยังไม่ถูกผูกเข้ากับ repository.js หลักจนกว่าการทดสอบ RPC/queue จะครบ
import { buildDirectCatalog, directPendingProducts } from './product-direct-sync.js';

async function fetchTable(client, table, pageSize) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    let query = client.from(table).select('*');
    if (typeof query.order === 'function') query = query.order('id');
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw new Error(`อ่าน ${table} ไม่สำเร็จ: ${error.message || error}`);
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

/**
 * ดึง snapshot แบบเต็มจาก schema ใหม่เท่านั้น
 * ไม่แตะ state/IndexedDB จึงไม่มีการเขียนทับข้อมูลจนกว่าผู้เรียกจะยอมรับผลลัพธ์
 */
export async function pullDirectProductCatalog(client, {
  locals = [], queue = [], pageSize = 500
} = {}) {
  if (!client?.from) throw new Error('ไม่พบ Supabase client');
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('pageSize ไม่ถูกต้อง');

  // ตั้งใจอ่านเฉพาะ 3 ตารางนี้: ห้าม fallback ไป product_variants/variant_id
  const [products, links, fractions] = await Promise.all([
    fetchTable(client, 'products', pageSize),
    fetchTable(client, 'product_categories', pageSize),
    fetchTable(client, 'product_fractions', pageSize)
  ]);
  const pending = directPendingProducts(queue);
  const catalog = buildDirectCatalog(products, links, fractions, locals, pending);
  return {
    catalog,
    sourceCounts: { products: products.length, categoryLinks: links.length, fractions: fractions.length },
    pendingProductIds: [...pending.stock]
  };
}
