// หน้าที่ไฟล์: แสดงและแก้ไขข้อมูลสินค้าที่ชนกันระหว่างอุปกรณ์
import { requirePin } from './pin.js';
import { productDef } from '../services/merge.js';

const MAX_RENDER = 50;

export function createProductConflictManager({ state, $, esc, saveState, bumpDataVersion, renderCategories, renderSaleProducts, productManagement, safeSync }) {
async function openProductConflictManager() {
  const conflicts = state.products.filter(product => product.syncConflict);
  if (!conflicts.length) {
    const root = $('modal-root');
    if (root) root.innerHTML = '';
    return;
  }
  const root = $('modal-root');
  const shown = conflicts.slice(0, MAX_RENDER);
  const moreNote = conflicts.length > MAX_RENDER
    ? `<div class="muted" style="font-size:12px">แสดง ${MAX_RENDER} รายการแรก จากทั้งหมด ${conflicts.length} รายการ — กดปุ่มจัดการทั้งหมดด้านบนเพื่อซ่อมครบทุกตัวในครั้งเดียว</div>`
    : '';
  root.innerHTML = `<div class="modal"><div class="modal-box stack">
    <div class="row between"><b>ข้อมูลสินค้าที่แก้ไขจากหลายเครื่อง (${conflicts.length})</b><button class="btn small" id="conflict-close">ปิด</button></div>
    <div class="notice error">พบข้อมูลชนกัน ${conflicts.length} รายการ ระบบยังไม่เขียนทับข้อมูลบนเซิร์ฟเวอร์จนกว่าจะเลือกแนวทาง</div>
    <div class="card stack" style="background:#f8fafc">
      <b style="font-size:13px">จัดการทั้งหมดในครั้งเดียว</b>
      <div class="row">
        <button class="btn primary grow" id="conflict-all-remote" type="button">ใช้เซิร์ฟเวอร์ทั้งหมด (${conflicts.length})</button>
        <button class="btn grow" id="conflict-all-local" type="button">เก็บเครื่องนี้ทั้งหมด (${conflicts.length})</button>
      </div>
    </div>
    ${moreNote}
    <div id="product-conflict-list" class="stack"></div>
  </div></div>`;
  $('conflict-close').onclick = () => root.innerHTML = '';

  const applyRemote = (product) => {
    const remote = product?.syncConflict?.remote;
    if (!product || !remote) return false;
    for (const key of Object.keys(product)) if (!(key in remote)) delete product[key];
    Object.assign(product, remote);
    delete product.syncConflict;
    product.syncBase = productDef(remote);
    return true;
  };

  const applyLocal = (product) => {
    if (!product) return false;
    if (product.syncConflict?.remote) {
      product.syncBase = productDef(product.syncConflict.remote);
      product.serverUpdatedAt = product.syncConflict.remote.serverUpdatedAt;
    }
    delete product.syncConflict;
    product.dirty = true;
    product.serverSynced = true;
    product.editRev = (product.editRev || 0) + 1;
    return true;
  };

  $('conflict-all-remote').onclick = async () => {
    const count = conflicts.length;
    if (!confirm(`ยืนยันใช้ข้อมูลจากเซิร์ฟเวอร์แทนข้อมูลในเครื่องทั้งหมด ${count} รายการหรือไม่?`)) return;
    const touched = [];
    for (const product of conflicts) if (applyRemote(product)) touched.push(product);
    if (touched.length) {
      await saveState({ products: touched, meta: false });
      bumpDataVersion(); renderCategories(); renderSaleProducts(); productManagement.renderProducts();
    }
    root.innerHTML = '';
    alert(`อัปเดตใช้ข้อมูลเซิร์ฟเวอร์เรียบร้อย ${touched.length} รายการ`);
  };

  $('conflict-all-local').onclick = async () => {
    const count = conflicts.length;
    if (!confirm(`ยืนยันเก็บข้อมูลในเครื่องนี้ทั้งหมด ${count} รายการ และส่งขึ้นไปแทนข้อมูลบนเซิร์ฟเวอร์หรือไม่?`)) return;
    if (!await requirePin(state, `เขียนทับข้อมูลเซิร์ฟเวอร์ทั้งหมด ${count} รายการ`)) return;
    const touched = [];
    for (const product of conflicts) if (applyLocal(product)) touched.push(product);
    if (touched.length) {
      await saveState({ products: touched, meta: false });
    }
    root.innerHTML = '';
    await safeSync();
  };

  const list = $('product-conflict-list');
  for (const product of shown) {
    const conflict = product.syncConflict;
    const remote = conflict.remote || {};
    const row = document.createElement('div'); row.className = 'card stack';
    row.innerHTML = `<b>${esc(product.name || 'สินค้าไม่มีชื่อ')}</b><div class="muted">รหัส ${esc(product.code || '-')} · พบการแก้ไขจากอุปกรณ์อื่น</div><div class="notice">ข้อมูลบนเซิร์ฟเวอร์: ${esc(remote.name || '—')} · รหัส ${esc(remote.code || '—')}</div><div class="row"><button class="btn primary grow" data-conflict-remote="${esc(product.id)}">ใช้ข้อมูลเซิร์ฟเวอร์</button><button class="btn grow" data-conflict-local="${esc(product.id)}">เก็บข้อมูลเครื่องนี้</button></div>`;
    list.appendChild(row);
  }
  list.querySelectorAll('[data-conflict-remote]').forEach(button => button.onclick = async () => {
    const product = state.products.find(item => item.id === button.dataset.conflictRemote);
    if (!product || !product.syncConflict?.remote || !confirm(`แทนที่ข้อมูลในเครื่องด้วยข้อมูลเซิร์ฟเวอร์ของ ${product.name} ใช่หรือไม่?`)) return;
    applyRemote(product);
    await saveState({ products:[product], meta:false });
    bumpDataVersion(); renderCategories(); renderSaleProducts(); productManagement.renderProducts();
    await openProductConflictManager();
  });
  list.querySelectorAll('[data-conflict-local]').forEach(button => button.onclick = async () => {
    const product = state.products.find(item => item.id === button.dataset.conflictLocal);
    if (!product || !confirm(`ยืนยันเก็บข้อมูลเครื่องนี้ของ ${product.name} และส่งขึ้นไปแทนข้อมูลบนเซิร์ฟเวอร์หรือไม่?`)) return;
    if (!await requirePin(state, 'เขียนทับข้อมูลเซิร์ฟเวอร์')) return;
    applyLocal(product);
    await saveState({ products:[product], meta:false });
    await safeSync();
    await openProductConflictManager();
  });
}

  return openProductConflictManager;
}
