-- SMART-POS: ซ่อมตาราง product_variants ที่หายไป
-- ใช้เมื่อพบ: Could not find the table 'public.product_variants' in the schema cache
-- สคริปต์นี้ไม่ลบหรือแก้ไขข้อมูลในตารางเดิม และสร้างตารางเฉพาะเมื่อยังไม่มี

begin;

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  variant_name text not null default 'ปกติ',
  barcode text,
  sku text,
  price numeric(14,2) not null default 0 check (price >= 0),
  cost_price numeric(14,4) not null default 0 check (cost_price >= 0),
  stock_quantity numeric(18,6) not null default 0,
  stock_seeded boolean not null default false,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create index if not exists variants_product_idx
  on public.product_variants(product_id);
create index if not exists variants_updated_idx
  on public.product_variants(updated_at);
create index if not exists variants_barcode_idx
  on public.product_variants(barcode);

alter table public.product_variants enable row level security;
revoke all on public.product_variants from anon, authenticated;
grant select, insert, update, delete on public.product_variants to authenticated;

drop policy if exists owner_all on public.product_variants;
create policy owner_all on public.product_variants
  for all to authenticated
  using (public.is_pos_owner())
  with check (public.is_pos_owner());

commit;

-- แจ้ง PostgREST ให้โหลด schema ใหม่
notify pgrst, 'reload schema';
