import { type NextRequest } from "next/server"
import { updateSession } from "@/lib/supabase/middleware"

export async function middleware(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    // ทุกหน้า ยกเว้นไฟล์ static และ endpoint ที่ไม่ใช้ session
    // middleware เรียก Supabase Auth ทุกคำขอ (ต่ออายุ session) — ถ้าไม่ยกเว้น แผนที่หนึ่งหน้า
    // ที่โหลดภาพแผนที่หลายสิบชิ้นผ่าน /api/map-tiles จะเรียก Auth หลายสิบครั้งโดยไม่จำเป็น
    //   api/map-tiles, api/site-logo, api/reverse-geocode — ข้อมูลสาธารณะ ไม่อ่าน session
    //   boundaries/ + .json/.geojson — ไฟล์ขอบเขตพื้นที่ (ใหญ่ถึง 10 MB)
    "/((?!_next/static|_next/image|favicon.ico|api/map-tiles|api/site-logo|api/reverse-geocode|boundaries/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json|geojson)$).*)",
  ],
}
