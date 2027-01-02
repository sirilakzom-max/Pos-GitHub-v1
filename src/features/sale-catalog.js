// หน้าที่ไฟล์: แสดงและค้นหาสินหน้าเครื่องขาย
// ========================================
// ระบบแสดงสินค้าในหน้าขาย
// ทำหน้าที่กรองหมวดหมู่ ค้นหา แบ่งหน้า และเพิ่มสินค้าลงตะกร้า
// ========================================
import { compareBySize } from './product-similar.js';

export function createSaleCatalog({ $, esc, state, money, getDataVersion, getProductGroups, addToCart, playSoundEffect, saveState, renderCart, animateCart, notify }) {
  // สถานะการเลือกหมวดหมู่และหน้ารายการสินค้า
  let activeCategory = null;
  let activeSaleGroupId = null;
function getVariantRows() {
  return state.products.filter(p => p.active !== false).flatMap(product => (product.variants || []).filter(v => v.active !== false).map(variant => ({ product, variant })));
}

function renderCategories() {
  const roots = state.categories.filter(c => !c.parentId).sort((a,b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const selectedChild = state.categories.find(c => c.id === activeCategory && c.parentId);
  const childParentId = selectedChild?.parentId || activeCategory;
  const children = childParentId ? state.categories.filter(c => c.parentId === childParentId) : [];
  const buttons = [
    `<button class="chip ${activeCategory === null ? 'active' : ''}" data-category="">ทั้งหมด</button>`,
    ...roots.map(c => `<button class="chip ${activeCategory === c.id || (selectedChild && selectedChild.parentId === c.id) ? 'active' : ''}" data-category="${esc(c.id)}">${esc(c.icon || '📁')} ${esc(c.name)}</button>`),
    ...children.map(c => `<button class="chip ${activeCategory === c.id ? 'active' : ''}" data-category="${esc(c.id)}">↳ ${esc(c.name)}</button>`)
  ];
  $('sale-categories').innerHTML = buttons.join('');
}

function selectCategory(id) {
  activeCategory = id || null;
  activeSaleGroupId = null;
  salePage = 1;
  renderCategories(); renderSaleProducts();
}

// ---- หน้าขาย: ดัชนีค้นหา + แสดงทีละหน้า (เลือกได้ 50,100,200,500,1000,ทั้งหมด) + การ์ดกลุ่มสินค้า ----
let salePage = 1;
const saleIndex = { version: -1, rows: [], byVariant: new Map() };

function getSalePageSize(total) {
  const el = $('sale-page-size');
  const val = el ? el.value : '50';
  if (val === 'all') return Math.max(1, total);
  return Math.max(1, Number(val) || 50);
}

function buildSaleIndex() {
  const rows = [], byVariant = new Map();
  for (const product of state.products) {
    if (product.active === false) continue;
    for (const variant of product.variants || []) {
      if (variant.active === false) continue;
      const text = [product.name, product.code, ...(product.tags || []), variant.name, variant.barcode, variant.sku, ...(variant.fractions || []).flatMap(f => [f.name, f.barcode])]
        .map(v => String(v || '')).join('\u0001').toLocaleLowerCase('th');
      const entry = { product, variant, text };
      rows.push(entry); byVariant.set(variant.id, entry);
    }
  }
  rows.sort(compareBySize);
  saleIndex.rows = rows; saleIndex.byVariant = byVariant; saleIndex.version = getDataVersion();
}

function ensureSaleIndex() { if (saleIndex.version !== getDataVersion()) buildSaleIndex(); }

const childName = (product, variant) => variant.name && variant.name !== 'ปกติ' ? `${product.name} (${variant.name})` : product.name;
const sizeValue = v => { const m = String(v.name || '').match(/^(?:(\d+)-)?(\d+(?:\.\d+)?)(?:\/(\d+))?/); return m ? Number(m[1] || 0) + Number(m[2]) / Number(m[3] || 1) : 0; };
const imageOf = (product, variant) => { const v = variant.imageLocalData || variant.imageUrl || product.imageLocalData || product.imageUrl || ''; return /^(https?:\/\/|data:image\/|blob:)/i.test(String(v)) ? v : ''; };

function childButtons(product, variant) {
  return `<button class="btn" data-add="${esc(variant.id)}" style="text-align:left"><b>${esc(childName(product, variant))}</b><br>${money(variant.price)} · คงเหลือ ${Number(variant.stock || 0).toLocaleString('th-TH')}</button>` +
    (variant.fractions || []).map(f => `<button class="chip" data-add-fraction="${esc(f.id)}" data-variant="${esc(variant.id)}">✂ ${esc(f.name)} · ${money(f.price)}</button>`).join('');
}

// การ์ดสินค้าแม่ (หลายขนาด) ไม่มีราคาและขายตรงไม่ได้ ต้องเลือกสินค้าลูกก่อน
function saleCardHtml({ product, variants }) {
  const single = variants.length === 1 ? variants[0] : null;
  const img = imageOf(product, variants[0]);
  const title = single ? childName(product, single) : `${product.name} (${variants.length} ขนาด)`;
  return `<div class="product-card">
    <button class="product-main" ${single ? `data-add="${esc(single.id)}"` : `data-sizes="${esc(product.id)}"`} style="display:block;width:100%;padding:0;text-align:left;background:transparent;color:inherit">
      ${img ? `<img src="${esc(img)}" alt="${esc(product.name)}" loading="lazy" decoding="async">` : '<div style="height:105px;display:grid;place-items:center;background:#eff6ff;font-size:30px">📦</div>'}
      <div class="pbody"><div class="pname">${esc(title)}</div>${single ? `<div class="price">${money(single.price)}</div><div class="stock">คงเหลือ ${Number(single.stock || 0).toLocaleString('th-TH')}</div>` : '<div class="stock">แตะเพื่อเลือกขนาด</div>'}</div>
    </button>
    ${single && (single.fractions || []).length ? `<div style="padding:0 8px 8px;display:grid;gap:5px">${single.fractions.map(f => `<button class="chip" data-add-fraction="${esc(f.id)}" data-variant="${esc(single.id)}">✂ ${esc(f.name)} · ${money(f.price)}</button>`).join('')}</div>` : ''}
  </div>`;
}

function openSizes(productId) {
  const rows = saleIndex.rows.filter(r => r.product.id === productId);
  if (!rows.length) return;
  rows.sort((x, y) => sizeValue(x.variant) - sizeValue(y.variant));
  const root = $('modal-root');
  root.innerHTML = `<div class="modal"><div class="modal-box stack"><div class="row between"><b>${esc(rows[0].product.name)}</b><button class="btn small" data-close>ปิด</button></div>${rows.map(r => childButtons(r.product, r.variant)).join('')}</div></div>`;
  root.querySelector('[data-close]').onclick = () => { root.innerHTML = ''; };
  root.querySelectorAll('[data-add],[data-add-fraction]').forEach(b => { b.onclick = async () => { await handleSaleGridClick({ target: b }); root.innerHTML = ''; }; });
}

function renderSaleProducts() {
  ensureSaleIndex();
  const tokens = $('sale-search').value.trim().toLocaleLowerCase('th').split(/\s+/).filter(Boolean);
  let categorySet = null;
  if (activeCategory) {
    categorySet = new Set([activeCategory]);
    for (const c of state.categories) if (c.parentId === activeCategory) categorySet.add(c.id);
  }
  const all = new Map(), matched = new Set();
  for (const { product, variant, text } of saleIndex.rows) {
    if (categorySet && !(product.categoryIds || []).some(id => categorySet.has(id))) continue;
    if (!all.has(product.id)) all.set(product.id, { product, variants: [] });
    all.get(product.id).variants.push(variant);
    if (tokens.every(token => text.includes(token))) matched.add(product.id);
  }
  const items = [...all.values()].filter(item => matched.has(item.product.id));
  items.forEach(item => item.variants.sort((x, y) => sizeValue(x) - sizeValue(y)));
  const pageSize = getSalePageSize(items.length);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  salePage = Math.min(Math.max(1, salePage), pageCount);
  const first = (salePage - 1) * pageSize;
  const visible = items.slice(first, first + pageSize);
  $('sale-products').innerHTML = visible.length ? visible.map(saleCardHtml).join('') : '<div class="empty" style="grid-column:1/-1">ไม่พบสินค้า</div>';
  $('sale-page-label').textContent = `แสดง ${items.length ? first + 1 : 0}-${first + visible.length} จาก ${items.length.toLocaleString('th-TH')} รายการ · หน้า ${salePage}/${pageCount}`;
  $('sale-page-prev').disabled = salePage <= 1;
  $('sale-page-next').disabled = salePage >= pageCount;
  $('sale-pager').classList.toggle('hidden', items.length <= pageSize);
}

function changeSalePage(delta) {
  salePage = Math.max(1, salePage + delta);
  renderSaleProducts();
  $('sale-products').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function handleSaleGridClick(event) {
  const parent = event.target.closest('[data-sizes]');
  if (parent) { ensureSaleIndex(); openSizes(parent.dataset.sizes); return; }
  const fractionButton = event.target.closest('[data-add-fraction]');
  const addButton = fractionButton ? null : event.target.closest('[data-add]');
  const variantId = fractionButton?.dataset.variant || addButton?.dataset.add;
  if (!variantId) return;
  ensureSaleIndex();
  const entry = saleIndex.byVariant.get(variantId);
  if (!entry) return;
  const fraction = fractionButton ? entry.variant.fractions?.find(f => f.id === fractionButton.dataset.addFraction) : null;
  if (fractionButton && !fraction) return;
  try {
    addToCart(entry.variant, entry.product, fraction);
    playSoundEffect('price', state.settings.soundEnabled);
    await saveState();
    renderCart(); animateCart();
  } catch (error) {
    notify(error.message || String(error), 'warning');
  }
}


  // ส่งฟังก์ชันให้ app.js เรียกใช้ โดยไม่เปิดเผยตัวแปรภายใน
  return {
    getVariantRows, renderCategories, selectCategory, renderSaleProducts, changeSalePage, handleSaleGridClick,
    resetPage() { salePage = 1; },
    clearSelection() { activeCategory = null; activeSaleGroupId = null; salePage = 1; },
    clearCategory(id) { if (activeCategory === id) activeCategory = null; },
    clearGroup() { activeSaleGroupId = null; salePage = 1; },
    getActiveCategory() { return activeCategory; },
    getActiveGroup() { return activeSaleGroupId; }
  };
}
