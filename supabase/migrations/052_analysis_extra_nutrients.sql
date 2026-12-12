-- 052_analysis_extra_nutrients.sql
-- เก็บค่าธาตุอาหารอื่นในดินที่ผู้ใช้กรอกเพิ่ม (ธาตุรอง Ca Mg S / ธาตุเสริม Fe Mn Zn Cu B Mo Cl Ni)
--
-- เก็บเป็น jsonb ช่องเดียว เฉพาะธาตุที่กรอก หน่วย มก./กก. (mg/kg) เช่น {"ca": 850, "zn": 1.2}
-- ไม่ได้กรอก = {} — เป็นข้อมูลประกอบ ยังไม่นำไปคำนวณปุ๋ย
--
-- แอดมินเลือกว่าจะเปิดให้กรอกธาตุไหนที่ /admin/settings — เก็บใน app_settings
--   key 'extra_nutrients' = รายชื่อธาตุที่เปิด เช่น ["ca","mg"]
--   ไม่มีแถวนี้ = ปิดทั้งหมด (ค่าตั้งต้น หน้าคำนวณเหมือนเดิม) จึงไม่ต้อง seed อะไร
--
-- constraint กันข้อมูลแปลก ๆ ที่ส่งตรงผ่าน API (เจ้าของแก้แถวของตัวเองได้ตาม RLS เดิม):
--   เป็น object, มีเฉพาะรหัสธาตุที่รู้จัก, ทุกค่าเป็นตัวเลข 0 ถึง 1,000,000 (= 100%)
--   ถ้าวันหลังเพิ่มธาตุใหม่ ต้องเพิ่มรหัสที่นี่และใน src/lib/soil/extraNutrients.ts ให้ตรงกัน
-- ใช้ RLS/grant เดิมของตาราง analyses และ app_settings — ไม่ต้องเพิ่ม policy
-- รันซ้ำได้

alter table public.analyses
  add column if not exists extra_nutrients jsonb not null default '{}'::jsonb;

comment on column public.analyses.extra_nutrients is
  'ธาตุอาหารอื่นในดินที่ผู้ใช้กรอกเพิ่ม หน่วย mg/kg เช่น {"ca": 850, "zn": 1.2} — ไม่ใช้คำนวณปุ๋ย';

alter table public.analyses drop constraint if exists analyses_extra_nutrients_check;
alter table public.analyses add constraint analyses_extra_nutrients_check check (
  jsonb_typeof(extra_nutrients) = 'object'
  and (extra_nutrients - array['ca','mg','s','fe','mn','zn','cu','b','mo','cl','ni']::text[]) = '{}'::jsonb
  and not jsonb_path_exists(
    extra_nutrients,
    'strict $.* ? (@.type() != "number" || @ < 0 || @ > 1000000)'
  )
);

-- ตรวจหลังรัน (ควรได้ 1 แถว: extra_nutrients | jsonb | '{}'::jsonb):
--   select column_name, data_type, column_default
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'analyses' and column_name = 'extra_nutrients';
