// SMART-POS v1.0.0 — Product-direct CRUD payloads and cart lines.
// Pure functions: validation is completed before any repository/database mutation.
import { validateDirectProduct, directSaleItem } from './product-direct.js';

const clean = value => String(value ?? '').trim();
const amount = (value, label, fallback = 0) => {
  if (value == null || clean(value) === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`);
  return n;
};
const unique = values => [...new Set((values || []).map(clean).filter(Boolean))];

export function buildProductWritePayload(input, { id = input?.id || null, existingIds = [] } = {}) {
  const name = clean(input?.name);
  if (!name) throw new Error('กรุณาระบุชื่อสินค้า');
  const parentId = clean(input?.parentProductId) || null;
  if (parentId && (parentId === id || existingIds.includes(parentId) === false)) {
    throw new Error('กลุ่มสินค้าแม่ไม่ถูกต้อง');
  }
  const isGroup = input?.isGroup === true;
  const fractions = isGroup ? [] : normalizeFractions(input?.fractions || []);
  if (!Number.isFinite(Number(input?.stock || 0))) throw new Error('สต็อกต้องเป็นตัวเลข');
  const payload = {
    ...(id ? { id } : {}),
    sku: clean(input?.code) || null,
    barcode: clean(input?.barcode) || null,
    name,
    parent_product_id: parentId,
    price: isGroup ? 0 : amount(input?.price, 'ราคาขาย'),
    cost_price: isGroup ? 0 : amount(input?.costPrice, 'ต้นทุน'),
    // สต็อกติดลบจากการขายติดลบต้องยังแก้ไขข้อมูลสินค้าได้
    stock_quantity: isGroup ? 0 : Number(input?.stock || 0),
    stock_seeded: isGroup ? false : input?.stockSeeded === true,
    min_stock_alert: isGroup ? 0 : amount(input?.minStockAlert, 'จุดเตือนสต็อก'),
    is_active: input?.active !== false,
    updated_at: new Date().toISOString()
  };
  return { product: payload, categoryIds: unique(input?.categoryIds), fractions };
}

export function normalizeFractions(rows) {
  const names = new Set();
  const barcodes = new Set();
  return rows.map(row => {
    const name = clean(row?.name);
    const ratio = Number(row?.ratio);
    const price = amount(row?.price, 'ราคาหน่วยย่อย');
    const barcode = clean(row?.barcode);
    if (!name) throw new Error('กรุณาระบุชื่อหน่วยย่อย');
    const key = name.toLocaleLowerCase('th');
    if (names.has(key)) throw new Error(`ชื่อหน่วยย่อยซ้ำ: ${name}`);
    names.add(key);
    if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('อัตราส่วนหน่วยย่อยต้องมากกว่า 0');
    if (barcode && barcodes.has(barcode)) throw new Error(`บาร์โค้ดหน่วยย่อยซ้ำ: ${barcode}`);
    if (barcode) barcodes.add(barcode);
    return { ...(row.id ? { id: row.id } : {}), fraction_name: name, quantity_ratio: ratio, price, barcode: barcode || null };
  });
}

export function buildFractionWriteRows(productId, fractions) {
  if (!productId) throw new Error('ไม่พบ product_id สำหรับบันทึกหน่วยย่อย');
  return normalizeFractions(fractions).map(fraction => ({ ...fraction, product_id: productId }));
}

export function buildDirectCartLine(product, quantity, fractionId = null) {
  validateDirectProduct(product);
  return directSaleItem(product, quantity, fractionId);
}

export function validateProductIdentityUniqueness(candidate, products = [], excludeId = null) {
  const fields = ['code', 'barcode'];
  for (const field of fields) {
    const value = clean(candidate?.[field]).toLocaleLowerCase('th');
    if (!value) continue;
    const duplicate = products.find(p => p.id !== excludeId && clean(p[field]).toLocaleLowerCase('th') === value);
    if (duplicate) throw new Error(`${field === 'code' ? 'รหัสสินค้า' : 'บาร์โค้ด'}ซ้ำ: ${clean(candidate[field])}`);
  }
  return true;
}


// ตรวจสต็อกระดับสินค้า (base unit) ก่อน commit ตะกร้า/ธุรกรรม
// quantity ของหน่วยย่อยต้องแปลงกลับเป็นหน่วยหลักด้วย quantity_ratio
export function validateDirectCartStock(lines, products, { preventNegativeStock = true } = {}) {
  if (!Array.isArray(lines) || !Array.isArray(products)) throw new Error('ข้อมูลตะกร้าหรือสินค้าไม่ถูกต้อง');
  const required = new Map();
  for (const line of lines) {
    const product = products.find(row => row.id === line.product_id);
    const inactive = product && (product.active === false || product.is_active === false);
    const isGroup = product && (product.isGroup === true || product.is_group === true);
    const hasChildren = product && products.some(row => (row.parentProductId || row.parent_product_id) === product.id);
    if (!product || inactive || isGroup || hasChildren) {
      throw new Error(`ไม่พบสินค้าพร้อมขาย: ${line.item_name || line.product_id || ''}`);
    }
    const qty = Number(line.quantity);
    if (!Number.isFinite(qty) || qty <= 0) throw new Error('จำนวนขายไม่ถูกต้อง');
    const fractions = product.fractions || product.product_fractions || [];
    const fraction = line.fraction_id ? fractions.find(row => row.id === line.fraction_id) : null;
    if (line.fraction_id && !fraction) throw new Error('ไม่พบหน่วยย่อยของสินค้า');
    const ratio = Number(fraction?.ratio ?? fraction?.quantity_ratio ?? 1);
    if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('อัตราส่วนหน่วยย่อยไม่ถูกต้อง');
    required.set(product.id, (required.get(product.id) || 0) + qty / ratio);
  }
  if (preventNegativeStock) {
    for (const [productId, qty] of required) {
      const product = products.find(row => row.id === productId);
      const available = Number(product.stock ?? product.stock_quantity ?? 0);
      if (!Number.isFinite(available) || available < qty) throw new Error(`สต็อกไม่เพียงพอ: ${product.name}`);
    }
  }
  return [...required].map(([productId, baseQuantity]) => ({ product_id: productId, base_quantity: baseQuantity }));
}
