-- 051_analysis_blend_custom.sql
-- เก็บ "สูตรปุ๋ยที่ผู้ใช้กรอกเอง" (ไม่อยู่ในรายการ fertilizer_formulas) ต่อการวิเคราะห์ 1 ครั้ง
--
-- เดิมเก็บเฉพาะ blend_formula_ids (id ของสูตรในรายการ) — สูตรที่กรอกเองไม่มี id จึงเก็บเป็นข้อความ
-- รูปแบบเดียวกับช่อง grade ของรายการ: "N-P2O5-K2O" เช่น 16-8-8, 12.5-0-30
-- รวมกับ blend_formula_ids แล้วไม่เกิน 3 สูตร (ตรวจในโค้ดฝั่ง server)
-- ตัวเลข "ต้องใช้กี่กรัม" คำนวณใหม่ตอนแสดงผลเหมือนสูตรในรายการ (ไม่ snapshot ค่า)
--
-- constraint กันข้อมูลแปลก ๆ ที่ส่งตรงผ่าน API (เจ้าของแก้แถวของตัวเองได้ตาม RLS เดิม):
--   ไม่เกิน 3 รายการ ไม่มีค่าว่าง/null และทุกรายการเป็นตัวเลข 3 ชุดคั่นด้วย "-" (ทศนิยมไม่เกิน 2 ตำแหน่ง)
--   (ต่อทุกรายการด้วย "," แล้วตรวจทั้งก้อนด้วย regex — CHECK ใช้ subquery วนทีละรายการไม่ได้)
-- ใช้ RLS/grant เดิมของตาราง analyses — ไม่ต้องเพิ่ม policy
-- รันซ้ำได้

alter table public.analyses
  add column if not exists blend_custom text[] not null default '{}';

comment on column public.analyses.blend_custom is
  'สูตรปุ๋ยที่ผู้ใช้กรอกเอง รูปแบบ "N-P2O5-K2O" เช่น 16-8-8 — รวมกับ blend_formula_ids ไม่เกิน 3 สูตร';

alter table public.analyses drop constraint if exists analyses_blend_custom_check;
alter table public.analyses add constraint analyses_blend_custom_check check (
  cardinality(blend_custom) <= 3
  and array_position(blend_custom, null) is null
  and (
    cardinality(blend_custom) = 0
    or array_to_string(blend_custom, ',') ~
      '^[0-9]{1,3}(\.[0-9]{1,2})?-[0-9]{1,3}(\.[0-9]{1,2})?-[0-9]{1,3}(\.[0-9]{1,2})?(,[0-9]{1,3}(\.[0-9]{1,2})?-[0-9]{1,3}(\.[0-9]{1,2})?-[0-9]{1,3}(\.[0-9]{1,2})?)*$'
  )
);

-- ตรวจหลังรัน (ควรได้ 1 แถว: blend_custom | ARRAY | '{}'::text[]):
--   select column_name, data_type, column_default
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'analyses' and column_name = 'blend_custom';
