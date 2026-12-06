// ปลายทางหลังล็อกอิน (?redirect=...) — รับเฉพาะ path ภายในเว็บเรา กัน open redirect
//
// เช็คแค่ "ขึ้นต้นด้วย / และไม่ใช่ //" ไม่พอ: เบราว์เซอร์ตีความ "\" เหมือน "/" และตัด tab/ขึ้นบรรทัดทิ้ง
// เช่น "/\evil.com" หรือ "/<tab>/evil.com" กลายเป็น "//evil.com" = ไปเว็บอื่น
// จึงห้ามอักขระพวกนี้ แล้วให้ตัวแยก URL ของจริงยืนยันอีกชั้นว่ายังอยู่โดเมนเดิม
// ใช้ได้ทั้งฝั่งเบราว์เซอร์และฝั่ง server (ไม่พึ่ง window)

const BASE = "https://same-origin.invalid"

export function safeRedirectPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback
  // backslash + อักขระควบคุม (รวม tab/ขึ้นบรรทัด) — ไม่มีใน path ปกติของเว็บ
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback
  try {
    const url = new URL(raw, BASE)
    if (url.origin !== BASE) return fallback
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}
