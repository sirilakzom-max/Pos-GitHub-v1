import { compareBySize, parseName } from './product-similar.js';

export const autoSaleGroups = new Map();
const cleanSizeText = value => String(value || '').replace(/\s*[-–:]\s*ปกติ$/i, '').trim();

export function getEntrySize({ product, variant }) {
  const productSize = parseName(product.name).size;
  if (productSize) return productSize;
  let variantText = String(variant?.name || '').trim();
  const productName = String(product.name || '');
  if (variantText.toLocaleLowerCase('th').startsWith(productName.toLocaleLowerCase('th'))) {
    variantText = variantText.slice(productName.length).replace(/^\s*[-–:]?\s*/, '');
  }
  variantText = cleanSizeText(variantText);
  return parseName(`x ${variantText}`).size || (variantText && variantText !== 'ปกติ' ? variantText : '');
}

export function buildAutomaticSaleGroups(entries, manualGroups = []) {
  autoSaleGroups.clear();
  const byNameAndPrefix = new Map();
  const byProduct = new Map();
  for (const entry of entries) {
    if (!byProduct.has(entry.product.id)) byProduct.set(entry.product.id, []);
    byProduct.get(entry.product.id).push(entry);
  }
  // กลุ่มที่เจ้าของจัดเองมาก่อน สินค้าที่อยู่ในกลุ่มแล้วไม่นำไปจัดอัตโนมัติซ้ำ
  const groups = [];
  for (const manual of manualGroups) {
    const wanted = new Set(manual.productIds || []);
    const members = entries.filter(entry => wanted.has(entry.product.id));
    const ids = [...new Set(members.map(entry => entry.product.id))];
    if (ids.length < 2) continue;
    const group = { id:manual.id, name:manual.name, imageUrl:manual.imageUrl || '', productIds:ids, entries:members };
    groups.push(group);
    autoSaleGroups.set(group.id, group);
    for (const id of ids) byProduct.delete(id);
  }
  for (const productEntries of byProduct.values()) {
    const product = productEntries[0].product;
    const sku = String(product.code || productEntries[0].variant.sku || '').trim();
    const match = sku.match(/^(.*?)(\d+)$/);
    if (!match) continue;
    const baseName = parseName(product.name).base;
    const key = `${baseName.toLocaleLowerCase('th')}::${match[1].toLocaleLowerCase('th')}`;
    if (!byNameAndPrefix.has(key)) byNameAndPrefix.set(key, []);
    byNameAndPrefix.get(key).push({ product, entries:productEntries, number:Number(match[2]) });
  }

  for (const candidates of byNameAndPrefix.values()) {
    if (candidates.length < 2) continue;
    candidates.sort((a,b) => a.number - b.number);
    const consecutive = candidates.every((item,index) => index === 0 || item.number === candidates[index - 1].number + 1);
    const hasSize = candidates.some(item => item.entries.some(entry => Boolean(getEntrySize(entry))));
    if (!consecutive || !hasSize) continue;
    const entriesInGroup = candidates.flatMap(item => item.entries).sort((a,b) => {
      const left = getEntrySize(a), right = getEntrySize(b);
      if (!left && right) return -1;
      if (left && !right) return 1;
      return compareBySize(
        { product:{ name:`x ${left || ''}` }, variant:{ name:'ปกติ' } },
        { product:{ name:`x ${right || ''}` }, variant:{ name:'ปกติ' } }
      ) || String(a.product.code).localeCompare(String(b.product.code), 'en', { numeric:true });
    });
    const ids = [...new Set(candidates.map(item => item.product.id))];
    const id = `auto-${ids[0]}`;
    const group = { id, name:parseName(candidates[0].product.name).base, productIds:ids, entries:entriesInGroup };
    groups.push(group);
    autoSaleGroups.set(id, group);
  }
  return groups;
}

