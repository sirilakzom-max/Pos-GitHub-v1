# SMART-POS v1.0.0 — ชุดงานระบบสินค้า (สำหรับนำไปตรวจ/รวมใน GitHub)

สถานะ: **ชุดพัฒนาระบบสินค้า ยังไม่ใช่แอป SMART-POS ที่ติดตั้งและใช้งานจริงได้ครบชุด**

## ไฟล์ในชุดนี้
- `src/data/product-direct*.js` — โมดูลข้อมูลสินค้า การซิงก์ การตรวจสอบ และการเตรียม/ประสานผลการขาย
- `tests/*.test.mjs` — Unit tests ของโมดูลข้างต้น
- `sql/PRODUCT-CORE-TARGET.sql` — โครงสร้างฐานข้อมูลเป้าหมาย (draft)
- `sql/PRODUCT-DIRECT-RPCS-TARGET.sql` — RPC เป้าหมาย (draft)

## ผลทดสอบที่ตรวจได้ในชุดนี้
รันด้วย Node.js:

```bash
node --test tests/*.test.mjs
```

ผลล่าสุดในสภาพแวดล้อมที่สร้างชุดนี้: **26 tests ผ่าน, 0 failed**

## ข้อควรระวัง — ห้ามนำ SQL ไปรันบน Supabase production
SQL ใน `sql/` เป็น SQL เป้าหมายระหว่างพัฒนา ไม่ใช่ไฟล์ติดตั้งฉบับสมบูรณ์ ยังไม่ได้ผ่านการทดสอบบน PostgreSQL/Supabase จริง และยังไม่ได้ตรวจรวม RLS, grants, policies, storage, RPC ทั้งระบบ และความเข้ากันได้กับ schema เดิมครบถ้วน

## ข้อจำกัดการรวมเข้ากับแอป
โมดูลเหล่านี้ยังไม่ได้เชื่อมเข้ากับ `index.html`, หน้าขายจริง, IndexedDB adapter จริง, SyncEngine, backup/restore และเมนู UI ของแอปหลัก การวางไฟล์ใน GitHub เพียงอย่างเดียวจึงยังไม่ทำให้แอปใช้งานระบบสินค้า/ขายชุดใหม่นี้ได้

ก่อนรวมเข้ากับ branch ที่ใช้งานจริง ต้องตรวจ import paths และ API ของ repository/IndexedDB/SyncEngine ในแอปหลัก แล้วทำ integration tests และทดสอบบน Supabase ทดสอบแยกต่างหาก
