// photoLimit.ts — เพดานพื้นที่ก่อนหยุดเก็บรูปต้นฉบับ (app_settings key "photo_original_limit_mb")
// ใช้ได้ทั้งฝั่งเบราว์เซอร์และ server (ไม่มี "use server")

export const PHOTO_LIMIT_SETTING = "photo_original_limit_mb"
export const DEFAULT_PHOTO_LIMIT_MB = 700 // แพ็กเกจฟรี 1 GB — เหลือที่ให้สำเนาย่อและรูปเนื้อหาเว็บ
export const MAX_PHOTO_LIMIT_MB = 1_000_000

export const validPhotoLimitMb = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_PHOTO_LIMIT_MB

/** ค่าจาก app_settings — ไม่มีแถว/ค่าแปลก = ค่าตั้งต้น */
export const cleanPhotoLimitMb = (raw: unknown): number => (validPhotoLimitMb(raw) ? raw : DEFAULT_PHOTO_LIMIT_MB)
