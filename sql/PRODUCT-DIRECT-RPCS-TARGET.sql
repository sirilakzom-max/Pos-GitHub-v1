-- SMART-POS v1.0.0 — RPC เป้าหมายสำหรับ Product-direct model
-- WORKING DRAFT: ต้องผสานกับ schema, grants, RLS และ caller payload ก่อนติดตั้งจริง

create or replace function public.seed_product_stock(p_items jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner();
  update products p set stock_quantity = x.stock, stock_seeded = true
    from jsonb_to_recordset(coalesce(p_items,'[]')) as x(product_id uuid, stock numeric)
   where p.id = x.product_id and not p.stock_seeded
     and not exists(select 1 from products child where child.parent_product_id = p.id);
end $$;

create or replace function public.replace_product_fractions(p_product_ids uuid[], p_fractions jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner();
  delete from product_fractions f
   where f.product_id = any(coalesce(p_product_ids,'{}'))
     and not exists(select 1 from jsonb_array_elements(coalesce(p_fractions,'[]')) x where nullif(x->>'id','')::uuid = f.id);
  insert into product_fractions(id, product_id, fraction_name, quantity_ratio, price, barcode)
  select x.id, x.product_id, x.fraction_name, x.quantity_ratio, x.price, x.barcode
    from jsonb_to_recordset(coalesce(p_fractions,'[]'))
      as x(id uuid, product_id uuid, fraction_name text, quantity_ratio numeric, price numeric, barcode text)
   where x.product_id = any(coalesce(p_product_ids,'{}'))
  on conflict (id) do update set product_id = excluded.product_id,
    fraction_name = excluded.fraction_name, quantity_ratio = excluded.quantity_ratio,
    price = excluded.price, barcode = excluded.barcode;
end $$;

create or replace function public.adjust_stock(
  p_product_id uuid, p_mode text, p_value numeric, p_reason text, p_op_ref text
) returns void language plpgsql security definer set search_path = public as $$
declare v_old numeric; v_new numeric; v_done int;
begin
  perform require_owner();
  insert into applied_operations(op_ref) values ('adjust:' || p_op_ref) on conflict do nothing;
  get diagnostics v_done = row_count;
  if v_done = 0 then return; end if;
  if p_mode not in ('ADD','SET') or p_value is null or (p_mode = 'SET' and p_value < 0) or (p_mode = 'ADD' and p_value = 0) then
    raise exception 'ข้อมูลปรับสต็อกไม่ถูกต้อง';
  end if;
  select stock_quantity into v_old from products where id = p_product_id
    and not exists(select 1 from products child where child.parent_product_id = products.id) for update;
  if not found then raise exception 'ไม่พบสินค้าขายได้ หรือเลือกสินค้ากลุ่ม'; end if;
  v_new := case when p_mode = 'SET' then p_value else v_old + p_value end;
  update products set stock_quantity = v_new, stock_seeded = true, updated_at = now() where id = p_product_id;
  insert into stock_adjustments(product_id, old_quantity, new_quantity, reason) values (p_product_id, v_old, v_new, p_reason);
end $$;

create or replace function public.receive_goods(
  p_client_ref text, p_supplier_id uuid, p_doc_ref text, p_terms int,
  p_received_at timestamptz, p_items jsonb, p_delivery_note_paths text[]
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_po uuid; v_item record; v_product products%rowtype; v_total numeric := 0; v_at timestamptz := coalesce(p_received_at, now());
begin
  perform require_owner();
  if coalesce(jsonb_typeof(p_items),'') <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'ไม่มีรายการรับสินค้า'; end if;
  insert into purchase_orders(client_ref, supplier_id, doc_ref, received_at, delivery_note_paths)
  values (p_client_ref, p_supplier_id, p_doc_ref, v_at, coalesce(p_delivery_note_paths,'{}'))
  on conflict (client_ref) do nothing returning id into v_po;
  if v_po is null then return jsonb_build_object('po_id',(select id from purchase_orders where client_ref=p_client_ref)); end if;
  for v_item in select * from jsonb_to_recordset(p_items) as x(product_id uuid, quantity numeric, unit_cost numeric) order by product_id loop
    if v_item.quantity is null or v_item.quantity <= 0 or v_item.unit_cost is null or v_item.unit_cost < 0 then raise exception 'จำนวนหรือทุนไม่ถูกต้อง'; end if;
    select * into v_product from products where id=v_item.product_id
      and not exists(select 1 from products child where child.parent_product_id = products.id) for update;
    if not found then raise exception 'ไม่พบสินค้าขายได้ หรือเลือกสินค้ากลุ่ม'; end if;
    update products set
      cost_price = case when stock_quantity + v_item.quantity > 0
        then round((greatest(stock_quantity,0) * cost_price + v_item.quantity * v_item.unit_cost) / (greatest(stock_quantity,0) + v_item.quantity),4)
        else v_item.unit_cost end,
      stock_quantity = stock_quantity + v_item.quantity, stock_seeded = true, updated_at = now()
    where id=v_product.id;
    insert into purchase_order_items(po_id, product_id, quantity, unit_cost) values(v_po,v_product.id,v_item.quantity,v_item.unit_cost);
    v_total := v_total + v_item.quantity * v_item.unit_cost;
  end loop;
  update purchase_orders set total=round(v_total,2) where id=v_po;
  insert into accounts_payable(po_id,supplier_id,doc_ref,amount,credit_terms,created_at)
  values(v_po,p_supplier_id,p_doc_ref,round(v_total,2),coalesce(p_terms,0),v_at);
  return jsonb_build_object('po_id',v_po);
end $$;

create or replace function public.create_sale(
  p_bill_number text, p_customer_id uuid, p_user_id uuid, p_discount_amount numeric,
  p_tax_amount numeric, p_payment_method text, p_items jsonb, p_allow_negative boolean,
  p_tax_mode text, p_expected_total numeric, p_sold_at timestamptz
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_bill uuid; v_item jsonb; v_idx bigint; v_item_id uuid; v_map jsonb := '[]';
  v_product products%rowtype; v_ratio numeric; v_qty numeric; v_price numeric;
  v_subtotal numeric := 0; v_total numeric; v_discount numeric := coalesce(p_discount_amount,0);
  v_at timestamptz := coalesce(p_sold_at,now()); v_done int; v_active boolean; v_debt numeric; v_limit numeric;
begin
  perform require_owner();
  if not exists(select 1 from app_users where id=p_user_id and auth_user_id=auth.uid()) then raise exception 'ผู้ใช้ไม่ตรงกับบัญชีที่เข้าสู่ระบบ'; end if;
  insert into applied_operations(op_ref) values('sale:'||p_bill_number) on conflict do nothing;
  get diagnostics v_done=row_count;
  if v_done=0 then
    select id into v_bill from bills where bill_number=p_bill_number;
    return jsonb_build_object('bill_id',v_bill,'bill_items',coalesce((select jsonb_agg(jsonb_build_object('index',line_no,'id',id) order by line_no) from bill_items where bill_id=v_bill),'[]'));
  end if;
  if p_payment_method not in ('CASH','TRANSFER','CREDIT') then raise exception 'วิธีชำระเงินไม่ถูกต้อง'; end if;
  if coalesce(p_tax_mode,'NONE') <> 'NONE' or coalesce(p_tax_amount,0) <> 0 then raise exception 'รุ่นนี้ยังไม่รองรับภาษี'; end if;
  if coalesce(jsonb_typeof(p_items),'') <> 'array' or jsonb_array_length(p_items)=0 then raise exception 'ไม่มีรายการสินค้า'; end if;
  perform 1 from products where id in(select (x->>'product_id')::uuid from jsonb_array_elements(p_items) x) order by id for update;
  insert into bills(bill_number,customer_id,user_id,subtotal,discount_amount,total,payment_method,created_at)
  values(p_bill_number,p_customer_id,p_user_id,0,v_discount,0,p_payment_method,v_at) returning id into v_bill;
  for v_item,v_idx in select value,ordinality from jsonb_array_elements(p_items) with ordinality loop
    v_qty := (v_item->>'quantity')::numeric; v_price := (v_item->>'unit_price')::numeric;
    if v_qty is null or v_qty<=0 or v_price is null or v_price<0 then raise exception 'จำนวนหรือราคาไม่ถูกต้อง'; end if;
    select * into v_product from products where id=(v_item->>'product_id')::uuid and is_active=true;
    if not found or exists(select 1 from products child where child.parent_product_id = v_product.id) then raise exception 'ไม่พบสินค้าพร้อมขาย: %',v_item->>'item_name'; end if;
    v_ratio := 1;
    if nullif(v_item->>'fraction_id','') is not null then
      select quantity_ratio into v_ratio from product_fractions where id=(v_item->>'fraction_id')::uuid and product_id=v_product.id;
      if not found then raise exception 'ไม่พบหน่วยย่อย: %',v_item->>'item_name'; end if;
    end if;
    update products set stock_quantity=stock_quantity-v_qty/v_ratio,updated_at=now()
     where id=v_product.id and (coalesce(p_allow_negative,false) or stock_quantity>=v_qty/v_ratio);
    if not found then raise exception 'สต็อกไม่เพียงพอ: %',coalesce(v_item->>'item_name','-'); end if;
    insert into bill_items(bill_id,line_no,product_id,fraction_id,fraction_ratio,item_name,quantity,unit_price,unit_cost)
    values(v_bill,v_idx-1,v_product.id,nullif(v_item->>'fraction_id','')::uuid,v_ratio,
      coalesce(v_item->>'item_name',v_product.name),v_qty,v_price,round(v_product.cost_price/v_ratio,4)) returning id into v_item_id;
    v_map := v_map || jsonb_build_object('index',v_idx-1,'id',v_item_id); v_subtotal := v_subtotal+v_qty*v_price;
  end loop;
  v_subtotal:=round(v_subtotal,2);
  if v_discount<0 or v_discount>v_subtotal then raise exception 'ส่วนลดไม่ถูกต้อง'; end if;
  v_total:=v_subtotal-v_discount;
  if p_expected_total is not null and abs(v_total-p_expected_total)>0.01 then raise exception 'ยอดรวมไม่ตรงกัน (เครื่อง % / ฐานข้อมูล %)',p_expected_total,v_total; end if;
  update bills set subtotal=v_subtotal,total=v_total where id=v_bill;
  if p_payment_method='CREDIT' then
    select is_active,debt,credit_limit into v_active,v_debt,v_limit from customers where id=p_customer_id for update;
    if not found or not v_active then raise exception 'ไม่พบลูกค้าหรือปิดใช้งาน'; end if;
    if v_debt+v_total>v_limit then raise exception 'วงเงินเครดิตไม่เพียงพอ'; end if;
    update customers set debt=debt+v_total where id=p_customer_id;
  elsif p_payment_method='CASH' then
    insert into cash_entries(op_ref,entry_type,income,description,created_at) values(p_bill_number,'SALE',v_total,'ขายสินค้า '||p_bill_number,v_at);
  end if;
  return jsonb_build_object('bill_id',v_bill,'bill_items',v_map,'review_note','');
end $$;

create or replace function public.process_return(
  p_bill_id uuid,p_items jsonb,p_full_return boolean,p_return_ref text,p_at timestamptz
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_bill bills%rowtype; v_line bill_items%rowtype; v_item record; v_items jsonb:=p_items;
  v_gross numeric:=0; v_total numeric; v_prev numeric; v_debt numeric; v_cash numeric:=0; v_id uuid; v_at timestamptz:=coalesce(p_at,now());
begin
  perform require_owner();
  select * into v_bill from bills where id=p_bill_id for update;
  if not found then raise exception 'ไม่พบบิล'; end if;
  select id,total into v_id,v_total from bill_returns where return_ref=p_return_ref;
  if found then return jsonb_build_object('return_id',v_id,'total',v_total); end if;
  if v_at-v_bill.created_at>interval '3 days' then raise exception 'เกิน 3 วันแล้ว คืนสินค้าไม่ได้'; end if;
  if coalesce(p_full_return,false) then
    select jsonb_agg(jsonb_build_object('bill_item_id',id,'quantity',quantity-returned_quantity)) into v_items
      from bill_items where bill_id=p_bill_id and quantity>returned_quantity;
  end if;
  if coalesce(jsonb_typeof(v_items),'')<>'array' or jsonb_array_length(v_items)=0 then raise exception 'ไม่มีรายการคืน'; end if;
  for v_item in select * from jsonb_to_recordset(v_items) as x(bill_item_id uuid,quantity numeric) loop
    select * into v_line from bill_items where id=v_item.bill_item_id and bill_id=p_bill_id for update;
    if not found or v_item.quantity is null or v_item.quantity<=0 or v_item.quantity>v_line.quantity-v_line.returned_quantity then raise exception 'จำนวนคืนไม่ถูกต้อง'; end if;
    update bill_items set returned_quantity=returned_quantity+v_item.quantity where id=v_line.id;
    if v_line.product_id is not null then update products set stock_quantity=stock_quantity+v_item.quantity/v_line.fraction_ratio where id=v_line.product_id; end if;
    v_gross:=v_gross+v_item.quantity*v_line.unit_price;
  end loop;
  v_total:=case when v_bill.subtotal>0 then round(v_gross*v_bill.total/v_bill.subtotal,2) else 0 end;
  select coalesce(sum(total),0) into v_prev from bill_returns where bill_id=p_bill_id;
  v_total:=least(v_total,v_bill.total-v_prev);
  insert into bill_returns(return_ref,bill_id,items,total,payment_method,created_at) values(p_return_ref,p_bill_id,v_items,v_total,v_bill.payment_method,v_at) returning id into v_id;
  if not exists(select 1 from bill_items where bill_id=p_bill_id and returned_quantity<quantity) then update bills set status='REFUNDED' where id=p_bill_id; end if;
  if v_bill.payment_method='CASH' then v_cash:=v_total;
  elsif v_bill.payment_method='CREDIT' then
    select debt into v_debt from customers where id=v_bill.customer_id for update;
    update customers set debt=greatest(debt-v_total,0) where id=v_bill.customer_id;
    v_cash:=greatest(v_total-greatest(coalesce(v_debt,0),0),0);
  end if;
  if v_cash>0 then insert into cash_entries(op_ref,entry_type,expense,description,created_at) values(p_return_ref,'RETURN',v_cash,'คืนสินค้า '||v_bill.bill_number,v_at); end if;
  return jsonb_build_object('return_id',v_id,'total',v_total);
end $$;

create or replace function public.delete_entity(p_kind text, p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_owner();
  if p_kind = 'category' then
    update products set updated_at = clock_timestamp()
     where id in (select product_id from product_categories where category_id = p_id);
    delete from categories where id = p_id;
  elsif p_kind in ('product', 'variant') then
    update products set is_active = false where id = p_id or parent_product_id = p_id;
  elsif p_kind = 'product-permanent' then
    if exists(select 1 from products where parent_product_id = p_id) then
      raise exception 'ต้องลบสินค้าลูกก่อนลบกลุ่ม';
    end if;
    delete from products where id = p_id;
    insert into product_deletions(product_id, note) values (p_id, p_note)
    on conflict (product_id) do update set note = excluded.note;
  elsif p_kind = 'customer' then
    update customers set is_active = false where id = p_id;
  elsif p_kind = 'supplier' then
    delete from suppliers where id = p_id;
  else
    raise exception 'ไม่รู้จักประเภทข้อมูล: %', p_kind;
  end if;
end $$;

-- จำกัดสิทธิ์เรียกฟังก์ชันเฉพาะผู้ที่ล็อกอิน (ในฟังก์ชันยังตรวจเจ้าของร้านอีกชั้น)
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('seed_product_stock','replace_product_fractions','adjust_stock','receive_goods','create_sale','process_return','delete_entity')
  loop
    execute 'revoke execute on function ' || r.sig || ' from public, anon';
    execute 'grant execute on function ' || r.sig || ' to authenticated';
  end loop;
end $$;
