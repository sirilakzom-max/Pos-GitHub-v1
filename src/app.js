import { createProductConflictManager } from './features/product-conflicts.js';
// หน้าที่ไฟล์: จุดเริ่มต้นโปรแกรม เชื่อมโมดูลและควบคุมหน้าจอ
// ไฟล์หลัก: ประกอบโมดูลและเชื่อมเหตุการณ์ของหน้าจอทั้งหมด
import { initA11y } from './ui/a11y.js';
import { createPurchasing } from './features/purchasing.js';
import { createCustomerPayments } from './features/customer-payments.js';
import { createSupplierPayments } from './features/supplier-payments.js';
import { createReturns } from './features/returns.js';
import { createCashManagement } from './features/cash-management.js';
import { createCart } from './features/cart.js';
import { showError, logError, getErrors, clearErrors, onErrorsChange } from './services/error-log.js';
import { APP_VERSION, SCHEMA_VERSION, money, newId, roundMoney, todayKey } from './core/config.js';
import { clearGroups, groupsDirty, readGroups, writeGroups } from './services/group-store.js';
import { requirePin } from './features/pin.js';
import { loadLocalState, saveState, getState, pullMasterData, addProduct, addCustomer, addSupplier, addCategory, addToCart, cartTotals, prepareLocalSale, commitSaleTransaction, commitOperationState, getDataVersion, bumpDataVersion, validateCartQuantity, pruneSyncedBills } from './data/repository.js';
import { getSupabaseConfig, saveSupabaseConfig, getSupabase, getSession, signIn, signOut, bootstrapOwner } from './data/supabase.js';
import { getDeviceId } from './core/device.js';
import { enqueueOperation, flushSync, syncStatus, listQueuedOperations, retryQueuedOperation, removeQueuedOperation, pauseSync } from './services/sync-engine.js';
import { createBackup } from './features/backup.js';
import { importImages } from './services/image-import.js';
import { queueList, queueClear } from './data/idb.js';
import { createProducts } from './features/products.js';
import { createHistoryFeature } from './features/history.js';
import { playSoundEffect } from './services/sound-effects.js';
import { createSaleCatalog } from './features/sale-catalog.js';
import { createBillHistory } from './features/bill-history.js';
import { isValidPromptPayId } from './services/promptpay.js';
import { createSales } from './features/sales.js';
import { bindAuthControls, loadSavedAuthConfig } from './features/auth-screen.js';

let renderPurchasing, addSupplierDialog, receiveGoodsDialog;
let animateCart, showCart, renderCart, updatePaymentFields;
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const state = getState();
let activePage = 'sale';
let ownerId = null;
const debounce = (fn, ms) => { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); }; };
let toastTimer;

const getProductGroups = readGroups;
const saveProductGroups = groups => writeGroups(groups, { dirty: true });

