// หน้าที่ไฟล์: จัดการข้อมูลธุรกิจและธุรกรรม
// จัดการข้อมูลหลักของร้านและการอ่าน/บันทึกข้อมูลในเครื่อง
import { newId, roundMoney } from '../core/config.js';
import { TABLES, stateGet, stateDelete, readAllLocal, idbWrite, queueList } from './idb.js';
import { getSupabase } from './supabase.js';
import { FIELDS, pick, productConflict, productDef, productUnchanged } from '../services/merge.js';
import { groupsDirty, groupsFromRows, writeGroups } from '../services/group-store.js';

const roundStock = n => Math.round((Number(n) || 0) * 10000) / 10000;
const LEGACY_STATE_KEY = 'app-state-v1';

// ค่าเล็ก ๆ ที่เก็บรวมใน store "meta" (ตะกร้า, ตั้งค่า, เคอร์เซอร์การดึงข้อมูล ฯลฯ)
const META_KEYS = [
  'storeName', 'storeAddress', 'promptPayId', 'ownerId', 'ownerName', 'ownerPinHash', 'settings', 'syncPaused',
  'lastPulledAt', 'pullCursors', 'reportCache', 'cart', 'heldBills', 'pendingReturns'
];

const emptyState = () => ({
  storeName: '', storeAddress: '', promptPayId: '', ownerId: null, ownerName: '', ownerPinHash: '',
  categories: [], products: [], customers: [], suppliers: [],
  bills: [], salesHistory: [], pendingReturns: [], cashEntries: [], purchaseHistory: [], payables: [],
  cart: [], heldBills: [],
  settings: { preventNegativeStock: false },
  syncPaused: false,
  lastPulledAt: null, pullCursors: {}, reportCache: null
});

const state = emptyState();
export const getState = () => state;

// ตัวนับเวอร์ชันข้อมูลสินค้า ใช้บอกหน้าขายว่าต้องสร้าง search index ใหม่
let dataVersion = 0;
export const getDataVersion = () => dataVersion;
export const bumpDataVersion = () => { dataVersion++; };

/**
 * บันทึกลง IndexedDB เฉพาะส่วนที่เปลี่ยน (ทรานแซกชันเดียว)
 *   saveState()                         -> meta อย่างเดียว (ตะกร้า, ตั้งค่า ฯลฯ)
 *   saveState({ products: [row, ...] }) -> เขียนเฉพาะแถวนั้นของตาราง products
 *   saveState({ products: true })       -> เขียนทั้งตารางใหม่ (ล้างแล้วใส่ทั้งหมด)
 *   saveState({ del: { bills: [id] } }) -> ลบแถว
 *   saveState({ ..., meta: false })     -> ไม่เขียน meta
 */
export function buildStateWriteOps(spec = {}) {
  const ops = [];
  for (const name of Object.keys(TABLES)) {
    const value = spec[name];
    const del = spec.del?.[name];
    if (value === true) ops.push({ store: name, clear: true, put: state[name] });
    else if (value?.length || del?.length) ops.push({ store: name, put: value || [], del: del || [] });
  }
  if (spec.meta !== false) ops.push({ store: 'meta', entries: Object.fromEntries(META_KEYS.map(key => [key, state[key]])) });
  return ops;
}

export async function saveState(spec = {}) {
  await idbWrite(buildStateWriteOps(spec));
}

// บันทึกข้อมูลธุรกิจและคิวซิงก์ใน IndexedDB transaction เดียว
// หาก transaction ล้มเหลว จะไม่มีคิวหรือข้อมูลธุรกิจถูกเขียนเพียงบางส่วน
export async function commitOperationState(operationOrOperations, spec = {}) {
  const operations = operationOrOperations == null ? [] : (Array.isArray(operationOrOperations) ? operationOrOperations : [operationOrOperations]);
  const queueDeletes = spec.queueDelete || [];
  if ((!operations.length && !queueDeletes.length) || operations.some(operation => !operation?.type)) throw new Error('ไม่พบรายการเปลี่ยนแปลงสำหรับบันทึก');
  const now = Date.now();
  const queued = operations.map((operation, index) => ({
    ...operation,
    id: operation.id || newId(),
    status: 'pending',
    tries: 0,
    createdAt: now + index
  }));
  await idbWrite([
    ...buildStateWriteOps(spec),
    { store: 'queue', put: queued, del: queueDeletes }
  ]);
  return Array.isArray(operationOrOperations) ? queued : queued[0];
}

