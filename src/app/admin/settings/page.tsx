import { Settings } from "lucide-react"
import { getEnabledExtraNutrients, getPhotoLimitMb, getShowSoilMap, getSiteLogoSetting } from "@/lib/supabase/settings"
import ExtraNutrientSettings from "./ExtraNutrientSettings"
import MapVisibilityToggle from "./MapVisibilityToggle"
import PhotoLimitSetting from "./PhotoLimitSetting"
import SiteLogoUploader from "./SiteLogoUploader"

export const dynamic = "force-dynamic"

export default async function AdminSettingsPage() {
  const [showMap, logo, extraNutrients, photoLimit] = await Promise.all([
    getShowSoilMap(),
    getSiteLogoSetting().catch(() => null),
    getEnabledExtraNutrients().catch(() => null),
    getPhotoLimitMb().catch(() => null),
  ])

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center gap-3">
        <Settings className="h-6 w-6 text-[#1A4D2E]" />
        <div>
          <h1 className="text-xl font-bold text-gray-800">ตั้งค่าระบบ</h1>
          <p className="text-sm text-gray-500">โลโก้เว็บไซต์ และเปิด/ปิดฟีเจอร์ที่แสดงให้ผู้ใช้ทั่วไป</p>
        </div>
      </div>

      <SiteLogoUploader customised={!!logo} updatedAt={logo?.updated_at ?? null} />
      <MapVisibilityToggle initial={showMap} />
      {extraNutrients ? (
        <ExtraNutrientSettings initial={extraNutrients} />
      ) : (
        // ไม่แสดงสวิตช์ถ้าอ่านค่าปัจจุบันไม่ได้ — กันกดแล้วบันทึกทับค่าที่ตั้งไว้จริง
        <p className="rounded-2xl bg-red-50 px-5 py-4 text-sm text-red-600">
          อ่านการตั้งค่าธาตุอาหารอื่นในดินไม่สำเร็จ — รีเฟรชหน้านี้อีกครั้ง
        </p>
      )}
      {photoLimit !== null && <PhotoLimitSetting initial={photoLimit} />}
    </div>
  )
}