function notify(message, type = 'success') {
  if (type === 'warning') playSoundEffect('warning', state.settings.soundEnabled);
  if (!state.settings.notificationsEnabled) return;
  const toast = $('app-toast');
  toast.textContent = message;
  toast.className = `app-toast ${type}`;
  requestAnimationFrame(() => toast.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

// รวมรายการซิงก์ที่ล้มเหลว (จากคิว) กับข้อผิดพลาดอื่น ๆ ไว้ที่เดียว และติดตัวเลขที่ปุ่มเมนู
async function renderErrorCenter() {
  const failed = (await listQueuedOperations()).filter(item => item.status === 'failed');
  const conflicts = state.products.filter(product => product.syncConflict);
  const rows = [
    ...(conflicts.length ? [{ source:'ข้อมูลสินค้าขัดแย้ง', message:`มีสินค้า ${conflicts.length} รายการที่ถูกแก้จากอุปกรณ์อื่นด้วย ระบบหยุดส่งข้อมูลสินค้ารายการเหล่านี้เพื่อป้องกันการเขียนทับ กรุณากดปุ่มซิงก์เพื่อเลือกข้อมูลที่จะใช้`, count:conflicts.length }] : []),
    ...failed.map(item => ({ source: 'รายการซิงก์ค้าง', message: item.lastError || 'ไม่ทราบสาเหตุ', count: 1 })),
    ...getErrors()
  ];
  $('error-center').innerHTML = rows.map(row => `<div class="notice error"><b>${esc(row.source)}</b>${row.count > 1 ? ` ×${row.count}` : ''}${row.at ? ` · ${new Date(row.at).toLocaleString('th-TH')}` : ''}<br>${esc(row.message)}</div>`).join('') || '<div class="muted">ไม่พบข้อผิดพลาด</div>';
  const nav = document.querySelector('.nav-btn[data-page="analyzer"] b');
  if (nav) nav.textContent = rows.length ? `⚠️${rows.length}` : '📊';
}

function showMessage(message, isError = false) {
  const node = $('auth-message');
  if (!node) return alert(message);
  node.textContent = message;
  node.classList.toggle('error', isError);
  node.classList.remove('hidden');
}

function setNetworkState() {
  const dot = $('network-dot'), label = $('network-label');
  if (!dot || !label) return;
  dot.className = `online ${navigator.onLine ? 'on' : 'off'}`;
  label.textContent = navigator.onLine ? 'ออนไลน์' : 'ออฟไลน์';
}

function openPage(name) {
  document.querySelectorAll('.nav-btn').forEach(b => b.dataset.page === name ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  activePage = name;
  document.querySelectorAll('.page').forEach(page => page.classList.toggle('active', page.id === `page-${name}`));
  document.querySelectorAll('.nav-btn').forEach(button => button.classList.toggle('active', button.dataset.page === name));
  if (name === 'sale') renderSaleProducts();
  if (name === 'products') productManagement.renderProducts();
  if (name === 'customers') renderCustomers();
  if (name === 'purchasing') renderPurchasing();
  if (name === 'settings') renderSettings();
  if (name === 'analyzer') { renderSettings(); renderErrorCenter(); }
}

function renderCustomers() {
  const query = ($('customer-filter').value || '').trim().toLocaleLowerCase('th');
  const rows = state.customers.filter(c => [c.name,c.phone].some(x => String(x || '').toLocaleLowerCase('th').includes(query)));
  $('customer-table').innerHTML = rows.map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.phone || '-')}</td><td>${money(c.debt)}</td><td><button class="btn small" data-customer="${esc(c.id)}">รับชำระ</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">ไม่มีข้อมูลลูกค้า</td></tr>';
  $('customer-table').querySelectorAll('[data-customer]').forEach(button => button.addEventListener('click', () => receiveCustomerPayment(button.dataset.customer)));
}

function renderSettings() {
  $('prevent-negative-stock').checked = !!state.settings.preventNegativeStock;
  $('notifications-enabled').checked = state.settings.notificationsEnabled !== false;
  $('sound-enabled').checked = !!state.settings.soundEnabled;
  $('store-name').value = state.storeName || '';
  $('store-address').value = state.storeAddress || '';
  $('promptpay-id').value = state.promptPayId || '';
  const roots = state.categories.filter(c => !c.parentId);
  $('category-parent').innerHTML = '<option value="">หมวดหมู่หลัก</option>' + roots.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  const categoryRows = [...roots, ...state.categories.filter(c => c.parentId)];
  $('category-list').innerHTML = categoryRows.length ? `<div class="table-wrap"><table><thead><tr><th>หมวดหมู่</th><th>สินค้าในหมวด</th><th>จัดการ</th></tr></thead><tbody>${categoryRows.map(c => {
    const items = state.products.filter(p => (p.categoryIds || []).includes(c.id));
    const parent = state.categories.find(x => x.id === c.parentId);
    return `<tr><td>${c.parentId ? '↳ ' : ''}${esc(c.name)}${parent ? `<br><small>${esc(parent.name)}</small>` : ''}</td><td><details><summary>${items.length} สินค้า · ดูรายการ</summary>${items.map(p => `<div>${esc(p.name)} ${p.active === false ? '(เลิกขาย)' : ''}</div>`).join('') || 'ไม่มีสินค้า'}</details></td><td><div class="row"><button class="btn small" data-rename-cat="${esc(c.id)}">เปลี่ยนชื่อ</button><button class="btn small danger" data-del-cat="${esc(c.id)}">ลบ</button></div></td></tr>`;
  }).join('')}</tbody></table></div>` : '<div class="muted">ยังไม่มีหมวดหมู่</div>';
  $('category-list').querySelectorAll('[data-rename-cat]').forEach(button => button.addEventListener('click', async () => {
    const c = state.categories.find(item => item.id === button.dataset.renameCat);
    if (!c) return;
    const value = prompt('ชื่อหมวดหมู่ใหม่', c.name);
    if (value === null) return;
    const name = value.trim();
    if (!name || name === c.name) return;
    if (state.categories.some(x => x.id !== c.id && (x.parentId || null) === (c.parentId || null) && x.name.trim().toLocaleLowerCase('th') === name.toLocaleLowerCase('th'))) { alert('ชื่อหมวดหมู่ซ้ำในระดับเดียวกัน'); return; }
    if (!await requirePin(state, 'เปลี่ยนชื่อหมวดหมู่')) return;
    const old = c.name; c.name = name; c.dirty = true;
    try { await saveState({ categories:[c], meta:false }); }
    catch (error) { c.name = old; alert('บันทึกไม่สำเร็จ: ' + error.message); return; }
    bumpDataVersion(); renderSettings(); renderCategories(); renderSaleProducts(); await safeSync();
  }));
  $('category-list').querySelectorAll('[data-del-cat]').forEach(button => button.addEventListener('click', async () => {
    const id = button.dataset.delCat;
    if (state.categories.some(c => c.parentId === id) || state.products.some(p => (p.categoryIds || []).includes(id))) {
      alert('หมวดหมู่นี้ยังมีสินค้า หรือหมวดหมู่ย่อย กรุณาย้ายออกก่อนลบ'); return;
    }
    if (!confirm('ลบหมวดหมู่นี้?')) return;
    if (!await requirePin(state, 'ลบหมวดหมู่')) return;
    state.categories = state.categories.filter(c => c.id !== id).map(c => c.parentId === id ? {...c,parentId:null,dirty:true} : c);
    const touchedProducts = [];
    state.products.forEach(p => { if ((p.categoryIds || []).includes(id)) { p.categoryIds = p.categoryIds.filter(x => x !== id); p.dirty = true; touchedProducts.push(p); } });
    saleCatalog.clearCategory(id);
    await enqueueOperation({ type:'delete-entity', args:{ p_kind:'category', p_id:id, p_note:'ลบหมวดหมู่จากหน้าตั้งค่า' } });
    bumpDataVersion();
    await saveState({ categories:true, products:touchedProducts, meta:false }); renderSettings(); renderCategories(); renderSaleProducts(); await safeSync();
  }));
  $('device-info').textContent = `รหัสอุปกรณ์: ${getDeviceId()} · SMART-POS ${APP_VERSION}`;
}

async function factoryResetKeepOwner() {
  const input = prompt('คำเตือน: การคืนค่าเริ่มต้นจะลบข้อมูลทั้งหมดในเครื่อง (สินค้า, หมวดหมู่, กลุ่มสินค้า, ลูกค้า, ผู้จำหน่าย, บิล, ประวัติการขาย, รายการเงินสด และคิวซิงก์)\n\nระบบจะคงไว้เฉพาะบัญชีเจ้าของร้านเท่านั้น\nพิมพ์คำว่า RESET เพื่อยืนยัน:');
  if (!input || input.trim().toUpperCase() !== 'RESET') return;
  const unsent = (await queueList()).length + ['products','categories','customers','suppliers'].reduce((n, key) => n + state[key].filter(row => row.dirty || !row.serverSynced).length, 0) + (groupsDirty() ? 1 : 0);
  if (unsent) return alert(`ยังมีข้อมูลไม่ได้ส่งขึ้นเซิร์ฟเวอร์ ${unsent} รายการ กรุณาซิงก์ให้ครบก่อนคืนค่าเริ่มต้น`);
  if (!await requirePin(state, 'คืนค่าเริ่มต้น')) return;

  await clearLocalBusinessState();
  notify('คืนค่าเริ่มต้นเรียบร้อยแล้ว (เหลือไว้เฉพาะบัญชีเจ้าของร้าน)');
}

async function clearLocalBusinessState() {
  const preservedOwnerId = state.ownerId;
  const preservedOwnerName = state.ownerName || '';

  state.products = [];
  state.categories = [];
  state.customers = [];
  state.suppliers = [];
  state.bills = [];
  state.salesHistory = [];
  state.cashEntries = [];
  state.purchaseHistory = [];
  state.payables = [];
  state.cart = [];
  state.heldBills = [];
  state.pendingReturns = [];
  state.pullCursors = {};
  state.lastPulledAt = null;
  state.syncPaused = false;

  state.ownerId = preservedOwnerId;
  state.ownerName = preservedOwnerName;

  saleCatalog.clearSelection();
  clearGroups();
  await queueClear();
  bumpDataVersion();
  await saveState({
    products: true, categories: true, customers: true, suppliers: true,
    bills: true, salesHistory: true, cashEntries: true, purchaseHistory: true, payables: true
  });
  updateCustomerSelect();
  renderCategories();
  renderSaleProducts();
  productManagement.renderProducts();
  renderCustomers();
  renderSettings();
  renderCart();
  refreshHistoryIfVisible();
}

async function forceFactoryResetAll() {
  const unsent = (await queueList()).length + ['products','categories','customers','suppliers'].reduce((n, key) => n + state[key].filter(row => row.dirty || !row.serverSynced).length, 0) + (groupsDirty() ? 1 : 0);
  const input = prompt(`คำเตือนขั้นสูงสุด: การบังคับคืนค่าเริ่มต้นจะลบข้อมูลทั้งหมดทั้งบนฐานข้อมูล Supabase และในเครื่องนี้ทันที (ข้ามรายการรอซิงก์ ${unsent} รายการ)

ระบบจะคงไว้เฉพาะบัญชีเจ้าของร้านเท่านั้น
พิมพ์คำว่า RESET ALL เพื่อยืนยัน:`);
  if (!input || input.trim().toUpperCase() !== 'RESET ALL') return;
  if (!await requirePin(state, 'บังคับคืนค่าเริ่มต้นทั้งฐานข้อมูลและในเครื่อง')) return;
  if (!navigator.onLine) return alert('กรุณาเชื่อมต่ออินเทอร์เน็ตก่อนล้างข้อมูลบนฐานข้อมูล Supabase');
  const client = await getSupabase();
  if (!client) return alert('ยังไม่ได้เชื่อมต่อฐานข้อมูล Supabase');

  const wasPaused = state.syncPaused;
  await pauseSync();
  try {
    const { error } = await client.rpc('force_factory_reset', { p_confirm: 'RESET ALL' });
    if (error) {
      if (/force_factory_reset|schema cache|Could not find the function/i.test(String(error.message || ''))) {
        throw new Error('ยังไม่ได้ติดตั้งฟังก์ชัน force_factory_reset บน Supabase กรุณารันไฟล์ sql/add-force-factory-reset.sql ใน SQL Editor ก่อน');
      }
      throw error;
    }
    await clearLocalBusinessState();
    notify('บังคับคืนค่าเริ่มต้นทั้งฐานข้อมูลและในเครื่องเรียบร้อยแล้ว');
  } catch (error) {
    state.syncPaused = wasPaused;
    throw error;
  }
}

function modalForm(title, fields, onSave) {
  const root = $('modal-root');
  root.innerHTML = `<div class="modal"><form class="modal-box stack" id="data-form"><div class="row between"><h2 style="margin:0;font-size:18px">${esc(title)}</h2><button type="button" class="btn small" id="modal-close">ปิด</button></div>${fields}<div id="form-error" class="notice error hidden"></div><button class="btn primary" type="submit">บันทึก</button></form></div>`;
  $('modal-close').onclick = () => root.innerHTML = '';
  const form = $('data-form');
  let saving = false;
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving) return;
    saving = true;
    const submit = form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await onSave(new FormData(form));
      if (form.isConnected) root.innerHTML = '';
    } catch (error) {
      if (form.isConnected) {
        const message = form.querySelector('#form-error');
        message.textContent = error.message || String(error);
        message.classList.remove('hidden');
      }
    } finally {
      saving = false;
      if (submit) submit.disabled = false;
    }
  };
}

