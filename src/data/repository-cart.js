// หน้าที่ไฟล์: ตรวจตะกร้า คำนวณยอด และเตรียมบิลขาย
import { newId, roundMoney } from "../core/config.js";
import { getState } from "./repository.js";
import { variantLabel } from "../features/product-names.js";
const roundStock = n => Math.round((Number(n) || 0) * 10000) / 10000;

// ตรวจสต็อกรวมทุกหน่วยของ variant เดียวกันก่อนเปลี่ยนตะกร้า
export function validateCartQuantity(variantId, fractionId, qty) {
  qty = Number(qty);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 999999 || Math.abs(qty * 10000 - Math.round(qty * 10000)) > 0.00001) throw new Error('จำนวนต้องมากกว่า 0 และมีทศนิยมไม่เกิน 4 ตำแหน่ง');
  const product = getState().products.find(p => (p.variants || []).some(v => v.id === variantId));
  const variant = product?.variants.find(v => v.id === variantId);
  if (!variant || product.active === false || variant.active === false) throw new Error('ไม่พบสินค้าที่พร้อมขาย');
  const fraction = fractionId ? (variant.fractions || []).find(f => f.id === fractionId) : null;
  if (fractionId && !fraction) throw new Error('ไม่พบหน่วยย่อย');
  const ratio = Number(fraction?.ratio ?? 1);
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('อัตราส่วนหน่วยไม่ถูกต้อง');
  if (getState().settings.preventNegativeStock) {
    let required = qty / ratio;
    for (const line of getState().cart) {
      if (line.variantId !== variantId || (line.fractionId || null) === (fractionId || null)) continue;
      const r = Number(line.ratio);
      if (!Number.isFinite(r) || r <= 0) throw new Error('อัตราส่วนในตะกร้าไม่ถูกต้อง');
      required += Number(line.qty) / r;
    }
    if (!Number.isFinite(required) || required > Number(variant.stock || 0) + 1e-9) throw new Error(`สต็อกไม่เพียงพอ: ${product.name} (คงเหลือ ${variant.stock})`);
  }
  return qty;
}

export function addToCart(variant, product, fraction = null) {
  const price = Number(fraction?.price ?? variant?.price);
  const ratio = Number(fraction?.ratio ?? 1);
  if (!product?.id || !variant?.id || !Number.isFinite(price) || price < 0 || !Number.isFinite(ratio) || ratio <= 0) {
    throw new Error('ข้อมูลสินค้า ราคา หรือหน่วยย่อยไม่ถูกต้อง');
  }
  if (price === 0) throw new Error(`ยังไม่ได้ตั้งราคาขาย: ${product.name}`);
  const key = `${variant.id}:${fraction?.id || ''}`;
  const line = getState().cart.find(x => x.key === key);
  validateCartQuantity(variant.id, fraction?.id || null, (line?.qty || 0) + 1);
  if (line) line.qty += 1;
  else getState().cart.push({ key, productId: product.id, variantId: variant.id, fractionId: fraction?.id || null, name: product.name, variantName: variant.name, unitName: fraction?.name || variant.name || 'ชิ้น', qty: 1, price, costPrice: Number(variant.costPrice || 0), ratio });
}

export function cartTotals(discount = 0) {
  const parsedDiscount = Number(discount || 0);
  if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0) throw new Error('ส่วนลดต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
  for (const line of getState().cart) {
    if (!Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0 || !Number.isFinite(Number(line.price)) || Number(line.price) < 0) {
      throw new Error(`ข้อมูลจำนวนหรือราคาสินค้าไม่ถูกต้อง: ${line.name || ''}`);
    }
  }
  const rawSubtotal = getState().cart.reduce((sum, line) => sum + line.qty * line.price, 0);
  if (!Number.isFinite(rawSubtotal)) throw new Error('ยอดรวมสินค้าไม่ถูกต้อง');
  const subtotal = roundMoney(rawSubtotal);
  const discountAmount = Math.min(subtotal, roundMoney(parsedDiscount));
  return { subtotal, discountAmount, total: roundMoney(subtotal - discountAmount) };
}


