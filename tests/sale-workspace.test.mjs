// ทดสอบหน้าขายแบบย่อและการนำหน้าสรุปออก
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
const read = p => readFileSync(new URL('../'+p, import.meta.url),'utf8');
test('summary page and report module removed', () => {
  assert.doesNotMatch(read('index.html'), /id="page-reports"|data-page="reports"/);
  assert.equal(existsSync(new URL('../src/features/reports.js', import.meta.url)), false);
  assert.doesNotMatch(read('src/app.js'), /report_summary|createReportsFeature/);
});
test('cash shortcuts and bill history are wired without opening cart after scan', () => {
  const html=read('index.html'), app=read('src/app.js');
  for (const value of ['exact','100','500','1000']) assert.ok(html.includes(`data-cash="${value}"`));
  assert.match(app, /button\.dataset\.cash === 'exact' \? String\(total\)/);
  assert.match(app, /bill-history-open/);
  assert.doesNotMatch(app, /await close\(\); showCart\(true\)/);
});
