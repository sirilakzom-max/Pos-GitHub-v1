// หน้าที่ไฟล์: สร้างข้อมูลและ QR พร้อมเพย์ตามยอดบิล
import { qrcode } from '../vendor/qrcode.js';
const clean = id => String(id || '').replace(/[\s-]/g, '');
export function isValidPromptPayId(id) {
  const v = clean(id);
  if (/^0\d{9}$/.test(v)) return true;
  if (!/^\d{13}$/.test(v)) return false;
  const sum = [...v.slice(0, 12)].reduce((s, d, i) => s + Number(d) * (13 - i), 0);
  return (11 - sum % 11) % 10 === Number(v[12]);
}
const tlv = (tag, value) => tag + String(value.length).padStart(2, '0') + value;
function crc16(text) {
  let crc = 0xFFFF;
  for (const c of text) {
    crc ^= c.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
export function promptPayPayload(id, amount) {
  if (!isValidPromptPayId(id)) throw new Error('เลขพร้อมเพย์ไม่ถูกต้อง');
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw new Error('ยอดเงินไม่ถูกต้อง');
  const v = clean(id);
  const proxy = v.length === 10 ? tlv('01', '0066' + v.slice(1)) : tlv('02', v);
  const body = tlv('00', '01') + tlv('01', '12') + tlv('29', tlv('00', 'A000000677010111') + proxy) + tlv('53', '764') + tlv('54', amount.toFixed(2)) + tlv('58', 'TH') + '6304';
  return body + crc16(body);
}
export function promptPaySvg(id, amount) {
  const qr = qrcode(0, 'M');
  qr.addData(promptPayPayload(id, amount));
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 20, scalable: true });
}