// ย้ายข้อมูลจากรูปแบบเดิม (ก้อนเดียว app-state-v1) ไปเป็นรายตาราง แล้วลบก้อนเดิมทิ้ง
async function migrateLegacyState() {
  const legacy = await stateGet(LEGACY_STATE_KEY, null);
  if (!legacy || typeof legacy !== 'object') return;
  const meta = {};
  for (const key of META_KEYS) if (legacy[key] !== undefined) meta[key] = legacy[key];
  const ops = [{ store: 'meta', entries: meta }];
  for (const [name, keyPath] of Object.entries(TABLES)) {
    const rows = Array.isArray(legacy[name]) ? legacy[name].filter(row => row && row[keyPath] != null) : [];
    ops.push({ store: name, clear: true, put: rows });
  }
  await idbWrite(ops);
  await stateDelete(LEGACY_STATE_KEY);
}

export async function loadLocalState() {
  await migrateLegacyState();
  const data = await readAllLocal();
  Object.assign(state, emptyState());
  for (const key of META_KEYS) if (data.meta[key] !== undefined) state[key] = data.meta[key];
  for (const name of Object.keys(TABLES)) state[name] = data[name] || [];
  state.settings = { preventNegativeStock: false, notificationsEnabled: true, soundEnabled: false, ...(state.settings || {}) };
  state.pullCursors ||= {};
  // อัปเกรดจากรุ่นเก่า: แถวที่ไม่ได้แก้ค้างอยู่ ถือเป็น base
  for (const p of state.products) if (!p.syncBase && !p.dirty && p.serverSynced) p.syncBase = productDef(p);
  for (const name of Object.keys(FIELDS)) for (const row of state[name]) if (!row.syncBase && !row.dirty && row.serverSynced) row.syncBase = pick(row, FIELDS[name]);
  state.cart ||= []; state.heldBills ||= []; state.pendingReturns ||= [];
  bumpDataVersion();
  return state;
}

// ---------------------------------------------------------------------------
// ดึงข้อมูลหลักจากเซิร์ฟเวอร์: ดึงเฉพาะแถวที่ updated_at เปลี่ยนตั้งแต่ครั้งก่อน
// และแบ่งหน้าด้วย range() เพื่อไม่ให้ติดเพดาน 1,000 แถวของ PostgREST
// ---------------------------------------------------------------------------
const PAGE = 1000;
const ID_CHUNK = 100;          // จำนวน id ต่อ 1 คำขอแบบ in(...) (กัน URL ยาวเกิน)
const BULK_THRESHOLD = 300;    // ถ้าสินค้าเปลี่ยนเกินนี้ ดึงตารางลูกทั้งตารางแทนการดึงรายตัว
const OVERLAP_MS = 120000;     // ถอยเคอร์เซอร์ 2 นาที กันแถวที่คอมมิตช้ากว่าเวลา updated_at

async function fetchAll(client, table, { select = '*', orders = ['id'], since = null, apply = null } = {}) {
  const rows = [];
  let from = 0, total = null;
  for (;;) {
    let query = client.from(table).select(select, from === 0 ? { count: 'exact' } : undefined);
    if (since) query = query.gte('updated_at', since);
    if (apply) query = apply(query);
    for (const column of orders) query = query.order(column);
    const { data, error, count } = await query.range(from, from + PAGE - 1);
    if (error) throw error;
    if (from === 0) total = count ?? null;
    rows.push(...(data || []));
    if (!data?.length) break;
    from += data.length;
    // รู้จำนวนรวมจาก count -> หยุดเมื่อครบ (ไม่ต้องยิงหน้าว่างเพิ่ม) / ไม่รู้ -> หยุดเมื่อหน้าไม่เต็ม
    if (total !== null ? from >= total : data.length < PAGE) break;
  }
  return rows;
}

async function fetchByIds(client, table, column, ids, orders = ['id']) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK));
  const out = [];
  for (let i = 0; i < chunks.length; i += 4) {
    const parts = await Promise.all(chunks.slice(i, i + 4).map(chunk => fetchAll(client, table, { orders, apply: query => query.in(column, chunk) })));
    for (const part of parts) out.push(...part);
  }
  return out;
}

