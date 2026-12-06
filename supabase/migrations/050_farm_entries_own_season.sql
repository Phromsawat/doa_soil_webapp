-- 050_farm_entries_own_season.sql
-- รายการรายรับรายจ่ายต้องอยู่ในรอบเพาะปลูกของเจ้าของรายการเท่านั้น
--
-- เดิม policy ของ farm_entries ตรวจแค่ user_id = ผู้ใช้ — season_id เป็นแค่ foreign key
-- ผู้ใช้จึงเพิ่ม/ย้ายรายการเข้า "รอบของคนอื่น" ได้ถ้ารู้รหัสรอบ (UUID เดายาก แต่ไม่ควรทำได้)
-- รายการแปลกปลอมจะไปโผล่ในหน้าสมุดบัญชีของแอดมินและไฟล์ Excel ที่ส่งออก
--
-- policy ใหม่: insert/update ต้องเป็นเจ้าของรายการ และรอบที่อ้างถึงต้องเป็นของผู้ใช้คนเดียวกัน
-- (update ใส่ with check ด้วย — เดิมใช้ using อย่างเดียว ซึ่ง Postgres ใช้ตรวจแถวใหม่แทนให้
--  แต่เขียนให้ชัดว่าแถวหลังแก้ต้องผ่านเงื่อนไขเดียวกัน)
-- policy อ่าน/ลบ และของแอดมิน (036, 037) ไม่เปลี่ยน
-- รันซ้ำได้

drop policy if exists "farm_entries: own write" on public.farm_entries;
create policy "farm_entries: own write" on public.farm_entries for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.farm_seasons s
       where s.id = season_id and s.user_id = auth.uid()
    )
  );

drop policy if exists "farm_entries: own update" on public.farm_entries;
create policy "farm_entries: own update" on public.farm_entries for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.farm_seasons s
       where s.id = season_id and s.user_id = auth.uid()
    )
  );

-- ตรวจข้อมูลเดิม (ควรได้ 0 แถว — ถ้าไม่ใช่ แปลว่ามีรายการอยู่ในรอบของคนอื่นอยู่แล้ว):
--   select e.id, e.user_id, s.user_id as season_owner
--     from public.farm_entries e join public.farm_seasons s on s.id = e.season_id
--    where e.user_id <> s.user_id;
