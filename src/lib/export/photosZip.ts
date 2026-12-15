// photosZip.ts — รวมรูปที่เลือกเป็นไฟล์ ZIP พร้อมตารางค่าที่ทำนายได้ (ทำในเบราว์เซอร์)
//
// รูปดาวน์โหลดตรงจาก Storage ด้วยลิงก์ชั่วคราว ไม่ผ่าน server ของเรา (Vercel ส่งไฟล์ใหญ่ขนาดนี้ไม่ได้)
// ในไฟล์ ZIP:
//   OM/20261214-1530_a1b2c3d4.jpg, P/..., K/...   แยกโฟลเดอร์ตามธาตุ
//   ค่าที่ทำนายได้.xlsx                           คอลัมน์ "ไฟล์" ตรงกับชื่อรูปด้านบน

import type { Cell, CellObject, SheetData } from "write-excel-file/browser"
import { adminPhotoDownloads, type PhotoDownload } from "@/lib/supabase/photoLibrary"
import { bangkokDate } from "@/lib/export/analysesXlsx"

export const PHOTOS_PER_ZIP = 100 // ไฟล์ ZIP ทั้งก้อนอยู่ในหน่วยความจำของเบราว์เซอร์ จึงแบ่งเป็นหลายไฟล์
const PER_REQUEST = 50 // เท่า MAX_DOWNLOAD ใน photoLibrary.ts
const PARALLEL = 4

const UNIT: Record<string, string> = { OM: "%", P: "มก./กก.", K: "มก./กก." }

/** ชื่อไฟล์จากเวลาไทย + รหัสรูป เช่น 20261214-1530_a1b2c3d4.jpg */
export function photoFileName(p: Pick<PhotoDownload, "id" | "created_at" | "ext">): string {
  const iso = bangkokDate(p.created_at)?.toISOString() ?? "" // ตัวเลข = เวลาไทย
  const stamp = iso ? `${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 16).replace(":", "")}` : "unknown"
  return `${stamp}_${p.id.slice(0, 8)}.${p.ext}`
}

export function buildPhotosSheet(photos: PhotoDownload[]): SheetData {
  const head = (v: string): Cell => ({
    value: v, fontWeight: "bold", backgroundColor: "#E1F0E5", align: "center",
    borderStyle: "thin", borderColor: "#BFD8C6",
  })
  const cell = (c: CellObject): Cell => ({ borderStyle: "thin", borderColor: "#E5E7EB", ...c })
  const text = (v: string | null) => cell({ value: v || "-" })
  return [
    ["ลำดับ", "ไฟล์", "ธาตุ", "ค่าที่ทำนายได้", "หน่วย", "ชนิดไฟล์", "วันที่", "ตำบล", "อำเภอ", "จังหวัด", "ผู้ใช้", "รุ่นแบบจำลอง", "รหัสชุด"].map(head),
    ...photos.map((p, i) => {
      const when = bangkokDate(p.created_at)
      return [
        cell({ value: i + 1, type: Number, align: "center" }),
        text(`${p.nutrient_code}/${photoFileName(p)}`),
        text(p.nutrient_code),
        p.value == null ? text(null) : cell({ value: p.value, type: Number }),
        text(UNIT[p.nutrient_code] ?? null),
        text(p.isOriginal ? "ต้นฉบับ" : "สำเนาย่อ"),
        when ? cell({ value: when, type: Date, format: "dd/mm/yyyy hh:mm" }) : text(null),
        text(p.district), text(p.amphur), text(p.province),
        text(p.source === "member" ? "ล็อกอิน" : "ไม่ล็อกอิน"),
        text(p.model_version),
        text(p.batch_id), // รูป OM/P/K ที่ทำนายพร้อมกันมีรหัสเดียวกัน
      ]
    }),
  ]
}
const SHEET_COLUMNS = [7, 34, 7, 14, 10, 11, 17, 16, 16, 16, 12, 18, 46].map((width) => ({ width }))

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`ดาวน์โหลดรูปไม่สำเร็จ (${res.status})`)
  return new Uint8Array(await res.arrayBuffer())
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** ดาวน์โหลดรูปเดียว (ไฟล์รูปตรง ๆ ไม่ใช่ ZIP) */
export async function downloadPhoto(id: string) {
  const [p] = await adminPhotoDownloads([id])
  if (!p) throw new Error("ไม่พบไฟล์รูปนี้แล้ว")
  saveBlob(new Blob([(await fetchBytes(p.url)) as BlobPart]), `${p.nutrient_code}_${photoFileName(p)}`)
}

/**
 * ดาวน์โหลดรูปที่เลือกเป็น ZIP (ไฟล์ละไม่เกิน PHOTOS_PER_ZIP รูป)
 * คืนจำนวนรูปที่ไม่มีไฟล์แล้ว — ดาวน์โหลดรูปไหนไม่สำเร็จ หยุดทั้งหมด ไม่ให้ได้ ZIP ที่ขาดรูปโดยไม่รู้ตัว
 */
export async function downloadPhotosZip(ids: string[], onProgress: (done: number) => void): Promise<number> {
  const [{ zipSync }, { default: writeXlsxFile }] = await Promise.all([
    import("fflate"),
    import("write-excel-file/browser"),
  ])
  const parts = Math.ceil(ids.length / PHOTOS_PER_ZIP)
  const day = new Date().toISOString().slice(0, 10)
  let done = 0
  let missing = 0

  for (let part = 0; part < parts; part++) {
    const chunk = ids.slice(part * PHOTOS_PER_ZIP, (part + 1) * PHOTOS_PER_ZIP)
    const files: Record<string, Uint8Array> = {}
    const photos: PhotoDownload[] = []
    for (let i = 0; i < chunk.length; i += PER_REQUEST) {
      const batch = chunk.slice(i, i + PER_REQUEST)
      const found = await adminPhotoDownloads(batch)
      missing += batch.length - found.length
      photos.push(...found)
      const queue = [...found]
      await Promise.all(
        Array.from({ length: PARALLEL }, async () => {
          for (let p = queue.shift(); p; p = queue.shift()) {
            files[`${p.nutrient_code}/${photoFileName(p)}`] = await fetchBytes(p.url)
            onProgress(++done)
          }
        })
      )
    }
    if (photos.length === 0) continue
    const sheet = await writeXlsxFile(buildPhotosSheet(photos), {
      sheet: "รูปแผ่นทดสอบ", columns: SHEET_COLUMNS, stickyRowsCount: 1,
    }).toBlob()
    files["ค่าที่ทำนายได้.xlsx"] = new Uint8Array(await sheet.arrayBuffer())
    // level 0: รูปบีบอัดมาแล้ว บีบซ้ำไม่เล็กลง มีแต่ช้า
    const zip = zipSync(files, { level: 0 })
    saveBlob(new Blob([zip as BlobPart], { type: "application/zip" }), `คลังรูป-${day}${parts > 1 ? `-${part + 1}` : ""}.zip`)
  }
  return missing
}