const maxUpdated = rows => rows.reduce((best, row) => (row.updated_at && row.updated_at > best ? row.updated_at : best), '');
const groupBy = (rows, key) => {
  const map = new Map();
  for (const row of rows) { if (!map.has(row[key])) map.set(row[key], []); map.get(row[key]).push(row); }
  return map;
};

function pendingFromQueue(queue) {
  const pend = { debt: new Set(), returns: new Set(), stock: new Set(), cost: new Set(), deleted: new Map() };
  for (const operation of queue) {
    if (operation.type === 'customer-payment' || (operation.type === 'sale' && operation.args?.p_payment_method === 'CREDIT')) pend.debt.add(operation.args.p_customer_id);
    if (operation.type === 'return') pend.returns.add(operation.args?.p_bill_id);
    if (operation.type === 'delete-entity') {
      const kind = operation.args?.p_kind === 'product-permanent' ? 'product' : operation.args?.p_kind;
      if (!pend.deleted.has(kind)) pend.deleted.set(kind, new Set());
      pend.deleted.get(kind).add(operation.args.p_id);
    } else if (operation.type === 'sale' || operation.type === 'return') {
      for (const item of operation.args?.p_items || []) if (item.variant_id) pend.stock.add(item.variant_id);
    } else if (operation.type === 'adjust-stock') {
      if (operation.args?.p_variant_id) pend.stock.add(operation.args.p_variant_id);
    } else if (operation.type === 'receive-goods') {
      for (const item of operation.args?.p_items || []) if (item.variant_id) { pend.stock.add(item.variant_id); pend.cost.add(item.variant_id); }
    }
  }
  pend.isDeleted = (kind, id) => pend.deleted.get(kind)?.has(id) || false;
  return pend;
}

const mapFractions = rows => rows.map(f => ({ id: f.id, name: f.fraction_name, ratio: Number(f.quantity_ratio), price: Number(f.price), barcode: f.barcode || '' }));

function mapVariant(v, localVariant, fractions, pend) {
  return {
    id: v.id, name: v.variant_name, barcode: v.barcode || '', sku: v.sku || '',
    price: Number(v.price),
    costPrice: pend.cost.has(v.id) && localVariant ? Number(localVariant.costPrice) : Number(v.cost_price),
    stock: pend.stock.has(v.id) && localVariant ? Number(localVariant.stock) : Number(v.stock_quantity),
    openingStock: Number(v.stock_quantity), stockSeeded: !!v.stock_seeded, active: v.is_active !== false,
    fractions, updatedAt: v.updated_at
  };
}

const mapCustomer = c => ({
  id: c.id, name: c.name, phone: c.phone || '', address: c.address || '', creditLimit: Number(c.credit_limit || 0),
  debt: Number(c.debt || 0), openingDebt: Number(c.debt || 0), debtSeeded: !!c.debt_seeded, active: c.is_active !== false,
  serverSynced: true, dirty: false, serverUpdatedAt: c.updated_at
});

// แถวฝั่งเครื่องที่ยังไม่ซิงก์ชนะแถวจากเซิร์ฟเวอร์
const mergeRow = (remote, local, fields) => (local?.dirty ? { ...remote, ...local } : { ...remote, serverSynced: true, dirty: false, ...(fields ? { syncBase: pick(remote, fields) } : {}) });

// ตารางเล็กที่ดึงทั้งตาราง (หมวดหมู่, ผู้จำหน่าย): เซิร์ฟเวอร์เป็นหลัก ยกเว้นแถวที่ยังไม่ซิงก์
function mergeFull(localRows, remoteRows, fields) {
  const localById = new Map((localRows || []).map(row => [row.id, row]));
  const merged = remoteRows.map(row => mergeRow(row, localById.get(row.id), fields));
  const remoteIds = new Set(remoteRows.map(row => row.id));
  for (const local of localRows || []) if (!remoteIds.has(local.id) && (local.dirty || !local.serverSynced)) merged.push(local);
  return merged;
}

let pulling = null;