function addCustomerDialog() {
  modalForm('เพิ่มลูกค้า', `
    <label class="stack">ชื่อลูกค้า<input class="field" name="name" required></label>
    <label class="stack">เบอร์โทรศัพท์<input class="field" name="phone"></label>
    <label class="stack">ที่อยู่<textarea class="field" name="address" rows="2"></textarea></label>
    <label class="stack">วงเงินเครดิต<input class="field" name="limit" type="number" min="0" step="0.01" value="50000"></label>`, async form => {
      const customer = addCustomer({ name:form.get('name'), phone:form.get('phone'), address:form.get('address'), creditLimit:form.get('limit') });
      await saveState({ customers:[customer], meta:false }); updateCustomerSelect(); renderCustomers(); await safeSync();
    });
}

function updateCustomerSelect() {
  $('sale-customer').innerHTML = '<option value="">เลือกลูกค้า</option>' + state.customers.filter(c => c.active !== false).map(c => `<option value="${esc(c.id)}">${esc(c.name)} · หนี้ ${money(c.debt)}</option>`).join('');
}

async function openSyncFailureManager() {
  const operations = (await listQueuedOperations()).filter(item => item.status === 'failed');
  if (!operations.length) {
    const status = await syncStatus();
    if (status.lastError) { showError(`ซิงก์ข้อมูลหลักไม่สำเร็จ: ${status.lastError}`, 'ซิงก์'); return; }
    return safeSync();
  }
  const root = $('modal-root');
  root.innerHTML = `<div class="modal"><div class="modal-box stack"><div class="row between"><b>รายการซิงก์ที่มีปัญหา</b><button class="btn small" id="sync-fail-close">ปิด</button></div><div id="sync-fail-list" class="stack"></div></div></div>`;
  $('sync-fail-close').onclick = () => root.innerHTML = '';
  const list = $('sync-fail-list');
  for (const operation of operations) {
    const row = document.createElement('div'); row.className = 'card stack';
    const title = operation.type === 'sale' ? `บิล ${operation.billNumber}` : operation.type === 'return' ? `คืนสินค้าบิล ${operation.args.p_bill_id}` : ['cash-entry','customer-payment'].includes(operation.type) ? 'รายการเงินสด / รับชำระหนี้' : 'รายการข้อมูล';
    row.innerHTML = `<b>${esc(title)}</b><div class="notice error">${esc(operation.lastError || 'ไม่ทราบสาเหตุ')}</div><div class="row"><button class="btn primary grow" data-retry="${esc(operation.id)}">ลองซิงก์ใหม่</button>${['sale','cash-entry','customer-payment','return'].includes(operation.type) ? `<button class="btn danger" data-discard="${esc(operation.id)}">ยกเลิก</button>` : ''}</div>`;
    list.appendChild(row);
  }
  list.querySelectorAll('[data-retry]').forEach(button => button.onclick = async () => {
    button.disabled = true;
    try { await retryQueuedOperation(button.dataset.retry); await safeSync(); await openSyncFailureManager(); }
    catch (error) { showError(error); }
  });
  list.querySelectorAll('[data-discard]').forEach(button => button.onclick = async () => {
    const operation = operations.find(item => item.id === button.dataset.discard);
    if (!operation || !confirm('ยกเลิกรายการนี้หรือไม่? รายการจะไม่ถูกส่งไป Supabase')) return;
    if (operation.type === 'sale' && !confirm('บิลนี้อาจรับเงินและส่งของไปแล้ว การยกเลิกจะลบบิลออกจากเครื่อง ยืนยันหรือไม่?')) return;
    if (!await requirePin(state, 'ยกเลิกรายการค้างส่ง')) return;
    const changes = { products:new Map(), customers:new Map(), salesHistory:new Map(), del:{ bills:[], cashEntries:[] } };
    const stockOf = (variantId) => {
      const product = state.products.find(p => p.variants.some(v => v.id === variantId));
      return { product, variant:product?.variants.find(v => v.id === variantId) };
    };
    if (operation.type === 'sale') {
      const bill = state.bills.find(row => row.billNumber === operation.billNumber);
      if (bill) {
        for (const item of bill.items) {
          const { product, variant } = stockOf(item.variant_id);
          const fraction = variant?.fractions?.find(f => f.id === item.fraction_id);
          if (variant) { variant.stock = Number(variant.stock || 0) + (item.fraction_id ? Number(item.quantity) / Number(fraction?.ratio || 1) : Number(item.quantity)); changes.products.set(product.id, product); }
        }
        if (bill.method === 'CREDIT' && bill.customerId) {
          const customer = state.customers.find(c => c.id === bill.customerId);
          if (customer) { customer.debt = roundMoney(Math.max(0, Number(customer.debt || 0) - bill.total)); changes.customers.set(customer.id, customer); }
        }
        state.bills = state.bills.filter(row => row !== bill);
        changes.del.bills.push(bill.id);
      }
    } else if (operation.type === 'cash-entry') {
      state.cashEntries = state.cashEntries.filter(row => row.id !== operation.localId);
      changes.del.cashEntries.push(operation.localId);
    } else if (operation.type === 'customer-payment') {
      const customer = state.customers.find(row => row.id === operation.args.p_customer_id);
      if (customer) { customer.debt = roundMoney(Number(customer.debt || 0) + Number(operation.args.p_amount || 0)); changes.customers.set(customer.id, customer); }
      state.cashEntries = state.cashEntries.filter(row => row.id !== operation.localId);
      changes.del.cashEntries.push(operation.localId);
    } else if (operation.type === 'return') {
      state.pendingReturns = state.pendingReturns.filter(row => row.returnRef !== operation.args.p_return_ref);
      const bill = state.salesHistory.find(row => row.id === operation.args.p_bill_id);
      for (const item of operation.args.p_items || []) {
        const billItem = bill?.bill_items?.find(row => row.id === item.bill_item_id);
        if (billItem) billItem.returned_quantity = Math.max(0, Number(billItem.returned_quantity || 0) - Number(item.quantity || 0));
        const { product, variant } = stockOf(item.variant_id);
        const fraction = variant?.fractions?.find(f => f.id === item.fraction_id);
        if (variant) { variant.stock = Number(variant.stock || 0) - (item.fraction_id ? Number(item.quantity) / Number(fraction?.ratio || 1) : Number(item.quantity)); changes.products.set(product.id, product); }
      }
      if (bill) {
        if (bill.bill_items.every(item => Number(item.returned_quantity || 0) >= Number(item.quantity))) bill.status = 'COMPLETED';
        changes.salesHistory.set(bill.id, bill);
      }
    }
    await removeQueuedOperation(operation.id);
    await saveState({ products:[...changes.products.values()], customers:[...changes.customers.values()], salesHistory:[...changes.salesHistory.values()], del:changes.del });
    renderSaleProducts(); productManagement.renderProducts(); renderCustomers(); refreshHistoryIfVisible();
    await openSyncFailureManager();
  });
}

