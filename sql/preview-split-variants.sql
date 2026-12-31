-- อ่านอย่างเดียว: ดูว่าสินค้าใดมีหลายรุ่นและจะถูกแยก (ไม่มีแถว = ไม่ต้องรัน upgrade-split-variants.sql)
select p.sku, p.name, count(*) as variants,
       string_agg(v.variant_name || ' (คงเหลือ ' || v.stock_quantity || ')', ', ' order by v.variant_name) as detail
from public.products p join public.product_variants v on v.product_id = p.id
group by p.id, p.sku, p.name having count(*) > 1
order by p.name;
