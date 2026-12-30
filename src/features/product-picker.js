// หน้าที่ไฟล์: ตารางเลือกสินค้าสำหรับรับสินค้าเข้า (ค้นหา / กรองหมวด / กรอกจำนวน)
import { compareBySize } from './product-similar.js';

const HEAD = 'position:sticky;top:0;background:#fff;z-index:1';

export function productPickerHtml({ variants, categories, esc }) {
  const rows = [...variants].sort(compareBySize).map(({ product, variant }) => {
    const id = esc(variant.id);
    const image = String(variant.imageLocalData || variant.imageUrl || product.imageLocalData || product.imageUrl || '');
    const thumb = /^(https?:\/\/|data:image\/|blob:)/i.test(image) ? `<img src="${esc(image)}" alt="" loading="lazy" style="width:40px;height:40px;object-fit:cover">` : '📦';
    return `<tr data-row="${id}"><td><input type="checkbox" name="variantIds" value="${id}" aria-label="เลือก"></td><td>${thumb}</td>`
      + `<td style="min-width:160px"><b>${esc(product.name)}</b><div class="muted">${esc(variant.name || '')} · ${esc(product.code || '-')} · คงเหลือ ${Number(variant.stock || 0)}</div></td>`
      + `<td><input class="field" style="width:80px" name="qty_${id}" type="number" min="0" step="0.0001" placeholder="0" inputmode="decimal"></td>`
      + `<td><input class="field" style="width:90px" name="cost_${id}" type="number" min="0" step="0.0001" value="${Number(variant.costPrice || 0)}" inputmode="decimal"></td></tr>`;
  }).join('');
  const options = categories.map(c => `<option value="${esc(c.id)}">${c.parentId ? '↳ ' : ''}${esc(c.name)}</option>`).join('');
  return `<div class="stack"><b>รายการสินค้า</b>
    <input class="field" id="picker-search" placeholder="ค้นหาชื่อ รหัส หรือสแกนบาร์โค้ด" autocomplete="off">
    <div class="row"><select class="field grow" id="picker-category"><option value="">ทุกหมวดหมู่</option>${options}</select>
    <label class="row"><input type="checkbox" id="picker-selected"> ที่เลือกไว้</label></div>
    <div class="muted" id="picker-summary" aria-live="polite"></div>
    <div class="table-wrap picker" style="max-height:45vh;overflow:auto"><table><thead><tr><th style="${HEAD}"></th><th style="${HEAD}">รูป</th><th style="${HEAD}">สินค้า</th><th style="${HEAD}">จำนวน</th><th style="${HEAD}">ทุน/หน่วย</th></tr></thead><tbody id="picker-rows">${rows}</tbody></table></div></div>`;
}

export function bindProductPicker({ form, variants, categories, money }) {
  const find = selector => form.querySelector(selector);
  const search = find('#picker-search'), category = find('#picker-category'), onlySelected = find('#picker-selected');
  const byId = new Map(variants.map(row => [row.variant.id, row]));
  const rows = [...form.querySelectorAll('#picker-rows tr')].map(tr => {
    const { product, variant } = byId.get(tr.dataset.row);
    const codes = [variant.barcode, variant.sku, product.code].filter(Boolean).map(v => String(v).toLowerCase());
    const text = [product.name, variant.name, ...(product.tags || []), ...codes].join(' ').toLocaleLowerCase('th');
    const [check, qty, cost] = tr.querySelectorAll('input');
    return { tr, product, codes, text, check, qty, cost };
  });

  function summary() {
    const picked = rows.filter(r => r.check.checked);
    const total = picked.reduce((sum, r) => sum + Number(r.qty.value || 0) * Number(r.cost.value || 0), 0);
    find('#picker-summary').textContent = `แสดง ${rows.filter(r => !r.tr.hidden).length} · เลือก ${picked.length} รายการ · รวม ${money(total)}`;
  }
  function filter() {
    const tokens = search.value.trim().toLocaleLowerCase('th').split(/\s+/).filter(Boolean);
    const ids = category.value && new Set([category.value, ...categories.filter(c => c.parentId === category.value).map(c => c.id)]);
    for (const r of rows) r.tr.hidden = !((!ids || (r.product.categoryIds || []).some(id => ids.has(id)))
      && (!onlySelected.checked || r.check.checked) && tokens.every(t => r.text.includes(t)));
    summary();
  }
  search.addEventListener('input', filter);
  category.addEventListener('change', filter);
  onlySelected.addEventListener('change', filter);
  // Enter (เครื่องสแกน) ต้องไม่บันทึกฟอร์ม: เพิ่มจำนวน 1 เมื่อระบุสินค้าได้ชัดเจน
  search.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const code = search.value.trim().toLowerCase();
    if (!code) return;
    let matches = rows.filter(r => r.codes.includes(code));
    if (!matches.length) matches = rows.filter(r => !r.tr.hidden);
    if (matches.length !== 1) return;
    const [r] = matches;
    r.qty.value = Number(r.qty.value || 0) + 1;
    r.check.checked = true;
    search.value = '';
    filter();
  });
  for (const r of rows) {
    r.qty.addEventListener('input', () => { r.check.checked = Number(r.qty.value) > 0; summary(); });
    r.cost.addEventListener('input', summary);
    r.check.addEventListener('change', summary);
    // กด Enter ในช่องตัวเลขต้องไม่บันทึกเอกสารทันที
    for (const input of [r.qty, r.cost]) input.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  }
  summary();
}
