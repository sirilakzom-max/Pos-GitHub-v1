-- รันหลัง MIGRATE และ RPCS: คอลัมน์ ok ต้องเป็น true ทุกแถว
select 'สต็อกรวม = 23' as check_name, sum(stock_quantity) = 23 as ok from products
union all select 'มีสินค้า 4 รายการ', count(*) = 4 from products
union all select 'ข้อต่อมีลูก 2', count(*) = 2 from products where parent_product_id = '10000000-0000-0000-0000-000000000002'
union all select 'บิลชี้สินค้าลูก', bool_and(product_id = '20000000-0000-0000-0000-000000000002') from bill_items
union all select 'หน่วยย่อยชี้สินค้าลูก', bool_and(product_id = '20000000-0000-0000-0000-000000000002') from product_fractions;