// สร้างหน้าจอแก้ข้อมูลชนกันเมื่อเรียกใช้ หลังเชื่อมโมดูลครบแล้ว
const openProductConflictManager = (...args) => createProductConflictManager({
  state, $, esc, saveState, bumpDataVersion, renderCategories, renderSaleProducts, productManagement, safeSync
})(...args);

async function safeSync() {
  try {
    if (!navigator.onLine) return;
    const result = await flushSync();
    // เก็บบิลที่ซิงก์แล้วในเครื่อง 90 วัน (ข้อมูลจริงอยู่บนเซิร์ฟเวอร์)
    if (!result.paused) await pruneSyncedBills(90);
    setNetworkState();
    const status = await syncStatus();
    renderErrorCenter().catch(console.warn);
    if (result.paused) {
      $('sync-now').textContent = 'รอตรวจสอบ';
      $('sync-now').title = 'ข้อมูลที่กู้คืนยังไม่ซิงก์ กดปุ่มนี้เพื่อเริ่มซิงก์';
    } else if (status.conflicts) $('sync-now').textContent = `ข้อมูลชนกัน ${status.conflicts}`;
    else if (status.failed) $('sync-now').textContent = `ส่งไม่สำเร็จ ${status.failed}`;
    else if (result.pending) $('sync-now').textContent = `ค้าง ${result.pending}`;
    else { $('sync-now').textContent = lastPullError ? 'ดึงไม่สำเร็จ' : 'ส่งแล้ว'; $('sync-now').title = ''; }
    if (result.sent > 0) { if (activePage === 'purchasing') await renderPurchasing(); refreshHistoryIfVisible(); }
  } catch (error) {
    $('sync-now').textContent = 'ส่งไม่สำเร็จ';
    $('sync-now').title = String(error.message || error);
    logError(error, 'ส่งข้อมูลขึ้นฐาน'); console.warn('[SMART-POS] sync deferred:', error.message || error);
  }
}

let lastRefreshAt = 0;
let lastPullError = '';
async function refreshFromServer({ force = false, throttleMs = 60000 } = {}) {
  if (!navigator.onLine) return false;
  if (!force && Date.now() - lastRefreshAt < throttleMs) return false;
  lastRefreshAt = Date.now();
  try {
    const result = await pullMasterData({ force });
    lastPullError = '';
    $('sync-now').title = `ดึงข้อมูลสำเร็จ · สินค้า ${state.products.length.toLocaleString('th-TH')} รายการ`;
    if (result.changed) {
      updateCustomerSelect(); renderCategories(); renderSaleProducts();
      if (activePage === 'products') productManagement.renderProducts();
      if (activePage === 'customers') renderCustomers();
    }
    return true;
  } catch (error) {
    lastRefreshAt = 0;
    lastPullError = String(error.message || error);
    $('sync-now').textContent = 'ดึงไม่สำเร็จ';
    $('sync-now').title = lastPullError;
    logError(error, 'ดึงข้อมูลจากฐาน'); console.warn('[SMART-POS] refresh deferred:', error.message || error);
    return false;
  }
}

