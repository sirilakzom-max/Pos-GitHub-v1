-- ย้าย Variant → สินค้าโดยตรง (ฉบับร่าง: ยังไม่เคยรันบน PostgreSQL)
-- รันบนฐานข้อมูล "สำเนาทดสอบ" เท่านั้น หลังรันแล้ว RPC และแอปรุ่นเดิมจะใช้งานไม่ได้
-- ก่อนรัน: สำรองฐานข้อมูล และซิงก์ทุกเครื่องให้คิวว่าง
-- ทั้งหมดอยู่ในทรานแซกชันเดียว เจอข้อผิดพลาดจะไม่มีอะไรเปลี่ยน
begin;
-- ให้ตรวจ FK ทันที ไม่อย่างนั้น ALTER TABLE หลัง INSERT จะล้มเพราะมี trigger ค้าง
set constraints all immediate;
-- trigger เดิมอ้าง variant_id จึงต้องถอดก่อน
drop trigger if exists trg_fraction_touch on public.product_fractions;

do $$ begin
  if to_regclass('public.product_variants') is null then raise exception 'ไม่มีตาราง product_variants (อาจย้ายแล้ว)'; end if;
end $$;

lock table products, product_variants, product_fractions, bill_items, purchase_order_items, stock_adjustments in access exclusive mode;

create temp table totals on commit drop as select
  (select coalesce(sum(stock_quantity),0) from product_variants) stock,
  (select coalesce(sum(stock_quantity*cost_price),0) from product_variants) stock_value,
  (select count(*) from bill_items) bill_rows,
  (select count(*) from purchase_order_items) po_rows,
  (select count(*) from stock_adjustments) adj_rows;

alter table products
  add column barcode text,
  add column parent_product_id uuid references products(id) on delete restrict deferrable initially deferred,
  add column price numeric(14,2) not null default 0 check (price >= 0),
  add column cost_price numeric(14,4) not null default 0 check (cost_price >= 0),
  add column stock_quantity numeric(18,6) not null default 0,
  add column stock_seeded boolean not null default false;

-- มีรุ่นเดียว: ใช้รหัสสินค้าเดิม / หลายรุ่น: แต่ละรุ่นเป็นสินค้าลูก ใช้รหัส Variant เดิม
create temp table vmap on commit drop as
select v.id as variant_id, v.product_id as old_product_id,
       case when count(*) over (partition by v.product_id) = 1 then v.product_id else v.id end as new_product_id
from product_variants v;
alter table vmap add primary key (variant_id);

do $$ begin
  if exists(select 1 from vmap m join products p on p.id = m.new_product_id where m.new_product_id <> m.old_product_id) then
    raise exception 'รหัส Variant ชนกับรหัสสินค้า';
  end if;
  -- สินค้ายังอยู่ แต่ประวัติอ้าง Variant ที่ไม่มีแล้ว: หยุด ไม่เดา
  if exists(
    select 1 from (select product_id, variant_id from bill_items union all select product_id, variant_id from purchase_order_items) h
    join products p on p.id = h.product_id
    where (h.variant_id is not null and not exists(select 1 from vmap m where m.variant_id = h.variant_id and m.old_product_id = h.product_id))
       or (h.variant_id is null and (select count(*) from vmap m where m.old_product_id = h.product_id) > 1)
  ) then raise exception 'พบประวัติที่จับคู่สินค้าใหม่ไม่ได้ ให้ตรวจ bill_items / purchase_order_items'; end if;
  if exists(select 1 from product_fractions f where not exists(select 1 from vmap m where m.variant_id = f.variant_id)) then
    raise exception 'พบหน่วยย่อยที่ไม่มี Variant';
  end if;
end $$;

update products p set barcode = v.barcode, sku = coalesce(nullif(p.sku,''), v.sku), price = v.price,
  cost_price = v.cost_price, stock_quantity = v.stock_quantity, stock_seeded = v.stock_seeded,
  is_active = p.is_active and v.is_active, updated_at = now()
from vmap m join product_variants v on v.id = m.variant_id
where p.id = m.new_product_id and m.new_product_id = m.old_product_id;

insert into products(id, sku, barcode, name, parent_product_id, price, cost_price, stock_quantity, stock_seeded, min_stock_alert, is_active, updated_at)
select v.id, coalesce(nullif(v.sku,''), p.sku), v.barcode,
  case when v.variant_name in ('', 'ปกติ') then p.name else p.name || ' ' || v.variant_name end,
  p.id, v.price, v.cost_price, v.stock_quantity, v.stock_seeded, p.min_stock_alert, p.is_active and v.is_active, now()
