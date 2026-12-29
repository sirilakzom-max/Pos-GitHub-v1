// หน้าที่ไฟล์: สร้างสินค้าและตรวจรหัส บาร์โค้ด และหน่วยย่อย
import { newId, roundMoney } from "../core/config.js";
import { getState, bumpDataVersion } from "./repository.js";

export function calculateSellingPrice(cost, profitPercent) {
  const costValue = Number(cost);
  const profitValue = Number(profitPercent);
  if (!Number.isFinite(costValue) || costValue < 0) throw new Error('ราคาทุนต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
  if (!Number.isFinite(profitValue) || profitValue < 0) throw new Error('กำไรต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
  return roundMoney(costValue * (1 + (profitValue / 100)));
}

export function addProduct({ name, code, barcode = '', price, costPrice, stock, categoryIds = [], tags = [], variantName = 'ปกติ', fractions = [] }) {
  const parseAmount = (value, label, fallback = 0) => {
    if (value == null || String(value).trim() === '') return fallback;
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`${label} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`);
    return amount;
  };
  const cost = parseAmount(costPrice, 'ราคาทุน');
  const salePrice = parseAmount(price, 'ราคาขาย', cost);
  const openingStock = parseAmount(stock, 'สต็อกเริ่มต้น');
  const normalizedCode = String(code || '').trim().toLocaleLowerCase('th');
  if (normalizedCode && getState().products.some(product => String(product.code || '').trim().toLocaleLowerCase('th') === normalizedCode)) {
    throw new Error(`รหัสสินค้าซ้ำ: ${String(code).trim()}`);
  }
  const normalizedBarcode = String(barcode || '').trim().toLocaleLowerCase('th');
  if (normalizedBarcode) {
    const duplicate = getState().products.some(product => (product.variants || []).some(variant =>
      [variant.barcode, variant.sku, ...(variant.fractions || []).map(fraction => fraction.barcode)]
        .some(value => String(value || '').trim().toLocaleLowerCase('th') === normalizedBarcode)
    ));
    if (duplicate) throw new Error(`บาร์โค้ดซ้ำ: ${String(barcode).trim()}`);
  }
  const fractionNames = new Set();
  const fractionBarcodes = new Set();
  const validatedFractions = fractions.map(fraction => {
    const fractionName = String(fraction.name || '').trim();
    const ratio = Number(fraction.ratio);
    const fractionPrice = Number(fraction.price);
    const fractionBarcode = String(fraction.barcode || '').trim();
    if (!fractionName) throw new Error('กรุณาระบุชื่อหน่วยย่อย');
    const normalizedFractionName = fractionName.toLocaleLowerCase('th');
    if (fractionNames.has(normalizedFractionName)) throw new Error(`ชื่อหน่วยย่อยซ้ำ: ${fractionName}`);
    fractionNames.add(normalizedFractionName);
    if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('อัตราส่วนหน่วยย่อยต้องมากกว่า 0');
    if (!Number.isFinite(fractionPrice) || fractionPrice < 0) throw new Error('ราคาขายหน่วยย่อยต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
    if (fractionBarcode) {
      const normalizedFractionBarcode = fractionBarcode.toLocaleLowerCase('th');
      if (fractionBarcodes.has(normalizedFractionBarcode)) throw new Error(`บาร์โค้ดหน่วยย่อยซ้ำ: ${fractionBarcode}`);
      fractionBarcodes.add(normalizedFractionBarcode);
      if (normalizedFractionBarcode === normalizedBarcode) throw new Error(`บาร์โค้ดหน่วยย่อยซ้ำ: ${fractionBarcode}`);
      if (getState().products.some(product => (product.variants || []).some(variant =>
        [variant.barcode, variant.sku, ...(variant.fractions || []).map(item => item.barcode)]
          .some(value => String(value || '').trim().toLocaleLowerCase('th') === normalizedFractionBarcode)
      ))) throw new Error(`บาร์โค้ดซ้ำ: ${fractionBarcode}`);
    }
    return { id:newId(), name:fractionName, ratio, price:roundMoney(fractionPrice), barcode:fractionBarcode };
  });
  const product = {
    id: newId(), code: String(code || '').trim(), name: String(name || '').trim(), imageUrl: '', imageLocalData: '', imageRemoteUrl: '', minStockAlert: 0,
    active: true, dirty: true, serverSynced: false, categoryIds: [...new Set(categoryIds)], tags: [...tags], variants: [{
      id: newId(), name: String(variantName || '').trim(), barcode: String(barcode || '').trim(), sku: '', price: roundMoney(salePrice), costPrice: cost, openingCostPrice: cost,
      stock: openingStock, openingStock, stockSeeded: false, active: true, fractions: validatedFractions
    }]
  };
  if (!product.name) throw new Error('กรุณาระบุชื่อสินค้า');
  if (!product.variants[0].name) throw new Error('กรุณาระบุหน่วย / รุ่นสินค้า');
  getState().products.unshift(product);
  bumpDataVersion();
  return product;
}

