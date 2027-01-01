// SMART-POS v1.0.0 — สร้างคำขอบันทึกการขายสำหรับ RPC create_sale
// โมดูลนี้ไม่แก้สต็อก/ตะกร้า/ฐานข้อมูล; การตัดสต็อกเกิดใน RPC transaction เท่านั้น
import { validateDirectCartStock } from './product-direct-operations.js';

const text = value => String(value ?? '').trim();
const money = (value, label) => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} ไม่ถูกต้อง`);
  return Math.round((n + Number.EPSILON) * 100) / 100;
};

/**
 * สร้าง args ที่ตรงกับ public.create_sale ใน PRODUCT-DIRECT-RPCS-TARGET.sql
 * options: billNumber, userId, paymentMethod, discountAmount, customerId,
 * allowNegativeStock, soldAt, taxMode, taxAmount.
 */
export function buildDirectSaleRequest({
  cartLines, products, billNumber, userId, paymentMethod,
  discountAmount = 0, customerId = null, allowNegativeStock = false,
  soldAt = new Date().toISOString(), taxMode = 'NONE', taxAmount = 0
}) {
  if (!Array.isArray(cartLines) || cartLines.length === 0) throw new Error('ไม่มีรายการสินค้าในตะกร้า');
  if (!text(billNumber)) throw new Error('ไม่พบเลขที่ใบเสร็จ');
  if (!text(userId)) throw new Error('ไม่พบผู้ใช้ที่กำลังขาย');
  if (!['CASH', 'TRANSFER', 'CREDIT'].includes(paymentMethod)) throw new Error('วิธีชำระเงินไม่ถูกต้อง');
  if (paymentMethod === 'CREDIT' && !text(customerId)) throw new Error('การขายเชื่อต้องระบุลูกค้า');
  if (taxMode !== 'NONE' || money(taxAmount, 'ภาษี') !== 0) throw new Error('รุ่นนี้ยังไม่รองรับภาษี');

  // ตรวจจำนวน/สถานะ/สต็อกทั้งหมดก่อนสร้างคำขอ โดยไม่แก้ไขข้อมูลต้นทาง
  validateDirectCartStock(cartLines, products, { preventNegativeStock: !allowNegativeStock });

  let subtotal = 0;
  const items = cartLines.map((line, index) => {
    const quantity = Number(line.quantity);
    const unitPrice = money(line.unit_price ?? line.unitPrice, 'ราคาขาย');
    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('จำนวนขายไม่ถูกต้อง');
    const productId = text(line.product_id ?? line.productId);
    if (!productId) throw new Error('รายการขายไม่มี product_id');
    const fractionId = text(line.fraction_id ?? line.fractionId) || null;
    const itemName = text(line.item_name ?? line.itemName);
    if (!itemName) throw new Error('รายการขายไม่มีชื่อสินค้า');
    subtotal += quantity * unitPrice;
    return {
      product_id: productId,
      fraction_id: fractionId,
      quantity,
      unit_price: unitPrice,
      item_name: itemName,
      client_line: index
    };
  });
  subtotal = money(subtotal, 'ยอดรวม');
  const discount = money(discountAmount, 'ส่วนลด');
  if (discount > subtotal) throw new Error('ส่วนลดต้องไม่เกินยอดรวมสินค้า');
  const total = money(subtotal - discount, 'ยอดสุทธิ');

  return {
    rpc: 'create_sale',
    args: {
      p_bill_number: text(billNumber),
      p_customer_id: text(customerId) || null,
      p_user_id: text(userId),
      p_discount_amount: discount,
      p_tax_amount: 0,
      p_payment_method: paymentMethod,
      p_items: items.map(({ client_line, ...item }) => item),
      p_allow_negative: !!allowNegativeStock,
      p_tax_mode: 'NONE',
      p_expected_total: total,
      p_sold_at: soldAt
    },
    totals: { subtotal, discount, total },
    lineCount: items.length
  };
}

/** เรียก RPC เท่านั้น; ไม่แก้ local state หาก RPC แจ้ง error */
export async function commitDirectSale(client, saleRequest) {
  if (!client?.rpc) throw new Error('ไม่พบ Supabase RPC client');
  if (saleRequest?.rpc !== 'create_sale' || !saleRequest.args) throw new Error('คำขอขายไม่ถูกต้อง');
  const { data, error } = await client.rpc('create_sale', saleRequest.args);
  if (error) throw new Error(`บันทึกการขายไม่สำเร็จ: ${error.message || error}`);
  if (!data?.bill_id) throw new Error('RPC ไม่ส่ง bill_id กลับมา จึงยังยืนยันการบันทึกไม่ได้');
  return data;
}
