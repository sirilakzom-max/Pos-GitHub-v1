// SMART-POS v1.0.0 — โครงสร้างสินค้าโดยตรง
// สินค้าแต่ละขนาด/บรรจุภัณฑ์เป็น product แยกกัน; parent เป็นกลุ่มเท่านั้น
const nonNegative = (value, field) => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${field} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`);
  return n;
};
// สต็อกติดลบได้เมื่อร้านอนุญาตขายติดลบ จึงตรวจแค่ว่าเป็นตัวเลข
const finite = (value, field) => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) throw new Error(`${field} ต้องเป็นตัวเลข`);
  return n;
};
export function mapDirectProduct(row, categoryIds = [], fractions = []) {
  if (!row?.id) throw new Error('ข้อมูลสินค้าไม่มี id');
  return { id:row.id, code:String(row.sku || '').trim(), barcode:String(row.barcode || '').trim(),
    name:String(row.name || '').trim(), parentProductId:row.parent_product_id || null,
    isGroup:row.is_group === true, price:nonNegative(row.price,'ราคาขาย'), costPrice:nonNegative(row.cost_price,'ต้นทุน'),
    stock:finite(row.stock_quantity,'สต็อก'), openingStock:finite(row.stock_quantity,'สต็อกเริ่มต้น'),
    stockSeeded:!!row.stock_seeded, minStockAlert:nonNegative(row.min_stock_alert,'จุดเตือนสต็อก'),
    active:row.is_active !== false, categoryIds:[...new Set(categoryIds)],
    fractions:fractions.map(f => ({id:f.id,name:String(f.fraction_name || '').trim(),ratio:nonNegative(f.quantity_ratio,'อัตราส่วนหน่วยย่อย'),price:nonNegative(f.price,'ราคาหน่วยย่อย'),barcode:String(f.barcode || '').trim()})),
    updatedAt:row.updated_at || null, dirty:false, serverSynced:true };
}
export function validateDirectProduct(product) {
  if (!product?.id || !String(product.name || '').trim()) throw new Error('ข้อมูลสินค้าไม่ครบ');
  if (product.isGroup) return true;
  nonNegative(product.price,'ราคาขาย'); nonNegative(product.costPrice,'ต้นทุน'); finite(product.stock,'สต็อก');
  for (const f of product.fractions || []) {
    if (!f.id || !String(f.name || '').trim() || !(Number(f.ratio) > 0)) throw new Error('ข้อมูลหน่วยย่อยไม่ถูกต้อง');
    nonNegative(f.price,'ราคาหน่วยย่อย');
  }
  return true;
}
export function directSaleItem(product, quantity, fractionId = null) {
  validateDirectProduct(product);
  // สินค้าที่มี parent คือสินค้าลูกที่ขายได้ ห้ามขายเฉพาะตัวกลุ่ม
  if (product.isGroup) throw new Error('กลุ่มสินค้าไม่สามารถขายโดยตรงได้');
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) throw new Error('จำนวนขายไม่ถูกต้อง');
  const fraction = fractionId ? (product.fractions || []).find(f => f.id === fractionId) : null;
  if (fractionId && !fraction) throw new Error('ไม่พบหน่วยย่อย');
  return {product_id:product.id,fraction_id:fraction?.id || null,quantity:qty,unit_price:Number(fraction?.price ?? product.price),item_name:fraction ? `${product.name} (${fraction.name})` : product.name};
}