from vmap m join product_variants v on v.id = m.variant_id join products p on p.id = m.old_product_id
where m.new_product_id <> m.old_product_id;

insert into product_categories(product_id, category_id)
select m.new_product_id, c.category_id from vmap m join product_categories c on c.product_id = m.old_product_id
where m.new_product_id <> m.old_product_id on conflict do nothing;

-- สมาชิกกลุ่มสินค้าเดิมเปลี่ยนเป็นสินค้าลูก
insert into product_group_items(group_id, product_id)
select g.group_id, m.new_product_id from vmap m join product_group_items g on g.product_id = m.old_product_id
where m.new_product_id <> m.old_product_id;
delete from product_group_items g using vmap m where g.product_id = m.old_product_id and m.new_product_id <> m.old_product_id;

-- ประวัติ: เก็บรหัสเดิมไว้ในคอลัมน์ legacy_*
alter table bill_items add column legacy_product_id uuid;
alter table purchase_order_items add column legacy_product_id uuid;
update bill_items set legacy_product_id = product_id;
update purchase_order_items set legacy_product_id = product_id;
update bill_items h set product_id = m.new_product_id from vmap m
  where m.old_product_id = h.product_id and (m.variant_id = h.variant_id or (h.variant_id is null and m.new_product_id = m.old_product_id));
update purchase_order_items h set product_id = m.new_product_id from vmap m
  where m.old_product_id = h.product_id and (m.variant_id = h.variant_id or (h.variant_id is null and m.new_product_id = m.old_product_id));
alter table bill_items rename column variant_id to legacy_variant_id;
alter table purchase_order_items rename column variant_id to legacy_variant_id;

alter table stock_adjustments add column product_id uuid;
-- Variant ที่ถูกลบไปพร้อมสินค้าแล้ว: คงรหัสเดิมไว้
update stock_adjustments a set product_id = coalesce((select new_product_id from vmap m where m.variant_id = a.variant_id), a.variant_id);
alter table stock_adjustments alter column product_id set not null;
alter table stock_adjustments rename column variant_id to legacy_variant_id;
alter table stock_adjustments alter column legacy_variant_id drop not null;

alter table product_fractions add column product_id uuid references products(id) on delete cascade;
update product_fractions f set product_id = m.new_product_id from vmap m where m.variant_id = f.variant_id;
alter table product_fractions alter column product_id set not null;
alter table product_fractions drop constraint if exists product_fractions_variant_id_fkey;
alter table product_fractions rename column variant_id to legacy_variant_id;
alter table product_fractions alter column legacy_variant_id drop not null;
create index if not exists fractions_product_idx on product_fractions(product_id);
create index if not exists products_barcode_idx on products(barcode);
create index if not exists products_parent_idx on products(parent_product_id);

do $$ declare t totals%rowtype; begin
  select * into t from totals;
  if (select coalesce(sum(stock_quantity),0) from products) <> t.stock
     or (select coalesce(sum(stock_quantity*cost_price),0) from products) <> t.stock_value
     or (select count(*) from bill_items) <> t.bill_rows
     or (select count(*) from purchase_order_items) <> t.po_rows
     or (select count(*) from stock_adjustments) <> t.adj_rows then
    raise exception 'ยอดหลังย้ายไม่ตรงกับก่อนย้าย';
  end if;
end $$;

create or replace function public.touch_product_from_fraction() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new is not distinct from old then return new; end if;
  update products set updated_at = clock_timestamp()
   where id = case when tg_op = 'DELETE' then old.product_id else new.product_id end;
  return null;
end $$;
create trigger trg_fraction_touch after insert or update or delete on public.product_fractions
for each row execute function public.touch_product_from_fraction();
drop function if exists public.touch_variant_from_fraction();

-- ถอด RPC เดิม: Postgres ไม่ยอมเปลี่ยนชื่อพารามิเตอร์ด้วย create or replace
-- หลังสคริปต์นี้ต้องรัน PRODUCT-DIRECT-RPCS-TARGET.sql ทันที
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('seed_variant_stock','replace_product_fractions','create_sale','process_return','adjust_stock','receive_goods')
  loop execute 'drop function ' || r.sig; end loop;
end $$;

-- เก็บตารางเดิมไว้ตรวจเทียบ ยังไม่ลบ
alter table product_variants rename to product_variants_legacy;
commit;
