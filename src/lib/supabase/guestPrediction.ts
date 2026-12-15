"use server"

import { randomUUID } from "node:crypto"
import { after } from "next/server"
import { createServiceClient } from "@/lib/supabase/service"
import { photoKeepPolicy } from "@/lib/supabase/photoStorage"
import { predictSoil, type ModelElement, type ModelPrediction } from "@/lib/soilModel/client"
import type { PredictResult } from "@/lib/supabase/prediction"
import type { NutrientCode } from "@/types/database"

// =============================================================================
// ทำนายค่า OM/P/K จากภาพให้ผู้ที่ไม่ได้ล็อกอิน — ไม่สร้างบัญชี ไม่สร้างรายการวิเคราะห์
//   1. prepareGuestImageUpload: ออก signed upload URL ไปที่ guest/<key>/ (service role — ผู้ใช้ไม่มี session)
//      เบราว์เซอร์ส่งไฟล์ตรงเข้า Storage เพราะ Vercel รับ body ได้แค่ 4.5 MB ต่อคำขอ
//   2. predictGuest: อ่านต้นฉบับแล้วส่งให้แบบจำลอง
//      - ทำนายสำเร็จ: ย้ายรูปเข้าคลัง archive/<key>/ + บันทึก guest_photos (migration 053)
//        ไม่มีข้อมูลที่บอกตัวตน มีแค่ชื่อตำบล/อำเภอ/จังหวัดที่ผู้ใช้กรอก (ไม่เก็บพิกัด เบอร์โทร รหัสตัวอย่าง)
//      - ไม่สำเร็จ: ลบรูปทิ้ง
// ค่าที่ทำนายคืนให้เบราว์เซอร์ (หน้าเว็บเก็บต่อใน sessionStorage — lib/analysis/guestSession.ts)
// ผู้ที่ล็อกอินใช้ predictAnalysis (prediction.ts) ซึ่งบันทึกผลลงประวัติ
// =============================================================================

const BUCKET = "soil-images"
const GUEST_ROOT = "guest"
const ARCHIVE_ROOT = "archive"
// ไม่ล็อกอินก็ส่งรูปได้ไม่จำกัด จึงจำกัดจำนวนที่ "เก็บ" ต่อ 24 ชม. กันพื้นที่เต็มเพราะมีคนส่งรัว ๆ
// เกินแล้วยังทำนายได้ตามปกติ แค่ไม่เก็บรูป
const GUEST_KEEP_PER_DAY = 100 // รูป (ราว 33 การทำนาย)
const MAX_DISPLAY_BYTES = 1024 * 1024 // สำเนาย่อปกติ ~150 KB — ใหญ่กว่านี้ไม่ใช่ไฟล์ที่หน้าเว็บเราย่อให้
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }
const MAX_BYTES = 12 * 1024 * 1024
const NUTRIENTS: NutrientCode[] = ["OM", "P", "K"]
// ไฟล์ที่ค้าง (ปิดหน้าระหว่างอัปโหลด / เรียกทำนายไม่ถึง) — ลบทิ้งเมื่อเก่ากว่านี้
const STALE_MS = 60 * 60 * 1000

// key = <เวลาสร้างฐาน 36>-<uuid> — ใช้เวลาหาโฟลเดอร์ที่ค้างโดยไม่ต้องอ่าน metadata ทีละไฟล์
const KEY_RE = /^([a-z0-9]+)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function storage() {
  return createServiceClient().storage.from(BUCKET)
}

const fail = (message: string): PredictResult => ({ ok: false, kind: "error", message })

const displayPathOf = (key: string, code: string) => `${GUEST_ROOT}/${key}/${code}-display.jpg`

/** พื้นที่ที่ผู้ใช้กรอก (ชื่อเท่านั้น ไม่รับพิกัด) */
export interface GuestArea {
  province: string | null
  amphur: string | null
  district: string | null
}
const areaName = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null)

const VALUE_KEY = { OM: "om_value", P: "p_value", K: "k_value" } as const

/** ลบไฟล์ที่พักทั้งหมดของการทำนายครั้งนี้ */
async function discard(bucket: ReturnType<typeof storage>, key: string, paths: string[]) {
  const codes = paths.map((p) => p.split("/").pop()!.split(".")[0])
  const { error } = await bucket.remove([...paths, ...codes.map((c) => displayPathOf(key, c))])
  if (error) console.error("guest: discard", error.message)
}

/**
 * ย้ายรูปที่ทำนายสำเร็จจากที่พักเข้าคลังรูป แล้วบันทึก guest_photos
 * เรียกหลังส่งผลให้ผู้ใช้แล้ว (after) — พลาดตรงไหนก็ไม่กระทบผลทำนาย แค่ไม่เก็บรูป
 */
