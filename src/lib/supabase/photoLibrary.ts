"use server"

import { requirePermission } from "@/lib/supabase/permissions"
import { createServiceClient } from "@/lib/supabase/service"
import { photoStorageState, type PhotoStorageState } from "@/lib/supabase/photoStorage"
import type { NutrientCode } from "@/types/database"

// =============================================================================
// คลังรูปแผ่นทดสอบ (/admin/photos) — ดูและดาวน์โหลดเท่านั้น ไม่มีการลบ
// ทุกฟังก์ชันตรวจสิทธิ์เมนู "photos" ก่อน แล้วอ่านด้วย service role
// (view photo_library และไฟล์ใน soil-images ไม่เปิดให้ผู้ใช้อ่านผ่าน RLS — migration 034, 053)
// =============================================================================

const BUCKET = "soil-images"
const NUTRIENTS: NutrientCode[] = ["OM", "P", "K"]
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const THUMB_TTL = 60 * 60 // วินาที
const DOWNLOAD_TTL = 10 * 60
const MAX_DOWNLOAD = 50 // รูปต่อคำขอ
const MAX_SELECT = 1000 // "เลือกทั้งหมด" ต่อครั้ง

export interface PhotoFilters {
  nutrient?: NutrientCode | "all"
  dateFrom?: string
  dateTo?: string
}

interface LibraryRow {
  id: string
  source: "member" | "guest"
  analysis_id: string | null
  user_id: string | null
  batch_id: string
  nutrient_code: NutrientCode
  storage_path: string
  original_path: string | null
  file_size_bytes: number | null
  value: number | null
  model_version: string | null
  province: string | null
  amphur: string | null
  district: string | null
  created_at: string
}
const COLUMNS =
  "id, source, analysis_id, user_id, batch_id, nutrient_code, storage_path, original_path, file_size_bytes, value, model_version, province, amphur, district, created_at"

/** ข้อมูลรูปที่ส่งให้หน้าเว็บ — ไม่มี user_id และ path ภายใน */
export type PhotoInfo = Omit<LibraryRow, "user_id" | "storage_path" | "original_path">
export type PhotoCard = PhotoInfo & { hasOriginal: boolean; thumbUrl: string | null }
export type PhotoDownload = PhotoInfo & { url: string; ext: string; isOriginal: boolean }
export type PhotoRef = { id: string; bytes: number }

const info = (r: LibraryRow): PhotoInfo => ({
  id: r.id, source: r.source, analysis_id: r.analysis_id, batch_id: r.batch_id, nutrient_code: r.nutrient_code,
  file_size_bytes: r.file_size_bytes, value: r.value == null ? null : Number(r.value), model_version: r.model_version,
  province: r.province, amphur: r.amphur, district: r.district, created_at: r.created_at,
})

/**
 * path ต้องอยู่ในโฟลเดอร์ของรายการนั้นเอง — เจ้าของรายการแก้แถว analysis_images ของตัวเองได้ (policy 041)
 * จึงไม่เชื่อ path ที่ชี้ออกไปที่อื่น
 */
function ownPath(r: LibraryRow, path: string | null): string | null {
  if (!path || path.includes("..")) return null
  const folder = r.source === "member" ? `${r.user_id}/${r.analysis_id}/` : `archive/${r.batch_id}/`
  return path.startsWith(folder) ? path : null
}

function applyFilters<Q>(query: Q, f: PhotoFilters): Q {
  // builder ของ PostgREST มี generic ซับซ้อน — ใช้แบบหลวมในฟังก์ชันนี้แล้วคืนชนิดเดิม (เหมือน admin.ts)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = query as any
  if (f.nutrient && NUTRIENTS.includes(f.nutrient as NutrientCode)) q = q.eq("nutrient_code", f.nutrient)
  if (f.dateFrom && ISO_DAY.test(f.dateFrom)) q = q.gte("created_at", `${f.dateFrom}T00:00:00+07:00`)
  if (f.dateTo && ISO_DAY.test(f.dateTo)) {
    const [y, m, d] = f.dateTo.split("-").map(Number)
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
    q = q.lt("created_at", `${next}T00:00:00+07:00`)
  }
  return q as Q
}

