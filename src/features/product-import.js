// หน้าที่ไฟล์: นำเข้ารายการสินค้า
// โมดูลนำเข้า/ส่งออกข้อมูลสินค้า: CSV และการคำนวณราคา
import { normalizeName } from './product-names.js';


function parseCsv(text) {
  const rows = []; let row = [], field = '', quoted = false;
  const input = String(text || '').replace(/^\uFEFF/, '');
  for (let i=0; i<input.length; i++) {
    const char = input[i], next = input[i+1];
    if (char === '"' && quoted && next === '"') { field += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { row.push(field); field=''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && next === '\n') i++;
      row.push(field); field='';
      if (row.some(value => value !== '')) rows.push(row);
      row=[];
    } else field += char;
  }
  if (quoted) throw new Error('CSV มีเครื่องหมายอัญประกาศที่ไม่ปิด');
  row.push(field); if (row.some(value => value !== '')) rows.push(row);
  return rows;
}

// Excel ภาษาไทยมักบันทึก CSV เป็น Windows-874 ไม่ใช่ UTF-8
export async function readCsvText(file) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-874').decode(bytes); }
}

function appendVariantName(baseName, variantName) {
  const cleanBase = String(baseName || '').trim();
  const cleanVar = String(variantName || '').trim();
  if (!cleanVar || cleanVar === 'ปกติ') return cleanBase;
  const normBase = normalizeName(cleanBase);
  const normVar = normalizeName(cleanVar);
  const escaped = normVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`(^|[^\\d])${escaped}(?=$|[^\\d])`).test(normBase)) return cleanBase;
  return `${cleanBase} ${cleanVar}`;
}

