-- แยกสินค้าที่มีหลายรุ่น ให้เป็น 1 ขนาด = 1 สินค้า และจัดเข้ากลุ่มเดียวกัน
-- ใช้เฉพาะฐานข้อมูลเดิมที่มีข้อมูลหลายรุ่นต่อสินค้า รัน "ก่อน" SMART-POS-setup 2.sql
-- ก่อนรัน: ซิงก์ทุกเครื่องให้คิวว่าง สำรองฐานข้อมูล และทดลองกับโปรเจกต์ทดสอบก่อน
begin;

alter table public.products add column if not exists tags text[] not null default '{}';

-- ฐานรุ่นเก่าอาจยังไม่มีตารางกลุ่ม (สิทธิ์จะถูกตั้งโดย setup ที่รันต่อจากนี้)
create table if not exists public.product_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  cover_image text,
  updated_at timestamptz not null default now()
);
create table if not exists public.product_group_items (
  group_id uuid not null references public.product_groups(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  primary key (group_id, product_id),
  unique (product_id)
);

create temp table _split on commit drop as
select id as variant_id, product_id as old_id, gen_random_uuid() as new_id, variant_name, rn
from (select *, row_number() over (partition by product_id order by is_active desc, variant_name, id) as rn
      from public.product_variants) v
where rn > 1;

-- เก็บชื่อเดิมและกลุ่มเดิมไว้ก่อนเปลี่ยนชื่อ
create temp table _family on commit drop as
select f.old_id, p.name as base_name,
       coalesce(i.group_id, gen_random_uuid()) as group_id, i.group_id is null as new_group
from (select distinct old_id from _split) f
join public.products p on p.id = f.old_id
left join public.product_group_items i on i.product_id = f.old_id;

insert into public.products (id, sku, name, min_stock_alert, is_active, tags)
select s.new_id,
       case when coalesce(p.sku, '') = '' then null else p.sku || '-' || s.rn end,
       case when s.variant_name in ('', 'ปกติ') then p.name || ' (' || s.rn || ')'
            else p.name || ' ' || s.variant_name end,
       p.min_stock_alert, p.is_active, p.tags
from _split s join public.products p on p.id = s.old_id;

insert into public.product_categories (product_id, category_id)
select s.new_id, c.category_id from _split s join public.product_categories c on c.product_id = s.old_id;

insert into public.product_groups (id, name)
select group_id, base_name from _family where new_group;

insert into public.product_group_items (group_id, product_id)
select group_id, old_id from _family where new_group
union all
select f.group_id, s.new_id from _split s join _family f using (old_id);

-- รุ่นแรกที่อยู่กับสินค้าเดิม: เติมขนาดต่อท้ายชื่อ
update public.products p set name = p.name || ' ' || v.variant_name
from public.product_variants v
where v.product_id = p.id and p.id in (select old_id from _family)
  and v.id not in (select variant_id from _split)
  and v.variant_name not in ('', 'ปกติ')
  and position(v.variant_name in p.name) = 0;

update public.product_variants v set product_id = s.new_id from _split s where v.id = s.variant_id;
update public.bill_items b set product_id = s.new_id from _split s where b.variant_id = s.variant_id;
update public.purchase_order_items o set product_id = s.new_id from _split s where o.variant_id = s.variant_id;
update public.products set updated_at = now() where id in (select old_id from _family);

commit;

-- ตรวจผล: ต้องไม่มีแถว
select product_id, count(*) from public.product_variants group by product_id having count(*) > 1;
