-- SMART-POS v1.0.0 — Product-direct stock/fraction RPCs (WORKING DRAFT)
-- เป็นส่วนประกอบสำหรับรวมใน FULL INSTALL เท่านั้น ห้ามรันเดี่ยว
-- Preconditions: products.product_type, products.price/cost_price/stock_quantity/stock_seeded,
-- product_fractions.product_id, stock_adjustments.product_id และ public.require_owner() ต้องมีอยู่แล้ว

begin;

-- ตั้งยอดสต็อกเริ่มต้นครั้งเดียวต่อสินค้า; retry ได้โดยไม่เขียนทับยอดที่ตั้งแล้ว
create or replace function public.seed_product_stock(p_items jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v record; v_updated int;
begin
  perform require_owner();
  if coalesce(jsonb_typeof(p_items), '') <> 'array' then
    raise exception 'ข้อมูลตั้งสต็อกเริ่มต้นต้องเป็นรายการ';
  end if;

  for v in
    select * from jsonb_to_recordset(p_items) as x(product_id uuid, stock_quantity numeric)
    order by product_id
  loop
    if v.product_id is null or v.stock_quantity is null or v.stock_quantity < 0 then
      raise exception 'ข้อมูลสินค้า/สต็อกตั้งต้นไม่ถูกต้อง';
    end if;
    update products
       set stock_quantity = v.stock_quantity,
           stock_seeded = true,
           updated_at = now()
     where id = v.product_id
       and product_type = 'ITEM'
       and stock_seeded = false;
    get diagnostics v_updated = row_count;
    if v_updated = 0 and not exists (
      select 1 from products where id = v.product_id and product_type = 'ITEM' and stock_seeded = true
    ) then
      raise exception 'ไม่พบสินค้า หรือรหัสนี้เป็นกลุ่มสินค้า: %', v.product_id;
    end if;
  end loop;
end $$;

-- แทนหน่วยย่อยเฉพาะสินค้าที่ระบุ และป้องกันการส่ง fraction ไปผูกสินค้าอื่น
create or replace function public.replace_product_fractions(
  p_product_ids uuid[], p_fractions jsonb
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_count int; v_bad int;
begin
  perform require_owner();
  if p_product_ids is null or cardinality(p_product_ids) = 0 then
    raise exception 'ไม่ได้ระบุสินค้า';
  end if;
  if coalesce(jsonb_typeof(p_fractions), '') <> 'array' then
    raise exception 'ข้อมูลหน่วยย่อยไม่ถูกต้อง';
  end if;

  perform 1 from products
   where id = any(p_product_ids) and product_type = 'ITEM'
   order by id for update;
  get diagnostics v_count = row_count;
  if v_count <> cardinality(p_product_ids) then
    raise exception 'มีสินค้าที่ไม่พบหรือเป็นกลุ่มสินค้า';
  end if;

  select count(*) into v_bad
    from jsonb_to_recordset(p_fractions)
      as x(id uuid, product_id uuid, fraction_name text, quantity_ratio numeric, price numeric, barcode text)
   where x.product_id is null
      or not (x.product_id = any(p_product_ids))
      or coalesce(trim(x.fraction_name), '') = ''
      or x.quantity_ratio is null or x.quantity_ratio <= 0
      or x.price is null or x.price < 0;
  if v_bad > 0 then raise exception 'พบหน่วยย่อยไม่ถูกต้องหรืออ้างอิงสินค้าคนละรายการ'; end if;

  -- ลบเฉพาะ fraction เดิมของสินค้าที่เลือกและไม่อยู่ในชุดใหม่
  delete from product_fractions f
   where f.product_id = any(p_product_ids)
     and not exists (
       select 1 from jsonb_to_recordset(p_fractions)
         as x(id uuid, product_id uuid, fraction_name text, quantity_ratio numeric, price numeric, barcode text)
        where x.id = f.id and x.product_id = f.product_id
     );

  insert into product_fractions(id, product_id, fraction_name, quantity_ratio, price, barcode, updated_at)
  select coalesce(x.id, gen_random_uuid()), x.product_id, trim(x.fraction_name),
         x.quantity_ratio, x.price, nullif(trim(x.barcode), ''), now()
    from jsonb_to_recordset(p_fractions)
      as x(id uuid, product_id uuid, fraction_name text, quantity_ratio numeric, price numeric, barcode text)
  on conflict (id) do update
    set fraction_name = excluded.fraction_name,
        quantity_ratio = excluded.quantity_ratio,
        price = excluded.price,
        barcode = excluded.barcode,
        updated_at = now()
  where product_fractions.product_id = excluded.product_id;

  if exists (
    select 1 from jsonb_to_recordset(p_fractions)
      as x(id uuid, product_id uuid, fraction_name text, quantity_ratio numeric, price numeric, barcode text)
    join product_fractions f on f.id = x.id
    where f.product_id <> x.product_id
  ) then
    raise exception 'ไม่อนุญาตให้ย้ายหน่วยย่อยข้ามสินค้า';
  end if;
end $$;

-- ปรับสต็อกด้วย product_id โดยตรง; applied_operations และการเปลี่ยนยอดอยู่ transaction เดียวกัน
create or replace function public.adjust_stock(
  p_product_id uuid, p_mode text, p_value numeric, p_reason text, p_op_ref text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old numeric; v_new numeric; v_done int; v_name text; v_sku text;
begin
  perform require_owner();
  if coalesce(trim(p_op_ref), '') = '' then raise exception 'ต้องระบุรหัสปฏิบัติการ'; end if;
  if p_mode not in ('ADD','SET') or p_value is null or p_value < 0 then
    raise exception 'ข้อมูลปรับสต็อกไม่ถูกต้อง';
  end if;

  insert into applied_operations(op_ref) values ('adjust:' || p_op_ref)
  on conflict (op_ref) do nothing;
  get diagnostics v_done = row_count;
  if v_done = 0 then return; end if;

  select stock_quantity, name, sku
    into v_old, v_name, v_sku
    from products
   where id = p_product_id and product_type = 'ITEM'
   for update;
  if not found then raise exception 'ไม่พบสินค้าที่ขายได้ หรือรหัสนี้เป็นกลุ่มสินค้า'; end if;

  v_new := case when p_mode = 'SET' then p_value else v_old + p_value end;
  update products
     set stock_quantity = v_new, stock_seeded = true, updated_at = now()
   where id = p_product_id;

  insert into stock_adjustments(product_id, product_name, product_sku, old_quantity, new_quantity, reason)
  values (p_product_id, v_name, v_sku, v_old, v_new, p_reason);
end $$;

commit;