export function parseProductCsv(text, existingProducts, makeId, roundMoneyValue) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('ไฟล์ CSV ไม่มีข้อมูลสินค้า');
  const headers = rows.shift().map(value => value.trim().toLocaleLowerCase('th'));
  const findIndex = (...names) => headers.findIndex(header => names.some(name => header === name.toLocaleLowerCase('th')));
  const idx = {
    name:findIndex('ชื่อสินค้า','name'), code:findIndex('รหัสสินค้า','รหัสสินค้า (auto-sku)','รหัสสินค้า (sku)','sku','code'), variant:findIndex('รุ่น','ขนาด','ขนาด/รุ่น','variant'),
    barcode:findIndex('บาร์โค้ด','barcode'), price:findIndex('ราคาขาย','price'), cost:findIndex('ราคาทุน','cost'), stock:findIndex('คงเหลือ','stock'),
    tags:findIndex('ป้ายกำกับ','tags'), category:findIndex('หมวดหมู่','หมวดหมู่หลัก','category'), subcategory:findIndex('หมวดหมู่รอง','subcategory'), minimum:findIndex('สต็อกขั้นต่ำ','minimum'), status:findIndex('สถานะ','status')
  };
  if (idx.name < 0) throw new Error('CSV ต้องมีคอลัมน์ ชื่อสินค้า');
  const existingCodes = new Set(existingProducts.map(product => String(product.code || '').trim().toLocaleLowerCase('th')).filter(Boolean));
  const existingBarcodes = new Set(existingProducts.flatMap(product => (product.variants || []).flatMap(variant => [
    variant.barcode, variant.sku, ...(variant.fractions || []).map(fraction => fraction.barcode)
  ])).map(value => String(value || '').trim().toLocaleLowerCase('th')).filter(Boolean));
  const existingNames = new Set(existingProducts.map(product => normalizeName(product.name)).filter(Boolean));
  const existingKeys = new Set(existingProducts.map(product => `${String(product.code || '').trim().toLocaleLowerCase('th')}::${normalizeName(product.name)}`));
  const number = text => Number(text.replaceAll(',', ''));

  const cell = (row, column) => column < 0 ? '' : String(row[column] || '').trim();
  const parsedRows = [];
  for (const [rowIndex, row] of rows.entries()) {
    const rawName = cell(row, idx.name);
    if (!rawName) continue;
    const rawCode = cell(row, idx.code);
    const rawVariant = idx.variant < 0 ? 'ปกติ' : (cell(row, idx.variant) || 'ปกติ');
    parsedRows.push({ rowIndex, row, rawName, rawCode, rawVariant });
  }
  if (!parsedRows.length) throw new Error('ไม่พบแถวสินค้าที่ถูกต้องในไฟล์');

  // นับจำนวนแถวต่อชื่อฐาน และต่อรหัสสินค้า เพื่อแยก 1 ขนาด = 1 สินค้า
  const baseCounts = new Map();
  const codeCounts = new Map();
  for (const item of parsedRows) {
    const bn = normalizeName(item.rawName);
    baseCounts.set(bn, (baseCounts.get(bn) || 0) + 1);
    const cn = item.rawCode.toLocaleLowerCase('th');
    if (cn) codeCounts.set(cn, (codeCounts.get(cn) || 0) + 1);
  }
  const codeSeq = new Map();
  const products = [];
  const importedCodes = new Set();
  const importedBarcodes = new Set();
  const importedNames = new Map();
  const duplicateRows = [];
  let missingCostCount = 0, zeroPriceCount = 0;

  for (const item of parsedRows) {
    const { rowIndex, row, rawName, rawCode, rawVariant } = item;
    const lineNo = rowIndex + 2;
    const baseNorm = normalizeName(rawName);
    const isSplit = (baseCounts.get(baseNorm) || 0) > 1;
    const name = isSplit ? appendVariantName(rawName, rawVariant) : rawName;
    const normName = normalizeName(name);
    const rawCodeNorm = rawCode.toLocaleLowerCase('th');

    let code = rawCode;
    if (rawCodeNorm && (codeCounts.get(rawCodeNorm) || 0) > 1) {
      const seq = (codeSeq.get(rawCodeNorm) || 0) + 1;
      codeSeq.set(rawCodeNorm, seq);
      code = `${rawCode}-${seq}`;
    }
    const normalizedCode = code.toLocaleLowerCase('th');
    const isSharedReimport = rawCodeNorm && (codeCounts.get(rawCodeNorm) || 0) > 1 && existingNames.has(normName);
    const known = isSharedReimport || existingKeys.has(`${normalizedCode}::${normName}`) || existingNames.has(normName);

    if (importedNames.has(normName)) {
      duplicateRows.push(`แถว ${lineNo} (${name})`);
      continue;
    }
    importedNames.set(normName, lineNo);

    if (!known && normalizedCode) {
      if (existingCodes.has(normalizedCode) || importedCodes.has(normalizedCode)) throw new Error(`รหัสสินค้าซ้ำในไฟล์หรือมีอยู่แล้วในระบบ: ${code} (แถว ${lineNo})`);
      importedCodes.add(normalizedCode);
    }

    const product = { id:makeId(), code, name, imageUrl:'', imageLocalData:'', imageRemoteUrl:'', minStockAlert:0, active:true, dirty:true, serverSynced:false, categoryIds:[], variants:[] };
    if (isSplit) product.groupName = rawName;
    if (cell(row, idx.tags)) product.tags = [...new Set(cell(row, idx.tags).split(/[,，]/).map(t => t.trim()).filter(Boolean))];
    if (cell(row, idx.category)) product.categoryName = cell(row, idx.category);
    if (cell(row, idx.subcategory)) product.subCategoryName = cell(row, idx.subcategory);
    if (cell(row, idx.minimum)) {
      const minimum = number(cell(row, idx.minimum));
      if (!Number.isFinite(minimum) || minimum < 0) throw new Error(`สต็อกขั้นต่ำไม่ถูกต้อง: ${name}`);
      product.minStockAlert = minimum;
    }
    if (['เลิกขาย','ระงับการขาย','inactive'].includes(cell(row, idx.status).toLocaleLowerCase('th'))) product.active = false;
    const costText = idx.cost < 0 ? '' : cell(row, idx.cost);
    const priceText = idx.price < 0 ? '' : cell(row, idx.price);
    const stockText = idx.stock < 0 ? '' : cell(row, idx.stock);
    const cost = costText ? number(costText) : 0;
    const price = priceText ? number(priceText) : cost;
    const stock = stockText ? number(stockText) : 0;
    if (!Number.isFinite(price) || price < 0 || !Number.isFinite(cost) || cost < 0 || !Number.isFinite(stock) || stock < 0) throw new Error(`ข้อมูลราคา/ทุน/สต็อกไม่ถูกต้อง: ${name}`);
    if (!costText) missingCostCount++;
    if (price === 0) zeroPriceCount++;
    const barcode = idx.barcode < 0 ? '' : cell(row, idx.barcode);
    const normalizedBarcode = barcode.toLocaleLowerCase('th');
    if (!known && normalizedBarcode && (existingBarcodes.has(normalizedBarcode) || importedBarcodes.has(normalizedBarcode))) {
      throw new Error(`บาร์โค้ดซ้ำในไฟล์หรือมีอยู่แล้วในระบบ: ${barcode} (แถว ${lineNo})`);
    }
    if (!known && normalizedBarcode) importedBarcodes.add(normalizedBarcode);
    product.variants.push({ id:makeId(), name:rawVariant, barcode, sku:'', price:roundMoneyValue(price), costPrice:cost, openingCostPrice:cost, stock, openingStock:stock, stockSeeded:false, active:true, fractions:[] });
    products.push(product);
  }
  if (duplicateRows.length) {
    throw new Error(`พบชื่อสินค้าซ้ำ ${duplicateRows.length} แถว: ${duplicateRows.join(', ')}`);
  }
  if (!products.length) throw new Error('ไม่พบแถวสินค้าที่ถูกต้องในไฟล์');
  return { products, missingCostCount, zeroPriceCount };
}

export function calculateSellingPrice(cost, profitPercent) {
  const costValue = Number(cost);
  const profitValue = Number(profitPercent);
  if (!Number.isFinite(costValue) || costValue < 0) throw new Error('ราคาทุนต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
  if (!Number.isFinite(profitValue) || profitValue < 0) throw new Error('กำไรต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
  return Math.round((costValue * (1 + profitValue / 100)) * 100) / 100;
}