/** path → ลิงก์ชั่วคราว (ไฟล์ที่ไม่มีอยู่แล้ว เช่นลบจากหน้า Storage ของ Supabase = ไม่อยู่ในผลลัพธ์) */
async function signPaths(paths: string[], ttl: number): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (paths.length === 0) return out
  const { data, error } = await createServiceClient().storage.from(BUCKET).createSignedUrls(paths, ttl)
  if (error) throw new Error(`สร้างลิงก์รูปไม่สำเร็จ: ${error.message}`)
  for (const x of data) if (x.path && x.signedUrl && !x.error) out.set(x.path, x.signedUrl)
  return out
}

export async function adminListPhotos(
  f: PhotoFilters,
  page: number,
  pageSize: number
): Promise<{ photos: PhotoCard[]; total: number }> {
  await requirePermission("photos", "view")
  const size = Math.min(Math.max(1, Math.trunc(pageSize) || 1), 60)
  const from = Math.max(0, Math.trunc(page) || 0) * size
  const { data, count, error } = await applyFilters(
    createServiceClient().from("photo_library").select(COLUMNS, { count: "exact" }),
    f
  )
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + size - 1)
  if (error) throw new Error(`adminListPhotos: ${error.message}`)

  const rows = (data ?? []) as LibraryRow[]
  const paths = rows.flatMap((r) => [ownPath(r, r.storage_path), ownPath(r, r.original_path)]).filter((p) => p !== null)
  const urls = await signPaths(paths, THUMB_TTL)
  return {
    total: count ?? 0,
    photos: rows.map((r) => ({
      ...info(r),
      thumbUrl: urls.get(ownPath(r, r.storage_path) ?? "") ?? null,
      hasOriginal: urls.has(ownPath(r, r.original_path) ?? ""),
    })),
  }
}

/** ทุกรูปที่ตรงตัวกรอง (ใหม่สุดก่อน ไม่เกิน MAX_SELECT) — ใช้กับปุ่ม "เลือกทั้งหมด" */
export async function adminListPhotoRefs(f: PhotoFilters): Promise<PhotoRef[]> {
  await requirePermission("photos", "view")
  const { data, error } = await applyFilters(
    createServiceClient().from("photo_library").select("id, original_path, file_size_bytes"),
    f
  )
    .order("created_at", { ascending: false })
    .order("id")
    .limit(MAX_SELECT)
  if (error) throw new Error(`adminListPhotoRefs: ${error.message}`)
  return (data ?? []).map((r) => ({ id: r.id as string, bytes: r.original_path ? (r.file_size_bytes ?? 0) : 0 }))
}

/** ลิงก์ดาวน์โหลดชั่วคราว — ต้นฉบับถ้ามี ไม่มีจึงใช้สำเนาย่อ */
export async function adminPhotoDownloads(ids: string[]): Promise<PhotoDownload[]> {
  await requirePermission("photos", "view")
  const wanted = [...new Set(ids)].filter((id) => UUID.test(id))
  if (wanted.length === 0) return []
  if (wanted.length > MAX_DOWNLOAD) throw new Error(`ดาวน์โหลดได้ครั้งละไม่เกิน ${MAX_DOWNLOAD} รูป`)

  const { data, error } = await createServiceClient().from("photo_library").select(COLUMNS).in("id", wanted)
  if (error) throw new Error(`adminPhotoDownloads: ${error.message}`)
  const rows = (data ?? []) as LibraryRow[]
  const paths = rows.flatMap((r) => [ownPath(r, r.storage_path), ownPath(r, r.original_path)]).filter((p) => p !== null)
  const urls = await signPaths(paths, DOWNLOAD_TTL)

  const byId = new Map(rows.map((r) => [r.id, r]))
  return wanted.flatMap((id) => {
    const r = byId.get(id)
    if (!r) return []
    const original = ownPath(r, r.original_path)
    const isOriginal = !!original && urls.has(original)
    const path = isOriginal ? original : ownPath(r, r.storage_path)
    const url = path && urls.get(path)
    return url ? [{ ...info(r), url, isOriginal, ext: path.split(".").pop() ?? "jpg" }] : []
  })
}

/** พื้นที่ที่ใช้ไปและเพดาน — แถบบนสุดของหน้าคลังรูป */
export async function adminPhotoStorage(): Promise<PhotoStorageState> {
  await requirePermission("photos", "view")
  return photoStorageState()
}
