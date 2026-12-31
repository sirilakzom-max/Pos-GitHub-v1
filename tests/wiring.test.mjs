import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// ชื่อ dependency ที่ app.js ส่งต้องตรงกับที่โมดูลรอรับ
test('app.js passes every callback the feature factories call', () => {
  const app = read('src/app.js');
  const cases = {
    createReturns: ['reportsFeature', 'refreshReportsIfVisible'],
    createBillHistory: ['reportsFeature'],
    createCashManagement: ['refreshReportsIfVisible'],
    createSupplierPayments: ['refreshReportsIfVisible']
  };
  for (const [factory, names] of Object.entries(cases)) {
    const call = app.split('\n').find(line => line.includes(`${factory}({`));
    assert.ok(call, factory);
    for (const name of names) assert.match(call, new RegExp(`\\b${name}\\b`), `${factory} ไม่ได้รับ ${name}`);
  }
});