async function archive(key: string, paths: string[], sizes: Map<string, number>, p: ModelPrediction, area: GuestArea) {
  const sb = createServiceClient()
  const bucket = sb.storage.from(BUCKET)
  const moved: string[] = []
  try {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const [policy, today, listed] = await Promise.all([
      photoKeepPolicy(),
      sb.from("guest_photos").select("id", { count: "exact", head: true }).gte("created_at", dayAgo),
      bucket.list(`${GUEST_ROOT}/${key}`),
    ])
    if (today.error) throw new Error(today.error.message)
    if (!policy.guestCopies || (today.count ?? 0) + paths.length > GUEST_KEEP_PER_DAY) return

    const rows = []
    for (const path of paths) {
      const file = path.split("/").pop()!
      const code = file.split(".")[0] as ModelElement
      // ต้องมีสำเนาย่อ (คลังรูปใช้แสดง) และขนาดสมเหตุผล
      const display = listed.data?.find((x) => x.name === `${code}-display.jpg`)
      if (!display || !((display.metadata?.size ?? Infinity) <= MAX_DISPLAY_BYTES)) continue

      const storagePath = `${ARCHIVE_ROOT}/${key}/${code}.jpg`
      const { error } = await bucket.move(displayPathOf(key, code), storagePath)
      if (error) throw new Error(`move display: ${error.message}`)
      moved.push(storagePath)

      let originalPath: string | null = null
      if (policy.originals) {
        originalPath = `${ARCHIVE_ROOT}/${key}/original/${file}`
        const { error: e } = await bucket.move(path, originalPath)
        if (e) throw new Error(`move original: ${e.message}`)
        moved.push(originalPath)
      }
      rows.push({
        batch_id: key,
        nutrient_code: code,
        storage_path: storagePath,
        original_path: originalPath,
        file_size_bytes: sizes.get(path) ?? null,
        value: p[VALUE_KEY[code]],
        model_version: p.model_version,
        province: areaName(area?.province),
        amphur: areaName(area?.amphur),
        district: areaName(area?.district),
      })
    }
    if (rows.length) {
      const { error } = await sb.from("guest_photos").insert(rows)
      if (error) throw new Error(`insert: ${error.message}`)
    }
    moved.length = 0 // บันทึกครบแล้ว ไม่ต้องย้อนกลับ
  } catch (e) {
    console.error("guest: archive", e)
    if (moved.length) await bucket.remove(moved)
  } finally {
    await discard(bucket, key, paths) // ไฟล์ที่ไม่ได้ย้าย
  }
}

/** ลบโฟลเดอร์ guest ที่ค้างเกิน STALE_MS (ไม่สำเร็จก็ไม่เป็นไร รอบหน้าลองใหม่) */
async function sweepStale(bucket: ReturnType<typeof storage>) {
  const { data: folders } = await bucket.list(GUEST_ROOT, { limit: 100 })
  const now = Date.now()
  const stale = (folders ?? []).filter((f) => {
    const m = f.name.match(KEY_RE)
    return m && now - parseInt(m[1], 36) > STALE_MS
  })
  for (const f of stale) {
    const { data: files } = await bucket.list(`${GUEST_ROOT}/${f.name}`)
    if (files?.length) await bucket.remove(files.map((x) => `${GUEST_ROOT}/${f.name}/${x.name}`))
  }
}

export async function prepareGuestImageUpload(files: Array<{ code: NutrientCode; type: string; size: number }>) {
  const codes = new Set(files.map((f) => f.code))
  if (files.length === 0 || codes.size !== files.length || ![...codes].every((c) => NUTRIENTS.includes(c))) {
    throw new Error("ชนิดรูปไม่ถูกต้อง")
  }
  for (const f of files) {
    if (!TYPES[f.type]) throw new Error("รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP")
    if (!(f.size > 0) || f.size > MAX_BYTES) throw new Error("รูปต้องไม่เกิน 12 MB")
  }

  const bucket = storage()
  await sweepStale(bucket).catch((e) => console.error("guest: sweep", e))

  const key = `${Date.now().toString(36)}-${randomUUID()}`
  const uploads = await Promise.all(
    files.map(async (f) => {
      const path = `${GUEST_ROOT}/${key}/${f.code}.${TYPES[f.type]}`
      const displayPath = displayPathOf(key, f.code)
      const [o, d] = await Promise.all([bucket.createSignedUploadUrl(path), bucket.createSignedUploadUrl(displayPath)])
      if (o.error || d.error) throw new Error(`เตรียมอัปโหลดไม่สำเร็จ: ${(o.error ?? d.error)!.message}`)
      return { code: f.code, path, token: o.data.token, display: { path: displayPath, token: d.data.token } }
    })
  )
  return { key, uploads }
}

export async function predictGuest(key: string, paths: string[], area: GuestArea): Promise<PredictResult> {
  if (!KEY_RE.test(key)) return fail("ไม่พบรูปที่อัปโหลด กรุณาลองใหม่")
  // รับเฉพาะ path ที่ prepareGuestImageUpload ออกให้ — guest/<key>/OM.jpg
  const pathRe = new RegExp(`^${GUEST_ROOT}/${key}/(OM|P|K)\\.(jpg|png|webp)$`)
  const valid = [...new Set(paths)].filter((p) => pathRe.test(p))
  if (valid.length === 0) return fail("กรุณาเลือกรูปอย่างน้อย 1 รูป")
  const bucket = storage()

  const images: Partial<Record<ModelElement, Blob>> = {}
  const sizes = new Map<string, number>()
  for (const path of valid) {
    const el = path.match(pathRe)![1] as ModelElement
    const { data: blob, error } = await bucket.download(path)
    if (error || !blob) {
      console.error("predictGuest: download", path, error?.message)
      after(() => discard(bucket, key, valid))
      return fail(`อ่านรูป ${el} ไม่สำเร็จ กรุณาลองใหม่`)
    }
    images[el] = blob
    sizes.set(path, blob.size)
  }

  // sample_id = key แบบสุ่ม (ไม่มีข้อมูลส่วนบุคคล) ใช้ไล่ log ร่วมกับทีม AI
  const outcome = await predictSoil(images, `guest-${key}`)
  if (!outcome.ok) {
    after(() => discard(bucket, key, valid)) // ทำนายซ้ำ = อัปโหลดใหม่ทั้งชุด
    return {
      ok: false,
      kind: outcome.kind,
      element: outcome.kind === "rejected" ? outcome.element : undefined,
      message: outcome.message,
    }
  }
  const p = outcome.prediction
  after(() => archive(key, valid, sizes, p, area))
  return { ok: true, om_value: p.om_value, p_value: p.p_value, k_value: p.k_value, model_version: p.model_version }
}
