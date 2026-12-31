-- SMART-POS v1.0.0 — Product-direct core (REVISED WORKING DRAFT)
-- ใช้แทน DDL สินค้า/หน่วยย่อย/คีย์สินค้าในรายการธุรกรรมเดิมหลังรวมเข้ากับ FULL INSTALL เท่านั้น
-- ห้ามรันเดี่ยว ห้ามรันกับ Supabase จริง: ต้องรวม RPC, RLS, grants, sync และ UI ให้ครบก่อน
-- แนวคิด: ทุกสินค้าที่ขายได้เป็น products 1 แถว; กลุ่มเป็น product_type='GROUP' ไม่มีราคา/ต้นทุน/สต็อก

begin;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  product_type text not null default 'ITEM' check (product_type in ('ITEM','GROUP')),
  parent_product_id uuid references public.products(id) on delete restrict deferrable initially deferred,
  sku text,
  barcode text,
  name text not null check (length(trim(name)) > 0),
  image_url text,
  price numeric(14,2),
  cost_price numeric(14,4),
  stock_quantity numeric(18,6),
  stock_seeded boolean not null default false,
  min_stock_alert numeric(18,6) not null default 0 check (min_stock_alert >= 0),
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint products_type_fields_ck check (
    (product_type = 'GROUP' and parent_product_id is null and price is null and cost_price is null and stock_quantity is null and stock_seeded = false)
    or
    (product_type = 'ITEM' and price is not null and price >= 0 and cost_price is not null and cost_price >= 0 and stock_quantity is not null)
  )
);

create unique index if not exists products_sku_unique on public.products(lower(sku)) where sku is not null and length(trim(sku)) > 0;
create unique index if not exists products_barcode_unique on public.products(barcode) where barcode is not null and length(trim(barcode)) > 0;
create index if not exists products_parent_idx on public.products(parent_product_id);
create index if not exists products_updated_idx on public.products(updated_at);

create or replace function public.guard_product_direct_hierarchy() returns trigger
language plpgsql set search_path = public as $$
declare v_parent_type text; v_has_children boolean;
begin
  if new.product_type = 'GROUP' then
    if new.parent_product_id is not null then raise exception 'กลุ่มสินค้าไม่สามารถอยู่ภายในกลุ่มอื่นได้'; end if;
    new.price := null; new.cost_price := null; new.stock_quantity := null; new.stock_seeded := false;
  else
    if new.parent_product_id = new.id then raise exception 'สินค้าไม่สามารถเป็นกลุ่มของตัวเองได้'; end if;
    if new.parent_product_id is not null then
      select product_type into v_parent_type from products where id = new.parent_product_id for key share;
      if v_parent_type is distinct from 'GROUP' then raise exception 'สินค้าหลักต้องเป็นกลุ่มสินค้าเท่านั้น'; end if;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    select exists(select 1 from products c where c.parent_product_id = old.id) into v_has_children;
    if v_has_children and (new.product_type <> 'GROUP' or new.parent_product_id is not null) then
      raise exception 'กลุ่มที่มีสินค้าลูกแล้วไม่สามารถเปลี่ยนเป็นสินค้าเดี่ยวหรือย้ายกลุ่มได้';
    end if;
    if old.product_type = 'GROUP' and new.product_type = 'ITEM' and exists(select 1 from products c where c.parent_product_id = old.id) then
      raise exception 'กลุ่มที่มีสินค้าลูกไม่สามารถเปลี่ยนเป็นสินค้าขายได้';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_product_direct_hierarchy on public.products;
create trigger trg_guard_product_direct_hierarchy
before insert or update of product_type, parent_product_id, price, cost_price, stock_quantity, stock_seeded
on public.products for each row execute function public.guard_product_direct_hierarchy();

create or replace function public.guard_product_group_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.product_type = 'GROUP' and exists(select 1 from products where parent_product_id = old.id) then
    raise exception 'ไม่สามารถลบกลุ่มที่ยังมีสินค้าลูกอยู่';
  end if;
  return old;
end $$;
drop trigger if exists trg_guard_product_group_delete on public.products;
create trigger trg_guard_product_group_delete before delete on public.products
for each row execute function public.guard_product_group_delete();

create table if not exists public.product_fractions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  fraction_name text not null check (length(trim(fraction_name)) > 0),
  quantity_ratio numeric(18,6) not null check (quantity_ratio > 0),
  price numeric(14,2) not null default 0 check (price >= 0),
  barcode text,
  updated_at timestamptz not null default now()
);
create index if not exists product_fractions_product_idx on public.product_fractions(product_id);
create unique index if not exists product_fractions_barcode_unique on public.product_fractions(barcode) where barcode is not null and length(trim(barcode)) > 0;

create or replace function public.guard_fraction_product_type() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists(select 1 from products where id = new.product_id and product_type = 'ITEM') then
    raise exception 'หน่วยย่อยต้องผูกกับสินค้าที่ขายได้เท่านั้น';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_fraction_product_type on public.product_fractions;
create trigger trg_guard_fraction_product_type before insert or update of product_id on public.product_fractions
for each row execute function public.guard_fraction_product_type();

-- รายการประวัติไม่ผูก FK กับ products/fractions เพื่อให้ยังแสดงได้หลังลบสินค้า
-- ต้องเก็บ snapshot ที่จำเป็นครบ ไม่อ่านชื่อ/ราคา/อัตราหน่วยจากตารางปัจจุบันย้อนหลัง
alter table public.bill_items add column if not exists fraction_id uuid;
alter table public.bill_items add column if not exists fraction_ratio numeric(18,6) not null default 1;
alter table public.bill_items add column if not exists item_name text;
alter table public.bill_items add column if not exists product_sku text;
alter table public.bill_items add column if not exists fraction_name text;
alter table public.bill_items add column if not exists unit_cost numeric(14,4) not null default 0;

alter table public.purchase_order_items add column if not exists product_name text;
alter table public.purchase_order_items add column if not exists product_sku text;
alter table public.purchase_order_items add column if not exists fraction_ratio numeric(18,6) not null default 1;

-- stock_adjustments เดิมไม่มี product_id (เก็บ variant_id อย่างเดียว)
-- เพิ่ม product_id แบบ nullable ก่อน เพื่อให้ migration เติม mapping จาก variant เดิมได้
-- ห้ามตั้ง NOT NULL จนกว่าจะ migrate แถวเก่าครบและตรวจ orphan แล้ว
alter table public.stock_adjustments add column if not exists product_id uuid;
alter table public.stock_adjustments add column if not exists product_name text;
alter table public.stock_adjustments add column if not exists product_sku text;

-- คืนสินค้าต้องอาศัย ratio ตอนขาย ไม่ใช่ ratio ปัจจุบันที่อาจถูกแก้ภายหลัง
alter table public.bill_items add column if not exists stock_restocked boolean not null default true;

-- ดัชนีช่วยค้นหาประวัติจาก product_id โดยไม่สร้าง FK ที่ทำให้ลบสินค้าแล้วประวัติหาย
create index if not exists bill_items_product_idx on public.bill_items(product_id);
create index if not exists purchase_order_items_product_idx on public.purchase_order_items(product_id);
create index if not exists stock_adjustments_product_idx on public.stock_adjustments(product_id);

commit;
