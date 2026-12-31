// หน้าที่ไฟล์: ตั้งค่ากลางและฟังก์ชันพื้นฐาน
// ตั้งค่ากลางของโปรแกรม เช่น เวอร์ชัน รูปแบบตัวเลข และวันที่
export const APP_VERSION = '1.0.23';
// ชื่อฐานข้อมูลในเครื่องคงเดิมเพื่อให้ข้อมูลและคิวที่ค้างอยู่ยังอยู่ครบ (ย้ายข้อมูลอัตโนมัติตอนเปิดครั้งแรก)
export const DB_NAME = 'smart-pos-direct-v1';
export const DB_VERSION = 3;
// ต้องตรงกับ pos_schema_version() ในฐานข้อมูล
export const SCHEMA_VERSION = 104;
export const BUSINESS_TIME_ZONE = 'Asia/Bangkok';
export const money = value => new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB' }).format(Number(value || 0));
export const roundMoney = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
export const newId = () => crypto.randomUUID();
// สินค้าแบ่งขาย: 1/6, 1/7, 1/24 เป็นทศนิยมไม่รู้จบ จึงต้องยอมให้คลาดได้ (ไม่เกินครึ่งหน่วยย่อย)
// ใช้กติกาเดียวกับ create_sale ใน SQL
export const largestRatio = variant => Math.max(1, ...(variant?.fractions || []).map(f => Number(f.ratio) || 1));
export const stockTolerance = variant => { const ratio = largestRatio(variant); return ratio > 1 ? Math.min(0.5 / ratio, 0.001) : 1e-9; };
export const stockAfterSale = (variant, used) => {
  const next = Math.round((Number(variant.stock || 0) - used) * 1e6) / 1e6;
  return largestRatio(variant) > 1 && Math.abs(next) < stockTolerance(variant) ? 0 : next;
};
export const todayKey = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return parts;
};
