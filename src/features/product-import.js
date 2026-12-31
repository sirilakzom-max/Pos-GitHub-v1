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
  const grouped = new Map();
  // 1 ขนาด = 1 สินค้า: ชื่อเดียวกันหลายแถว จะแยกเป็นหลายสินค้าแล้วจัดเข้ากลุ่มเดียวกัน
  const cellAt = (row, column) => column < 0 ? '' : String(row[column] || '').trim();
  const familyKey = row => normalizeName(cellAt(row, idx.name));
  // ขนาดในไฟล์อาจมาเป็น "ชื่อสินค้า 4cm - ปกติ" ให้เหลือเฉพาะ "4cm"
  const sizeOf = (row, baseName) => {
    let size = cellAt(row, idx.variant).replace(/(^|\s*[-–:])\s*ปกติ$/, '').trim();
    if (size.toLocaleLowerCase('th').startsWith(baseName.toLocaleLowerCase('th'))) size = size.slice(baseName.length).replace(/^\s*[-–:]?\s*/, '');
    return size;
  };
  const codeUse = new Map();
  for (const row of rows) { const k = `${familyKey(row)}::${cellAt(row, idx.code)}`; codeUse.set(k, (codeUse.get(k) || 0) + 1); }
  const fileCodes = new Set(rows.map(row => cellAt(row, idx.code).toLocaleLowerCase('th')));
  const familySize = new Map(), familySeen = new Map(), usedNames = new Set(), duplicates = [];
  for (const row of rows) familySize.set(familyKey(row), (familySize.get(familyKey(row)) || 0) + 1);
  const importedCodes = new Set();
  const importedBarcodes = new Set();
  const existingCodes = new Set(existingProducts.map(product => String(product.code || '').trim().toLocaleLowerCase('th')).filter(Boolean));
  const existingBarcodes = new Set(existingProducts.flatMap(product => (product.variants || []).flatMap(variant => [
    variant.barcode, variant.sku, ...(variant.fractions || []).map(fraction => fraction.barcode)
  ])).map(value => String(value || '').trim().toLocaleLowerCase('th')).filter(Boolean));
  const existingNames = new Set(existingProducts.map(product => normalizeName(product.name)));
  const number = text => Number(text.replaceAll(',', ''));
  let missingCostCount = 0, zeroPriceCount = 0;
  for (const [rowIndex, row] of rows.entries()) {
    const baseName = cellAt(row, idx.name);
    if (!baseName) continue;
    const baseCode = cellAt(row, idx.code), size = sizeOf(row, baseName);
    const split = familySize.get(familyKey(row)) > 1;
    const name = split && size && !normalizeName(baseName).endsWith(normalizeName(size)) ? `${baseName} ${size}` : baseName;
    // รวบรวมแถวซ้ำทั้งหมดไว้แจ้งครั้งเดียว ไม่ต้องแก้ไฟล์ทีละแถว
    if (usedNames.has(normalizeName(name))) { duplicates.push(`${name} (แถว ${rowIndex + 2})`); continue; }
    usedNames.add(normalizeName(name));
    // ชื่อที่มีในระบบแล้วจะถูกข้ามภายหลัง จึงไม่ต้องตรวจรหัส/บาร์โค้ดซ้ำ (นำเข้าไฟล์เดิมซ้ำได้ แม้สลับแถว)
    const known = existingNames.has(normalizeName(name));
    // เติมเลขท้ายรหัสเฉพาะเมื่อหลายขนาดใช้รหัสเดียวกัน
    let code = baseCode;
    const codeKey = `${familyKey(row)}::${baseCode}`;
    if (baseCode && codeUse.get(codeKey) > 1) {
      let part = familySeen.get(codeKey) || 0;
      do { code = `${baseCode}-${++part}`; }
      while (!known && (existingCodes.has(code.toLocaleLowerCase('th')) || fileCodes.has(code.toLocaleLowerCase('th'))));
      familySeen.set(codeKey, part);
    }
    const key = `${code}::${name}`;
    const normalizedCode = code.toLocaleLowerCase('th');
    if (!known && normalizedCode && !grouped.has(key)) {
      if (existingCodes.has(normalizedCode) || importedCodes.has(normalizedCode)) throw new Error(`รหัสสินค้าซ้ำในไฟล์หรือมีอยู่แล้วในระบบ: ${code} (แถว ${rowIndex + 2})`);
      importedCodes.add(normalizedCode);
    }
    if (!grouped.has(key)) grouped.set(key, { id:makeId(), code, name, imageUrl:'', imageLocalData:'', imageRemoteUrl:'', minStockAlert:0, active:true, dirty:true, serverSynced:false, categoryIds:[], variants:[] });
    const product = grouped.get(key);
    if (split) product.groupName = baseName;
    const cell = column => column < 0 ? '' : String(row[column] || '').trim();
    if (cell(idx.tags)) product.tags = [...new Set(cell(idx.tags).split(/[,，]/).map(t => t.trim()).filter(Boolean))];
    if (cell(idx.category)) product.categoryName = cell(idx.category);
    if (cell(idx.subcategory)) product.subCategoryName = cell(idx.subcategory);
    if (cell(idx.minimum)) {
      const minimum = number(cell(idx.minimum));
      if (!Number.isFinite(minimum) || minimum < 0) throw new Error(`สต็อกขั้นต่ำไม่ถูกต้อง: ${name}`);
      product.minStockAlert = minimum;
    }
    if (['เลิกขาย','ระงับการขาย','inactive'].includes(cell(idx.status).toLocaleLowerCase('th'))) product.active = false;
    const costText = idx.cost < 0 ? '' : String(row[idx.cost] || '').trim();
    const priceText = idx.price < 0 ? '' : String(row[idx.price] || '').trim();
    const stockText = idx.stock < 0 ? '' : String(row[idx.stock] || '').trim();
    const cost = costText ? number(costText) : 0;
    const price = priceText ? number(priceText) : cost;
    const stock = stockText ? number(stockText) : 0;
    if (!Number.isFinite(price) || price < 0 || !Number.isFinite(cost) || cost < 0 || !Number.isFinite(stock) || stock < 0) throw new Error(`ข้อมูลราคา/ทุน/สต็อกไม่ถูกต้อง: ${name}`);
    if (!costText) missingCostCount++;
    if (price === 0) zeroPriceCount++;
    const barcode = idx.barcode < 0 ? '' : String(row[idx.barcode] || '').trim();
    const normalizedBarcode = barcode.toLocaleLowerCase('th');
    if (!known && normalizedBarcode && (existingBarcodes.has(normalizedBarcode) || importedBarcodes.has(normalizedBarcode))) {
      throw new Error(`บาร์โค้ดซ้ำในไฟล์หรือมีอยู่แล้วในระบบ: ${barcode} (แถว ${rowIndex + 2})`);
    }
    if (!known && normalizedBarcode) importedBarcodes.add(normalizedBarcode);
    product.variants.push({ id:makeId(), name:size || 'ปกติ', barcode, sku:'', price:roundMoneyValue(price), costPrice:cost, openingCostPrice:cost, stock, openingStock:stock, stockSeeded:false, active:true, fractions:[] });
  }
  if (duplicates.length) throw new Error(`สินค้าและขนาดซ้ำในไฟล์ ${duplicates.length} แถว กรุณาแก้ชื่อหรือขนาด: ${duplicates.slice(0, 20).join(', ')}${duplicates.length > 20 ? ' …' : ''}`);
  if (!grouped.size) throw new Error('ไม่พบแถวสินค้าที่ถูกต้องในไฟล์');
  return { products:[...grouped.values()], missingCostCount, zeroPriceCount };
}

export function calculateSellingPrice(cost, profitPercent) {
  const costValue = Number(cost);
  const profitValue = Number(profitPercent);
  if (!Number.isFinite(costValue) || costValue < 0) throw new Error('ราคาทุนต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
  if (!Number.isFinite(profitValue) || profitValue < 0) throw new Error('กำไรต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
  return Math.round((costValue * (1 + profitValue / 100)) * 100) / 100;
}

