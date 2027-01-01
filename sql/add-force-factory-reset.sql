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
  delete from public.applied_operations where true;
  delete from public.stock_adjustments where true;
  delete from public.cash_entries where true;
  delete from public.customer_payments where true;
  delete from public.accounts_payable where true;
  delete from public.purchase_order_items where true;
  delete from public.purchase_orders where true;
  delete from public.bill_returns where true;
  delete from public.bill_items where true;
  delete from public.bills where true;
  delete from public.product_deletions where true;
  delete from public.product_group_items where true;
  delete from public.product_groups where true;
  delete from public.product_categories where true;
  delete from public.product_fractions where true;
  delete from public.product_variants where true;
  delete from public.products where true;
  update public.categories set parent_id = null where parent_id is not null;
  delete from public.categories where true;
  delete from public.customers where true;
  delete from public.suppliers where true;

  return jsonb_build_object('ok', true, 'reset_at', now());
end $$;

revoke all on function public.force_factory_reset(text) from public;
grant execute on function public.force_factory_reset(text) to authenticated;

notify pgrst, 'reload schema';
