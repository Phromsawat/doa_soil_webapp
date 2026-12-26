"use client"

import { Suspense, useEffect, useMemo, useState } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import { Calculator, FileDown, Loader2, MapPin } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { getAnalysis } from "@/lib/supabase/analyses"
import { listCrops, calculateFertilizer, type CropOption, type FertilizerResult } from "@/lib/supabase/fertilizer"
import { listFertilizerFormulas, type FertilizerFormulaRow } from "@/lib/supabase/fertilizerFormulas"
import { blendFertilizer } from "@/lib/fertilizer/blend"
import { resolveSlots, slotsFromSaved } from "@/lib/fertilizer/customFormula"
import FertilizerBlend from "./FertilizerBlend"
import FertilizerPlanTable from "@/components/fertilizer/FertilizerPlanTable"
import CropNote from "@/components/fertilizer/CropNote"
import type { PlanTab } from "@/lib/fertilizer/chemicalPlan"
import { unitTh } from "@/lib/fertilizer/unit"
import { extraEntries, extraLabel } from "@/lib/soil/extraNutrients"
import { classify as classifySoil, type Nutrient, type SoilLevel } from "@/lib/soil/grid"
import FitNumber from "@/components/ui/FitNumber"

type AnalysisRecord = Awaited<ReturnType<typeof getAnalysis>>

function ResultContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const id = searchParams.get("id")

  const [record, setRecord] = useState<AnalysisRecord | null>(null)
  const [crops, setCrops] = useState<CropOption[]>([])
  const [formulas, setFormulas] = useState<FertilizerFormulaRow[]>([])
  const [calculation, setCalculation] = useState<FertilizerResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // แถบแผนปุ๋ยที่กำลังดูอยู่ — ส่งต่อให้รายงานพิมพ์เฉพาะแถบนี้ (ค่าเริ่มต้นตรงกับแถบแรก)
  const [planTab, setPlanTab] = useState<PlanTab>("chemical")

  useEffect(() => {
    if (!id) {
      setLoading(false)
      setError("ไม่พบรหัสการวิเคราะห์")
      return
    }
    Promise.all([getAnalysis(id), listCrops(), listFertilizerFormulas().catch(() => [])])
      .then(async ([data, cropList, formulaList]) => {
        setRecord(data)
        setPlanTab(data?.plan_tab === "organic70" ? "organic70" : "chemical")
        setCrops(cropList)
        setFormulas(formulaList)
        if (data?.crop_id) {
          // ผลที่บันทึก = คำนวณจากพืช+ค่าดินที่บันทึกโดยตรง (ไม่ต้องเลือก/กดใหม่)
          try {
            const calc = await calculateFertilizer({
              crop_id: data.crop_id,
              om_value: data.om_value,
              p_value: data.p_value,
              k_value: data.k_value,
            })
            setCalculation(calc)
          } catch { /* ไม่มีตารางคำแนะนำสำหรับพืชนี้ */ }
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false))
  }, [id])

  // ปุ๋ยที่บันทึกไว้ + ปริมาณที่ต้องใช้
  // แถบ "ปุ๋ยเคมี" ของไม้ผลอาจคำนวณสดจากค่านี้ ถ้าไม่ส่งให้ตารางแผน
  // จะขึ้นว่า "เลือกปุ๋ยที่จะใช้แล้วกดคำนวณ" ทั้งที่บันทึกปุ๋ยไว้แล้ว
  // สูตรในรายการ + สูตรที่กรอกเอง (migration 051) ในรูปแบบช่องปุ๋ยเดียวกับหน้าคำนวณ
  const pickedSlots = useMemo(
    () => slotsFromSaved(record?.blend_formula_ids, record?.blend_custom),
    [record]
  )
  const pickedFormulas = useMemo(() => resolveSlots(pickedSlots, formulas), [pickedSlots, formulas])

  const blendResult = useMemo(() => {
    const picked = pickedFormulas
    const target = {
      n: calculation?.target_n ?? 0,
      p2o5: calculation?.target_p2o5 ?? 0,
      k2o: calculation?.target_k2o ?? 0,
    }
    const hasTarget = target.n > 0 || target.p2o5 > 0 || target.k2o > 0
    return picked.length > 0 && hasTarget ? blendFertilizer(target, picked) : null
  }, [pickedFormulas, calculation])

  const pickedGrades = pickedFormulas.map((f) => f.grade ?? "").filter(Boolean)

  if (loading) {
    return (
      <div className="font-thai flex items-center justify-center pt-32">
        <Loader2 className="w-8 h-8 animate-spin text-[#1A4D2E]" />
      </div>
    )
  }

  if (error || !record) {
    return (
      <div className="font-thai max-w-md mx-auto mt-12 px-4">
        <div className="bg-red-50 text-red-700 p-6 rounded-2xl text-center space-y-3">
          <p className="font-semibold">โหลดผลไม่สำเร็จ</p>
          <p className="text-sm">{error || "ไม่พบข้อมูล"}</p>
          <Button onClick={() => router.push("/analyze")} className="rounded-full bg-[#1A4D2E] hover:bg-[#143a22] text-white font-medium">
            กลับไปวิเคราะห์ใหม่
          </Button>
        </div>
      </div>
    )
  }

  // ค่าที่ไม่ได้ตรวจ (null) แสดงเป็น "—" ไม่ใช่ 0 — 0 แปลว่า "ต่ำมาก" ซึ่งไม่จริง
  const ph = record.ph_value
  // แสดงพื้นที่เต็ม "ตำบล อำเภอ จังหวัด" เท่าที่มี (เหมือนหน้าประวัติ)
  const areaLabel =
    [record.district, record.amphur, record.province].filter(Boolean).join(" ") || "-"

  // ระดับตามช่วงของพืชที่บันทึก (ผลคำนวณ) — ไม่มีพืช/ไม่มีตารางคำแนะนำ ใช้เกณฑ์ทั่วไปเหมือนหน้ากรอกค่า
  const LEVEL_STYLE: Record<SoilLevel, { label: string; barColor: string; pct: number }> = {
    low:    { label: "ต่ำ",      barColor: "#ff000d", pct: 30 },
    medium: { label: "ปานกลาง", barColor: "#ffd188", pct: 60 },
    high:   { label: "สูง",      barColor: "#85c98a", pct: 90 },
  }
  const levelOf = (key: Nutrient, val: number) => {
    const lv = calculation?.levels?.[key] ?? classifySoil(key, val)
    return lv ? LEVEL_STYLE[lv] : null
  }
  const nutrients = [
    { key: "om" as const, name: "อินทรียวัตถุ (OM)", unit: "%",     value: record.om_value as number | null },
    { key: "p" as const,  name: "ฟอสฟอรัส (P)",      unit: " mg/kg", value: record.p_value as number | null },
    { key: "k" as const,  name: "โพแทสเซียม (K)",    unit: " mg/kg", value: record.k_value as number | null },
  ]
  // ธาตุอาหารอื่นที่กรอกเพิ่ม — แสดงตามที่บันทึกไว้ แม้แอดมินจะปิดช่องกรอกไปแล้ว
  const extras = extraEntries(record.extra_nutrients)
  // รายการอัปโหลดรูปที่ยังไม่ได้เลือกพืช — ชวนไปเลือกพืชและคำนวณปุ๋ยต่อ
  const needsCrop = record.input_mode === "image_upload" && !record.crop_id
  const fromAi = !!record.ai_result

  return (
    <div className="font-thai pb-24 relative pt-6 px-4 max-w-2xl mx-auto">

      <div className="space-y-4">
        {/* NPK card */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-base font-medium text-text-primary">ระดับธาตุอาหารหลัก</h2>
            <div className="px-3 py-1 bg-green-100 text-gray-700 text-xs font-medium rounded-full">
              {record.input_mode === "image_upload" ? "อัปโหลดรูป" : "กรอกค่าเอง"}
            </div>
          </div>

          <div className="space-y-4">
            {nutrients.map((n) => {
              const level = n.value == null ? null : levelOf(n.key, n.value)
              return (
                <div key={n.name}>
                  <div className="flex justify-between text-xs mb-1.5 font-medium">
                    <span className="text-text-secondary">{n.name}</span>
                    <span className="text-text-secondary">
                      {n.value == null
                        ? "— (ไม่ได้ตรวจ)"
                        : `${n.value.toLocaleString("th-TH", { maximumFractionDigits: 2 })}${n.unit}${level ? ` (${level.label})` : ""}`}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                    {level && (
                      <div className="h-full rounded-full transition-all" style={{ width: `${level.pct}%`, backgroundColor: level.barColor }}></div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {fromAi && (
            <p className="mt-4 text-[11px] leading-relaxed text-gray-400">
              ค่าดินจากการวิเคราะห์ภาพแผ่นทดสอบด้วยแบบจำลอง AI
            </p>
          )}

          <div className="mt-5 pt-4 border-t border-gray-100 flex justify-center gap-4 text-xs text-text-secondary font-medium">
            <span>pH: {ph ?? "-"}</span>
            {record.notes && <><span>|</span><span className="text-gray-500 font-normal">{record.notes}</span></>}
          </div>
        </div>

        {/* ธาตุอาหารอื่นที่กรอกเพิ่ม — ไม่มีค่า = ไม่แสดง */}
        {extras.length > 0 && (
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h2 className="text-base font-medium text-text-primary mb-4">ธาตุอาหารรองและธาตุอาหารเสริม</h2>
            <div className="grid grid-cols-1 gap-x-8 gap-y-2.5 sm:grid-cols-2">
              {extras.map((n) => (
                <div key={n.code} className="flex justify-between gap-3 text-xs font-medium text-text-secondary">
                  <span>{extraLabel(n)}</span>
                  <span>{n.value.toLocaleString("th-TH", { maximumFractionDigits: 4 })} mg/kg</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Uploaded images */}
        {record.analysis_images && record.analysis_images.length > 0 && (
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h3 className="text-sm font-medium mb-3 text-gray-800">รูปแผ่นทดสอบที่อัปโหลด</h3>
            <div className="grid grid-cols-3 gap-2">
              {record.analysis_images.map((img: { id: string; nutrient_code: string; public_url: string | null }) => (
                <div key={img.id} className="aspect-square rounded-xl overflow-hidden bg-gray-100 relative">
                  {img.public_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={img.public_url} alt={img.nutrient_code} className="w-full h-full object-cover" />
                  )}
                  <div className="absolute bottom-1 left-1 px-2 py-0.5 bg-black/60 text-white text-[10px] rounded-full font-medium">
                    {img.nutrient_code}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Location */}
        {(areaLabel !== "-" || record.latitude) && (
          <div className="relative rounded-2xl overflow-hidden h-28 shadow-sm bg-gradient-to-r from-green-700 to-green-900">
            <div className="absolute inset-0 flex items-center p-5">
              <div className="text-white">
                <div className="flex items-center gap-1.5 mb-1">
                  <MapPin className="w-4 h-4 text-green-300" />
                  <span className="text-xs font-medium text-gray-200">พื้นที่เพาะปลูก</span>
                </div>
                <h3 className="text-lg font-medium">{areaLabel}</h3>
                {record.latitude && record.longitude && (
                  <p className="text-xs text-gray-300 mt-0.5">{Number(record.latitude).toFixed(4)}, {Number(record.longitude).toFixed(4)}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* พืชที่บันทึก (แสดงอย่างเดียว — ผลนี้คำนวณจากพืช+ค่าดินที่บันทึกไว้) */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 flex items-center gap-2">
          <h3 className="font-medium text-gray-800">พืชที่ปลูก</h3>
          <span className="ml-auto font-medium text-[#1A4D2E]">
            {crops.find((c) => c.id === record.crop_id)?.name ?? "—"}
          </span>
        </div>

        {/* Fertilizer recommendation */}
        <div className="bg-[#1A2F2A] rounded-2xl p-5 text-white shadow-sm relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full blur-2xl -mr-10 -mt-10"></div>

          <h2 className="text-base font-medium mb-4">คำแนะนำการจัดการปุ๋ย</h2>

          {needsCrop ? (
            <div className="bg-white/10 rounded-xl p-4 text-center space-y-3">
              <p className="text-sm text-white/80">ยังไม่ได้เลือกพืช — เลือกพืชเพื่อคำนวณปุ๋ยจากค่าดินนี้</p>
              <button
                type="button"
                onClick={() => router.push(`/analyze/form?from=${record.id}`)}
                className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-full bg-white text-[#1A2F2A] text-sm font-medium hover:bg-white/90"
              >
                <Calculator className="w-4 h-4" /> เลือกพืชและคำนวณปุ๋ย
              </button>
            </div>
          ) : !calculation ? (
            <div className="bg-white/10 rounded-xl p-4 text-center text-sm text-white/70 italic">
              ไม่พบคำแนะนำสำหรับพืชนี้
            </div>
          ) : (
            <div className="bg-white/10 rounded-xl p-4 space-y-3">
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {[
                  { label: "N (ไนโตรเจน)", value: calculation.target_n },
                  { label: "P₂O₅ (ฟอสฟอรัส)", value: calculation.target_p2o5 },
                  { label: "K₂O (โพแทสเซียม)", value: calculation.target_k2o },
                ].map(({ label, value }, _, all) => (
                  <div key={label} className="text-center">
                    <p className="text-[11px] sm:text-xs text-white/60 mb-1">{label}</p>
                    <FitNumber
                      text={String(value ?? "—")}
                      group={all.map((x) => String(x.value ?? "—"))}
                      className="font-medium text-accent"
                    />
                  </div>
                ))}
              </div>
              <div className="text-center text-xs text-white/70 pt-2 border-t border-white/10">
                หน่วย: <span className="font-medium text-white">{unitTh(calculation.unit)}</span>
              </div>
              {calculation.notes.length > 0 && (
                <div className="pt-2 border-t border-white/10">
                  {calculation.notes.map((n, i) => (
                    <p key={i} className="text-xs text-orange-200 italic">⚠ {n}</p>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-white/50 italic pt-2 border-t border-white/10">
                * ปริมาณข้างต้นคือธาตุอาหารบริสุทธิ์ที่พืชต้องการ (ขั้นที่ 1)
              </p>
            </div>
          )}
        </div>

        {/* แผนการใส่ปุ๋ยตามระยะ (คำแนะนำกรมฯ ตายตัว) — ตัวหลัก */}
        {record.crop_id && (
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h2 className="text-base font-medium text-gray-800 mb-3">แผนการใส่ปุ๋ยตามระยะ</h2>
            <FertilizerPlanTable
              cropId={record.crop_id}
              om={record.om_value}
              p={record.p_value}
              k={record.k_value}
              blend={blendResult}
              pickedGrades={pickedGrades}
              unit={calculation?.unit}
              initialTab={planTab}
              onTabChange={setPlanTab}
            />
          </div>
        )}

        {/* ปุ๋ยที่เลือกใช้ (อ่านอย่างเดียว) — ไม่มีปุ๋ยที่บันทึกไว้ = ไม่แสดง */}
        {calculation && (
          <FertilizerBlend
            target={{
              n: calculation.target_n,
              p2o5: calculation.target_p2o5,
              k2o: calculation.target_k2o,
            }}
            unit={calculation.unit}
            picked={pickedSlots}
          />
        )}

        {/* หมายเหตุ (คำแนะนำเพิ่มเติมของกรมฯ) */}
        {record.crop_id && <CropNote cropId={record.crop_id} />}
      </div>

      {/* Action Buttons */}
      <div className="mt-8 flex flex-col gap-3">
        <div className="flex items-center gap-2 sm:gap-3">
          <button onClick={() => router.push("/analyze")} className="text-sm font-medium text-text-secondary px-2 hover:text-primary transition-colors whitespace-nowrap">
            วิเคราะห์ใหม่
          </button>
          <Button
            variant="outline"
            onClick={() => router.push(`/analyze/result/print?id=${record.id}&use=${planTab}`)}
            className="flex-1 min-w-0 px-2 sm:px-5 rounded-full border-gray-200 font-medium h-12 text-text-primary bg-white hover:bg-gray-50 flex items-center gap-2"
          >
            <FileDown className="w-4 h-4" /> บันทึก PDF
          </Button>
          <Button onClick={() => router.push("/history")} className="flex-1 min-w-0 px-2 sm:px-5 rounded-full bg-primary hover:bg-primary/90 text-white font-medium h-12">
            ดูประวัติ
          </Button>
        </div>
      </div>
    </div>
  )
}

export default function AnalyzeResult() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center pt-32">
        <Loader2 className="w-8 h-8 animate-spin text-[#1A4D2E]" />
      </div>
    }>
      <ResultContent />
    </Suspense>
  )
}
