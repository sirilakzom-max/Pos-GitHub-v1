// หน้าที่ไฟล์: อ่านข้อมูลเซิร์ฟเวอร์ ตรวจความขัดแย้ง และส่งข้อมูลเป็นชุด
import { saveState } from "../data/repository.js";
import { FIELDS, mergeFields, productConflict, productDef, productUnchanged } from "./merge.js";
const SYNC_CHUNK_SIZE = 100;

export const one = row => (row ? [row] : []);

export async function upsertChunks(client, table, rows, conflict = 'id') {
  for (let i = 0; i < rows.length; i += SYNC_CHUNK_SIZE) {
    const { error } = await client.from(table).upsert(rows.slice(i, i + SYNC_CHUNK_SIZE), { onConflict: conflict });
    if (error) throw error;
  }
}

export async function fetchUpdatedAt(client, table, ids) {
  const versions = new Map();
  for (let i = 0; i < ids.length; i += SYNC_CHUNK_SIZE) {
    const { data, error } = await client.from(table).select('id,updated_at').in('id', ids.slice(i, i + SYNC_CHUNK_SIZE));
    if (error) throw error;
    for (const row of data || []) versions.set(row.id, row.updated_at);
  }
  return versions;
}

export async function fetchRows(client, table, column, ids) {
  const rows = [];
  for (let i = 0; i < ids.length; i += 50) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client.from(table).select('*').in(column, ids.slice(i, i + 50))
        .order(table === 'product_categories' ? 'category_id' : 'id').order(column).range(from, from + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if ((data?.length || 0) < 1000) break;
    }
  }
  return rows;
}

// ตรวจกับเซิร์ฟเวอร์ก่อนส่ง: คืนเฉพาะสินค้าที่ส่งได้โดยไม่ทับการแก้ของเครื่องอื่น
export async function checkProducts(client, candidates) {
  const known = candidates.filter(p => p.serverSynced);
  if (!known.length) return candidates;
  const ids = known.map(p => p.id);
  const rows = await fetchRows(client, 'products', 'id', ids);
  const variants = await fetchRows(client, 'product_variants', 'product_id', ids);
  const links = await fetchRows(client, 'product_categories', 'product_id', ids);
  const fractions = variants.length ? await fetchRows(client, 'product_fractions', 'variant_id', variants.map(v => v.id)) : [];
  const byId = new Map(rows.map(r => [r.id, r]));
  const ready = candidates.filter(p => !p.serverSynced);
  const touched = [];
  for (const local of known) {
    const row = byId.get(local.id);
    if (!row) { local.dirty = false; touched.push(local); continue; } // ถูกลบจากเครื่องอื่น: ไม่สร้างกลับ
    const server = {
      ...local, name: row.name, code: row.sku || '', minStockAlert: Number(row.min_stock_alert || 0), active: row.is_active !== false,
      categoryIds: links.filter(l => l.product_id === row.id).map(l => l.category_id), tags: Array.isArray(row.tags) ? row.tags : [],
      variants: variants.filter(v => v.product_id === row.id).map(v => ({
        id: v.id, name: v.variant_name, barcode: v.barcode || '', sku: v.sku || '', price: Number(v.price), costPrice: Number(v.cost_price),
        active: v.is_active !== false, stock: Number(v.stock_quantity), stockSeeded: !!v.stock_seeded, updatedAt: v.updated_at,
        fractions: fractions.filter(f => f.variant_id === v.id).map(f => ({ id: f.id, name: f.fraction_name, ratio: Number(f.quantity_ratio), price: Number(f.price), barcode: f.barcode || '' }))
      })),
      dirty: false, serverUpdatedAt: row.updated_at
    };
    delete server.syncConflict;
    server.syncBase = productDef(server);
    // ข้อมูลจากรุ่นเก่าที่ยังไม่มี base: ใช้เวลาแก้ไขของแถวสินค้าแทน
    const legacyConflict = !local.syncBase && local.serverUpdatedAt && local.serverUpdatedAt !== row.updated_at;
    if (legacyConflict || productConflict(local.syncBase, local, server)) {
      local.syncConflict = { kind: 'product', detectedAt: Date.now(), remoteServerUpdatedAt: row.updated_at, remote: server };
      touched.push(local);
    } else if (productUnchanged(local.syncBase, local)) { local.dirty = false; touched.push(local); }
    else ready.push(local);
  }
  if (touched.length) await saveState({ products: touched, meta: false });
  return ready;
}

// รวมค่าที่แก้ในเครื่องกับค่าล่าสุดบนเซิร์ฟเวอร์ ก่อนส่งหมวดหมู่/ลูกค้า/ผู้จำหน่าย
export async function mergeWithServer(client, table, rows, fromRow) {
  const known = rows.filter(r => r.serverSynced);
  if (!known.length) return rows;
  const server = new Map((await fetchRows(client, table, 'id', known.map(r => r.id))).map(r => [r.id, fromRow(r)]));
  return rows.filter(local => {
    if (!local.serverSynced) return true;
    const remote = server.get(local.id);
    if (!remote) { local.dirty = false; return false; }
    Object.assign(local, mergeFields(local.syncBase, local, remote, FIELDS[table]));
    return true;
  });
}

