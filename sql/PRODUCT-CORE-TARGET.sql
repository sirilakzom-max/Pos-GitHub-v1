-- SMART-POS v1.0.0 — Product-direct schema rewrite (WORKING DRAFT)
-- ไฟล์นี้เป็นส่วน DDL เป้าหมายสำหรับแทนที่ตารางสินค้า/หน่วยย่อย/รายการธุรกรรม
-- ห้ามนำไปรันเดี่ยวหรือบน Supabase จริง: RPC, policies, grants และ sync ยังต้องปรับให้ตรงกันก่อน

-- สินค้าขายได้ทุกแถวมีราคา ต้นทุน บาร์โค้ด และสต็อกของตัวเอง
-- แถวที่ parent_product_id ไม่เป็น NULL คือสินค้าลูกที่ขายได้ตามปกติ
-- แถวที่มีลูกอยู่เป็นกลุ่มเท่านั้น และต้องไม่มีราคา/สต็อกสำหรับขาย
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  sku text,
  barcode text,
  name text not null,
  parent_product_id uuid references public.products(id) on delete restrict deferrable initially deferred,
  price numeric(14,2) not null default 0 check (price >= 0),
  cost_price numeric(14,4) not null default 0 check (cost_price >= 0),
  stock_quantity numeric(18,6) not null default 0,
  stock_seeded boolean not null default false,
  min_stock_alert numeric(18,6) not null default 0 check (min_stock_alert >= 0),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- หน่วยย่อยเป็นสัดส่วนของ Product โดยตรง ไม่ผ่าน Variant
create table if not exists public.product_fractions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  fraction_name text not null,
  quantity_ratio numeric(18,6) not null check (quantity_ratio > 0),
  price numeric(14,2) not null default 0 check (price >= 0),
  barcode text
);

-- ประวัติธุรกรรมเก็บ product_id และ snapshot เพื่อไม่ให้การลบ/ปิดสินค้า
-- เปลี่ยนแปลงประวัติเดิม จึงไม่ผูก FK กับ products หรือ product_fractions
create table if not exists public.bill_items (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  product_id uuid,
  fraction_id uuid,
  line_no int not null default 0,
  fraction_ratio numeric(18,6) not null default 1,
  item_name text not null,
  quantity numeric(18,6) not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  unit_cost numeric(14,4) not null default 0,
  returned_quantity numeric(18,6) not null default 0
);

create table if not exists public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  product_id uuid,
  quantity numeric(18,6) not null check (quantity > 0),
  unit_cost numeric(14,4) not null check (unit_cost >= 0)
);

create table if not exists public.stock_adjustments (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null,
  old_quantity numeric(18,6) not null,
  new_quantity numeric(18,6) not null,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists products_updated_idx on public.products(updated_at);
create index if not exists products_sku_idx on public.products(sku);
create index if not exists products_barcode_idx on public.products(barcode);
create index if not exists products_parent_idx on public.products(parent_product_id);
create index if not exists fractions_product_idx on public.product_fractions(product_id);

-- ข้อบังคับเชิงธุรกิจที่ RPC/UI ต้อง enforce เพิ่มเติม:
-- 1) สินค้ากลุ่ม (มีลูก) ห้ามขาย/รับเข้า/ปรับสต็อกโดยตรง
-- 2) ห้ามเพิ่มลูกให้ Product ที่มีธุรกรรมหรือมีลูกอยู่แล้ว หากทำให้เกิดโครงสร้างซ้อน
-- 3) การขาย/คืน/รับสินค้า/ปรับสต็อก lock แถว products ด้วย product_id
-- 4) การขายหน่วยย่อยหัก stock_quantity ด้วย quantity / fraction_ratio
-- 5) fraction_id ใช้เป็น snapshot/reference เพื่อแสดงหน่วยขายเท่านั้น
