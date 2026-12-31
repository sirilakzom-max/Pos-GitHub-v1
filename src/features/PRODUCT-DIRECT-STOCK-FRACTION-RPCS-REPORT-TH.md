# SMART-POS v1.0.0 — รายงาน RPC สต็อกและหน่วยย่อย Product-direct

วันที่ทำงาน: 31 ธันวาคม 2026
สถานะ: Working draft สำหรับรวมใน SQL ติดตั้งฉบับสมบูรณ์เท่านั้น

## ไฟล์ที่เพิ่ม

- `PRODUCT-DIRECT-STOCK-FRACTION-RPCS-DRAFT.sql`
- `tools/check-product-direct-stock-rpcs.mjs`

## RPC ที่เขียนใหม่

1. `seed_product_stock(p_items)` — ตั้งสต็อกเริ่มต้นครั้งเดียวต่อ `product_id`; ไม่เขียนทับยอดที่ตั้งแล้ว และปฏิเสธ GROUP
2. `replace_product_fractions(p_product_ids, p_fractions)` — เปลี่ยนหน่วยย่อยเฉพาะสินค้าที่เลือก ตรวจว่าแต่ละ fraction อยู่ในชุด product_id ที่ส่งมา และป้องกันการย้าย fraction ข้ามสินค้า
3. `adjust_stock(p_product_id, ...)` — ปรับสต็อกด้วย product_id โดยตรง พร้อมบันทึก snapshot ชื่อ/SKU และ `applied_operations` ใน transaction เดียว

## จุดที่แก้ใน Core SQL

- เพิ่ม `stock_adjustments.product_id` แบบ nullable เพื่อรองรับการ migrate ประวัติจาก `variant_id` เดิม
- เพิ่ม snapshot `product_name`, `product_sku` สำหรับประวัติปรับสต็อก
- เพิ่ม `purchase_order_items.fraction_ratio` สำหรับ snapshot อัตราหน่วย (ค่าเริ่มต้น 1)
- เพิ่ม `bill_items.stock_restocked` เพื่อบันทึกว่าสินค้าที่คืนถูกนำกลับเข้าสต็อกจริงหรือไม่ในกรณีสินค้าถูกลบแล้ว
- เพิ่มดัชนีประวัติด้วย `product_id` โดยไม่ผูก FK ที่จะทำให้ประวัติหายเมื่อลบสินค้า

## ผลทดสอบ

- Static checks สำหรับ RPC draft: 10/10 ผ่าน
- Candidate app tests: 117/117 ผ่าน
- Product-direct tests: 33/33 ผ่าน

## ข้อจำกัดที่ยังไม่ผ่านการยืนยัน

- ยังไม่มี PostgreSQL/Supabase runtime ในสภาพแวดล้อมนี้ จึงยังไม่ได้ parse/execute SQL จริง
- RPC `create_sale`, `process_return`, `receive_goods`, `delete_entity` ยังต้องเขียน/รวมให้เป็น Product-direct
- ยังไม่ได้ย้ายข้อมูล legacy จาก `product_variants` ไป `products` และยังไม่ถอด `variant_id`
- ยังไม่ได้เชื่อม RPC เหล่านี้กับ Repository, Sync Engine, IndexedDB หรือ UI
- ไฟล์ RPC มี dependency ต่อ `require_owner()`, `applied_operations`, ตารางและคอลัมน์จาก Core SQL; ห้ามรันเดี่ยว
- ต้องรวมใน full-install SQL และตรวจ RLS/grants/signature compatibility ก่อนใช้จริง

## ข้อสรุป

เป็นความคืบหน้าของไฟล์ SQL และ RPC จริง แต่ยังไม่ใช่ SQL ติดตั้งระบบ SMART-POS v1.0.0 และไม่ควรนำไปรันกับ Supabase จริง