/**
 * ดึงข้อมูลหลักแบบเพิ่มส่วนต่าง เรียกซ้อนกันได้ (ใช้คำขอเดียวกัน)
 * force=true ล้างเคอร์เซอร์แล้วดึงใหม่ทั้งหมด (ใช้ตอนกดซิงก์เองหรือตอนข้อมูลเพี้ยน)
 * คืนค่า { changed } บอกว่ามีสินค้า/ลูกค้า/หมวดหมู่เปลี่ยนจริงหรือไม่
 */
export function pullMasterData({ force = false } = {}) {
  if (pulling) {
    // เรียกซ้อน: ใช้คำขอที่กำลังวิ่งอยู่ ยกเว้นขอแบบ force ต้องรอให้จบแล้วดึงเต็มใหม่อีกรอบ
    return force ? pulling.catch(() => {}).then(() => pullMasterData({ force })) : pulling;
  }
  pulling = doPull(force).finally(() => { pulling = null; });
  return pulling;
}

async function doPull(force) {
  const client = await getSupabase();
  if (!client) return { changed: false };
  const cursors = force ? {} : { ...(state.pullCursors || {}) };
  const since = name => (cursors[name] ? new Date(new Date(cursors[name]).getTime() - OVERLAP_MS).toISOString() : null);
  // หากเคอร์เซอร์ยังอยู่แต่ตารางสินค้าในเครื่องว่าง/ไม่มีรุ่นสินค้า (เช่น PWA มีฐานข้อมูลในเครื่องคนละชุดกับ Safari) ต้องดึงแค็ตตาล็อกเต็มใหม่ ห้ามเชื่อเคอร์เซอร์อย่างเดียว
  const hasLocalCatalog = state.products.length > 0 && state.products.some(product => (product.variants || []).length > 0);
  const catalogFull = force || !cursors.products || !cursors.variants || !hasLocalCatalog;
  const customersFull = !cursors.customers;

  const [cats, supps, allProductRows, variantRows, allCustomerRows, deletedProductRows, groupRows, groupItemRows] = await Promise.all([
    fetchAll(client, 'categories'),
    fetchAll(client, 'suppliers'),
    fetchAll(client, 'products', { since: catalogFull ? null : since('products') }),
    fetchAll(client, 'product_variants', { since: catalogFull ? null : since('variants') }),
    fetchAll(client, 'customers', { since: customersFull ? null : since('customers') }),
    fetchAll(client, 'product_deletions', { orders: ['product_id'], since: catalogFull || !cursors.productDeletions ? null : since('productDeletions') }),
    fetchAll(client, 'product_groups'),
    fetchAll(client, 'product_group_items', { orders:['group_id','product_id'] })
  ]);

  // Refuse an incomplete catalog snapshot. A successful products query with
  // no variants is not a valid snapshot; leave local data and pull cursors intact.
  if (catalogFull && allProductRows.length > 0 && variantRows.length === 0) {
    throw new Error('ดึงข้อมูลสินค้าได้ แต่ไม่พบรุ่น/หน่วยสินค้า จึงยกเลิกการอัปเดตเพื่อรักษาข้อมูลเดิม');
  }
  const productIdsInSnapshot = new Set(allProductRows.map(row => row.id));
  if (catalogFull && variantRows.some(row => !productIdsInSnapshot.has(row.product_id))) {
    throw new Error('ข้อมูลรุ่นสินค้าที่ได้รับไม่ตรงกับรายการสินค้า จึงยกเลิกการอัปเดตเพื่อรักษาข้อมูลเดิม');
  }

  const deletedProductIds = new Set(deletedProductRows.map(row => row.product_id));
  // หน้าต่างเหลื่อม 2 นาทีทำให้ได้แถวที่เรามีอยู่แล้วกลับมาซ้ำ: ข้ามแถวที่ updated_at ตรงกับที่ถืออยู่ ไม่ต้องดึงลูก/เขียนซ้ำ
  const heldProducts = new Map(state.products.map(p => [p.id, p]));
  const productRows = (catalogFull ? allProductRows : allProductRows.filter(p => heldProducts.get(p.id)?.serverUpdatedAt !== p.updated_at))
    .filter(p => !deletedProductIds.has(p.id));
  const heldCustomers = new Map(state.customers.map(c => [c.id, c]));
  const customerRows = customersFull ? allCustomerRows : allCustomerRows.filter(c => heldCustomers.get(c.id)?.serverUpdatedAt !== c.updated_at);

  // ตารางลูกของสินค้าที่เปลี่ยน (รุ่น, หมวดหมู่ที่ผูก, หน่วยย่อย) ดึงใหม่ทั้งชุดแล้วแทนที่ของเดิม
  // ทำให้ไม่ต้องมีตารางบันทึกการลบ เพราะ products.updated_at จะขยับทุกครั้งที่ลูกของมันเปลี่ยน
  const changedIds = new Set(productRows.map(p => p.id));
  let childVariants = [], links = [], fractions = [];
  if (catalogFull) {
    childVariants = variantRows;
    [links, fractions] = await Promise.all([
      fetchAll(client, 'product_categories', { orders: ['product_id', 'category_id'] }),
      fetchAll(client, 'product_fractions')
    ]);
  } else if (changedIds.size > BULK_THRESHOLD) {
    const [allVariants, allLinks, allFractions] = await Promise.all([
      fetchAll(client, 'product_variants'),
      fetchAll(client, 'product_categories', { orders: ['product_id', 'category_id'] }),
      fetchAll(client, 'product_fractions')
    ]);
    childVariants = allVariants.filter(v => changedIds.has(v.product_id));
    links = allLinks.filter(l => changedIds.has(l.product_id));
    const variantIds = new Set(childVariants.map(v => v.id));
    fractions = allFractions.filter(f => variantIds.has(f.variant_id));
  } else if (changedIds.size) {
    const ids = [...changedIds];
    [childVariants, links] = await Promise.all([
      fetchByIds(client, 'product_variants', 'product_id', ids),
      fetchByIds(client, 'product_categories', 'product_id', ids, ['product_id', 'category_id'])
    ]);
    fractions = childVariants.length ? await fetchByIds(client, 'product_fractions', 'variant_id', childVariants.map(v => v.id)) : [];
  }

  // รุ่นสินค้าที่เปลี่ยนเดี่ยว ๆ (เช่น สต็อกถูกตัดจากเครื่องอื่น) โดยตัวสินค้าไม่เปลี่ยน
  const heldVariants = new Map();
  for (const product of state.products) for (const variant of product.variants || []) heldVariants.set(variant.id, variant);
  const variantOnly = catalogFull ? [] : variantRows.filter(v => !changedIds.has(v.product_id) && heldVariants.get(v.id)?.updatedAt !== v.updated_at);
  let extraFractions = [];
  if (variantOnly.length) {
    // ต้องดึงหน่วยย่อยของรุ่นที่เปลี่ยนด้วย เพื่อให้ snapshot ฝั่งเซิร์ฟเวอร์ครบถ้วน
    extraFractions = await fetchByIds(client, 'product_fractions', 'variant_id', variantOnly.map(v => v.id));
  }

  const pend = pendingFromQueue(await queueList());

  // ---- จากบรรทัดนี้ไม่มี await: อัปเดต state ทีเดียวเพื่อไม่ให้ชนกับการกดของผู้ใช้ ----
  const linksBy = new Map();
  for (const [productId, rows] of groupBy(links, 'product_id')) linksBy.set(productId, rows.map(l => l.category_id));
  const fractionsBy = new Map();
  for (const [variantId, rows] of groupBy([...fractions, ...extraFractions], 'variant_id')) fractionsBy.set(variantId, mapFractions(rows));
  const variantsBy = groupBy(childVariants, 'product_id');

  const indexById = new Map(state.products.map((p, i) => [p.id, i]));
  const touchedProducts = new Map();
  const removedProducts = [];
  const remoteSeen = new Set();

  for (const p of productRows) {
    if (pend.isDeleted('product', p.id)) continue;
    remoteSeen.add(p.id);
    const local = state.products[indexById.get(p.id)];
    const localVariants = new Map((local?.variants || []).map(v => [v.id, v]));
    // รูปสินค้าเป็นข้อมูลเฉพาะเครื่อง: คงรูป local เดิมไว้แม้ดึงข้อมูลสินค้าจากเซิร์ฟเวอร์ใหม่
    // ไม่ใช้ p.cover_image เพราะระบบนี้ไม่เก็บหรืออ่านรูปสินค้าจาก Supabase
    const localImage = local?.imageRemoved ? '' : (local?.imageLocalData || (String(local?.imageUrl || '').startsWith('data:') ? local.imageUrl : ''));
    const remote = {
      id: p.id, code: p.sku || '', name: p.name,
      imageUrl: localImage, imageLocalData: localImage, imageRemoteUrl: '', imageRemoved: false,
      minStockAlert: Number(p.min_stock_alert || 0), active: p.is_active !== false, categoryIds: linksBy.get(p.id) || [], tags: Array.isArray(p.tags) ? p.tags : [],
      variants: (variantsBy.get(p.id) || []).map(v => {
        const mapped = mapVariant(v, localVariants.get(v.id), fractionsBy.get(v.id) || [], pend);
        return pend.isDeleted('variant', v.id) ? { ...mapped, active: false } : mapped;
      }),
      serverSynced: true, dirty: false, serverUpdatedAt: p.updated_at
    };
    remote.syncBase = productDef(remote);
    let merged = remote;
    if (local?.dirty && !productUnchanged(local.syncBase, local)) {
      // หากมีผู้ใช้อุปกรณ์อื่นแก้แถวสินค้า หลังจากเครื่องนี้ดึงข้อมูลครั้งล่าสุด
      // ห้ามเลือกเขียนทับให้อัตโนมัติ: เก็บ snapshot ฝั่งเซิร์ฟเวอร์ไว้ให้เจ้าของตัดสินใจ
      const serverChanged = local.syncBase ? productConflict(local.syncBase, local, remote)
        : !!(local.serverSynced && local.serverUpdatedAt && local.serverUpdatedAt !== p.updated_at);
      if (serverChanged) {
        merged = { ...local, syncConflict: {
          kind: 'product', detectedAt: Date.now(), localServerUpdatedAt: local.serverUpdatedAt,
          remoteServerUpdatedAt: p.updated_at, remote
        } };
      } else {
        const variants = remote.variants.map(rv => {
          const lv = localVariants.get(rv.id);
          return lv ? { ...rv, ...lv, stock: pend.stock.has(rv.id) ? lv.stock : rv.stock, openingStock: rv.openingStock, stockSeeded: rv.stockSeeded, updatedAt:rv.updatedAt } : rv;
        });
        // 1 สินค้า = 1 รุ่น (มี unique index): เติมรุ่นในเครื่องเฉพาะเมื่อเซิร์ฟเวอร์ยังไม่มีรุ่นเลย
        if (!remote.variants.length) variants.push(...(local.variants || []));
        merged = { ...remote, ...local, variants };
      }
    }
    if (indexById.has(p.id)) state.products[indexById.get(p.id)] = merged;
    else { indexById.set(p.id, state.products.push(merged) - 1); }
    touchedProducts.set(p.id, merged);
  }

  // ปรับเฉพาะรุ่นที่เปลี่ยน (สต็อก ราคา ทุน) ในสินค้าที่มีอยู่แล้ว
  const extraFractionsBy = groupBy(extraFractions, 'variant_id');
  for (const v of variantOnly) {
    const local = state.products[indexById.get(v.product_id)];
    if (!local) continue;
    const at = (local.variants || []).findIndex(x => x.id === v.id);
    if (at < 0) {
      local.variants = [...(local.variants || []), mapVariant(v, null, mapFractions(extraFractionsBy.get(v.id) || []), pend)];
    } else {
      const lv = local.variants[at];
      const rv = mapVariant(v, lv, mapFractions(extraFractionsBy.get(v.id) || []), pend);
      const definitionFields = ['name','barcode','sku','price','costPrice','active'];
      const definitionChanged = definitionFields.some(field => String(lv[field] ?? '') !== String(rv[field] ?? '')) ||
        JSON.stringify((lv.fractions || []).map(f => [f.id,f.name,f.ratio,f.price,f.barcode])) !== JSON.stringify((rv.fractions || []).map(f => [f.id,f.name,f.ratio,f.price,f.barcode]));
      const candidate = { ...local, variants: local.variants.map(item => item.id === v.id ? rv : item) };
      const clash = local.syncBase ? productConflict(local.syncBase, local, candidate) : definitionChanged;
      if (local.dirty && clash) {
        const remoteSnapshot = { ...local, variants: local.variants.map(item => item.id === v.id ? rv : item), dirty:false, serverSynced:true };
        local.syncConflict = {
          kind:'variant', detectedAt:Date.now(), localServerUpdatedAt:lv.updatedAt || null,
          remoteServerUpdatedAt:v.updated_at, remote:remoteSnapshot
        };
      } else {
        local.variants[at] = local.dirty
          ? { ...rv, ...lv, stock: pend.stock.has(v.id) ? lv.stock : rv.stock, openingStock: rv.openingStock, stockSeeded: rv.stockSeeded, updatedAt:rv.updatedAt }
          : rv;
        if (!local.dirty) local.syncBase = productDef(local);
      }
    }
    touchedProducts.set(local.id, local);
  }

  // ดึงเต็มครั้งแรก: เอาแถวที่เคยซิงก์แล้วแต่ไม่มีบนเซิร์ฟเวอร์ออก (เหมือนพฤติกรรมเดิม)
  if (catalogFull || deletedProductIds.size) {
    state.products = state.products.filter(p => {
      const keep = !deletedProductIds.has(p.id) && (!catalogFull || remoteSeen.has(p.id) || p.dirty || !p.serverSynced);
      if (!keep) removedProducts.push(p.id);
      return keep;
    });
  }

  // ลูกค้า
  const touchedCustomers = new Map();
  const removedCustomers = [];
  const custIndex = new Map(state.customers.map((c, i) => [c.id, i]));
  const customerSeen = new Set();
  for (const row of customerRows) {
    if (pend.isDeleted('customer', row.id)) continue;
    customerSeen.add(row.id);
    const held = state.customers[custIndex.get(row.id)];
    const remoteCustomer = mapCustomer(row);
    const merged = mergeRow(remoteCustomer, held, FIELDS.customers);
    // ยอดหนี้ยึดเซิร์ฟเวอร์ ยกเว้นมีบิล/รับชำระ/คืนสินค้าค้างส่ง
    const debtPending = held && (pend.debt.has(row.id) || (state.salesHistory || []).some(b => b.customer_id === row.id && pend.returns.has(b.id)));
    merged.debt = debtPending || (held && !remoteCustomer.debtSeeded && !held.debtSeeded) ? held.debt : remoteCustomer.debt;
    if (custIndex.has(row.id)) state.customers[custIndex.get(row.id)] = merged;
    else custIndex.set(row.id, state.customers.push(merged) - 1);
    touchedCustomers.set(row.id, merged);
  }
  if (customersFull) {
    state.customers = state.customers.filter(c => {
      const keep = customerSeen.has(c.id) || c.dirty || !c.serverSynced;
      if (!keep) removedCustomers.push(c.id);
      return keep;
    });
  }

  // หมวดหมู่ / ผู้จำหน่าย (ตารางเล็ก ดึงทั้งตารางทุกครั้ง)
  const beforeCategories = JSON.stringify(state.categories);
  const beforeSuppliers = JSON.stringify(state.suppliers);
  state.categories = mergeFull(state.categories, cats.filter(c => !pend.isDeleted('category', c.id)).map(c => ({
    id: c.id, parentId: c.parent_id || null, name: c.name, icon: c.icon, color: c.color, displayOrder: c.display_order, serverSynced: true, dirty: false
  })), FIELDS.categories);
  state.suppliers = mergeFull(state.suppliers, supps.filter(s => !pend.isDeleted('supplier', s.id)).map(s => ({
    id: s.id, name: s.name, phone: s.phone || '', address: s.address || '', serverSynced: true, dirty: false
  })), FIELDS.suppliers);
  const categoriesChanged = JSON.stringify(state.categories) !== beforeCategories;
  const suppliersChanged = JSON.stringify(state.suppliers) !== beforeSuppliers;
  // กลุ่มสินค้า: ถ้ามีการแก้ค้างอยู่ ให้รอบซิงก์เป็นผู้รวมข้อมูล
  try {
    if (!groupsDirty()) { const groups = groupsFromRows(groupRows, groupItemRows); writeGroups(groups, { base: groups, dirty: false }); }
  } catch (error) {
    throw new Error(`บันทึกกลุ่มสินค้าลงเครื่องไม่สำเร็จ: ${error.message || error}`);
  }

  const next = { ...cursors };
  for (const [key, rows] of [['products', allProductRows], ['variants', variantRows], ['customers', allCustomerRows], ['productDeletions', deletedProductRows]]) {
    const latest = maxUpdated(rows);
    if (latest && (!next[key] || latest > next[key])) next[key] = latest;
  }
  state.pullCursors = next;
  state.lastPulledAt = Date.now();

  const changed = !!(touchedProducts.size || touchedCustomers.size || removedProducts.length || removedCustomers.length || categoriesChanged || suppliersChanged);
  if (touchedProducts.size || removedProducts.length) bumpDataVersion();
  await saveState({
    products: [...touchedProducts.values()],
    customers: [...touchedCustomers.values()],
    categories: categoriesChanged ? true : undefined,
    suppliers: suppliersChanged ? true : undefined,
    del: { products: removedProducts, customers: removedCustomers }
  });
  return { changed };
}

