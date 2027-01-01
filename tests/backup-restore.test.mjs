// หน้าที่ไฟล์: ทดสอบสำรองและกู้คืน (รูปแบบ Backup v2)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackup, parseBackup } from '../src/features/backup.js';

globalThis.confirm = () => true;
globalThis.alert = () => {};

const EMPTY_STORES = [
  'meta', 'categories', 'products', 'customers', 'suppliers', 'bills',
  'heldBills', 'cashEntries', 'purchaseHistory', 'payables', 'salesHistory',
  'pendingReturns', 'queue', 'images'
];

function makeV2File(queue = [], products = [{ id: 'p' }]) {
  const stores = Object.fromEntries(EMPTY_STORES.map(name => [name, []]));
  stores.meta = [['ownerId', 'o']];
  stores.products = products;
  stores.queue = queue;
  return {
    name: 'backup.json',
    text: async () => JSON.stringify({ format: 'SMART-POS-BACKUP', version: 2, groups: { rows: [], base: [], dirty: false }, stores })
  };
}

function setup(pending = [], failRestore = false) {
  const writes = [];
  const queue = [...pending];
  const state = { ownerId: 'o', ownerPinHash: 'h', products: [], categories: [], syncPaused: false };
  const backup = createBackup({
    confirmOwner: async () => true,
    $: () => null,
    state,
    todayKey: () => '2027-01-01',
    pauseSync: async () => { state.syncPaused = true; },
    listQueue: async () => [...queue],
    apply: async (data) => {
      if (failRestore) throw new Error('local database write failed');
      const filteredQueue = data.stores.queue.filter(r => r.type !== 'delete-entity');
      writes.push(filteredQueue);
      queue.splice(0, queue.length, ...filteredQueue);
    }
  });
  return { backup, state, writes, queue };
}

test('restore is refused while this device has unsent work', async () => {
  const { backup, writes } = setup([{ id: 'q', type: 'sale' }]);
  await assert.rejects(backup.restoreBackup(makeV2File([])), /ค้างซิงก์/);
  assert.equal(writes.length, 0);
});

test('restore pauses sync and does not replay delete commands', async () => {
  const { backup, state, writes, queue } = setup();
  await backup.restoreBackup(makeV2File([{ id: 'a', type: 'sale' }, { id: 'b', type: 'delete-entity' }]));
  assert.equal(state.syncPaused, true);
  assert.deepEqual(queue.map(item => item.type), ['sale']);
  assert.equal(writes.length, 1);
});

test('restore restores previous syncPaused flag when write fails', async () => {
  const { backup, state } = setup([], true);
  await assert.rejects(backup.restoreBackup(makeV2File([])), /local database write failed/);
  assert.deepEqual(state.products, []);
  assert.equal(state.syncPaused, false);
});

test('parseBackup rejects legacy v1 format', () => {
  const legacy = JSON.stringify({ format: 'SMART-POS-BACKUP', state: { products: [] }, queue: [] });
  assert.throws(() => parseBackup(legacy), /ไม่ใช่ไฟล์สำรอง SMART-POS รุ่นที่รองรับ/);
});