async function openBarcodeScanner() {
  if (!window.Html5Qrcode) return alert('โหลดระบบสแกนบาร์โค้ดไม่สำเร็จ กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่');
  const root = $('modal-root');
  root.innerHTML = `<div class="modal"><div class="modal-box stack"><div class="row between"><b>สแกนบาร์โค้ดสินค้า</b><button class="btn small" id="scanner-close">ปิด</button></div><div id="barcode-reader" style="width:100%;min-height:250px"></div><div class="muted" style="font-size:12px">หันกล้องไปที่บาร์โค้ดสินค้า ระบบจะเพิ่มสินค้าเข้าตะกร้าให้อัตโนมัติ</div></div></div>`;
  const scanner = new Html5Qrcode('barcode-reader');
  let closed = false, found = false;
  const close = async () => {
    if (closed) return; closed = true;
    try { if (scanner.isScanning) await scanner.stop(); } catch (error) { console.warn('scanner stop:', error.message || error); }
    try { await scanner.clear(); } catch (_) {}
    root.innerHTML = '';
  };
  $('scanner-close').onclick = close;
  try {
    await scanner.start({ facingMode:'environment' }, { fps:12, qrbox:{ width:260, height:150 }, aspectRatio:1.6 }, async decoded => {
      if (found || closed) return;
      const code = String(decoded || '').trim();
      const exact = state.products.find(p => p.active !== false && (p.variants || []).some(v => v.barcode === code || v.sku === code || (v.fractions || []).some(f => f.barcode === code)));
      const product = exact || state.products.find(p => p.active !== false && p.code === code);
      if (!product) { $('sale-note').textContent = `ไม่พบรหัสสินค้า ${code}`; return; }
      found = true;
      if (!exact && (product.variants || []).filter(v => v.active !== false).length > 1) { await close(); showError(`รหัส ${code} มีหลายขนาด กรุณาเลือกขนาดของ ${product.name} จากหน้าขาย`, 'สแกน'); return; }
      const variant = product.variants.find(v => v.barcode === code || v.sku === code) || product.variants.find(v => (v.fractions || []).some(f => f.barcode === code)) || product.variants[0];
      const fraction = variant?.fractions?.find(f => f.barcode === code) || null;
      try {
        if (variant) { addToCart(variant, product, fraction); await saveState(); renderCart(); animateCart(); playSoundEffect('price', state.settings.soundEnabled); }
        await close();
      } catch (error) { await close(); showError(error, 'สแกน'); }
    }, () => {});
  } catch (error) {
    await close(); showError(`เปิดกล้องไม่สำเร็จ: ${error.message || error}`, 'กล้อง');
  }
}

async function startApp() {
  const client = await getSupabase();
  const session = await getSession();
  if (!session) { $('auth-screen').classList.remove('hidden'); $('app-shell').classList.add('hidden'); return; }
  let offlineMode = false;
  const isNetworkError = message => /Failed to fetch|NetworkError|Network request failed|fetch failed|Load failed|timeout|ERR_INTERNET/i.test(message);
  if (navigator.onLine) {
    const schemaCheck = await client.rpc('pos_schema_version');
    if (schemaCheck.error) {
      if (state.ownerId && isNetworkError(String(schemaCheck.error.message || schemaCheck.error))) offlineMode = true;
      else throw schemaCheck.error;
    } else if (Number(schemaCheck.data) !== SCHEMA_VERSION) throw new Error(`เวอร์ชันฐานข้อมูลไม่ตรงกับ SMART-POS v${APP_VERSION} (ได้รับ ${schemaCheck.data} ต้องเป็น ${SCHEMA_VERSION}) โปรดติดตั้ง SQL Setup schema version 104`);
    if (!offlineMode) {
      const ownerCheck = await client.rpc('is_pos_owner');
      if (ownerCheck.error) {
        if (!state.ownerId || !isNetworkError(String(ownerCheck.error.message || ownerCheck.error))) throw ownerCheck.error;
        offlineMode = true;
      } else if (!ownerCheck.data) {
        const name = prompt('ตั้งค่าครั้งแรก: ชื่อเจ้าของร้าน');
        if (!name) throw new Error('ยังไม่ได้ตั้งค่าบัญชีเจ้าของร้าน');
        const pin = prompt('กำหนด PIN เจ้าของร้านอย่างน้อย 6 หลัก');
        if (!pin || pin.length < 6) throw new Error('PIN ต้องมีอย่างน้อย 6 หลัก');
        await bootstrapOwner(name, pin);
      }
      if (!offlineMode) {
        const owner = await client.from('app_users').select('id,name,pin_hash').eq('auth_user_id', session.user.id).single();
        if (owner.error) throw owner.error;
        ownerId = owner.data.id;
        state.ownerId = ownerId;
        state.ownerName = owner.data.name || '';
        state.ownerPinHash = owner.data.pin_hash || '';
        await saveState();
      }
    }
    if (offlineMode) ownerId = state.ownerId;
  } else {
    if (!state.ownerId) throw new Error('อุปกรณ์นี้ยังไม่เคยเข้าสู่ระบบออนไลน์ กรุณาเชื่อมต่ออินเทอร์เน็ตและเข้าสู่ระบบครั้งแรก');
    offlineMode = true;
    ownerId = state.ownerId;
  }
  $('auth-screen').classList.add('hidden'); $('app-shell').classList.remove('hidden');
  $('store-label').textContent = state.storeName || state.ownerName || 'ระบบขายสินค้า';
  updateCustomerSelect(); renderCategories(); renderSaleProducts(); renderCart(); renderSettings();
  if (navigator.onLine) {
    if (!state.products.length) {
      $('sale-note').textContent = 'กำลังโหลดสินค้าครั้งแรก...';
    }

    const loaded = await refreshFromServer({ throttleMs: 0 });

    $('sale-note').textContent = !loaded
      ? `โหลดสินค้าจากเซิร์ฟเวอร์ไม่สำเร็จ: ${$('sync-now').title || 'กรุณาตรวจอินเทอร์เน็ต'}`
      : state.products.length
        ? ''
        : 'เชื่อมต่อได้ แต่ไม่พบสินค้าในฐานข้อมูลสำหรับบัญชีนี้';
  } else {
    $('sale-note').textContent = state.products.length
      ? 'กำลังใช้งานข้อมูลในเครื่อง (ออฟไลน์)'
      : 'ออฟไลน์และยังไม่มีสินค้าในเครื่อง';
  }
}

let salesOperations;
let holdCurrentBill, recallHeldBill, submitSale, receiveCustomerPayment, returnBill, addCashEntry, payPayable;

const saleCatalog = createSaleCatalog({
  $, esc, state, money, getDataVersion, getProductGroups, addToCart, playSoundEffect, saveState,
  renderCart: () => renderCart(), animateCart: () => animateCart(), notify
});
const { getVariantRows, renderCategories, renderSaleProducts, changeSalePage, handleSaleGridClick, selectCategory } = saleCatalog;

const productManagement = createProducts({
  $, esc, money, newId, roundMoney, debounce, state, addProduct, addCategory,
  saveState, bumpDataVersion, commitOperationState, listQueuedOperations,
  removeQueuedOperation, safeSync, refreshFromServer, renderCategories,
  renderSettings, renderSaleProducts, modalForm, getVariantRows,
  getProductGroups, saveProductGroups
});
const historyFeature = createHistoryFeature({ $, esc, money, state, queueList, saveState, getSupabase });

