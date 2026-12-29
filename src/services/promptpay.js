// หน้าที่ไฟล์: สร้างข้อความและรูป QR พร้อมเพย์ (มาตรฐาน EMVCo) ทำงานได้ออฟไลน์
import { QRCode, QRErrorCorrectLevel } from '../vendor/qrcode.js';

const digits = id => String(id ?? '').replace(/[\s-]/g, '');
const field = (tag, value) => tag + String(value.length).padStart(2, '0') + value;

function validCitizenId(id) {
  const sum = [...id.slice(0, 12)].reduce((total, n, i) => total + Number(n) * (13 - i), 0);
  return (11 - (sum % 11)) % 10 === Number(id[12]);
}

// เบอร์มือถือ 10 หลัก, เลขบัตรประชาชน/ผู้เสียภาษี 13 หลัก หรือ e-Wallet 15 หลัก
export function isValidPromptPayId(value) {
  const id = digits(value);
  if (/^0\d{9}$/.test(id) || /^\d{15}$/.test(id)) return true;
  return /^\d{13}$/.test(id) && validCitizenId(id);
}

function crc16(text) {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function promptPayPayload(value, amount) {
  const id = digits(value);
  if (!isValidPromptPayId(id)) throw new Error('หมายเลขพร้อมเพย์ไม่ถูกต้อง');
  const number = Number(amount);
  if (!Number.isFinite(number) || number <= 0 || Math.abs(number * 100 - Math.round(number * 100)) > 1e-6) throw new Error('ยอดชำระไม่ถูกต้อง');
  const proxy = id.length === 10 ? field('01', `0066${id.slice(1)}`) : field(id.length === 13 ? '02' : '03', id);
  const body = field('00', '01') + field('01', '12') + field('29', field('00', 'A000000677010111') + proxy)
    + field('53', '764') + field('54', number.toFixed(2)) + field('58', 'TH') + '6304';
  return body + crc16(body);
}

export function promptPaySvg(value, amount) {
  const qr = new QRCode(0, QRErrorCorrectLevel.M);
  qr.addData(promptPayPayload(value, amount));
  qr.make();
  const count = qr.getModuleCount(), margin = 4, size = count + margin * 2;
  let path = '';
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c + margin} ${r + margin}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="220" height="220" shape-rendering="crispEdges" role="img" aria-label="QR พร้อมเพย์"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
