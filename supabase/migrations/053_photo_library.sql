-- 053_photo_library.sql
-- คลังรูปแผ่นทดสอบ (หน้า /admin/photos — เฉพาะแอดมิน)
--
-- ===== เดิม =====
-- ผู้ที่ล็อกอิน: ต้นฉบับถูกลบหลังทำนายสำเร็จ เหลือสำเนาย่อ / ผู้ที่ไม่ล็อกอิน: ไม่เก็บรูปเลย
--
-- ===== ใหม่ =====
-- เก็บรูปที่ทำนายสำเร็จทั้งสองกลุ่ม = ต้นฉบับ (ไว้ดาวน์โหลด/พัฒนาแบบจำลอง) + สำเนาย่อ (ไว้แสดงบนเว็บ)
--   ผู้ที่ล็อกอิน    → analysis_images เดิม (original_path ไม่ถูกล้างแล้ว)
--   ผู้ที่ไม่ล็อกอิน → guest_photos ด้านล่าง ไม่มีข้อมูลที่บอกตัวตน มีแค่ชื่อตำบล/อำเภอ/จังหวัดที่กรอก
--                    แยกจาก analyses เพื่อไม่ให้ไปปนในสถิติ แผนที่ และประวัติ
-- ใช้พื้นที่ถึงเพดานแล้วหยุดเก็บต้นฉบับเอง (src/lib/supabase/photoStorage.ts)
--   เพดานตั้งที่ /admin/settings: app_settings key 'photo_original_limit_mb' — ไม่มีแถว = 700 MB
--
-- path ใน bucket soil-images ของผู้ที่ไม่ล็อกอิน:
--   archive/{batch_id}/{OM|P|K}.jpg             ← สำเนาย่อ
--   archive/{batch_id}/original/{OM|P|K}.{ext}  ← ต้นฉบับ
-- โฟลเดอร์ชั้นแรกไม่ใช่ uid ของใคร policy ของ bucket (034) จึงไม่ให้ผู้ใช้คนไหนอ่านได้
-- รันซ้ำได้

-- ---------------------------------------------------------------- รูปของผู้ที่ไม่ล็อกอิน
create table if not exists public.guest_photos (
  id              uuid primary key default gen_random_uuid(),
  batch_id        text not null,                 -- การทำนาย 1 ครั้ง (รูป OM/P/K ชุดเดียวกัน)
  nutrient_code   text not null references public.nutrients(code),
  storage_path    text not null,
  original_path   text,                          -- null = เก็บแค่สำเนาย่อ (พื้นที่ถึงเพดาน)
  file_size_bytes int,                           -- ขนาดต้นฉบับ
  value           numeric,                       -- ค่าที่แบบจำลองทำนาย (OM %, P/K mg/kg)
  model_version   text,
  province        text,
  amphur          text,
  district        text,
  created_at      timestamptz not null default now(),
  unique (batch_id, nutrient_code)
);

create index if not exists guest_photos_created_idx on public.guest_photos (created_at desc);

comment on table public.guest_photos is
  'รูปแผ่นทดสอบของผู้ที่ไม่ล็อกอิน (ไม่ระบุตัวตน) — เขียน/อ่านได้เฉพาะ server ด้วย service role';

-- เปิด RLS โดยไม่มี policy + ถอนสิทธิ์ = เรียกผ่าน API ด้วย publishable key ไม่ได้
alter table public.guest_photos enable row level security;
revoke all on public.guest_photos from anon, authenticated;
grant select, insert on public.guest_photos to service_role;

-- ---------------------------------------------------------------- รวมรูปสองกลุ่มไว้ที่เดียว
-- value อ่านจาก ai_result (ค่าที่แบบจำลองทำนายจริง) ไม่ใช่ analyses.om_value ที่ผู้ใช้แก้ทีหลังได้
-- security_invoker: ใช้สิทธิ์ของผู้เรียก ไม่ใช่ของเจ้าของ view
drop view if exists public.photo_library;
create view public.photo_library with (security_invoker = true) as
  select
    i.id,
    'member'::text as source,
    a.id           as analysis_id,
    a.user_id      as user_id,
    a.id::text     as batch_id,
    i.nutrient_code,
    i.storage_path,
    i.original_path,
    i.file_size_bytes,
    case when jsonb_typeof(r.v) = 'number' then (r.v #>> '{}')::numeric end as value,
    a.ai_result ->> 'model_version' as model_version,
    a.province, a.amphur, a.district,
    a.created_at
  from public.analysis_images i
  join public.analyses a on a.id = i.analysis_id
  cross join lateral (
    select case i.nutrient_code
      when 'OM' then a.ai_result -> 'om_value'
      when 'P'  then a.ai_result -> 'p_value'
      when 'K'  then a.ai_result -> 'k_value'
    end as v
  ) r
  where a.input_mode = 'image_upload'
    and a.status = 'completed'
    and jsonb_typeof(a.ai_result) = 'object'
  union all
  select
    g.id, 'guest'::text, null::uuid, null::uuid, g.batch_id,
    g.nutrient_code, g.storage_path, g.original_path, g.file_size_bytes,
    g.value, g.model_version,
    g.province, g.amphur, g.district,
    g.created_at
  from public.guest_photos g;

revoke all on public.photo_library from anon, authenticated;
grant select on public.photo_library to service_role;
grant select on public.analysis_images to service_role;
grant select on public.app_settings to service_role;   -- อ่านเพดานพื้นที่

-- ---------------------------------------------------------------- พื้นที่ที่ใช้ไป
-- รวมทุก bucket (โควตาของ Supabase นับรวมกัน) — schema storage เรียกผ่าน API ตรง ๆ ไม่ได้ จึงต้องมีฟังก์ชัน
create or replace function public.storage_used_bytes()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint from storage.objects o
$$;

revoke execute on function public.storage_used_bytes() from public, anon, authenticated;
grant execute on function public.storage_used_bytes() to service_role;

-- ---------------------------------------------------------------- ความหมายใหม่ของ original_path
comment on column public.analysis_images.original_path is
  'รูปต้นฉบับ — เก็บไว้หลังทำนายสำเร็จ (053), null = เก็บแค่สำเนาย่อ (พื้นที่ถึงเพดาน หรือรายการก่อน 053)';

-- ---------------------------------------------------------------- ตรวจหลังรัน (ควรได้ 1 แถว ไม่มี error)
--   select pg_size_pretty(public.storage_used_bytes()) as used,
--          (select count(*) from public.photo_library) as photos_in_library,
--          (select count(*) from public.guest_photos)  as guest_photos;
