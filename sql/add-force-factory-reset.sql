-- เพิ่มฟังก์ชัน RPC สำหรับบังคับคืนค่าเริ่มต้นทั้งฐานข้อมูล (ลบข้อมูลธุรกิจทั้งหมด คงไว้เฉพาะบัญชีเจ้าของร้าน)
create or replace function public.force_factory_reset(p_confirm text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_pos_owner() then
    raise exception 'เฉพาะเจ้าของร้านเท่านั้นที่ล้างข้อมูลได้';
  end if;
  if upper(trim(coalesce(p_confirm, ''))) <> 'RESET ALL' then
    raise exception 'กรุณายืนยันด้วยคำว่า RESET ALL';
  end if;

  -- ลบตารางลูกก่อนตารางแม่ และปลด parent_id ของหมวดหมู่เพื่อหลีกเลี่ยง trigger
  delete from public.applied_operations;
  delete from public.stock_adjustments;
  delete from public.cash_entries;
  delete from public.customer_payments;
  delete from public.accounts_payable;
  delete from public.purchase_order_items;
  delete from public.purchase_orders;
  delete from public.bill_returns;
  delete from public.bill_items;
  delete from public.bills;
  delete from public.product_deletions;
  delete from public.product_group_items;
  delete from public.product_groups;
  delete from public.product_categories;
  delete from public.product_fractions;
  delete from public.product_variants;
  delete from public.products;
  update public.categories set parent_id = null;
  delete from public.categories;
  delete from public.customers;
  delete from public.suppliers;

  return jsonb_build_object('ok', true, 'reset_at', now());
end $$;

revoke all on function public.force_factory_reset(text) from public;
grant execute on function public.force_factory_reset(text) to authenticated;

notify pgrst, 'reload schema';
