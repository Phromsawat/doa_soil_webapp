// photoStorage.ts — พื้นที่เก็บรูป และเพดานที่จะหยุดเก็บต้นฉบับ (ใช้ฝั่ง server เท่านั้น)
//
// แพ็กเกจฟรีของ Supabase ให้ 1 GB ถ้าใช้เกินต่อเนื่อง Supabase หยุดตอบทั้งโปรเจกต์ = เว็บใช้ไม่ได้ทั้งเว็บ
// จึงหยุดเก็บเองก่อนถึงตรงนั้น:
//   ใช้ไม่ถึงเพดาน            เก็บต้นฉบับ + สำเนาย่อ
//   ถึงเพดาน                 เก็บแค่สำเนาย่อ (การทำนายและประวัติใช้ได้ปกติ)
//   เกินเพดาน + GUEST_EXTRA_MB  ผู้ที่ไม่ล็อกอินไม่เก็บอะไรเลย (ผู้ที่ล็อกอินยังเก็บสำเนาย่อไว้ในประวัติ)
// อัปแพ็กเกจแล้วปรับเพดานที่ /admin/settings

import { createServiceClient } from "@/lib/supabase/service"
import { cleanPhotoLimitMb, PHOTO_LIMIT_SETTING } from "@/lib/soil/photoLimit"

const MB = 1024 * 1024
const GUEST_EXTRA_MB = 200

export interface PhotoStorageState {
  usedBytes: number
  limitBytes: number
}

/** พื้นที่ที่ใช้ไป (ทุก bucket) และเพดานที่ตั้งไว้ — อ่านไม่ได้จะ throw */
export async function photoStorageState(): Promise<PhotoStorageState> {
  const sb = createServiceClient()
  const [used, limit] = await Promise.all([
    sb.rpc("storage_used_bytes"),
    sb.from("app_settings").select("value").eq("key", PHOTO_LIMIT_SETTING).maybeSingle(),
  ])
  if (used.error) throw new Error(`storage_used_bytes: ${used.error.message}`)
  if (limit.error) throw new Error(`photo limit: ${limit.error.message}`)
  return { usedBytes: Number(used.data), limitBytes: cleanPhotoLimitMb(limit.data?.value) * MB }
}

/** จะเก็บอะไรได้บ้างตอนนี้ — อ่านไม่ได้ = ไม่เก็บเพิ่ม (กันพื้นที่เต็มโดยไม่รู้ตัว) */
export async function photoKeepPolicy(): Promise<{ originals: boolean; guestCopies: boolean }> {
  try {
    const { usedBytes, limitBytes } = await photoStorageState()
    return {
      originals: usedBytes < limitBytes,
      guestCopies: limitBytes > 0 && usedBytes < limitBytes + GUEST_EXTRA_MB * MB,
    }
  } catch (e) {
    console.error("photoKeepPolicy", e)
    return { originals: false, guestCopies: false }
  }
}