// บิลที่ซิงก์แล้วและเก่ากว่า N วันไม่ต้องเก็บในเครื่อง (ข้อมูลจริงอยู่บนเซิร์ฟเวอร์) กันตาราง bills โตไม่จำกัด
export async function pruneSyncedBills(days = 30) {
  const cutoff = Date.now() - days * 86400000;
  const old = state.bills.filter(b => b.syncStatus === 'synced' && b.serverId && new Date(b.createdAt).getTime() < cutoff);
  if (!old.length) return 0;
  const ids = new Set(old.map(b => b.id));
  state.bills = state.bills.filter(b => !ids.has(b.id));
  await saveState({ del: { bills: [...ids] }, meta: false });
  return ids.size;
}

// ---------------------------------------------------------------------------
// สร้าง/แก้ข้อมูลในเครื่อง (คืนแถวที่เปลี่ยนเพื่อให้ผู้เรียกบันทึกเฉพาะแถวนั้น)
// ---------------------------------------------------------------------------
// ส่งออก API เดิมเพื่อให้โมดูลอื่นใช้งานได้โดยไม่ต้องเปลี่ยน import
export { calculateSellingPrice, addProduct } from './repository-products.js';
export { addCustomer, addSupplier, addCategory } from './repository-contacts.js';
export { validateCartQuantity, addToCart, cartTotals, prepareLocalSale } from './repository-cart.js';