salesOperations = createSales({
  $, esc, state, newId, saveState, renderCart: () => renderCart(),
  showCart: open => showCart(open), money, cartTotals, notify, playSoundEffect, enqueueOperation,
  roundMoney, todayKey, getDeviceId, prepareLocalSale, commitSaleTransaction, ownerId: () => ownerId,
  safeSync, syncStatus, renderSaleProducts, updateCustomerSelect,
  refreshFromServer, refreshHistoryIfVisible: () => refreshHistoryIfVisible(),
  modalForm, historyFeature, renderCustomers
});
({ holdCurrentBill, recallHeldBill, submitSale } = salesOperations);
const billHistory = createBillHistory({ $, esc, money, state, historyFeature, printReceipt: salesOperations.printReceipt, returnBill: id => returnBill(id), showError });
({ receiveCustomerPayment } = createCustomerPayments({ state, newId, roundMoney, money, commitOperationState, saveState, renderCustomers, updateCustomerSelect, safeSync }));
({ returnBill } = createReturns({ state, modalForm, esc, todayKey, getDeviceId, commitOperationState, saveState, historyFeature, renderSaleProducts, safeSync, refreshFromServer, refreshHistoryIfVisible: () => refreshHistoryIfVisible(), money }));
({ addCashEntry } = createCashManagement({ modalForm, roundMoney, newId, state, commitOperationState, saveState, safeSync, refreshHistoryIfVisible: () => refreshHistoryIfVisible() }));
({ payPayable } = createSupplierPayments({ state, newId, commitOperationState, saveState, safeSync, refreshHistoryIfVisible: () => refreshHistoryIfVisible(), renderPurchasing: () => renderPurchasing() }));

({ animateCart, showCart, renderCart, updatePaymentFields } = createCart({ $, cartTotals, esc, money, playSoundEffect, saveState, state, validateCartQuantity, notify }));
({ renderPurchasing, addSupplierDialog, receiveGoodsDialog } = createPurchasing({ $, addSupplier, commitOperationState, esc, getSupabase, getVariantRows, listQueuedOperations, logError, modalForm, money, newId, productManagement, renderSaleProducts, safeSync, saveState, state, payPayable }));

function refreshHistoryIfVisible() {
  // ประวัติบิลโหลดเมื่อผู้ใช้เปิดหน้าประวัติ เพื่อลดการเรียกข้อมูลซ้ำ
}

