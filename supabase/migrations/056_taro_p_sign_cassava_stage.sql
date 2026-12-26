-- 056_taro_p_sign_cassava_stage.sql
--
-- *** รันหลัง deploy โค้ดชุดเดียวกันแล้วเท่านั้น ***
--     โค้ดเก่าพิมพ์เครื่องหมาย ≤ ไม่เป็น ถ้ารันก่อน เว็บจริงจะแสดง "<20.001" แทน "≤20"
--
-- 1) ฟอสฟอรัสของเผือก มันเทศ มันฝรั่ง: เครื่องหมายผิด  <20 / ≥20  ->  ≤20 / >20
--    ตารางรายพืชของต้นฉบับ (ไฟล์ 6 พืชไร่ 100% และไฟล์คำนวณปุ๋ย) เขียน ≤ 20 / > 20
--    เว็บเดิมยึดชีต "ฐานข้อมูลสรุปการใช้ปุ๋ย" ซึ่งพิมพ์เครื่องหมายไว้ผิด
--    ผลที่เปลี่ยน: เฉพาะดินที่ P = 20 พอดี  6 -> 8 กก. P2O5/ไร่ (ค่าอื่นได้ผลเท่าเดิม)
--    ตารางแผนใส่ปุ๋ย (crop_fertilizer_plan) จับคู่ด้วยลำดับช่วง จึงเปลี่ยนตามเองไม่ต้องแก้
--
-- 2) มันสำปะหลัง: ชื่อระยะ "ปริมาณปุ๋ย" ไม่ใช่ชื่อระยะ (หัวตาราง "ระยะ" จึงดูผิด)
--    -> "ใส่ปุ๋ยครั้งเดียว (1-2 เดือนหลังปลูก)" ตามชีต "ฐานระยะแบ่งการให้ปุ๋ย" ของต้นฉบับ
--    ปริมาณปุ๋ยไม่เปลี่ยน
--
-- รันซ้ำได้ (รอบสองไม่มีแถวให้แก้)

begin;

update public.fertilizer_recommendations r
set p_max = 20
from public.crops c
join public.crop_types t on t.id = c.crop_type_id
where r.crop_id = c.id
  and t.name = 'พืชผัก'
  and c.name in ('เผือก', 'มันเทศ', 'มันฝรั่ง')
  and r.p_max = 19.999;

update public.fertilizer_recommendations r
set p_min = 20.001
from public.crops c
join public.crop_types t on t.id = c.crop_type_id
where r.crop_id = c.id
  and t.name = 'พืชผัก'
  and c.name in ('เผือก', 'มันเทศ', 'มันฝรั่ง')
  and r.p_min = 20;

update public.crop_fertilizer_plan p
set stage = 'ใส่ปุ๋ยครั้งเดียว (1-2 เดือนหลังปลูก)'
from public.crops c
join public.crop_types t on t.id = c.crop_type_id
where p.crop_id = c.id
  and t.name = 'พืชไร่'
  and c.name = 'มันสำปะหลัง'
  and p.stage = 'ปริมาณปุ๋ย';

commit;

-- ตรวจผล: ต้องได้ 4 แถว ช่อง "ถูกต้อง" เป็น true ทั้งหมด
select c.name as "พืช",
       string_agg(r.p_min || ' ถึง ' || r.p_max || ' = ' || r.target_p2o5 || ' กก.', '  |  ' order by r.p_min) as "ผล",
       count(*) = 2
         and bool_or(r.p_min = 0 and r.p_max = 20 and r.target_p2o5 = 8)
         and bool_or(r.p_min = 20.001 and r.target_p2o5 = 6) as "ถูกต้อง"
from public.fertilizer_recommendations r
join public.crops c on c.id = r.crop_id
where c.name in ('เผือก', 'มันเทศ', 'มันฝรั่ง')
  and r.p_max is not null
group by c.name
union all
select c.name,
       string_agg(distinct p.stage, ' , ') || ' : ' || count(*) || ' แถว',
       count(*) = 344 and count(distinct p.stage) = 1
         and min(p.stage) = 'ใส่ปุ๋ยครั้งเดียว (1-2 เดือนหลังปลูก)'
from public.crop_fertilizer_plan p
join public.crops c on c.id = p.crop_id
where c.name = 'มันสำปะหลัง'
group by c.name;
