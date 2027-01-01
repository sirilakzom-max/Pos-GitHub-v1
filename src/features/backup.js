// หน้าที่ไฟล์: สำรองและกู้คืนข้อมูลในเครื่อง (ไฟล์เดียว)
import { TABLES, openDatabase, idbWrite, queueList } from '../data/idb.js';
import { readGroups, writeGroups, groupsDirty, readGroupBase } from '../services/group-store.js';
import { requirePin } from './pin.js';

const FORMAT = 'SMART-POS-BACKUP';
const VERSION = 2;
const STORES = ['meta', ...Object.keys(TABLES), 'queue', 'images'];

// JSON เก็บ Blob ไม่ได้ (รูปสินค้า, รูปใบส่งของในคิว) จึงแปลงเป็น base64
async function encode(value) {
  if (value instanceof Blob) {
    const bytes = new Uint8Array(await value.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { __blob: btoa(binary), type: value.type, name: value.name };
  }
  if (Array.isArray(value)) return Promise.all(value.map(encode));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await encode(v);
    return out;
  }
  return value;
}

function revive(_key, value) {
  if (!value || typeof value.__blob !== 'string') return value;
  const bytes = Uint8Array.from(atob(value.__blob), c => c.charCodeAt(0));
  return value.name ? new File([bytes], value.name, { type: value.type }) : new Blob([bytes], { type: value.type });
}

// อ่านทุกตารางในทรานแซกชันเดียว ข้อมูลจึงตรงกัน ณ เวลาเดียว
async function readStores() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES, 'readonly');
    const requests = STORES.map(name => [name, tx.objectStore(name).getAllKeys(), tx.objectStore(name).getAll()]);
    tx.oncomplete = () => resolve(Object.fromEntries(requests.map(([name, keys, values]) =>
      [name, name === 'meta' || name === 'images' ? keys.result.map((k, i) => [k, values.result[i]]) : values.result])));
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('อ่านข้อมูลในเครื่องไม่สำเร็จ'));
  });
}

export async function createBackupFile() {
  const stores = await readStores();
  stores.meta = stores.meta.filter(([key]) => key !== 'ownerPinHash');
  const groups = { rows: readGroups(), base: readGroupBase(), dirty: groupsDirty() };
  // ต่อทีละแถว เพื่อไม่ต้องสร้างข้อความก้อนใหญ่ก้อนเดียว
  const parts = [`{"format":"${FORMAT}","version":${VERSION},"groups":${JSON.stringify(groups)},"stores":{`];
  for (const [i, name] of STORES.entries()) {
    parts.push(`${i ? ',' : ''}"${name}":[`);
    for (const [j, row] of stores[name].entries()) parts.push((j ? ',' : '') + JSON.stringify(await encode(row)));
    parts.push(']');
  }
  parts.push('}}');
  return new Blob(parts, { type: 'application/json' });
}

export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text, revive); }
  catch { throw new Error('ไฟล์สำรองเสียหายหรือไม่ครบ'); }
  if (data?.format !== FORMAT || data.version !== VERSION || !STORES.every(name => Array.isArray(data.stores?.[name])))
    throw new Error('ไฟล์นี้ไม่ใช่ไฟล์สำรอง SMART-POS รุ่นที่รองรับ');
  return data;
}

// เขียนทุกตารางในทรานแซกชันเดียว: สำเร็จทั้งหมดหรือไม่เปลี่ยนอะไรเลย
export async function applyBackup(data, { ownerId, ownerPinHash }) {
  const meta = Object.fromEntries(data.stores.meta);
  if (ownerId && meta.ownerId && meta.ownerId !== ownerId) throw new Error('ไฟล์สำรองนี้เป็นของร้านอื่น');
  Object.assign(meta, { ownerId: ownerId || meta.ownerId, ownerPinHash, syncPaused: true, pullCursors: {}, lastPulledAt: null, reportCache: null });
  await idbWrite(STORES.map(store => {
    const rows = data.stores[store];
    if (store === 'meta') return { store, clear: true, entries: meta };
    if (store === 'images') return { store, clear: true, entries: Object.fromEntries(rows) };
    // ไม่ส่งคำสั่งลบเก่าซ้ำขึ้นเซิร์ฟเวอร์
    return { store, clear: true, put: store === 'queue' ? rows.filter(r => r.type !== 'delete-entity') : rows };
  }));
  if (data.groups) writeGroups(data.groups.rows || [], { base: data.groups.base, dirty: data.groups.dirty });
}

export function createBackup({ $, state, pauseSync, todayKey, confirmOwner = requirePin, listQueue = queueList, apply = applyBackup }) {
  async function downloadBackup() {
    const button = $('backup-data');
    button.disabled = true;
    button.textContent = 'กำลังสำรอง…';
    try {
      const url = URL.createObjectURL(await createBackupFile());
      const link = document.createElement('a');
      link.href = url;
      link.download = `SMART-POS-${todayKey()}-${Date.now()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 600000);
    } finally {
      button.disabled = false;
      button.textContent = 'สำรองข้อมูล';
    }
  }

  // คืน true เมื่อกู้คืนสำเร็จ (ผู้เรียกต้องโหลดหน้าใหม่)
  async function restoreBackup(file) {
    const data = parseBackup(await file.text());
    const refusePending = async () => {
      if ((await listQueue()).length) throw new Error('มีรายการค้างซิงก์ในเครื่องนี้ กรุณาซิงก์ให้เสร็จก่อนกู้คืน');
    };
    await refusePending();
    if (!confirm('กู้คืนจากไฟล์นี้หรือไม่? ข้อมูลในเครื่องจะถูกแทนที่ ข้อมูลบน Supabase ยังไม่ถูกแก้ไข')) return false;
    if (state.ownerPinHash && !await confirmOwner(state, 'กู้คืนข้อมูล')) return false;
    const wasPaused = state.syncPaused;
    await pauseSync();
    try {
      await refusePending();
      await apply(data, state);
    } catch (error) { state.syncPaused = wasPaused; throw error; }
    return true;
  }

  return { downloadBackup, restoreBackup };
}
