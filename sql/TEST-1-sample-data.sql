-- ฐานข้อมูลทดสอบเท่านั้น: รันหลัง SMART-POS-setup 2.sql และก่อน MIGRATE
insert into products(id, name, sku) values
 ('10000000-0000-0000-0000-000000000001','ค้อน','T-1'),
 ('10000000-0000-0000-0000-000000000002','ข้อต่อ PVC','T-2');
insert into product_variants(id, product_id, variant_name, price, cost_price, stock_quantity) values
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','ปกติ',100,60,5),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','1/2 นิ้ว',7,4,10),
 ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002','3/4 นิ้ว',10,6,8);
insert into product_fractions(variant_id, fraction_name, quantity_ratio, price) values
 ('20000000-0000-0000-0000-000000000002','แพ็ก',10,60);
insert into bills(id, bill_number, subtotal, total, payment_method) values
 ('30000000-0000-0000-0000-000000000001','TEST-1',7,7,'CASH');
insert into bill_items(bill_id, product_id, variant_id, item_name, quantity, unit_price) values
 ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','ข้อต่อ PVC 1/2 นิ้ว',1,7);
