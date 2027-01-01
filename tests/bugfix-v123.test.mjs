import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { revertOperation, needsServerRefresh } from '../src/features/queue-discard.js';

const base = () => ({ products:[{ id:'p', variants:[{ id:'v', stock:10, fractions:[] }] }], customers:[], bills:[], cashEntries:[{ id:'c' }], purchaseHistory:[{ clientRef:'r' }], payables:[{ id:'a', status:'PAID_PENDING' }], salesHistory:[], pendingReturns:[] });

test('discard receive-goods reverts stock and history', () => {
  const state = base();
  const out = revertOperation(state, { type:'receive-goods', args:{ p_client_ref:'r', p_items:[{ variant_id:'v', quantity:4 }] } });
  assert.equal(state.products[0].variants[0].stock, 6);
  assert.equal(state.purchaseHistory.length, 0);
  assert.deepEqual(out.del.purchaseHistory, ['r']);
  assert.equal(needsServerRefresh('receive-goods'), true);
});

test('discard pay-payable restores unpaid status', () => {
  const state = base();
  revertOperation(state, { type:'pay-payable', localId:'c', args:{ p_payable_id:'a' } });
  assert.equal(state.payables[0].status, 'UNPAID');
  assert.equal(state.cashEntries.length, 0);
});

test('queue waits for stock seed', () => {
  const engine = readFileSync(new URL('../src/services/sync-engine.js', import.meta.url), 'utf8');
  assert.match(engine, /if \(waitsForStockSeed\(state, args, masterError\)\) break;/);
});

test('sale does not await sync', () => {
  const sales = readFileSync(new URL('../src/features/sales.js', import.meta.url), 'utf8');
  assert.doesNotMatch(sales, /await safeSync/);
});
