// หน้าที่ไฟล์: ทดสอบข้อมูลพร้อมเพย์และยอดชำระ
import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidPromptPayId, promptPayPayload, promptPaySvg } from '../src/services/promptpay.js';
test('mobile proxy and dynamic amount are encoded', () => {
  const payload = promptPayPayload('0812345678', 123.45);
  assert.ok(payload.includes('01130066812345678'));
  assert.ok(payload.includes('5406123.45'));
  assert.match(payload, /6304[0-9A-F]{4}$/);
  assert.notEqual(payload, promptPayPayload('0812345678', 123.46));
  assert.match(promptPaySvg('0812345678', 123.45), /<svg/);
});
test('invalid proxy and amount rejected', () => {
  assert.equal(isValidPromptPayId('123'), false);
  assert.equal(isValidPromptPayId('1234567890123'), false);
  for (const amount of [0,-1,NaN,Infinity,1.001]) assert.throws(() => promptPayPayload('0812345678', amount));
});