// Commit คิว + บิล + สต็อก + ลูกหนี้ใน IndexedDB transaction เดียว
// ถ้าเขียนส่วนใดส่วนหนึ่งไม่ได้ จะไม่มีการเปลี่ยน state ในหน่วยความจำ
export async function commitSaleTransaction(draft, operation) {
  const queueItem = {
    ...operation, id: operation.id || newId(), status: 'pending', tries: 0,
    createdAt: Date.now()
  };
  const ops = [
    { store: 'queue', put: [queueItem] },
    { store: 'bills', put: [draft.bill] },
    ...(draft.products.length ? [{ store: 'products', put: draft.products }] : []),
    ...(draft.customers.length ? [{ store: 'customers', put: draft.customers }] : []),
    { store: 'meta', entries: { cart: [] } }
  ];
  await idbWrite(ops);
  state.bills.unshift(draft.bill);
  // แก้ค่าในออบเจกต์เดิม ไม่สลับออบเจกต์ เพราะรอบซิงก์เบื้องหลังอาจถืออ้างอิงอยู่
  const liveProducts = [], liveCustomers = [];
  for (const changed of draft.products) {
    const live = state.products.find(row => row.id === changed.id);
    if (!live) continue;
    for (const variant of changed.variants || []) {
      const target = (live.variants || []).find(row => row.id === variant.id);
      if (target) target.stock = variant.stock;
    }
    liveProducts.push(live);
  }
  for (const changed of draft.customers) {
    const live = state.customers.find(row => row.id === changed.id);
    if (!live) continue;
    live.debt = changed.debt;
    liveCustomers.push(live);
  }
  // เขียนซ้ำกันกรณีรอบซิงก์บันทึกค่าเก่าแทรกเข้ามา (บิลถูกบันทึกแล้ว จึงไม่โยนข้อผิดพลาด)
  await idbWrite([{ store: 'products', put: liveProducts }, { store: 'customers', put: liveCustomers }]).catch(console.warn);
  state.cart = [];
  return { bill: draft.bill, operation: queueItem, products: draft.products, customers: draft.customers };
}