// เตรียมข้อมูลขายโดยไม่เปลี่ยน state: ใช้ตรวจสอบและสร้าง snapshot ก่อน commit
export function prepareLocalSale({ billNumber, method, customerId, discount, userId }) {
  if (!['CASH','TRANSFER','CREDIT'].includes(method)) throw new Error('วิธีชำระเงินไม่ถูกต้อง');
  if (!getState().cart.length) throw new Error('กรุณาเลือกสินค้าก่อน');
  const totals = cartTotals(discount);
  const items = getState().cart.map(line => ({
    product_id: line.productId, variant_id: line.variantId, fraction_id: line.fractionId,
    item_name: [line.name, variantLabel(line.name, line.variantName), line.fractionId ? `(${line.unitName})` : ''].filter(Boolean).join(' '),
    quantity: line.qty, unit_price: line.price, returnedQuantity: 0, serverItemId: null
  }));
  const products = structuredClone(getState().products);
  const customers = structuredClone(getState().customers);
  const requiredByVariant = new Map();
  for (const line of getState().cart) {
    const product = products.find(row => row.id === line.productId);
    const variant = product?.variants.find(row => row.id === line.variantId);
    if (!product || !variant || product.active === false || variant.active === false) throw new Error(`ไม่พบสินค้าที่พร้อมขาย: ${line.name || ''}`);
    if (!Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0 || !Number.isFinite(Number(line.ratio)) || Number(line.ratio) <= 0) throw new Error(`จำนวนหรือหน่วยสินค้าไม่ถูกต้อง: ${line.name || ''}`);
    if (line.fractionId && !variant.fractions?.some(fraction => fraction.id === line.fractionId)) throw new Error(`ไม่พบหน่วยย่อยของสินค้า: ${line.name || ''}`);
    requiredByVariant.set(variant.id, (requiredByVariant.get(variant.id) || 0) + (line.fractionId ? line.qty / line.ratio : line.qty));
  }
  if (getState().settings.preventNegativeStock) {
    for (const [variantId, required] of requiredByVariant) {
      const variant = products.flatMap(product => product.variants || []).find(row => row.id === variantId);
      if (Number(variant?.stock || 0) + 1e-9 < required) throw new Error(`สต็อกไม่เพียงพอ: ${variant?.name || variantId}`);
    }
  }
  let customer = null;
  if (method === 'CREDIT') {
    customer = customers.find(row => row.id === customerId && row.active !== false);
    if (!customer) throw new Error('ไม่พบข้อมูลลูกค้าที่พร้อมขายเชื่อ');
    if (Number(customer.debt || 0) + totals.total > Number(customer.creditLimit || 0)) throw new Error('วงเงินเครดิตไม่เพียงพอ');
  }
  const bill = { id: newId(), billNumber, customerId: customerId || null, method, ...totals, items, createdAt: new Date().toISOString(), syncStatus: 'pending' };
  const touchedProducts = new Map();
  for (const line of getState().cart) {
    const product = products.find(row => row.id === line.productId);
    const variant = product?.variants.find(row => row.id === line.variantId);
    if (variant) {
      variant.stock = roundStock(Number(variant.stock || 0) - (line.fractionId ? line.qty / line.ratio : line.qty));
      touchedProducts.set(product.id, product);
    }
  }
  const touchedCustomers = [];
  if (customer) {
    customer.debt = roundMoney(Number(customer.debt || 0) + totals.total);
    touchedCustomers.push(customer);
  }
  const changedProducts = [...touchedProducts.values()];
  return {
    bill, products: changedProducts, customers: touchedCustomers,
    rpcArgs: {
      p_bill_number: billNumber, p_customer_id: customerId || null, p_user_id: userId,
      p_discount_amount: totals.discountAmount, p_tax_amount: 0, p_payment_method: method, p_items: items,
      p_allow_negative: !getState().settings.preventNegativeStock, p_tax_mode: 'NONE', p_expected_total: totals.total,
      p_sold_at: bill.createdAt
    }
  };
}

