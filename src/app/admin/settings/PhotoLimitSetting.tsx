"use client"

import { useState } from "react"
import { Check, Images, Loader2 } from "lucide-react"
import { setPhotoLimitMb } from "@/lib/supabase/settings"
import { validPhotoLimitMb } from "@/lib/soil/photoLimit"

/**
 * เพดานพื้นที่ (MB) ก่อนหยุดเก็บรูปแผ่นทดสอบต้นฉบับ
 *
 * - นับพื้นที่ Storage ทั้งโปรเจกต์ (รูปทุก bucket) เพราะโควตาของ Supabase นับรวมกัน
 * - ถึงเพดานแล้วเก็บแค่สำเนาย่อ การทำนายและประวัติใช้ได้ปกติ — 0 = ไม่เก็บต้นฉบับเลย
 * - แพ็กเกจฟรีมี 1 GB จึงตั้งต้นที่ 700 MB, อัปแพ็กเกจแล้วค่อยเพิ่ม (Pro มี 100 GB)
 */
export default function PhotoLimitSetting({ initial }: { initial: number }) {
  const [saved, setSaved] = useState(initial)
  const [value, setValue] = useState(String(initial))
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mb = value.trim() === "" ? NaN : Number(value)
  const valid = validPhotoLimitMb(mb)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!valid) return
    setSaving(true)
    setDone(false)
    setError(null)
    try {
      await setPhotoLimitMb(mb)
      setSaved(mb)
      setDone(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F1F7F2] text-[#1A4D2E]">
          <Images className="h-5 w-5" />
        </span>
        <h2 className="text-sm font-bold text-gray-800">เพดานพื้นที่เก็บรูปต้นฉบับ</h2>
      </div>

      <form onSubmit={save} className="mt-4 flex flex-wrap items-center gap-3">
        <input
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          aria-label="เพดานพื้นที่เก็บรูปต้นฉบับ (MB)"
          value={value}
          onChange={(e) => { setValue(e.target.value); setDone(false) }}
          className="h-10 w-32 rounded-full border border-gray-100 bg-gray-50 px-4 text-sm focus:border-[#1A4D2E] focus:outline-none focus:ring-2 focus:ring-[#1A4D2E]/20"
        />
        <span className="text-sm text-gray-500">MB</span>
        <button
          type="submit"
          disabled={saving || !valid || mb === saved}
          className="flex h-10 items-center gap-2 rounded-full bg-[#1A4D2E] px-5 text-sm font-medium text-white hover:bg-[#143a22] disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />} บันทึก
        </button>
        {done && !saving && (
          <span className="flex items-center gap-1 text-xs text-emerald-600">
            <Check className="h-3.5 w-3.5" /> บันทึกแล้ว
          </span>
        )}
      </form>

      {error && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">บันทึกไม่สำเร็จ: {error}</p>
      )}
    </div>
  )
}
