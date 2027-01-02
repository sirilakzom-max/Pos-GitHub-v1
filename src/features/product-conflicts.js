// หน้าที่ไฟล์: แสดงและแก้ไขข้อมูลสินค้าที่ชนกันระหว่างอุปกรณ์
import { requirePin } from './pin.js';
import { productDef } from '../services/merge.js';

export function createProductConflictManager({ state, $, esc, saveState, bumpDataVersion, renderCategories, renderSaleProducts, productManagement, safeSync }) {
async function openProductConflictManager() {
  const conflicts = state.products.filter(product => product.syncConflict);
  if (!conflicts.length) return;
  const root = $('modal-root');
  root.innerHTML = `<div class="modal"><div class="modal-box stack"><div class="row between"><b>ข้อมูลสินค้าที่แก้ไขจากหลายเครื่อง</b><button class="btn small" id="conflict-close">ปิด</button></div><div class="notice error">พบข้อมูลชนกัน ระบบยังไม่เขียนทับข้อมูลบนเซิร์ฟเวอร์จนกว่าจะเลือกแนวทางของแต่ละรายการ</div><div id="product-conflict-list" class="stack"></div></div></div>`;
  $('conflict-close').onclick = () => root.innerHTML = '';
  const list = $('product-conflict-list');
  for (const product of conflicts) {
    const conflict = product.syncConflict;
    const remote = conflict.remote || {};
    const row = document.createElement('div'); row.className = 'card stack';
    row.innerHTML = `<b>${esc(product.name || 'สินค้าไม่มีชื่อ')}</b><div class="muted">รหัส ${esc(product.code || '-')} · พบการแก้ไขจากอุปกรณ์อื่น</div><div class="notice">ข้อมูลบนเซิร์ฟเวอร์: ${esc(remote.name || '—')} · รหัส ${esc(remote.code || '—')}</div><div class="row"><button class="btn primary grow" data-conflict-remote="${esc(product.id)}">ใช้ข้อมูลเซิร์ฟเวอร์</button><button class="btn grow" data-conflict-local="${esc(product.id)}">เก็บข้อมูลเครื่องนี้</button></div>`;
    list.appendChild(row);
  }
  list.querySelectorAll('[data-conflict-remote]').forEach(button => button.onclick = async () => {
    const product = state.products.find(item => item.id === button.dataset.conflictRemote);
    const remote = product?.syncConflict?.remote;
    if (!product || !remote || !confirm(`แทนที่ข้อมูลในเครื่องด้วยข้อมูลเซิร์ฟเวอร์ของ ${product.name} ใช่หรือไม่?`)) return;
    for (const key of Object.keys(product)) if (!(key in remote)) delete product[key];
    Object.assign(product, remote); delete product.syncConflict;
    product.syncBase = productDef(remote);
    await saveState({ products:[product], meta:false });
    bumpDataVersion(); renderCategories(); renderSaleProducts(); productManagement.renderProducts();
    await openProductConflictManager();
  });
  list.querySelectorAll('[data-conflict-local]').forEach(button => button.onclick = async () => {
    const product = state.products.find(item => item.id === button.dataset.conflictLocal);
    if (!product || !confirm(`ยืนยันเก็บข้อมูลเครื่องนี้ของ ${product.name} และส่งขึ้นไปแทนข้อมูลบนเซิร์ฟเวอร์หรือไม่?`)) return;
    if (!await requirePin(state, 'เขียนทับข้อมูลเซิร์ฟเวอร์')) return;
    if (product.syncConflict?.remote) { product.syncBase = productDef(product.syncConflict.remote); product.serverUpdatedAt = product.syncConflict.remote.serverUpdatedAt; }
    delete product.syncConflict; product.dirty = true; product.serverSynced = true; product.editRev = (product.editRev || 0) + 1;
    await saveState({ products:[product], meta:false });
    await safeSync();
    await openProductConflictManager();
  });
}

  return openProductConflictManager;
}
