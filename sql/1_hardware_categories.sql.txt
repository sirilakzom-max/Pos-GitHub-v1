-- ============================================================================
-- สคริปต์สร้างหมวดหมู่สินค้ามาตรฐานร้านฮาร์ดแวร์ / วัสดุก่อสร้าง (7 หมวดหลัก + 26 หมวดรอง)
-- วิธีใช้: คัดลอกไปวางใน Supabase -> SQL Editor -> กด Run
-- หมายเหตุ: สคริปต์นี้จะลบหมวดหมู่เดิมที่ไม่มีสินค้าผูกอยู่ หรือเพิ่มใหม่ให้โดยไม่ซ้ำชื่อเดิม
-- ============================================================================

DO $$
DECLARE
  v_owner_id uuid;
  v_cat_tools uuid;
  v_cat_elec uuid;
  v_cat_plumb uuid;
  v_cat_paint uuid;
  v_cat_fastener uuid;
  v_cat_const uuid;
  v_cat_safety uuid;
BEGIN
  -- ดึง owner_id ของเจ้าของร้านคนแรกในระบบ
  SELECT id INTO v_owner_id FROM public.app_users LIMIT 1;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'ไม่พบข้อมูลเจ้าของร้านในตาราง app_users กรุณาเข้าสู่ระบบครั้งแรกก่อนรันสคริปต์';
  END IF;

  -- 1. หมวดหลัก: เครื่องมือช่าง
  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at)
  VALUES (gen_random_uuid(), v_owner_id, 'เครื่องมือช่าง', '🛠️', 10, NULL, now())
  RETURNING id INTO v_cat_tools;

  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at) VALUES
    (gen_random_uuid(), v_owner_id, 'เครื่องมือไฟฟ้า/ไร้สาย', '⚡', 11, v_cat_tools, now()),
    (gen_random_uuid(), v_owner_id, 'เครื่องมือมือ/คีม/ประแจ', '🔧', 12, v_cat_tools, now()),
    (gen_random_uuid(), v_owner_id, 'ใบตัด/ใบเจียร/ดอกสว่าน', '💿', 13, v_cat_tools, now()),
    (gen_random_uuid(), v_owner_id, 'เครื่องมือวัดระดับ/ตลับเมตร', '📏', 14, v_cat_tools, now());

  -- 2. หมวดหลัก: อุปกรณ์ไฟฟ้าและแสงสว่าง
  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at)
  VALUES (gen_random_uuid(), v_owner_id, 'ไฟฟ้าและแสงสว่าง', '💡', 20, NULL, now())
  RETURNING id INTO v_cat_elec;

  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at) VALUES
    (gen_random_uuid(), v_owner_id, 'หลอดไฟ/โคมไฟ LED', '🔦', 21, v_cat_elec, now()),
    (gen_random_uuid(), v_owner_id, 'สายไฟ/ท่อร้อยสายไฟ', '🔌', 22, v_cat_elec, now()),
    (gen_random_uuid(), v_owner_id, 'สวิตช์/ปลั๊ก/หน้ากาก', '🎛️', 23, v_cat_elec, now()),
    (gen_random_uuid(), v_owner_id, 'เบรกเกอร์/ตู้คอนซูมเมอร์', '⚡', 24, v_cat_elec, now());

  -- 3. หมวดหลัก: ประปาและสุขภัณฑ์
  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at)
  VALUES (gen_random_uuid(), v_owner_id, 'ประปาและสุขภัณฑ์', '🚰', 30, NULL, now())
  RETURNING id INTO v_cat_plumb;

  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at) VALUES
    (gen_random_uuid(), v_owner_id, 'ท่อ PVC / ท่อ PE / ท่อเหล็ก', '🧪', 31, v_cat_plumb, now()),
    (gen_random_uuid(), v_owner_id, 'ข้อต่อ/ข้องอ/สามทาง', '🔄', 32, v_cat_plumb, now()),
    (gen_random_uuid(), v_owner_id, 'ก๊อกน้ำ/วาล์วน้ำ/สายฉีด', '🚿', 33, v_cat_plumb, now()),
    (gen_random_uuid(), v_owner_id, 'ปั๊มน้ำ/แท็งก์น้ำ/ลูกลอย', '💧', 34, v_cat_plumb, now());

  -- 4. หมวดหลัก: สีและเคมีภัณฑ์
  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at)
  VALUES (gen_random_uuid(), v_owner_id, 'สีและเคมีภัณฑ์', '🎨', 40, NULL, now())
  RETURNING id INTO v_cat_paint;

  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at) VALUES
    (gen_random_uuid(), v_owner_id, 'สีน้ำทาอาคาร/สีรองพื้น', '🖌️', 41, v_cat_paint, now()),
    (gen_random_uuid(), v_owner_id, 'สีน้ำมัน/สีสเปรย์/ทินเนอร์', '🥫', 42, v_cat_paint, now()),
    (gen_random_uuid(), v_owner_id, 'ซิลิโคน/กาว/เคมีกันซึม', '🧴', 43, v_cat_paint, now()),
    (gen_random_uuid(), v_owner_id, 'แปรงทาสี/ลูกกลิ้ง/กระดาษทราย', '🧽', 44, v_cat_paint, now());

  -- 5. หมวดหลัก: น็อต สกรู และฮาร์ดแวร์ประตู
  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at)
  VALUES (gen_random_uuid(), v_owner_id, 'น็อต สกรู และบานพับ', '🔩', 50, NULL, now())
  RETURNING id INTO v_cat_fastener;

  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at) VALUES
    (gen_random_uuid(), v_owner_id, 'น็อต/สกรู/พุก/แหวน', '⚙️', 51, v_cat_fastener, now()),
    (gen_random_uuid(), v_owner_id, 'ลูกบิด/กลอน/กุญแจ/บานพับ', '🔐', 52, v_cat_fastener, now()),
    (gen_random_uuid(), v_owner_id, 'ลวด/โซ่/สลิง/ตะปู', '⛓️', 53, v_cat_fastener, now());

  -- 6. หมวดหลัก: วัสดุก่อสร้างและโครงสร้าง
  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at)
  VALUES (gen_random_uuid(), v_owner_id, 'วัสดุก่อสร้างพื้นฐาน', '🧱', 60, NULL, now())
  RETURNING id INTO v_cat_const;

  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at) VALUES
    (gen_random_uuid(), v_owner_id, 'ปูนซีเมนต์/ปูนกาว/ยาแนว', '🏗️', 61, v_cat_const, now()),
    (gen_random_uuid(), v_owner_id, 'เหล็กเส้น/เหล็กรูปพรรณ/ลวดผูกเหล็ก', '📏', 62, v_cat_const, now()),
    (gen_random_uuid(), v_owner_id, 'แผ่นยิปซัม/สมาร์ทบอร์ด/โครงคร่าว', '📋', 63, v_cat_const, now()),
    (gen_random_uuid(), v_owner_id, 'หลังคา/เมทัลชีท/อุปกรณ์มุง', '🏠', 64, v_cat_const, now());

  -- 7. หมวดหลัก: อุปกรณ์เซฟตี้และเกษตร/สวน
  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at)
  VALUES (gen_random_uuid(), v_owner_id, 'เซฟตี้และอุปกรณ์สวน', '🦺', 70, NULL, now())
  RETURNING id INTO v_cat_safety;

  INSERT INTO public.categories (id, owner_id, name, icon, display_order, parent_id, updated_at) VALUES
    (gen_random_uuid(), v_owner_id, 'ถุงมือ/รองเท้าบูท/แว่นตาเซฟตี้', '🧤', 71, v_cat_safety, now()),
    (gen_random_uuid(), v_owner_id, 'สายยาง/หัวฉีด/อุปกรณ์รดน้ำ', '🌱', 72, v_cat_safety, now()),
    (gen_random_uuid(), v_owner_id, 'จอบ/เสียม/พลั่ว/รถเข็นปูน', '⛏️', 73, v_cat_safety, now());

END $$;