async function init() {
  bindAuthControls({
    $, saveSupabaseConfig, signIn, loadLocalState, startApp, showMessage
  });
  await loadSavedAuthConfig({ $, getSupabaseConfig, loadLocalState, showMessage });
  $('sign-out').onclick = async () => { await signOut(); location.reload(); };
  document.querySelectorAll('.nav-btn').forEach(button => button.addEventListener('click', () => openPage(button.dataset.page)));
  $('sale-search').addEventListener('input', debounce(() => { saleCatalog.resetPage(); renderSaleProducts(); }, 200));
  if ($('sale-page-size')) $('sale-page-size').onchange = () => { saleCatalog.resetPage(); renderSaleProducts(); };
  if ($('sale-group-back')) $('sale-group-back').onclick = () => { saleCatalog.clearGroup(); saleCatalog.resetPage(); renderSaleProducts(); };
  if ($('factory-reset')) $('factory-reset').onclick = () => factoryResetKeepOwner().catch(error => showError(error));
  if ($('factory-reset-force')) $('factory-reset-force').onclick = () => forceFactoryResetAll().catch(error => showError(error));
  $('sale-products').addEventListener('click', handleSaleGridClick);
  $('sale-categories').addEventListener('click', event => { const button = event.target.closest('[data-category]'); if (button) selectCategory(button.dataset.category); });
  $('sale-page-prev').onclick = () => changeSalePage(-1);
  $('sale-page-next').onclick = () => changeSalePage(1);

  $('customer-filter').addEventListener('input', renderCustomers);
  $('bill-history-open').onclick = () => billHistory.open().catch(error => showError(error));
  $('cart-fab').onclick = () => showCart(true);
  $('cart-close').onclick = () => showCart(false);
  $('cart-backdrop').onclick = () => showCart(false);
  $('cart-discount').addEventListener('input', renderCart);
  $('cash-received').addEventListener('input', updatePaymentFields);
  $('pay-method').addEventListener('change', updatePaymentFields);
  document.querySelectorAll('[data-cash]').forEach(button => button.addEventListener('click', () => {
    const total = cartTotals(Math.max(0, Number($('cart-discount').value) || 0)).total;
    $('cash-received').value = button.dataset.cash === 'exact' ? String(total) : button.dataset.cash;
    updatePaymentFields();
  }));
  $('sale-submit').onclick = () => submitSale().catch(error => showError(error));
  $('hold-bill').onclick = () => holdCurrentBill();
  $('recall-bill').onclick = () => recallHeldBill();
  productManagement.init();
  onErrorsChange(() => renderErrorCenter().catch(console.warn));
  $('error-clear').onclick = () => clearErrors();
  $('error-sync').onclick = () => openSyncFailureManager().catch(error => showError(error, 'ซิงก์'));
  window.addEventListener('error', event => { if (event.message) logError(event.message, 'โปรแกรม'); });
  window.addEventListener('unhandledrejection', event => logError(event.reason, 'โปรแกรม'));
  renderErrorCenter().catch(console.warn);
  $('image-import').onclick = () => $('image-import-file').click();
  $('image-import-file').onchange = async event => {
    const files = [...event.target.files]; event.target.value = '';
    if (!files.length) return;
    const root = $('modal-root');
    root.innerHTML = '<div class="modal"><div class="modal-box stack"><b>นำเข้ารูปสินค้า</b><div id="image-progress">กำลังเตรียม...</div><div class="muted">รูปจะบันทึกในอุปกรณ์นี้เท่านั้น ไม่ส่งไป Supabase</div></div></div>';
    try {
      const r = await importImages({ files, products: state.products,
        save: products => saveState({ products, meta: false }), progress: text => { $('image-progress').textContent = text; } });
      bumpDataVersion(); renderSaleProducts(); productManagement.renderProducts();
      if (r.done) await safeSync();
      const report = [`สำเร็จ ${r.done} รูป · มีรูปอยู่แล้ว ${r.skipped} · จับคู่ไม่ได้ ${r.unmatched.length} · ผิดพลาด ${r.failed.length}`, ...r.failed, ...r.unmatched].join('\n');
      root.innerHTML = `<div class="modal"><div class="modal-box stack"><b>ผลการนำเข้ารูป</b><textarea class="field" rows="12" readonly>${esc(report)}</textarea><button class="btn primary" id="image-done">ปิด</button></div></div>`;
      $('image-done').onclick = () => { root.innerHTML = ''; };
    } catch (error) { root.innerHTML = ''; showError(error); }
  };
  $('customer-add').onclick = addCustomerDialog;
  $('supplier-add').onclick = addSupplierDialog;
  $('receive-goods').onclick = receiveGoodsDialog;
  $('category-add').onclick = async () => {
    try { const category = addCategory({ name:$('category-name').value, parentId:$('category-parent').value || null }); $('category-name').value=''; await saveState({ categories:[category], meta:false }); renderSettings(); renderCategories(); renderSaleProducts(); await safeSync(); }
    catch (error) { showError(error); }
  };
  $('category-hardware-preset').onclick = async () => {
    const preset = [
      ['เครื่องมือช่าง',['เครื่องมือวัด','เครื่องมือตัดและเจียร','เครื่องมือขันและจับยึด','เครื่องมือไฟฟ้า','อุปกรณ์ช่างทั่วไป']],
      ['ไฟฟ้าและแสงสว่าง',['สายไฟและสายสัญญาณ','สวิตช์และเต้ารับ','เบรกเกอร์และตู้ไฟ','หลอดไฟและโคมไฟ','ท่อและอุปกรณ์ร้อยสาย']],
      ['ประปาและสุขภัณฑ์',['ท่อ PVC และข้อต่อ','ท่อ PP-R และ HDPE','วาล์วและก๊อกน้ำ','ปั๊มน้ำและอุปกรณ์','สุขภัณฑ์และอุปกรณ์ห้องน้ำ']],
      ['สีและเคมีภัณฑ์',['สีน้ำและสีน้ำมัน','รองพื้นและเคลือบผิว','ทินเนอร์และตัวทำละลาย','กาวและซิลิโคน','อุปกรณ์ทาสี']],
      ['น็อต สกรู และตัวยึด',['น็อตและโบลต์','สกรูและตะปู','พุกและแหวนรอง','บานพับและมือจับ']],
      ['วัสดุก่อสร้าง',['ปูนและวัสดุผสม','เหล็กและโลหะ','แผ่นพื้นและหลังคา','วัสดุกันซึม','อุปกรณ์ก่อสร้าง']],
      ['เชื่อมและอุปกรณ์โรงงาน',['ลวดเชื่อม','หน้ากากและอุปกรณ์เชื่อม','ใบตัดและใบเจียร','ลมและข้อต่อลม']],
      ['เกษตรและสวน',['สายยางและหัวฉีด','อุปกรณ์รดน้ำ','เครื่องมือเกษตร','อุปกรณ์ป้องกัน']],
      ['อุปกรณ์ความปลอดภัย',['ถุงมือและแว่นตา','รองเท้าและชุดทำงาน','หมวกและอุปกรณ์เซฟตี้']],
      ['ของใช้และอุปกรณ์ทั่วไป',['เทปและเชือก','กุญแจและอุปกรณ์ล็อก','อุปกรณ์ทำความสะอาด','อุปกรณ์จัดเก็บ']]
    ];
    try {
      const added = [];
      for (const [rootName, childNames] of preset) {
        let root = state.categories.find(c => !c.parentId && c.name.trim().toLocaleLowerCase('th') === rootName.toLocaleLowerCase('th'));
        if (!root) { root = addCategory({ name:rootName }); added.push(root); }
        for (const childName of childNames) {
          const exists = state.categories.some(c => c.parentId === root.id && c.name.trim().toLocaleLowerCase('th') === childName.toLocaleLowerCase('th'));
          if (!exists) added.push(addCategory({ name:childName, parentId:root.id }));
        }
      }
      if (added.length) await saveState({ categories:added, meta:false });
      renderSettings(); renderCategories(); renderSaleProducts(); await safeSync();
      alert(added.length ? `เพิ่มหมวดหมู่ใหม่ ${added.length} รายการ` : 'มีชุดหมวดหมู่นี้อยู่แล้ว');
    } catch (error) { showError(error); }
  };

  // ระบบตรวจสุขภาพข้อมูลแบบแก้ไขปัญหาได้จริงทันที
  if ($('audit-products')) {
    $('audit-products').onclick = () => {
      const runAudit = () => {
        const target = $('audit-results');
        target.replaceChildren();
        let count = 0;

        for (const p of state.products) {
          const variants = p.variants || [];
          const issues = [];
          if (!String(p.name || '').trim()) issues.push('ไม่มีชื่อ');
          if (!variants.length) issues.push('ไม่มีรุ่น/หน่วย');
          if (!(p.categoryIds || []).length) issues.push('ไม่มีหมวดหมู่');

          const bad = variants.filter(v =>
            !String(v.name || '').trim() ||
            !Number.isFinite(Number(v.price)) || Number(v.price) <= 0 ||
            !Number.isFinite(Number(v.costPrice)) || Number(v.costPrice) < 0
          );
          if (bad.length) issues.push('รุ่นที่ควรตรวจชื่อ/ราคา/ทุน ' + bad.length);
          if (!issues.length) continue;

          count++;
          if (count > 100) continue;

          const row = document.createElement('div');
          row.className = 'notice stack';
          const label = document.createElement('div');
          label.innerHTML = `<b>${esc(p.name || '(ไม่มีชื่อ)')}</b> · ${esc(issues.join(' / '))}`;
          row.append(label);

          const actions = document.createElement('div');
          actions.className = 'row';

          if (!String(p.name || '').trim()) {
            const btnName = document.createElement('button');
            btnName.className = 'btn small';
            btnName.textContent = 'ตั้งชื่อ';
            btnName.onclick = async () => {
              const val = prompt('กรอกชื่อสินค้า:');
              if (!val || !val.trim()) return;
              p.name = val.trim(); p.dirty = true;
              await saveState({ products: [p], meta: false });
              bumpDataVersion(); renderSaleProducts(); productManagement.renderProducts();
              await safeSync(); runAudit();
            };
            actions.append(btnName);
          }

          if (!(p.categoryIds || []).length && state.categories.length) {
            const btnCat = document.createElement('button');
            btnCat.className = 'btn small';
            btnCat.textContent = 'จัดหมวดหมู่';
            btnCat.onclick = async () => {
              const options = state.categories.map((c, i) => `${i + 1}. ${c.name}`).join('\n');
              const choice = prompt(`เลือกเลขหมวดหมู่สำหรับ "${p.name || 'สินค้า'}":\n${options}`);
              const idx = Number(choice) - 1;
              if (!Number.isInteger(idx) || !state.categories[idx]) return;
              p.categoryIds = [state.categories[idx].id]; p.dirty = true;
              await saveState({ products: [p], meta: false });
              bumpDataVersion(); renderSaleProducts(); productManagement.renderProducts();
              await safeSync(); runAudit();
            };
            actions.append(btnCat);
          }

          if (bad.length) {
            const btnPrice = document.createElement('button');
            btnPrice.className = 'btn small';
            btnPrice.textContent = 'ตั้งราคา/ทุน';
            btnPrice.onclick = async () => {
              const v = bad[0];
              const newPrice = prompt(`ตั้งราคาขายใหม่สำหรับ "${p.name} (${v.name || 'รุ่นหลัก'})":`, v.price || '');
              if (newPrice === null) return;
              const priceNum = Number(newPrice);
              if (!Number.isFinite(priceNum) || priceNum <= 0) return alert('ราคาต้องมากกว่า 0');
              v.price = priceNum;
              if (!Number.isFinite(Number(v.costPrice)) || Number(v.costPrice) < 0) v.costPrice = 0;
              if (!String(v.name || '').trim()) v.name = 'ปกติ';
              p.dirty = true;
              await saveState({ products: [p], meta: false });
              bumpDataVersion(); renderSaleProducts(); productManagement.renderProducts();
              await safeSync(); runAudit();
            };
            actions.append(btnPrice);
          }

          const btnFull = document.createElement('button');
          btnFull.className = 'btn small primary';
          btnFull.textContent = variants.length ? 'แก้ไขละเอียด' : 'เพิ่มรุ่น';
          btnFull.onclick = () => variants.length
            ? productManagement.editProduct(p.id, (bad[0] || variants[0]).id)
            : productManagement.addMissingVariant(p.id);
          actions.append(btnFull);

          const btnDel = document.createElement('button');
          btnDel.className = 'btn small danger';
          btnDel.textContent = 'ลบ';
          btnDel.onclick = async () => {
            if (!confirm(`ลบสินค้า "${p.name || '(ไม่มีชื่อ)'}" ออกจากระบบ?`)) return;
            state.products = state.products.filter(x => x.id !== p.id);
            await enqueueOperation({ type: 'delete-entity', args: { p_kind: 'product', p_id: p.id, p_note: 'ลบจากหน้าตรวจสุขภาพข้อมูล' } });
            await saveState({ products: true, meta: false });
            bumpDataVersion(); renderSaleProducts(); productManagement.renderProducts();
            await safeSync(); runAudit();
          };
          actions.append(btnDel);

          row.append(actions);
          target.append(row);
        }

        const summary = document.createElement('div');
        summary.innerHTML = count
          ? `<b>พบปัญหา ${count} รายการ</b> (แสดงไม่เกิน 100 รายการ) · กดปุ่มแก้ไขแล้วระบบจะตรวจซ้ำให้อัตโนมัติ`
          : '<div class="notice">ไม่พบปัญหาข้อมูลสินค้า ข้อมูลสมบูรณ์ดีแล้วครับ</div>';
        target.prepend(summary);
      };

      runAudit();
    };
  }

  // สำรองและกู้คืนข้อมูล
  const { downloadBackup, restoreBackup } = createBackup({ $, state, pauseSync, todayKey });
  $('backup-data').onclick = () => downloadBackup().catch(error => showError(error));
  $('restore-data').onclick = () => $('restore-file').click();
  $('restore-file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const button = $('restore-data');
    button.disabled = true;
    button.textContent = 'กำลังกู้คืน…';
    try {
      if (!await restoreBackup(file)) return;
      alert('กู้คืนแล้ว การซิงก์ถูกพักไว้ กรุณาตรวจข้อมูลก่อนกดปุ่มซิงก์');
      location.reload();
    } catch (error) { showError(error); }
    finally { button.disabled = false; button.textContent = 'กู้คืนข้อมูล'; }
  };

  $('prevent-negative-stock').onchange = async () => {
    const previous = !$('prevent-negative-stock').checked;
    state.settings.preventNegativeStock = $('prevent-negative-stock').checked;
    try { await saveState(); } catch (error) { state.settings.preventNegativeStock = previous; renderSettings(); showError(error); }
  };
  $('notifications-enabled').onchange = async () => {
    const previous = state.settings.notificationsEnabled !== false;
    state.settings.notificationsEnabled = $('notifications-enabled').checked;
    try { await saveState(); } catch (error) { state.settings.notificationsEnabled = previous; renderSettings(); showError(error); }
  };
  $('sound-enabled').onchange = async () => {
    const previous = !!state.settings.soundEnabled;
    state.settings.soundEnabled = $('sound-enabled').checked;
    try { await saveState(); } catch (error) { state.settings.soundEnabled = previous; renderSettings(); showError(error); }
  };
  $('sound-test').onclick = () => {
    if (!playSoundEffect('success', state.settings.soundEnabled)) notify('เปิดเสียงก่อนทดลอง หรืออุปกรณ์นี้ไม่รองรับเสียง', 'warning');
  };
  $('save-store').onclick = async () => { state.storeName=$('store-name').value.trim(); state.storeAddress=$('store-address').value.trim(); const promptPayId=$('promptpay-id').value.trim(); if (promptPayId && !isValidPromptPayId(promptPayId)) return alert('หมายเลขพร้อมเพย์ไม่ถูกต้อง (เบอร์ 10 หลัก, เลขบัตร 13 หลัก หรือ e-Wallet 15 หลัก)'); state.promptPayId=promptPayId; await saveState(); updatePaymentFields(); $('store-label').textContent=state.storeName || 'ระบบขายสินค้า'; alert('บันทึกข้อมูลร้านแล้ว'); };
  $('cash-entry-add').onclick = () => addCashEntry();
  $('sync-now').onclick = async () => {
    if (state.syncPaused) { state.syncPaused = false; await saveState(); }
    const status = await syncStatus();
    if (status.conflicts) await openProductConflictManager();
    else if (status.failed) await openSyncFailureManager();
    else { await safeSync(); await refreshFromServer({ throttleMs:0 }); }
  };

  // ดึงข้อมูลใหม่แบบปลอดภัย (เช็กข้อมูลค้างส่งก่อนเสมอ)
  if ($('full-refresh')) {
    $('full-refresh').onclick = async () => {
      const unsent = (await queueList()).length + ['products', 'categories', 'customers', 'suppliers']
        .reduce((n, key) => n + state[key].filter(row => row.dirty).length, 0);
      if (unsent > 0) {
        return alert(`ยังมีข้อมูลที่ยังไม่ได้ส่งขึ้นเซิร์ฟเวอร์ ${unsent} รายการ\nกรุณากดปุ่มซิงก์ให้ส่งครบก่อนดึงข้อมูลใหม่ เพื่อป้องกันข้อมูลสูญหาย`);
      }
      if (!confirm('ดึงข้อมูลล่าสุดจากเซิร์ฟเวอร์มาอัปเดตหรือไม่?')) return;
      const ok = await refreshFromServer({ force: true, throttleMs: 0 });
      alert(ok ? 'อัปเดตข้อมูลล่าสุดเรียบร้อยแล้ว' : 'ดึงข้อมูลไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ต');
    };
  }

  $('scan-open').onclick = () => openBarcodeScanner();
  $('category-left').onclick = () => $('sale-categories').scrollBy({ left:-180, behavior:'smooth' });
  $('category-right').onclick = () => $('sale-categories').scrollBy({ left:180, behavior:'smooth' });
  $('sale-customer').addEventListener('change', updatePaymentFields);
  window.addEventListener('online', () => { setNetworkState(); safeSync().then(() => refreshFromServer()); });
  window.addEventListener('offline', setNetworkState);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && $('app-shell') && !$('app-shell').classList.contains('hidden')) safeSync().then(() => refreshFromServer()); });
  setNetworkState();
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(error => console.warn('Service Worker unavailable:', error));
  try { if (await getSession()) await startApp(); } catch (error) { showMessage(error.message || String(error), true); }
}

initA11y();
init().catch(error => { console.error(error); logError(error, 'เริ่มแอป'); showMessage(error.message || String(error), true); });
