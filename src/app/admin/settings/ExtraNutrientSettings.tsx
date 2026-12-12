"use client"

import { useState } from "react"
import { Check, FlaskConical, Loader2 } from "lucide-react"
import { setEnabledExtraNutrients } from "@/lib/supabase/settings"
import {
  EXTRA_NUTRIENT_GROUPS,
  EXTRA_NUTRIENTS,
  extraLabel,
  type ExtraNutrientCode,
} from "@/lib/soil/extraNutrients"

/**
 * เลือกว่าจะเปิดให้ผู้ใช้กรอกธาตุอาหารอื่นในดินตัวไหนบ้าง (นอกจาก OM / P / K / pH)
 * กดแล้วบันทึกทันทีเหมือนสวิตช์แผนที่ดิน — ปิดหมด = หน้าคำนวณปุ๋ยเหมือนเดิม
 *
 * - เปิดธาตุไหน จะมีช่องให้กรอกธาตุนั้นในหน้าคำนวณปุ๋ย (/analyze/form ขั้นที่ 2 ใต้ pH)
 * - ค่าที่กรอกเก็บเป็นข้อมูลเฉย ๆ ไม่นำไปคำนวณปุ๋ย
 * - ปิดธาตุทีหลัง ค่าที่เคยบันทึกไว้ยังอยู่ และยังแสดงในผลวิเคราะห์เดิม
 */
export default function ExtraNutrientSettings({ initial }: { initial: ExtraNutrientCode[] }) {
  const [enabled, setEnabled] = useState<ExtraNutrientCode[]>(initial)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(next: ExtraNutrientCode[]) {
    const previous = enabled
    setEnabled(next) // optimistic
    setSaving(true)
    setSaved(false)
    setError(null)
    try {
      await setEnabledExtraNutrients(next)
      setSaved(true)
    } catch (e) {
      setEnabled(previous) // revert
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const toggle = (code: ExtraNutrientCode) =>
    save(enabled.includes(code) ? enabled.filter((c) => c !== code) : [...enabled, code])

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F1F7F2] text-[#1A4D2E]">
          <FlaskConical className="h-5 w-5" />
        </span>
        <h2 className="text-sm font-bold text-gray-800">ธาตุอาหารอื่นในดิน</h2>
      </div>

      {EXTRA_NUTRIENT_GROUPS.map((g) => {
        const items = EXTRA_NUTRIENTS.filter((n) => n.group === g.key)
        const codes = items.map((n) => n.code)
        const allOn = codes.every((c) => enabled.includes(c))
        return (
          <section key={g.key} className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-gray-600">{g.title}</h3>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  const others = enabled.filter((c) => !codes.includes(c))
                  save(allOn ? others : [...others, ...codes])
                }}
                aria-label={`${allOn ? "ปิด" : "เปิด"}${g.title}ทั้งหมด`}
                className="text-xs font-medium text-[#1A4D2E] hover:underline disabled:opacity-50"
              >
                {allOn ? "ปิดทั้งหมด" : "เปิดทั้งหมด"}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {items.map((n) => {
                const on = enabled.includes(n.code)
                return (
                  <div
                    key={n.code}
                    className="flex items-center justify-between gap-3 rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2"
                  >
                    <span className="text-sm text-gray-700">{extraLabel(n)}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={`เปิด/ปิดช่องกรอก${extraLabel(n)}`}
                      onClick={() => toggle(n.code)}
                      disabled={saving}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-60 ${
                        on ? "bg-[#1A4D2E]" : "bg-gray-300"
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                          on ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
            enabled.length > 0 ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-500"
          }`}
        >
          {enabled.length > 0 ? `เปิดให้กรอก ${enabled.length} ธาตุ` : "ปิดทั้งหมด"}
        </span>
        {saving && (
          <span className="flex items-center gap-1 text-xs text-gray-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> กำลังบันทึก…
          </span>
        )}
        {saved && !saving && (
          <span className="flex items-center gap-1 text-xs text-emerald-600">
            <Check className="h-3.5 w-3.5" /> บันทึกแล้ว
          </span>
        )}
      </div>

      {error && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">บันทึกไม่สำเร็จ: {error}</p>
      )}
    </div>
  )
}
