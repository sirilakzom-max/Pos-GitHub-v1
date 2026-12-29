// หน้าที่ไฟล์: สร้างช่องหมวดหมู่ อ่านแบบฟอร์ม และตรวจรหัสสินค้าซ้ำ
import { validateUniqueSku, validateUniqueBarcode, validateCategoryIds } from './product-validation.js';

export function createProductFormHelpers({ state, esc }) {
  function categoryFields(product = {}) {
    const ids = product.categoryIds || [];
    const legacy = ids.length > 1;
    return `<label class="stack">หมวดหมู่สินค้า (เลือก 1 หมวด)
      <select class="field" name="categoryChoice"><option value="${legacy ? '__keep' : ''}">${legacy ? 'คงหมวดเดิมหลายหมวด — กรุณาเลือกเมื่อพร้อม' : '— ยังไม่กำหนด —'}</option>${legacy ? '<option value="">— ไม่กำหนดหมวด —</option>' : ''}${state.categories.map(c => `<option value="${esc(c.id)}" ${!legacy && ids[0] === c.id ? 'selected' : ''}>${esc(categoryLabel(c))}</option>`).join('')}</select></label>
      <label class="stack">ป้ายกำกับ (คั่นด้วยจุลภาค เช่น TOA, ขายดี)<input class="field" name="tags" value="${esc((product.tags || []).join(', '))}"></label>`;
  }
  function readCategoryChoice(form, product = {}) {
    const value = form.get('categoryChoice');
    return validateCategoryIds(state.categories, value === '__keep' ? (product.categoryIds || []) : value ? [value] : []);
  }
  function readTags(form) {
    return [...new Set(String(form.get('tags') || '').split(/[,，]/).map(t => t.trim()).filter(Boolean))];
  }
  function categoryLabel(category) {
    const parent = state.categories.find(item => item.id === category.parentId);
    return parent ? `${parent.name} › ${category.name}` : category.name;
  }

  function parseNonNegative(value, label, fallback = null) {
    if (value == null || String(value).trim() === '') {
      if (fallback !== null) return fallback;
      throw new Error(`กรุณาระบุ${label}`);
    }
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) throw new Error(`${label} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`);
    return number;
  }

  function assertUniqueProductCode(code, exceptId = null) {
    return validateUniqueSku(state.products, code, { exceptProductId:exceptId });
  }

  function assertUniqueBarcode(barcode, exceptProductId = null, exceptVariantId = null) {
    return validateUniqueBarcode(state.products, barcode, { exceptProductId, exceptVariantId, allowCurrentVariantValues:true });
  }

  function assertUniqueFractionBarcode(barcode, exceptProductId, exceptVariantId, exceptFractionId) {
    return validateUniqueBarcode(state.products, barcode, { exceptProductId, exceptVariantId, exceptFractionId });
  }









  return { categoryFields, readCategoryChoice, readTags, categoryLabel, parseNonNegative, assertUniqueProductCode, assertUniqueBarcode, assertUniqueFractionBarcode };
}
