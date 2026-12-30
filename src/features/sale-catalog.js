// หน้าที่ไฟล์: แสดงและค้นหาสินหน้าเครื่องขาย
// ========================================
// ระบบแสดงสินค้าในหน้าขาย
// ทำหน้าที่กรองหมวดหมู่ ค้นหา แบ่งหน้า และเพิ่มสินค้าลงตะกร้า
// ========================================
import { compareBySize, parseName } from './product-similar.js';
import { autoSaleGroups, buildAutomaticSaleGroups, getEntrySize } from './auto-sale-groups.js';

export function createSaleCatalog({ $, esc, state, money, getDataVersion, getProductGroups, addToCart, playSoundEffect, saveState, renderCart, animateCart, notify }) {
  // สถานะการเลือกหมวดหมู่และหน้ารายการสินค้า
  let activeCategory = null;
  let activeSaleGroupId = null;

  function getVariantRows() {
    return state.products.filter(p => p.active !== false).flatMap(product => (product.variants || []).filter(v => v.active !== false).map(variant => ({ product, variant })));
  }

  function renderCategories() {
    const roots = state.categories
      .filter(c => !c.parentId)
      .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));

    const selectedCat = state.categories.find(c => c.id === activeCategory);
    const activeRootId = selectedCat ? (selectedCat.parentId || selectedCat.id) : null;
    const children = activeRootId
      ? state.categories
          .filter(c => c.parentId === activeRootId)
          .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0))
      : [];

    // แถวที่ 1: หมวดหมู่หลัก (Root Categories)
    const rootButtons = [
      `<button class="chip root-chip ${activeCategory === null ? 'active' : ''}" data-category="">🏠 ทั้งหมด</button>`,
      ...roots.map(c => {
        const isActive = activeRootId === c.id;
        return `<button class="chip root-chip ${isActive ? 'active' : ''}" data-category="${esc(c.id)}">${esc(c.icon || '📁')} ${esc(c.name)}</button>`;
      })
    ].join('');

    // แถวที่ 2: หมวดหมู่รอง (Sub-categories) แสดงเมื่อมีการเลือกหมวดหลักที่มีหมวดย่อย
    let subBarHtml = '';
    if (children.length > 0) {
      const parentObj = roots.find(r => r.id === activeRootId);
      const subButtons = [
        `<button class="chip sub-chip ${activeCategory === activeRootId ? 'active' : ''}" data-category="${esc(activeRootId)}">ทั้งหมดใน${esc(parentObj?.name || 'หมวดนี้')}</button>`,
        ...children.map(c => `<button class="chip sub-chip ${activeCategory === c.id ? 'active' : ''}" data-category="${esc(c.id)}">${esc(c.icon || '↳')} ${esc(c.name)}</button>`)
      ].join('');
      subBarHtml = `<div class="sub-category-strip" role="group" aria-label="หมวดหมู่ย่อย">${subButtons}</div>`;
    }

    $('sale-categories').innerHTML = `
      <div class="root-category-strip">${rootButtons}</div>
      ${subBarHtml}
    `;
  }

  function selectCategory(id) {
    activeCategory = id || null;
    activeSaleGroupId = null;
    salePage = 1;
    renderCategories();
    renderSaleProducts();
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

  function saleGroupCardHtml(group, count, minPrice, maxPrice, coverUrl) {
    const priceLabel = minPrice === maxPrice ? money(minPrice) : `${money(minPrice)} - ${money(maxPrice)}`;
    return `
      <div class="product-card group-card">
        <button class="product-main" data-open-group="${esc(group.id)}" style="display:block;width:100%;padding:0;text-align:left;background:transparent;color:inherit">
          ${coverUrl ? `<img src="${esc(coverUrl)}" alt="${esc(group.name)}" loading="lazy" decoding="async">` : '<div class="card-placeholder group-bg">🗂️</div>'}
          <div class="pbody">
            <div class="pname">${esc(group.name)}</div>
            <div class="group-badge">กลุ่มสินค้า · ${count} รายการ</div>
            <div class="price">${priceLabel}</div>
          </div>
        </button>
      </div>`;
  }

  function saleCardHtml({ product, variant }, showSize = false) {
    const candidate = variant.imageLocalData || variant.imageUrl || product.imageLocalData || product.imageUrl || '';
    const img = /^(https?:\/\/|data:image\/|blob:)/i.test(String(candidate)) ? candidate : '';
    const stockNum = Number(variant.stock || 0);
    const lowStock = stockNum <= 5;
    return `
      <div class="product-card">
        <button class="product-main" data-add="${esc(variant.id)}" style="display:block;width:100%;padding:0;text-align:left;background:transparent;color:inherit">
          ${img ? `<img src="${esc(img)}" alt="${esc(product.name)}" loading="lazy" decoding="async">` : '<div class="card-placeholder">📦</div>'}
          <div class="pbody">
            <div class="pname">${esc(product.name)}${showSize && !parseName(product.name).size && getEntrySize({ product, variant }) ? ` · ${esc(getEntrySize({ product, variant }))}` : (!showSize && variant.name && variant.name !== 'ปกติ' ? ` · ${esc(variant.name)}` : '')}</div>
            <div class="price">${money(variant.price)}</div>
            <div class="stock ${lowStock ? 'low' : ''}">คงเหลือ ${stockNum.toLocaleString('th-TH')}</div>
          </div>
        </button>
        ${(variant.fractions || []).length ? `<div class="fraction-list">${variant.fractions.map(f => `<button class="chip fraction-chip" data-add-fraction="${esc(f.id)}" data-variant="${esc(variant.id)}">✂ ${esc(f.name)} · ${money(f.price)}</button>`).join('')}</div>` : ''}
      </div>`;
  }

  function renderSaleProducts() {
    // หน้าที่ซ่อนอยู่ไม่ต้องวาด: openPage จะวาดใหม่เมื่อเปิดหน้า
    if ($('page-sale')?.classList.contains?.('active') === false) return;
    ensureSaleIndex();
    const rawQuery = $('sale-search').value.trim();
    const tokens = rawQuery.toLocaleLowerCase('th').split(/\s+/).filter(Boolean);
    let categorySet = null;
    if (activeCategory) {
      categorySet = new Set([activeCategory]);
      for (const c of state.categories) if (c.parentId === activeCategory) categorySet.add(c.id);
    }
    const groupBanner = $('sale-group-banner');
    const groupNameEl = $('sale-group-name');
    const filtered = saleIndex.rows.filter(({ product, text }) =>
      (!categorySet || (product.categoryIds || []).some(id => categorySet.has(id))) && tokens.every(token => text.includes(token)));
    const groups = buildAutomaticSaleGroups(filtered);
    let displayItems = [];

    if (activeSaleGroupId) {
      const group = autoSaleGroups.get(activeSaleGroupId);
      if (!group) activeSaleGroupId = null;
      else {
        if (groupBanner) groupBanner.classList.remove('hidden');
        if (groupNameEl) groupNameEl.textContent = group.name;
        displayItems = group.entries.filter(({ product, text }) =>
          (!categorySet || (product.categoryIds || []).some(id => categorySet.has(id))) && tokens.every(token => text.includes(token)))
          .map(entry => ({ kind:'product', entry, showSize:true }));
      }
    }

    if (!activeSaleGroupId) {
      if (groupBanner) groupBanner.classList.add('hidden');
      const groupedIds = new Set();
      if (!tokens.length) {
        for (const group of groups) {
          const members = group.entries;
          const prices = members.map(item => Number(item.variant.price || 0));
          const minPrice = Math.min(...prices), maxPrice = Math.max(...prices);
          const cover = members[0].product.imageLocalData || members[0].product.imageUrl || '';
          displayItems.push({ kind:'group', group, count:members.length, minPrice, maxPrice, cover });
          group.productIds.forEach(id => groupedIds.add(id));
        }
      }
      for (const entry of filtered) {
        if (!groupedIds.has(entry.product.id)) displayItems.push({ kind:'product', entry });
      }
    }

    const pageSize = getSalePageSize(displayItems.length);
    const pageCount = Math.max(1, Math.ceil(displayItems.length / pageSize));
    salePage = Math.min(Math.max(1, salePage), pageCount);
    const first = (salePage - 1) * pageSize;
    const visible = displayItems.slice(first, first + pageSize);

    $('sale-products').innerHTML = visible.length
      ? visible.map(item => item.kind === 'group'
          ? saleGroupCardHtml(item.group, item.count, item.minPrice, item.maxPrice, item.cover)
          : saleCardHtml(item.entry, item.showSize)).join('')
      : '<div class="empty" style="grid-column:1/-1">ไม่พบสินค้าในหมวดหมู่นี้</div>';

    $('sale-page-label').textContent = `แสดง ${displayItems.length ? first + 1 : 0}-${first + visible.length} จาก ${displayItems.length.toLocaleString('th-TH')} รายการ · หน้า ${salePage}/${pageCount}`;
    $('sale-page-prev').disabled = salePage <= 1;
    $('sale-page-next').disabled = salePage >= pageCount;
    $('sale-pager').classList.toggle('hidden', displayItems.length <= pageSize);
  }

  function changeSalePage(delta) {
    salePage = Math.max(1, salePage + delta);
    renderSaleProducts();
    $('sale-products').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  async function handleSaleGridClick(event) {
    const groupButton = event.target.closest('[data-open-group]');
    if (groupButton) {
      activeSaleGroupId = groupButton.dataset.openGroup;
      salePage = 1;
      renderSaleProducts();
      return;
    }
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
